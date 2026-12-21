/** @import { ChatMessage } from '../src/claude/chat-types.ts' */
/** @import { ChatFeedMessage } from '../src/window/protocol.ts' */

/**
 * @typedef {object} ChatState
 * @property {number | null} epoch the epoch of the messages held; null before any frame
 * @property {number} version the latest version the server said
 * @property {ChatMessage[]} messages in the transcript's order
 */

/** @type {ChatState} */
export const EMPTY_CHAT = Object.freeze({ epoch: null, version: 0, messages: [] });

/**
 * The key of a chat in the page's maps.
 * @param {string} session
 * @param {string | null} agent
 * @returns {string}
 */
export function chatKey(session, agent) {
  return `${session}\u0000${agent ?? ''}`;
}

/**
 * The chat after a frame: a reset or another epoch drops what was held; then each message replaces
 * the one with its id, or follows the last. Never changes `chat`.
 * @param {ChatState} chat
 * @param {Pick<ChatFeedMessage, 'epoch' | 'version' | 'reset' | 'messages'>} frame
 * @returns {ChatState}
 */
export function applyChat(chat, frame) {
  const fresh = frame.reset || frame.epoch !== chat.epoch;
  const messages = fresh ? [] : chat.messages.slice();
  const at = new Map(messages.map((message, index) => [message.id, index]));
  for (const message of frame.messages) {
    const index = at.get(message.id);
    if (index === undefined) {
      at.set(message.id, messages.length);
      messages.push(message);
    } else {
      messages[index] = message;
    }
  }
  return { epoch: frame.epoch, version: frame.version, messages };
}
