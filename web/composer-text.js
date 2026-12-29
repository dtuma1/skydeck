/** @import { ChatMessage } from '../src/claude/chat-types.ts' */
/** @import { ModelAlias, PermissionMode } from '../src/claude/new-choices.ts' */
/** @import { Pane } from './pane.js' */
import { modelName } from './chat-text.js';
import { MODEL_WORDS } from './new-choices.js';

export const COMPOSER_TEXTS = {
  label: 'Message',
  placeholder: 'Message Claude…',
  hint: 'Enter sends, Shift+Enter adds a line. It queues while Claude works.',
  send: 'Send (Enter)',
  modeName: 'Permission mode',
  noMode: 'Mode',
  modelName: 'Model',
  modeNotSet: 'The mode was not set',
  modelNotSet: 'The model did not change',
  elsewhere: 'This session runs outside the window. Type in its own terminal.',
  notRunning: 'This session is not running. Resume it first.',
  ended: 'This session has ended.',
  notReady: 'The terminal is not ready yet.',
  waiting: 'Claude waits for an answer. Answer it in the terminal.',
  asking: 'Claude asks something. Answer it above, or in the terminal.',
  subagentAsks: 'A subagent asks something. Answer it above.',
  none: 'There is no session to type to.',
  sending: 'Sending…',
  attaching: 'attaching…',
  drop: 'Drop files to attach them',
  folder: 'A folder cannot be attached. Attach its files.',
  notSent: 'The message did not go',
  lost: 'The connection dropped during the send. Check the terminal before you send again.',
  lostControl: 'The connection dropped during the change. Check the terminal.',
};

/**
 * The words of a permission mode on the mode button, as agent-sesh-manager has them; auto and
 * dontAsk, which it lacks, in the same style.
 * @type {Readonly<Record<PermissionMode, string>>}
 */
export const MODE_LABELS = {
  manual: 'Ask',
  acceptEdits: 'Accept edits',
  plan: 'Plan',
  auto: 'Auto',
  dontAsk: 'Deny what would ask',
  bypassPermissions: 'Approve everything',
};

/**
 * The words of a permission mode in the mode menu.
 * @type {Readonly<Record<PermissionMode, string>>}
 */
export const MODE_ROWS = {
  manual: 'Ask for each tool',
  acceptEdits: 'Accept edits',
  plan: 'Plan',
  auto: 'Auto, with safety checks',
  dontAsk: 'Deny what would ask',
  bypassPermissions: 'Approve everything',
};

/** The aliases the model menu offers, in the new form's order. @type {readonly ModelAlias[]} */
export const MODEL_CHOICES = ['fable', 'opus', 'sonnet', 'haiku', 'opusplan'];

/**
 * The words of a picked alias on the model button, until Claude's next message names the model.
 * @type {Readonly<Record<ModelAlias, string>>}
 */
export const MODEL_LABELS = {
  fable: 'Fable',
  opus: 'Opus',
  sonnet: 'Sonnet',
  haiku: 'Haiku',
  opusplan: 'Opus plan',
};

/**
 * The placeholder of the box of the session titled `title`.
 * @param {string | null | undefined} title
 * @returns {string}
 */
export function placeholderFor(title) {
  const name = (title ?? '').trim();
  return name === '' ? COMPOSER_TEXTS.placeholder : `Message ${name}…`;
}

/**
 * @typedef {object} ModeChoice
 * @property {PermissionMode} mode
 * @property {string} label
 * @property {boolean} current
 */

/**
 * The mode button's words and the menu's rows of the terminal's `liveMode`: no rows while the
 * server read none.
 * @param {{ mode: PermissionMode | null, modes: PermissionMode[] } | undefined} live
 * @returns {{ value: string, choices: ModeChoice[] }}
 */
export function modeChoices(live) {
  if (live === undefined) {
    return { value: COMPOSER_TEXTS.noMode, choices: [] };
  }
  return {
    value: live.mode === null ? COMPOSER_TEXTS.noMode : MODE_LABELS[live.mode],
    choices: live.modes.map((mode) => ({
      mode,
      label: MODE_ROWS[mode],
      current: mode === live.mode,
    })),
  };
}

/**
 * @typedef {object} Picked
 * @property {ModelAlias} alias the model the menu sent
 * @property {{ epoch: number | null, version: number } | null} after the chat at the pick
 */

/**
 * @typedef {object} ModelChoice
 * @property {ModelAlias} alias
 * @property {string} label
 * @property {boolean} current
 */

/**
 * @typedef {object} LaunchModel
 * @property {ModelAlias | null} model the `--model` alias of the session's recorded launch
 * @property {number | null} openedMs when the window opened the session's terminal
 */

/**
 * The time of a terminal's `openedNs` in epoch milliseconds; null when it cannot be read.
 * @param {string} ns
 * @returns {number | null}
 */
export function openedMsOf(ns) {
  return /^[0-9]+$/.test(ns) ? Number(BigInt(ns) / 1_000_000n) : null;
}

/** The models opusplan runs: Opus to plan, Sonnet to work. */
const OPUSPLAN_FAMILIES = ['opus', 'sonnet'];

/**
 * The model button's words and the menu's rows. A pick the menu sent shows until a message of
 * Claude after the pick names its model. Else the launch's `--model` shows while Claude's last
 * message is older than the terminal (a restart with a model). Else Claude's last message names
 * it; a launch with opusplan then checks opusplan while that message is Opus or Sonnet.
 * @param {{ model: string, v: number, epoch: number | null, ts: number | null } | null} last Claude's
 *   last message with a model in the main chat
 * @param {Picked | null} picked
 * @param {LaunchModel | null} [launch]
 * @returns {{ value: string, choices: ModelChoice[], picked: Picked | null }}
 */
export function modelChoices(last, picked, launch = null) {
  const replaced =
    picked !== null &&
    last !== null &&
    (picked.after === null || picked.after.epoch !== last.epoch || last.v > picked.after.version);
  const still = replaced ? null : picked;
  const opened = launch?.openedMs ?? null;
  const older = last === null || (opened !== null && last.ts !== null && last.ts < opened);
  const launched = launch?.model != null && older ? launch.model : null;
  const alias = still?.alias ?? launched;
  const shown = last === null ? null : modelName(last.model);
  const family = shown?.split(' ')[0]?.toLowerCase() ?? null;
  const planned =
    launch?.model === 'opusplan' && family !== null && OPUSPLAN_FAMILIES.includes(family);
  const current = alias ?? (planned ? 'opusplan' : family);
  return {
    value: alias !== null ? MODEL_LABELS[alias] : (shown ?? COMPOSER_TEXTS.modelName),
    choices: MODEL_CHOICES.map((one) => ({
      alias: one,
      label: MODEL_WORDS[one] ?? one,
      current: current === one,
    })),
    picked: still,
  };
}

/**
 * The line over the box after a mode or model act: none for one that went; for a model typed into
 * the terminal but not sent, the server's words; for an act the lost connection cut, that the
 * terminal must be looked at; else `prefix` with the server's words.
 * @param {string} prefix
 * @param {Pick<import('../src/window/protocol.ts').ResultMessage, 'ok' | 'error' | 'typed'>} result
 * @param {string} lost the error of an act the lost connection ended
 * @returns {string | null}
 */
export function controlNote(prefix, result, lost) {
  if (result.ok) {
    return null;
  }
  if (result.error === lost) {
    return COMPOSER_TEXTS.lostControl;
  }
  return sendNote(result, lost)?.replace(`${COMPOSER_TEXTS.notSent}:`, `${prefix}:`) ?? null;
}

/**
 * How long a sent text that the session never showed busy for stays pending while it is idle (a
 * command Claude Code runs without a turn), in milliseconds.
 */
export const IDLE_GRACE_MS = 10_000;

/**
 * @typedef {object} ComposerMode
 * @property {boolean} enabled
 * @property {string} placeholder the text of the empty box
 * @property {string | null} reason the line that says why the box is off; null while it is on
 * @property {string | null} term the terminal a send goes to; null while the box is off
 */

/**
 * What the composer of the pane does now: sends to the pane's terminal, or is off with the reason.
 * The server decides again at every send.
 * @param {Pane} pane
 * @param {'main' | 'subagent' | null} [asker] who asks in the answer panel; null: it shows nothing
 * @returns {ComposerMode}
 */
export function composerMode(pane, asker = null) {
  /** @param {string} reason @returns {ComposerMode} */
  const off = (reason) => ({ enabled: false, placeholder: reason, reason, term: null });
  switch (pane.kind) {
    case 'elsewhere':
      return off(COMPOSER_TEXTS.elsewhere);
    case 'resume':
      return off(COMPOSER_TEXTS.notRunning);
    case 'terminal': {
      if (pane.ended) {
        return off(COMPOSER_TEXTS.ended);
      }
      if (pane.term.state !== 'running') {
        return off(COMPOSER_TEXTS.notReady);
      }
      if (asker !== null) {
        const placeholder = asker === 'main' ? COMPOSER_TEXTS.asking : COMPOSER_TEXTS.subagentAsks;
        return { enabled: false, placeholder, reason: null, term: null };
      }
      if (pane.row?.attention?.reason === 'asks') {
        return off(COMPOSER_TEXTS.waiting);
      }
      return {
        enabled: true,
        placeholder: COMPOSER_TEXTS.placeholder,
        reason: null,
        term: pane.term.id,
      };
    }
    default:
      return off(COMPOSER_TEXTS.none);
  }
}

/**
 * Whether a keydown in the box is the send key: Enter alone, outside an IME composition.
 * @param {Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey' | 'isComposing' | 'keyCode'>} event
 * @returns {boolean}
 */
export function isSendKey(event) {
  return (
    event.key === 'Enter' &&
    !event.shiftKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.metaKey &&
    !event.isComposing &&
    event.keyCode !== 229
  );
}

/**
 * The text as the server will read it: line ends are LF, controls but LF and tab are dropped and the ends are trimmed. Empty means
 * nothing to send.
 * @param {string} text
 * @returns {string}
 */
export function promptOf(text) {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
    .trim();
}

/**
 * The prompt with the attached files after its text, each as Claude Code's `@<path>` on a line.
 * @param {string} text
 * @param {readonly string[]} paths
 * @returns {string}
 */
export function withFiles(text, paths) {
  const refs = paths.map((path) => (/\s/.test(path) ? `@"${path}"` : `@${path}`));
  return [text, ...refs].filter((line) => line !== '').join('\n');
}

const ATTACHED = /^@"?\/[^"\n]*\/attachments\/[0-9a-f]{16}\/([A-Za-z0-9._-]+)"?$/;

/**
 * A sent prompt as the chat shows it: its text, and the names of the files `withFiles` added.
 * @param {string} prompt
 * @returns {{ text: string, files: string[] }}
 */
export function splitFiles(prompt) {
  const lines = prompt.split('\n');
  /** @type {string[]} */
  const files = [];
  for (;;) {
    const name = ATTACHED.exec(lines.at(-1)?.trim() ?? '')?.[1];
    if (name === undefined) {
      return { text: lines.join('\n'), files };
    }
    files.unshift(name);
    lines.pop();
  }
}

/**
 * @param {number} bytes
 * @returns {string}
 */
export function fileSize(bytes) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const kb = bytes / 1024;
  return kb < 1024 ? `${Math.round(kb)} KB` : `${(kb / 1024).toFixed(1)} MB`;
}

/**
 * The drafts of the composers, by session, in memory only: what the user types is never written to
 * a file or to the browser's storage.
 * @returns {{ get(session: string): string, set(session: string, text: string): void }}
 */
export function createDrafts() {
  /** @type {Map<string, string>} */
  const held = new Map();
  return {
    get: (session) => held.get(session) ?? '',
    set(session, text) {
      if (text === '') {
        held.delete(session);
      } else {
        held.set(session, text);
      }
    },
  };
}

/**
 * The line over the box after a send: none for one that went; for one typed into the terminal
 * but not sent (`typed`), the server's words; for a send the lost connection cut, that the terminal
 * must be looked at; else that it did not go, with the server's words.
 * @param {Pick<import('../src/window/protocol.ts').ResultMessage, 'ok' | 'error' | 'typed'>} result
 * @param {string} lost the error of an act the lost connection ended
 * @returns {string | null}
 */
export function sendNote(result, lost) {
  if (result.ok) {
    return null;
  }
  if (result.typed === true && result.error !== null) {
    return `${result.error.charAt(0).toUpperCase()}${result.error.slice(1)}.`;
  }
  if (result.error === lost) {
    return COMPOSER_TEXTS.lost;
  }
  return `${COMPOSER_TEXTS.notSent}: ${result.error ?? 'try again'}.`;
}

/**
 * @typedef {object} Pending
 * @property {number} id
 * @property {string} text the prompt as sent
 * @property {number} at when it was sent, in epoch milliseconds of the page's clock
 * @property {{ epoch: number | null, version: number } | null} after the chat at the send: only a
 *   message of a later version answers it; null when the chat was not loaded
 * @property {boolean} busy whether the session showed busy since the send
 */

/** @param {string} text */
const squeezed = (text) => text.replace(/\s+/g, '');

/**
 * Whether the transcript message `message` of a chat of `epoch` is the send `sent`: one that came
 * after the send (by the chat's version, not by a clock) and is the send as Claude Code writes it
 * down: a slash command as its command line, a `!` command as a user row `! <command>`, any other
 * text as a user message with that text.
 * @param {Pending} sent
 * @param {ChatMessage} message
 * @param {number | null} epoch the epoch of the chat that holds `message`
 * @returns {boolean}
 */
export function isSent(sent, message, epoch) {
  const later = sent.after === null || sent.after.epoch !== epoch || message.v > sent.after.version;
  if (!later) {
    return false;
  }
  if (sent.text.startsWith('/')) {
    return (
      message.role === 'system' &&
      message.kind === 'command' &&
      squeezed(message.text) === squeezed(sent.text)
    );
  }
  if (message.role !== 'user') {
    return false;
  }
  if (sent.text.startsWith('!')) {
    return squeezed(message.text) === squeezed(sent.text);
  }
  return promptOf(message.text) === sent.text;
}

/**
 * The sends that the chat does not show yet: a message answers the oldest send it matches, once.
 * One left stays while the session is busy; once it showed busy and is idle again, or it stayed
 * idle for `IDLE_GRACE_MS`, it is dropped (the transcript did not record it as sent).
 * @param {readonly Pending[]} list
 * @param {{ epoch: number | null, messages: readonly ChatMessage[] } | null} chat null: not loaded
 * @param {boolean} busy whether the session is busy now
 * @param {number} now epoch milliseconds
 * @returns {Pending[]}
 */
export function stillPending(list, chat, busy, now) {
  let left = [...list];
  for (const message of chat?.messages ?? []) {
    const hit = left.find((sent) => isSent(sent, message, chat?.epoch ?? null));
    if (hit !== undefined) {
      left = left.filter((sent) => sent !== hit);
    }
  }
  if (busy) {
    return left.map((sent) => (sent.busy ? sent : { ...sent, busy: true }));
  }
  return left.filter((sent) => !sent.busy && now - sent.at < IDLE_GRACE_MS);
}
