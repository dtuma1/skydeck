/** @import { ChatMessage } from '../src/claude/chat-types.ts' */
/** @import { Pane } from './pane.js' */

export const COMPOSER_TEXTS = {
  label: 'Message',
  placeholder:
    'Message Claude. Enter sends, Shift+Enter adds a line. It queues while Claude works.',
  elsewhere: 'This session runs outside the window. Type in its own terminal.',
  notRunning: 'This session is not running. Resume it first.',
  ended: 'This session has ended.',
  notReady: 'The terminal is not ready yet.',
  waiting: 'Claude waits for an answer. Answer it in the terminal.',
  none: 'There is no session to type to.',
  sending: 'Sending…',
  notSent: 'The message did not go',
};

/** How long a sent text shows as pending before it is dropped, in milliseconds. */
export const PENDING_MS = 60_000;

/** How much earlier than the send a transcript message may be stamped and still be that send. */
export const SENT_SLACK_MS = 2000;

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
 * @returns {ComposerMode}
 */
export function composerMode(pane) {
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
 * @typedef {object} Pending
 * @property {number} id
 * @property {string} text the prompt as sent
 * @property {number} at when it was sent, in epoch milliseconds
 */

/**
 * Whether the transcript message `message` is the send `sent`: a user message with the same text,
 * stamped at most 2 seconds before the send.
 * @param {Pending} sent
 * @param {ChatMessage} message
 * @returns {boolean}
 */
export function isSent(sent, message) {
  return (
    message.role === 'user' &&
    promptOf(message.text) === sent.text &&
    (message.ts === null || message.ts >= sent.at - SENT_SLACK_MS)
  );
}

/**
 * The sends that the chat does not show yet and that are not too old; a message answers the oldest
 * send it matches, once.
 * @param {readonly Pending[]} list
 * @param {readonly ChatMessage[]} messages
 * @param {number} now epoch milliseconds
 * @returns {Pending[]}
 */
export function stillPending(list, messages, now) {
  let left = list.filter((sent) => now - sent.at < PENDING_MS);
  for (const message of messages) {
    const hit = left.find((sent) => isSent(sent, message));
    if (hit !== undefined) {
      left = left.filter((sent) => sent !== hit);
    }
  }
  return left;
}
