/** @import { ChatImage, ChatMessage, SystemMessage, ToolMessage } from '../src/claude/chat-types.ts' */
/** @import { RowPayload } from '../src/window/protocol.ts' */
/** @import { Pane } from './pane.js' */

export const CHAT_TEXTS = {
  chat: 'Chat',
  terminal: 'Terminal',
  toChat: 'show this session as a chat, read from its transcript',
  toTerminal: "show this session's terminal",
  loading: 'Loading the chat…',
  empty: 'No messages yet.',
  hiddenAll: 'Tool calls are hidden. Show them with the button above.',
  toolsOn: 'Tool calls shown',
  toolsOff: 'Tool calls hidden',
  toolsTipOn: 'hide the tool calls and the thinking',
  toolsTipOff: 'show the tool calls and the thinking',
  jump: 'Jump to the end',
  fresh: 'New messages',
  working: 'working',
  copy: 'Copy',
  copied: 'Copied',
  copyFailed: 'Copy failed',
  input: 'Input',
  result: 'Result',
  noOutput: '(no output)',
  threadLimit: 'at most 7 threads open: close one first',
  threadOpen: 'show the messages of this subagent',
  threadClose: 'hide the messages of this subagent',
  threadEmpty: 'No messages of this subagent yet.',
  threadLoading: 'Loading the thread…',
};

export const GROUP_GAP_MS = 5 * 60 * 1000;
export const IN_GROUP_GAP = 4;
export const BETWEEN_GROUPS_GAP = 20;
export const NEAR_END_PX = 40;
export const MAX_THREADS = 7;
export const FIRST_ROWS = 300;
export const MORE_ROWS = 300;
export const MAX_CHOSEN = 200;
const GROUP_SEARCH = 30;
export const CHOSEN_KEY = 'skydeck-chat-chosen';
export const TOOLS_KEY = 'skydeck-chat-tools';

export const ASKS_USER = new Set(['AskUserQuestion', 'ExitPlanMode']);

/**
 * @typedef {{ kind: 'header', id: string, gap: number, start: true, model: string | null, ts: number | null }
 *   | { kind: 'message', id: string, gap: number, start: boolean, message: ChatMessage }
 *   | { kind: 'thread', id: string, gap: number, start: false, call: ToolMessage, agent: string }
 *   | { kind: 'working', id: string, gap: number, start: false, tool: ToolMessage | null }} ChatItem
 */

/**
 * Whether a message shows: all of them with tool calls shown; else no tool call and no thinking,
 * but a question that waits for you.
 * @param {ChatMessage} message
 * @param {boolean} showTools
 * @returns {boolean}
 */
export function shows(message, showTools) {
  if (showTools) {
    return true;
  }
  if (message.role === 'thinking') {
    return false;
  }
  return !(message.role === 'tool' && !(ASKS_USER.has(message.name) && message.result === null));
}

/**
 * The rows of a chat: groups of one author with less than 5 minutes between two messages, a Claude
 * group with a header, a system line in the group before it, a thread card after the call that
 * started it. A hidden message still counts for the group; a Claude group's header comes before
 * its first row that shows.
 * @param {readonly ChatMessage[]} messages
 * @param {{ showTools?: boolean, threads?: boolean, working?: ToolMessage | boolean }} [options]
 * @returns {ChatItem[]}
 */
export function groupChat(messages, options = {}) {
  const showTools = options.showTools ?? true;
  const threads = options.threads ?? true;
  /** @type {ChatItem[]} */
  const items = [];
  /** @type {'user' | 'claude' | null} */
  let author = null;
  let lastTs = /** @type {number | null} */ (null);
  let headerAt = -1;
  let header = /** @type {string | null} */ (null);
  let open = false;
  let afterSystem = false;
  const placed = new Set();
  /** @param {boolean} starts */
  const gapFor = (starts) => (items.length === 0 ? 0 : starts ? BETWEEN_GROUPS_GAP : IN_GROUP_GAP);
  /**
   * @param {() => ChatItem} make
   * @param {number | null} ts
   */
  const push = (make, ts) => {
    if (header !== null) {
      headerAt = items.length;
      items.push({
        kind: 'header',
        id: header,
        gap: gapFor(true),
        start: true,
        model: null,
        ts,
      });
      header = null;
      open = true;
    }
    const gap = gapFor(!open);
    const item = make();
    item.gap = gap;
    if (item.kind === 'message') {
      item.start = !open;
    }
    items.push(item);
    open = true;
  };
  for (const message of messages) {
    const apart = message.ts !== null && lastTs !== null && message.ts - lastTs >= GROUP_GAP_MS;
    if (message.ts !== null) {
      lastTs = message.ts;
    }
    if (message.role === 'system') {
      if (apart || (author === null && !afterSystem)) {
        author = null;
        header = null;
        open = false;
      }
      afterSystem = true;
      push(() => ({ kind: 'message', id: message.id, gap: 0, start: false, message }), message.ts);
      continue;
    }
    afterSystem = false;
    const who = message.role === 'user' ? 'user' : 'claude';
    if (who !== author || apart) {
      open = false;
      header = who === 'claude' ? `header:${message.id}` : null;
    }
    author = who;
    if (shows(message, showTools)) {
      push(() => ({ kind: 'message', id: message.id, gap: 0, start: false, message }), message.ts);
    }
    const first = items[headerAt];
    if (
      message.role === 'agent' &&
      message.model &&
      first?.kind === 'header' &&
      first.model === null
    ) {
      first.model = message.model;
    }
    if (threads && message.role === 'tool' && message.agentId && !placed.has(message.agentId)) {
      placed.add(message.agentId);
      const agent = message.agentId;
      push(
        () => ({
          kind: 'thread',
          id: `thread:${agent}`,
          gap: 0,
          start: false,
          call: message,
          agent,
        }),
        message.ts,
      );
    }
  }
  if (options.working !== undefined && options.working !== false) {
    items.push({
      kind: 'working',
      id: 'working',
      gap: items.length > 0 ? IN_GROUP_GAP : 0,
      start: false,
      tool: options.working === true ? null : options.working,
    });
  }
  return items;
}

/**
 * The last `limit` rows of `items`, from the start of the group they cut when that start is near
 * (a group with no end in sight is cut where it falls); and how many messages come before them.
 * @param {readonly ChatItem[]} items
 * @param {number} limit
 * @returns {{ items: ChatItem[], earlier: number }}
 */
export function lastRows(items, limit) {
  const wanted = Math.max(0, items.length - limit);
  let cut = wanted;
  while (cut > 0 && !items[cut]?.start && wanted - cut < GROUP_SEARCH) {
    cut--;
  }
  if (cut > 0 && !items[cut]?.start) {
    cut = wanted;
  }
  const earlier = items
    .slice(0, cut)
    .filter((item) => item.kind === 'message' || item.kind === 'thread').length;
  return { items: items.slice(cut), earlier };
}

/**
 * The tool call that runs now while tool calls are hidden: the last message, a tool with no result.
 * @param {readonly ChatMessage[]} messages
 * @returns {ToolMessage | null}
 */
export function runningTool(messages) {
  const last = messages.at(-1);
  return last?.role === 'tool' && last.result === null ? last : null;
}

/**
 * The name of a tool, an MCP tool as `server · tool`.
 * @param {string} name
 * @returns {string}
 */
export function toolName(name) {
  if (!name.startsWith('mcp__')) {
    return name;
  }
  return name
    .split('__')
    .slice(1)
    .join(' · ')
    .replace(/^plugin_/, '');
}

/**
 * @param {string} text
 * @returns {string}
 */
export function firstLine(text) {
  return text.split('\n')[0] ?? '';
}

/**
 * The note of a cut text.
 * @param {number} more
 * @returns {string}
 */
export function moreText(more) {
  return `${more} more characters are not shown.`;
}

/**
 * The state of a tool call as its line says it; null for a call that returned without an error.
 * @param {ToolMessage} call
 * @param {boolean} running whether the session is busy: a call with no result then still runs
 * @returns {{ text: string, kind: 'running' | 'none' | 'failed' } | null}
 */
export function toolState(call, running) {
  if (call.result === null) {
    return running ? { text: 'running…', kind: 'running' } : { text: 'no result', kind: 'none' };
  }
  return call.isError === true ? { text: 'failed', kind: 'failed' } : null;
}

/**
 * The state of a subagent's card, from the call that started it.
 * @param {ToolMessage} call
 * @param {boolean} running
 * @returns {{ text: string, kind: 'running' | 'done' | 'stopped' }}
 */
export function threadState(call, running) {
  if (call.result === null) {
    return running ? { text: 'running', kind: 'running' } : { text: 'stopped', kind: 'stopped' };
  }
  return call.isError === true
    ? { text: 'stopped', kind: 'stopped' }
    : { text: 'done', kind: 'done' };
}

/**
 * @param {ToolMessage} call
 * @param {boolean} running
 * @returns {string}
 */
export function toolLabel(call, running) {
  const state = toolState(call, running);
  return `Tool ${toolName(call.name)}: ${call.summary}, ${state?.text ?? 'done'}`;
}

/**
 * The text of a compaction line.
 * @param {SystemMessage} message
 * @returns {string}
 */
export function compactText(message) {
  const compact = message.compact;
  if (compact === undefined) {
    return 'Compacted';
  }
  const thousands = (/** @type {number} */ n) => `${Math.round(n / 1000)}k`;
  const sizes =
    compact.postTokens === undefined
      ? ''
      : `, ${thousands(compact.preTokens)} to ${thousands(compact.postTokens)}`;
  return `Compacted${sizes}${compact.trigger === 'auto' ? ' (context full)' : ''}`;
}

/**
 * Whether a system line opens to more text.
 * @param {SystemMessage} message
 * @returns {boolean}
 */
export function systemOpens(message) {
  if (message.kind === 'output') {
    return true;
  }
  const detailed = message.detail !== undefined && message.detail !== '';
  return (
    (message.kind === 'notice' || message.kind === 'error' || message.kind === 'compact') &&
    detailed
  );
}

/**
 * The name and the arguments of a slash command line.
 * @param {string} text
 * @returns {{ name: string, args: string }}
 */
export function commandParts(text) {
  const name = /^\S*/.exec(text)?.[0] ?? '';
  return { name, args: text.slice(name.length).trim() };
}

/**
 * The time of a message as `HH:mm` in local time; null without one.
 * @param {number | null} ts
 * @returns {string | null}
 */
export function messageTime(ts) {
  if (ts === null) {
    return null;
  }
  const date = new Date(ts);
  const two = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return `${two(date.getHours())}:${two(date.getMinutes())}`;
}

const MODEL_ID = /^([a-z]+)((?:-\d{1,2})*)(?:-\d{8})?(?:-v\d+(?::\d+)?)?$/;

/**
 * A model id as the header says it: the family with a capital letter, then the version with dots.
 * @param {string | null | undefined} model
 * @returns {string}
 */
export function modelName(model) {
  const short = (model ?? '').replace(/^.*anthropic\./, '').replace(/^claude-/, '');
  const match = MODEL_ID.exec(short);
  const family = match?.[1];
  if (match === null || family === undefined) {
    return short;
  }
  const version = (match[2] ?? '').split('-').filter(Boolean).join('.');
  const name = family.charAt(0).toUpperCase() + family.slice(1);
  return version === '' ? name : `${name} ${version}`;
}

/**
 * The line that stands for an image of a message of yours: the server sends its type and size only.
 * @param {ChatImage} image
 * @param {number} n 1-based
 * @param {number} total
 * @returns {string}
 */
export function imageLabel(image, n, total) {
  const of = total > 1 ? `image ${n} of ${total}` : 'image';
  if (image.mime === null || image.size === null) {
    return of;
  }
  const kind = image.mime.replace('image/', '');
  const size = image.size >= 1024 ? `${Math.round(image.size / 1024)} KB` : `${image.size} B`;
  return `${of}: ${kind}, ${size}`;
}

/**
 * Whether the scroll position counts as the end of the chat.
 * @param {{ scrollTop: number, clientHeight: number, scrollHeight: number }} box
 * @returns {boolean}
 */
export function atEnd(box) {
  return box.scrollHeight - box.scrollTop - box.clientHeight <= NEAR_END_PX;
}

/**
 * The session whose chat the pane can show: the pane's row, unless the row is no session yet or
 * its transcript is gone. Null for any other pane.
 * @param {Pane} pane
 * @returns {string | null}
 */
export function chatSessionOf(pane) {
  if (pane.kind !== 'terminal' && pane.kind !== 'elsewhere' && pane.kind !== 'resume') {
    return null;
  }
  const row = pane.row;
  if (row === null || row.starting || row.marks.includes('expired')) {
    return null;
  }
  return row.id;
}

/**
 * The header's control for the view shown now: its words name the view it switches to.
 * @param {'terminal' | 'chat'} view
 * @returns {{ text: string, tip: string }}
 */
export function chatControl(view) {
  return view === 'chat'
    ? { text: CHAT_TEXTS.terminal, tip: CHAT_TEXTS.toTerminal }
    : { text: CHAT_TEXTS.chat, tip: CHAT_TEXTS.toChat };
}

/**
 * The sessions stored as shown in chat, from the text kept in localStorage; damage gives none.
 * @param {string | null} text
 * @returns {string[]}
 */
export function parseChosen(text) {
  if (text === null) {
    return [];
  }
  try {
    const value = JSON.parse(text);
    if (!Array.isArray(value)) {
      return [];
    }
    return value
      .filter((id) => typeof id === 'string' && id.length > 0 && id.length <= 64)
      .slice(-MAX_CHOSEN);
  } catch {
    return [];
  }
}

/**
 * The sessions shown in chat after the choice of `id` is turned over; the newest choices stay.
 * @param {readonly string[]} chosen
 * @param {string} id
 * @returns {string[]}
 */
export function toggleChosen(chosen, id) {
  if (chosen.includes(id)) {
    return chosen.filter((one) => one !== id);
  }
  return [...chosen, id].slice(-MAX_CHOSEN);
}

/**
 * Whether tool calls show, from the stored text: shown unless it says `0`.
 * @param {string | null} text
 * @returns {boolean}
 */
export function parseTools(text) {
  return text !== '0';
}

/**
 * The chats the page watches for `session` and the subagent threads open in it.
 * @param {string | null} session
 * @param {Iterable<string>} threads
 * @returns {{ session: string, agent: string | null }[]}
 */
export function watchList(session, threads) {
  if (session === null) {
    return [];
  }
  return [
    { session, agent: null },
    ...[...threads].slice(0, MAX_THREADS).map((agent) => ({ session, agent })),
  ];
}

/**
 * Whether the session's list row says it works now.
 * @param {Pick<RowPayload, 'state'> | null} row
 * @returns {boolean}
 */
export function isBusy(row) {
  return row?.state === 'working';
}
