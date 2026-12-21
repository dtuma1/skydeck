/**
 * A transcript as a chat (docs/plans/chat-view.md, unit 1; S2 8.2.9): the records of
 * `<claudeHome>/projects/<folder>/<uuid>.jsonl`, or of a subagent's `agent-<id>.jsonl`, folded
 * into the messages a page shows. A port of agent-sesh-manager's `server/src/transcripts/chat.ts`,
 * whose `ChatMessage` model it keeps (`chat-types.ts`), without the images' bytes and the costs.
 *
 * `foldChat` is the reducer: it takes complete JSONL lines and does no input or output. A message
 * has the version at which it last changed, so a page asks only for what changed since the last
 * one it got (`versionsAfter`). `readChat` goes on from the byte the last read stopped at, with
 * the reader that `transcripts.ts` shares (`canResume`, `readLines`), and starts again under a new
 * epoch when the file shrank or was replaced: the page then drops what it has.
 *
 * This is the one place where a transcript's text is read for a page (principle 1 relaxed by the
 * plan, principle 4 kept): it lives in the state in memory for as long as a page watches the chat,
 * and is never stored, logged or kept in a fixture.
 */
import { join, dirname } from 'node:path';

import type { Files } from '../platform/types.ts';
import { canResume, readLines } from './transcripts.ts';
import { isAgentId } from './chat-types.ts';
import type {
  ChatImage,
  ChatMessage,
  CompactMetadata,
  Question,
  SystemMessage,
  UserMessage,
} from './chat-types.ts';

/** A thinking, a tool's input and a tool's result are cut at this many characters. */
export const MAX_TEXT = 8000;
const SUMMARY_KEYS = [
  'command',
  'file_path',
  'path',
  'pattern',
  'url',
  'query',
  'description',
  'skill',
  'prompt',
];
/** The tools that start a subagent. */
const SPAWNS = new Set(['Agent', 'Task']);
/** The most images a message shows. */
const MAX_IMAGES = 20;
const IMAGE_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
]);

/** A transcript row, or an object inside one: Claude Code owns the shape. */
type Json = Record<string, unknown>;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type Unversioned = DistributiveOmit<ChatMessage, 'v'>;
type Classified = DistributiveOmit<UserMessage | SystemMessage, 'id' | 'v' | 'ts'>;

/** Everything the reducer keeps of one chat, in memory only. */
export interface ChatState {
  /** Changes when the file shrinks or is replaced; a page drops what it has then. */
  epoch: number;
  /** The version of the latest change; the first message has 1. */
  version: number;
  /** The byte after the last newline read. */
  offset: number;
  messages: Map<string, ChatMessage>;
  /** The messages in the order of the transcript. */
  order: ChatMessage[];
  /** The uuids of the rows folded, so that a row written twice counts once. */
  seen: Set<string>;
  /** The ids of the calls that start a subagent and have no agent id yet. */
  unlinked: Set<string>;
  /** The call (by tool use id) that started a subagent, by its agent id. */
  links: Map<string, string>;
  /** The agent ids whose meta file was read. */
  metas: Set<string>;
}

export function newChat(epoch: number): ChatState {
  return {
    epoch,
    version: 0,
    offset: 0,
    messages: new Map(),
    order: [],
    seen: new Set(),
    unlinked: new Set(),
    links: new Map(),
    metas: new Set(),
  };
}

/** The messages that changed after version `since`, in the order of the transcript. */
export function versionsAfter(state: ChatState, since: number): ChatMessage[] {
  return state.order.filter((message) => message.v > since);
}

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null;
}

function clip(text: unknown): { text: string; more: number } {
  const s = typeof text === 'string' ? text : String(text ?? '');
  return s.length > MAX_TEXT
    ? { text: s.slice(0, MAX_TEXT), more: s.length - MAX_TEXT }
    : { text: s, more: 0 };
}

function stripAnsi(s: string): string {
  return s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
}

function blocksText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return (content as Json[])
    .map((b) => (b.type === 'text' ? b.text : b.type === 'image' ? '[image]' : ''))
    .filter(Boolean)
    .join('\n');
}

function toolSummary(input: unknown): string {
  if (!isRecord(input)) return '';
  const key =
    SUMMARY_KEYS.find((k) => typeof input[k] === 'string') ??
    Object.keys(input).find((k) => typeof input[k] === 'string');
  return key === undefined ? '' : (input[key] as string).split('\n')[0]!.slice(0, 160);
}

/** The trimmed text of the first `<name>` element in `text`, or null. */
function tag(text: string, name: string): string | null {
  return text.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1]?.trim() ?? null;
}

/** Whether `text` is slash command tags only, as Claude Code writes a command row. */
const onlyCommandTags = (text: string): boolean =>
  !text.replace(/<command-(name|message|args)>[\s\S]*?<\/command-\1>/g, '').trim();
/** The CLI's output after `/compact`, which a compaction line already says. */
const COMPACTED = /^Compacted( \(ctrl\+o to see full summary\))?$/;
/** A local command that the SDK writes as plain text: a slash and a command name. */
const PLAIN_COMMAND = /^\/[A-Za-z][\w:.-]*(\s|$)/;

/** A user row is a prompt, a slash command, its output, a `!` command or a notification. */
function classify(row: Json, text: string): Classified | null {
  if (row.isMeta) return null;
  if (row.isCompactSummary) {
    return { role: 'system', kind: 'compact', text: 'Conversation compacted', detail: text };
  }
  const origin = row.origin as Json | null | undefined;
  const kind = origin?.kind;
  const command = tag(text, 'command-name');
  if (command && (!kind || kind === 'human') && onlyCommandTags(text)) {
    return {
      role: 'system',
      kind: 'command',
      text: [command, tag(text, 'command-args')].filter(Boolean).join(' '),
    };
  }
  if (kind === 'human') return { role: 'user', text };
  if (kind) {
    return {
      role: 'system',
      kind: 'notice',
      text:
        tag(text, 'summary') ||
        (origin.name ? `message from ${String(origin.name)}` : String(kind)),
      detail: text,
    };
  }
  if (text.startsWith('<local-command-stdout>')) {
    return {
      role: 'system',
      kind: 'output',
      text: clip(stripAnsi(tag(text, 'local-command-stdout') ?? '')).text,
    };
  }
  const bash = tag(text, 'bash-input');
  if (bash !== null) return { role: 'user', text: `! ${bash}` };
  if (text.startsWith('<bash-stdout>')) {
    const out = [tag(text, 'bash-stdout'), tag(text, 'bash-stderr')].filter(Boolean).join('\n');
    return { role: 'system', kind: 'output', text: clip(stripAnsi(out) || '(no output)').text };
  }
  if (text.startsWith('[Request interrupted')) {
    return { role: 'system', kind: 'interrupted', text: 'interrupted' };
  }
  if (
    /^<(task-notification|teammate-message|agent-message)|^Another Claude session sent a message/.test(
      text,
    )
  ) {
    const from = text.match(/<(?:teammate|agent)-message (?:teammate_id|from)="([^"]+)"/)?.[1];
    return {
      role: 'system',
      kind: 'notice',
      text: tag(text, 'summary') || (from ? `message from ${from}` : 'notification'),
      detail: text,
    };
  }
  return { role: 'user', text };
}

/** The chat's view of a user row: an empty local command output is left out. */
function classifyUser(row: Json, text: string): Classified | null {
  const msg = classify(row, text);
  return msg?.role === 'system' && msg.kind === 'output' && !msg.text ? null : msg;
}

/** A `local_command` system row: its slash command line, with tags or as plain text, or its output. */
function classifyLocal(content: string): Classified | null {
  const text = content.trim();
  const msg = text ? classifyUser({}, text) : null;
  if (msg?.role === 'system') return msg.kind === 'command' || msg.kind === 'output' ? msg : null;
  return PLAIN_COMMAND.test(text) ? { role: 'system', kind: 'command', text } : null;
}

/** The text of a user row's content: its text blocks, an image as `[image]`; tool results are left out. */
function userText(content: unknown): string {
  const texts: string[] = [];
  const blocks = (Array.isArray(content) ? content : [{ type: 'text', text: content }]) as Json[];
  for (const b of blocks) {
    if (!isRecord(b)) continue;
    if (b.type === 'text' && typeof b.text === 'string') texts.push(b.text);
    else if (b.type === 'image') texts.push('[image]');
  }
  return texts.join('\n').trim();
}

function imageBlocks(content: unknown): Json[] {
  return (Array.isArray(content) ? (content as unknown[]) : [])
    .filter((b): b is Json => isRecord(b) && b.type === 'image')
    .slice(0, MAX_IMAGES);
}

/** What the chat says of each image block: its type and decoded size, both null when it is not served. */
function chatImages(blocks: Json[]): ChatImage[] {
  return blocks.map((b) => {
    const source = b.source as Json | null | undefined;
    const mime = source?.media_type;
    if (
      source?.type !== 'base64' ||
      typeof source.data !== 'string' ||
      typeof mime !== 'string' ||
      !IMAGE_TYPES.has(mime)
    ) {
      return { mime: null, size: null };
    }
    const pad = source.data.endsWith('==') ? 2 : source.data.endsWith('=') ? 1 : 0;
    return {
      mime: mime as NonNullable<ChatImage['mime']>,
      size: Math.max(0, Math.floor((source.data.length * 3) / 4) - pad),
    };
  });
}

/** The text blocks of a row with images, without the `[Image #N]` marks Claude Code puts before a pasted image. */
function textBeside(content: unknown): string {
  const texts = (Array.isArray(content) ? (content as Json[]) : []).flatMap((b) =>
    isRecord(b) && b.type === 'text' && typeof b.text === 'string' ? [b.text] : [],
  );
  return texts
    .join('\n')
    .replace(/^(\s*\[Image #\d+\])+/, '')
    .trim();
}

/** `msg` with the images of `content`: a message of the user gets them, and its text loses the `[image]` lines. */
function withImages(msg: Classified, content: unknown, text: string): Classified {
  const blocks = imageBlocks(content);
  if (!blocks.length || msg.role !== 'user' || msg.text !== text) return msg;
  return { ...msg, text: textBeside(content), images: chatImages(blocks) };
}

/** The `compactMetadata` of a `compact_boundary` row; an unknown trigger is `auto`, null without `preTokens`. */
function compactOf(meta: unknown): CompactMetadata | null {
  if (!isRecord(meta) || !Number.isInteger(meta.preTokens)) return null;
  const compact: CompactMetadata = {
    trigger: meta.trigger === 'manual' ? 'manual' : 'auto',
    preTokens: meta.preTokens as number,
  };
  if (Number.isInteger(meta.postTokens)) compact.postTokens = meta.postTokens as number;
  return compact;
}

function add(state: ChatState, msg: Unversioned): void {
  const versioned = Object.assign(msg, { v: ++state.version }) as ChatMessage;
  const at = state.messages.has(versioned.id)
    ? state.order.findIndex((m) => m.id === versioned.id)
    : -1;
  state.messages.set(versioned.id, versioned);
  if (at >= 0) state.order[at] = versioned;
  else state.order.push(versioned);
}

const kindOf = (m: ChatMessage | undefined): string | null =>
  m?.role === 'system' ? m.kind : null;
const squash = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** The last message of `state` before its last run of system messages of the kind `skip`. */
function lastBut(state: ChatState, skip: SystemMessage['kind']): ChatMessage | undefined {
  let i = state.order.length - 1;
  while (kindOf(state.order[i]) === skip) i--;
  return state.order[i];
}

const isCompactCommand = (m: ChatMessage | undefined): boolean =>
  m?.role === 'system' && m.kind === 'command' && /^\/compact(\s|$)/.test(m.text);

/** The last message of `state`, or the one before it when the last is a `/compact` command line. */
function beforeCompactCommand(state: ChatState): ChatMessage | undefined {
  const at = state.order.length - 1;
  return state.order[isCompactCommand(state.order[at]) ? at - 1 : at];
}

/** Whether the chat shows `msg` already; a typed text becomes its command line. */
function shownAlready(state: ChatState, msg: Unversioned): boolean {
  if (msg.role !== 'system') return false;
  if (msg.kind === 'output') {
    return COMPACTED.test(msg.text) && kindOf(beforeCompactCommand(state)) === 'compact';
  }
  if (msg.kind !== 'command') return false;
  const typed = lastBut(state, 'compact');
  if (typed?.role !== 'user' || typed.images?.length || squash(typed.text) !== squash(msg.text)) {
    return false;
  }
  Object.assign(typed, { role: 'system', kind: 'command', text: msg.text, v: ++state.version });
  return true;
}

function addUser(state: ChatState, msg: Unversioned): void {
  if (!shownAlready(state, msg)) add(state, msg);
}

function readRow(state: ChatState, row: unknown, sidechainOnly: boolean): void {
  if (
    !isRecord(row) ||
    typeof row.uuid !== 'string' ||
    row.uuid === '' ||
    state.seen.has(row.uuid)
  ) {
    return;
  }
  state.seen.add(row.uuid);
  if (Boolean(row.isSidechain) !== sidechainOnly) return;
  const uuid = row.uuid;
  const ts = row.timestamp ? Date.parse(String(row.timestamp)) : null;
  const when = ts === null || Number.isNaN(ts) ? null : ts;

  if (row.type === 'system' && row.subtype === 'compact_boundary') {
    const compact = compactOf(row.compactMetadata);
    add(state, {
      id: uuid,
      ts: when,
      role: 'system',
      kind: 'compact',
      text: 'Conversation compacted',
      ...(compact && { compact }),
    });
    return;
  }
  if (row.type === 'system' && row.subtype === 'local_command') {
    const msg = typeof row.content === 'string' ? classifyLocal(row.content) : null;
    if (msg) addUser(state, { id: uuid, ts: when, ...msg });
    return;
  }

  const message = row.message as Json | null | undefined;
  if (row.type === 'assistant' && Array.isArray(message?.content)) {
    const model =
      typeof message.model === 'string' && message.model !== '<synthetic>' ? message.model : null;
    (message.content as Json[]).forEach((b, i) => {
      const id = `${uuid}:${i}`;
      if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) {
        const text = b.text;
        add(
          state,
          row.isApiErrorMessage
            ? { id, ts: when, role: 'system', kind: 'error', text }
            : { id, ts: when, role: 'agent', text, ...(model && { model }) },
        );
      } else if (b.type === 'thinking' && typeof b.thinking === 'string' && b.thinking.trim()) {
        add(state, { id, ts: when, role: 'thinking', ...clip(b.thinking) });
      } else if (b.type === 'tool_use' && typeof b.id === 'string') {
        const args = b.input as Json | null | undefined;
        const input =
          b.name === 'Bash' && typeof args?.command === 'string'
            ? args.command
            : JSON.stringify(b.input, null, 2);
        const { text, more } = clip(input);
        const questions =
          b.name === 'AskUserQuestion' && Array.isArray(args?.questions)
            ? (args.questions as Question[])
            : null;
        const summary = questions
          ? questions.map((q) => q.question).join(' · ')
          : toolSummary(b.input);
        const name = String(b.name);
        const prior = state.messages.get(b.id);
        const kept = prior?.role === 'tool' ? prior : null;
        add(state, {
          id: b.id,
          ts: when,
          role: 'tool',
          name,
          summary,
          input: text,
          inputMore: more,
          result: kept?.result ?? null,
          ...(kept?.resultMore !== undefined && { resultMore: kept.resultMore }),
          ...(kept?.isError !== undefined && { isError: kept.isError }),
          ...(kept?.agentId !== undefined && { agentId: kept.agentId }),
          ...(questions && { questions }),
        });
        if (SPAWNS.has(name) && kept?.agentId === undefined) state.unlinked.add(b.id);
      }
    });
    return;
  }

  if (row.type === 'attachment') {
    const a = row.attachment as Json | null | undefined;
    if (a?.type !== 'queued_command') return;
    const prompt = userText(a.prompt);
    if (!prompt) return;
    const origin =
      a.origin ??
      (a.commandMode && a.commandMode !== 'prompt' ? { kind: a.commandMode } : undefined);
    const msg = classifyUser({ origin }, prompt);
    if (msg && 'detail' in msg && msg.detail) Object.assign(msg, { detail: clip(msg.detail).text });
    if (msg) addUser(state, { id: uuid, ts: when, ...withImages(msg, a.prompt, prompt) });
    return;
  }

  if (row.type !== 'user') return;
  const content = message?.content;
  for (const b of (Array.isArray(content) ? content : []) as Json[]) {
    if (!isRecord(b) || b.type !== 'tool_result') continue;
    const tool = typeof b.tool_use_id === 'string' ? state.messages.get(b.tool_use_id) : undefined;
    if (tool?.role !== 'tool') continue;
    const { text, more } = clip(blocksText(b.content));
    Object.assign(tool, {
      result: text,
      resultMore: more,
      isError: Boolean(b.is_error),
      v: ++state.version,
    });
    const spawned = isRecord(row.toolUseResult) ? row.toolUseResult.agentId : undefined;
    if (SPAWNS.has(tool.name) && typeof spawned === 'string' && isAgentId(spawned)) {
      Object.assign(tool, { agentId: spawned });
      state.unlinked.delete(tool.id);
    }
  }
  const text = userText(content);
  if (!text) return;
  const msg = classifyUser(row, text);
  if (!msg) return;
  if ('detail' in msg && msg.detail) Object.assign(msg, { detail: clip(msg.detail).text });
  addUser(state, { id: uuid, ts: when, ...withImages(msg, content, text) });
}

/** Folds complete JSONL lines into `state`, changes it and returns it. `sidechain` picks the subagent's rows. */
export function foldChat(
  state: ChatState,
  lines: readonly string[],
  sidechain: boolean,
): ChatState {
  for (const text of lines) {
    let row: unknown;
    try {
      row = JSON.parse(text);
    } catch {
      continue;
    }
    readRow(state, row, sidechain);
  }
  return state;
}

/** Sets `agentId` on the subagent calls the metas name by `toolUseId`. */
export function linkAgents(
  state: ChatState,
  found: Iterable<{ agentId: string; toolUseId: string }>,
): void {
  for (const { agentId, toolUseId } of found) state.links.set(toolUseId, agentId);
  for (const id of [...state.unlinked]) {
    const tool = state.messages.get(id);
    if (tool?.role !== 'tool') {
      state.unlinked.delete(id);
      continue;
    }
    const agentId = state.links.get(id);
    if (agentId) Object.assign(tool, { agentId, v: ++state.version });
    if (agentId || tool.result !== null) state.unlinked.delete(id);
  }
}

/** The folder of the `agent-<id>.meta.json` files of the subagents a transcript started. */
export function subagentsDir(path: string, sidechain: boolean): string {
  return sidechain ? dirname(path) : join(path.replace(/\.jsonl$/, ''), 'subagents');
}

const META_NAME = /^agent-(.+)\.meta\.json$/;

/** The metas in `dir` not read before; one that does not parse yet is looked at again next time. */
function readMetas(
  files: Files,
  dir: string,
  state: ChatState,
): { agentId: string; toolUseId: string }[] {
  const found: { agentId: string; toolUseId: string }[] = [];
  for (const name of files.list(dir)) {
    const agentId = META_NAME.exec(name)?.[1];
    if (agentId === undefined || !isAgentId(agentId) || state.metas.has(agentId)) continue;
    const text = files.readText(join(dir, name));
    let meta: unknown;
    try {
      meta = text === null ? null : JSON.parse(text);
    } catch {
      continue;
    }
    const toolUseId = isRecord(meta) ? meta.toolUseId : undefined;
    if (typeof toolUseId !== 'string') continue;
    state.metas.add(agentId);
    found.push({ agentId, toolUseId });
  }
  return found;
}

/**
 * Folds what the file gained since `previous` and links the subagent calls. A shrunk or replaced
 * file gives a new state with the next epoch; a missing one gives `previous`. Throws what `Files` throws.
 */
export function readChat(
  files: Files,
  path: string,
  previous: ChatState | null,
  sidechain: boolean,
): ChatState | null {
  const info = files.lstat(path);
  if (info?.kind !== 'file') return previous;
  const file = { path, size: info.size };
  const resumed = previous !== null && canResume(files, file, previous.offset);
  const state = resumed ? previous : newChat(previous === null ? 1 : previous.epoch + 1);
  state.offset = readLines(files, file, state.offset, (lines) => {
    foldChat(state, lines, sidechain);
  });
  if (state.unlinked.size > 0) {
    linkAgents(state, readMetas(files, subagentsDir(path, sidechain), state));
  }
  return state;
}
