/**
 * The held permission requests of the window's sessions (fork plan unit 4, S2 8.2.10). Claude Code
 * asks the server through the `http` PermissionRequest hook of a window launch; the request is held
 * open until the user answers it in the chat, or released with `{}`, which leaves the dialog to
 * Claude Code's own terminal. Nothing of a request is stored or logged: its text lives here only,
 * for as long as the request is held.
 */
import type { Clock } from '../platform/types.ts';
import { isAgentId } from '../claude/chat-types.ts';
import { isSessionId } from '../claude/session-id.ts';
import type { AnswerDecision, PromptPayload, PromptQuestion, QuestionAnswer } from './protocol.ts';

type Json = Record<string, unknown>;

/** Claude Code's own wait for the hook (the settings' `timeout`), in seconds. */
export const HOOK_TIMEOUT_S = 600;
/** A request no client closed is released this long after it came. */
export const EXPIRE_MS = (HOOK_TIMEOUT_S + 30) * 1000;
/** A main-agent request whose session was seen waiting is released once it has not been for this long. */
export const GRACE_MS = 3000;
/** A main-agent request whose session was never seen waiting is released after this long. */
export const UNSEEN_MS = 10_000;
/** The most characters of a tool's input a page gets. */
export const MAX_INPUT = 8000;
/** The most characters of each other field of a Bash input a page gets. */
export const MAX_FIELD = 2000;
const MAX_SUMMARY = 160;
const SUMMARY_KEYS = ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'description'];

/** Why a held request is no longer held. */
export type ReleaseReason =
  | 'answered'
  | 'newer'
  | 'terminal'
  | 'not-waiting'
  | 'unwatched'
  | 'to-terminal'
  | 'expired'
  | 'stopping'
  | 'cancelled';

/** The reply that leaves the dialog to the terminal. */
export const NO_DECISION = {};
export const DENY_MESSAGE = 'The user denied this tool call';

export const ANSWER_REFUSALS = {
  stale: 'Claude no longer asks this; look at the terminal',
  noRule: 'this request offers no rule to allow always',
  cut: 'this request is too long to show in full; answer it in the terminal',
  notQuestion: 'this prompt is not a question',
  notPermission: 'this prompt is a question: answer it',
  shape: 'the answer does not fit the questions; look at them again',
} as const;

/** A PermissionRequest hook input that passed `parseHookInput`. */
export interface HookInput {
  session: string;
  agent: string | null;
  agentType: string | null;
  tool: string;
  input: Json;
  suggestions: Json[];
}

/** The decision sent to Claude Code for an answered request. */
export type HookDecision =
  | { behavior: 'allow'; updatedPermissions?: Json[]; updatedInput?: Json }
  | { behavior: 'deny'; message: string; interrupt: true };

/** The JSON body a held request is answered with. */
export type HookReply =
  | Record<string, never>
  | { hookSpecificOutput: { hookEventName: 'PermissionRequest'; decision: HookDecision } };

export type AnswerOutcome = { ok: true } | { ok: false; error: string };

export interface PromptsDeps {
  clock: Pick<Clock, 'after' | 'monotonicNs'>;
  /** The prompt a session shows changed: `current(session)` is what it shows now. Must not throw. */
  changed(session: string): void;
  /** A line of the server's log: fixed text, a reason and an id, never what Claude asks. */
  log(line: string): void;
}

export interface SessionLook {
  /** The session's live status now; null when it has no trusted live file. */
  status: string | null;
  /** A terminal of the window runs the session. */
  running: boolean;
}

export interface Prompts {
  /** Holds a request until `reply` is called once; null when it was answered at once. */
  receive(input: HookInput, reply: (body: HookReply) => void): string | null;
  /** Claude closed the request's connection. */
  cancel(id: string): void;
  answer(session: string, id: string, decision: AnswerDecision): AnswerOutcome;
  /** Releases what was answered in the terminal or no longer has its terminal. */
  look(of: (session: string) => SessionLook): void;
  /** Releases the session's requests: no page shows its chat any more. */
  unwatched(session: string): void;
  /** The oldest prompt the session holds, or null. */
  current(session: string): PromptPayload | null;
  /** The sessions that hold a prompt. */
  sessions(): string[];
  /** Releases every held request (the server stops). */
  stop(): void;
}

interface Held {
  id: string;
  input: HookInput;
  payload: PromptPayload;
  reply(body: HookReply): void;
  openedNs: bigint;
  waitingNs: bigint | null;
  cancelExpiry(): void;
}

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The checked fields of a hook input, or null when it is not a PermissionRequest of a session. */
export function parseHookInput(body: unknown): HookInput | null {
  if (!isRecord(body) || body['hook_event_name'] !== 'PermissionRequest') return null;
  const session = body['session_id'];
  const tool = body['tool_name'];
  const agent = body['agent_id'] ?? null;
  if (typeof session !== 'string' || !isSessionId(session)) return null;
  if (typeof tool !== 'string' || tool === '' || tool.length > 1024) return null;
  if (agent !== null && (typeof agent !== 'string' || !isAgentId(agent))) return null;
  const agentType = body['agent_type'];
  const suggestions = body['permission_suggestions'];
  return {
    session,
    agent,
    agentType: typeof agentType === 'string' ? agentType.slice(0, MAX_SUMMARY) : null,
    tool,
    input: isRecord(body['tool_input']) ? body['tool_input'] : {},
    suggestions: Array.isArray(suggestions) ? suggestions.filter(isRecord) : [],
  };
}

const MODES: Readonly<Record<string, string>> = {
  acceptEdits: 'accept edits',
  bypassPermissions: 'bypass permissions',
  plan: 'plan mode',
  default: 'ask for each tool',
};
const DESTINATIONS: Readonly<Record<string, string>> = {
  session: 'this session',
  localSettings: 'local settings',
  projectSettings: 'project settings',
  userSettings: 'user settings',
};

const isText = (value: unknown): value is string => typeof value === 'string';
const wordOf = (table: Readonly<Record<string, string>>, key: unknown): string | undefined =>
  isText(key) && Object.hasOwn(table, key) ? table[key] : undefined;

/** What a permission suggestion does, in words; null when it is not a kind this describes exactly. */
export function suggestionText(s: Json): string | null {
  const destination = wordOf(DESTINATIONS, s['destination']);
  if (destination === undefined) return null;
  const where = ` (${destination})`;
  const rules = s['rules'];
  const directories = s['directories'];
  const behavior = s['behavior'];
  if (s['type'] === 'addRules' && Array.isArray(rules) && rules.length > 0) {
    if (!['allow', 'deny', 'ask'].includes(String(behavior))) return null;
    const names: string[] = [];
    for (const r of rules) {
      if (!isRecord(r) || !isText(r['toolName'])) return null;
      const content = r['ruleContent'];
      if (content !== undefined && !isText(content)) return null;
      names.push(content === undefined ? r['toolName'] : `${r['toolName']}(${content})`);
    }
    return `always ${String(behavior)} ${names.join(', ')}${where}`;
  }
  if (s['type'] === 'addDirectories' && Array.isArray(directories) && directories.length > 0) {
    if (!directories.every(isText)) return null;
    return `always allow access to ${directories.join(', ')}${where}`;
  }
  const mode = wordOf(MODES, s['mode']);
  if (s['type'] === 'setMode' && mode !== undefined) return `switch to ${mode}${where}`;
  return null;
}

/** What Allow always keeps, a line each; empty when any suggestion is not described exactly. */
export function alwaysOf(suggestions: readonly Json[]): string[] {
  const texts = suggestions.map(suggestionText);
  return texts.every(isText) ? texts : [];
}

function summaryOf(input: Json): string {
  const key =
    SUMMARY_KEYS.find((k) => typeof input[k] === 'string') ??
    Object.keys(input).find((k) => typeof input[k] === 'string');
  return key === undefined ? '' : String(input[key]).split('\n')[0]!.slice(0, MAX_SUMMARY);
}

/** The questions of an AskUserQuestion input, or null when it holds none a page can answer. */
export function questionsOf(input: Json): PromptQuestion[] | null {
  const questions = input['questions'];
  if (!Array.isArray(questions) || questions.length === 0) return null;
  const out: PromptQuestion[] = [];
  for (const q of questions) {
    if (!isRecord(q) || typeof q['question'] !== 'string' || !Array.isArray(q['options'])) {
      return null;
    }
    const options = q['options'].filter(
      (o): o is Json => isRecord(o) && typeof o['label'] === 'string',
    );
    if (options.length === 0) return null;
    const labels = new Set(options.map((o) => o['label']));
    if (labels.size !== options.length) return null;
    out.push({
      question: q['question'],
      header: typeof q['header'] === 'string' ? q['header'] : null,
      multiSelect: q['multiSelect'] === true,
      options: options.map((o) => ({
        label: String(o['label']),
        description: typeof o['description'] === 'string' ? o['description'] : null,
      })),
    });
  }
  const texts = new Set(out.map((q) => q.question));
  return texts.size === out.length ? out : null;
}

/** A value as a page shows it: a text as it is, anything else as JSON. */
const shown = (value: unknown): string => (isText(value) ? value : JSON.stringify(value));

function payloadOf(id: string, input: HookInput): PromptPayload | null {
  const base = { id, agent: input.agent, agentType: input.agentType };
  if (input.tool === 'AskUserQuestion') {
    const questions = questionsOf(input.input);
    return questions === null ? null : { ...base, kind: 'question', questions };
  }
  const { command, description, ...rest } = input.input;
  const bash = input.tool === 'Bash' && isText(command);
  let more = 0;
  const cut = (text: string, most: number): string => {
    more += Math.max(0, text.length - most);
    return text.slice(0, most);
  };
  const full = bash ? command : JSON.stringify(input.input, null, 2);
  const shownInput = cut(full, MAX_INPUT);
  const fields = bash
    ? Object.entries(rest).map(([key, value]) => ({
        key: cut(key, MAX_SUMMARY),
        value: cut(shown(value), MAX_FIELD),
      }))
    : [];
  const shownDescription =
    bash && description !== undefined ? cut(shown(description), MAX_FIELD) : null;
  const allow = more === 0;
  return {
    ...base,
    kind: 'permission',
    tool: input.tool,
    summary: summaryOf(input.input),
    input: shownInput,
    more,
    description: shownDescription,
    fields,
    unsandboxed: bash && rest['dangerouslyDisableSandbox'] === true,
    allow,
    always: allow ? alwaysOf(input.suggestions) : [],
  };
}

const decided = (decision: HookDecision): HookReply => ({
  hookSpecificOutput: { hookEventName: 'PermissionRequest', decision },
});

/** The answers an AskUserQuestion takes: labels joined by ", ", keyed by the question's text. */
export function questionDecision(
  input: Json,
  questions: readonly PromptQuestion[],
  answers: readonly QuestionAnswer[],
): HookDecision | null {
  if (answers.length !== questions.length) return null;
  const byQuestion: Record<string, string> = {};
  const annotations: Record<string, { notes: string }> = {};
  for (const [i, q] of questions.entries()) {
    const answer = answers[i]!;
    const known = new Set(q.options.map((o) => o.label));
    if (!answer.labels.every((label) => known.has(label))) return null;
    const other = answer.other?.trim() ?? '';
    const picks = [...answer.labels, ...(other === '' ? [] : [other])];
    if (picks.length === 0 || (!q.multiSelect && picks.length !== 1)) return null;
    byQuestion[q.question] = picks.join(', ');
    const note = answer.note?.trim() ?? '';
    if (note !== '') annotations[q.question] = { notes: note };
  }
  const updatedInput: Json = { ...input, answers: byQuestion };
  if (Object.keys(annotations).length > 0) updatedInput['annotations'] = annotations;
  return { behavior: 'allow', updatedInput };
}

/** The held requests of a server; `newId` makes each request's id (16 lower-case hex digits). */
export function createPrompts(deps: PromptsDeps, newId: () => string): Prompts {
  const held = new Map<string, Held>();

  const oldest = (session: string): Held | null => {
    for (const one of held.values()) if (one.input.session === session) return one;
    return null;
  };

  function take(id: string, reason: ReleaseReason): Held | null {
    const one = held.get(id);
    if (one === undefined) return null;
    const before = oldest(one.input.session);
    held.delete(id);
    one.cancelExpiry();
    deps.log(`prompt ${id}: closed (${reason})`);
    if (before === one) deps.changed(one.input.session);
    return one;
  }

  function release(id: string, reason: ReleaseReason): void {
    take(id, reason)?.reply(NO_DECISION);
  }

  return {
    receive(input, reply) {
      for (const one of [...held.values()]) {
        if (one.input.session === input.session && one.input.agent === input.agent) {
          release(one.id, 'newer');
        }
      }
      const id = newId();
      const payload = input.tool === 'ExitPlanMode' ? null : payloadOf(id, input);
      if (payload === null) {
        reply(NO_DECISION);
        return null;
      }
      const nowNs = deps.clock.monotonicNs();
      const one: Held = {
        id,
        input,
        payload,
        reply,
        openedNs: nowNs,
        waitingNs: null,
        cancelExpiry: () => {},
      };
      held.set(id, one);
      one.cancelExpiry = deps.clock.after(EXPIRE_MS, () => {
        release(id, 'expired');
      });
      deps.log(`prompt ${id}: held`);
      if (oldest(input.session) === one) deps.changed(input.session);
      return id;
    },
    cancel(id) {
      take(id, 'cancelled');
    },
    answer(session, id, decision) {
      const one = held.get(id);
      if (one === undefined || one.input.session !== session) {
        return { ok: false, error: ANSWER_REFUSALS.stale };
      }
      let reply: HookDecision;
      const { payload } = one;
      if (decision.kind === 'answers') {
        if (payload.kind !== 'question') return { ok: false, error: ANSWER_REFUSALS.notQuestion };
        const made = questionDecision(one.input.input, payload.questions, decision.answers);
        if (made === null) return { ok: false, error: ANSWER_REFUSALS.shape };
        reply = made;
      } else if (decision.kind === 'deny') {
        reply = { behavior: 'deny', message: DENY_MESSAGE, interrupt: true };
      } else if (decision.kind === 'terminal') {
        release(id, 'to-terminal');
        return { ok: true };
      } else if (payload.kind !== 'permission') {
        return { ok: false, error: ANSWER_REFUSALS.notPermission };
      } else if (!payload.allow) {
        return { ok: false, error: ANSWER_REFUSALS.cut };
      } else if (decision.kind === 'allow-always') {
        if (payload.always.length === 0) return { ok: false, error: ANSWER_REFUSALS.noRule };
        reply = { behavior: 'allow', updatedPermissions: one.input.suggestions };
      } else {
        reply = { behavior: 'allow' };
      }
      take(id, 'answered')?.reply(decided(reply));
      return { ok: true };
    },
    look(of) {
      const nowNs = deps.clock.monotonicNs();
      const cache = new Map<string, SessionLook>();
      for (const one of [...held.values()]) {
        const session = one.input.session;
        const seen = cache.get(session) ?? of(session);
        cache.set(session, seen);
        if (!seen.running) {
          release(one.id, 'terminal');
          continue;
        }
        if (one.input.agent !== null) continue;
        if (seen.status === 'waiting') {
          one.waitingNs = nowNs;
          continue;
        }
        const since = one.waitingNs ?? one.openedNs;
        const wait = one.waitingNs === null ? UNSEEN_MS : GRACE_MS;
        if (nowNs - since > BigInt(wait) * 1_000_000n) release(one.id, 'not-waiting');
      }
    },
    unwatched(session) {
      for (const one of [...held.values()]) {
        if (one.input.session === session) release(one.id, 'unwatched');
      }
    },
    current(session) {
      return oldest(session)?.payload ?? null;
    },
    sessions() {
      return [...new Set([...held.values()].map((one) => one.input.session))];
    },
    stop() {
      for (const id of [...held.keys()]) release(id, 'stopping');
    },
  };
}
