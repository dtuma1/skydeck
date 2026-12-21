import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { ChatMessage } from '../../src/claude/chat-types.ts';
import { applyChat, chatKey, EMPTY_CHAT } from '../../web/chat-feed.js';

const user = (id: string, v: number, text = id): ChatMessage => ({
  id,
  v,
  ts: null,
  role: 'user',
  text,
});
const tool = (id: string, v: number, result: string | null): ChatMessage => ({
  id,
  v,
  ts: null,
  role: 'tool',
  name: 'Bash',
  summary: 'ls',
  input: '{}',
  inputMore: 0,
  result,
});
const ids = (messages: readonly ChatMessage[]): string[] => messages.map((m) => m.id);

describe('the chat merge', () => {
  test('a first page takes the messages, the epoch and the version', () => {
    const chat = applyChat(EMPTY_CHAT, {
      epoch: 3,
      version: 2,
      reset: true,
      messages: [user('a', 1), user('b', 2)],
    });
    assert.equal(chat.epoch, 3);
    assert.equal(chat.version, 2);
    assert.deepEqual(ids(chat.messages), ['a', 'b']);
  });

  test('a delta replaces the message with its id in place and appends a new id at the end', () => {
    const first = applyChat(EMPTY_CHAT, {
      epoch: 1,
      version: 2,
      reset: true,
      messages: [tool('t', 1, null), user('b', 2)],
    });
    const next = applyChat(first, {
      epoch: 1,
      version: 4,
      reset: false,
      messages: [tool('t', 3, 'done'), user('c', 4)],
    });
    assert.deepEqual(ids(next.messages), ['t', 'b', 'c']);
    assert.equal((next.messages[0] as { result: string }).result, 'done');
    assert.equal(next.version, 4);
  });

  test('a reset drops what the page holds, also in the same epoch', () => {
    const first = applyChat(EMPTY_CHAT, {
      epoch: 1,
      version: 2,
      reset: true,
      messages: [user('a', 1), user('b', 2)],
    });
    const next = applyChat(first, {
      epoch: 1,
      version: 5,
      reset: true,
      messages: [user('z', 5)],
    });
    assert.deepEqual(ids(next.messages), ['z']);
  });

  test('a new epoch drops what the page holds even without reset', () => {
    const first = applyChat(EMPTY_CHAT, {
      epoch: 1,
      version: 2,
      reset: true,
      messages: [user('a', 1), user('b', 2)],
    });
    const next = applyChat(first, {
      epoch: 2,
      version: 1,
      reset: false,
      messages: [user('x', 1)],
    });
    assert.deepEqual(ids(next.messages), ['x']);
    assert.equal(next.epoch, 2);
  });

  test('frames after a reset frame with the same version append', () => {
    const first = applyChat(EMPTY_CHAT, {
      epoch: 1,
      version: 4,
      reset: true,
      messages: [user('a', 1), user('b', 2)],
    });
    const second = applyChat(first, {
      epoch: 1,
      version: 4,
      reset: false,
      messages: [user('c', 3), user('d', 4)],
    });
    assert.deepEqual(ids(second.messages), ['a', 'b', 'c', 'd']);
  });

  test('a repeated id inside one frame keeps one message, the last', () => {
    const chat = applyChat(EMPTY_CHAT, {
      epoch: 1,
      version: 2,
      reset: true,
      messages: [user('a', 1, 'one'), user('a', 2, 'two')],
    });
    assert.deepEqual(ids(chat.messages), ['a']);
    assert.equal((chat.messages[0] as { text: string }).text, 'two');
  });

  test('the state it was given is never changed', () => {
    const first = applyChat(EMPTY_CHAT, {
      epoch: 1,
      version: 1,
      reset: true,
      messages: [user('a', 1)],
    });
    applyChat(first, { epoch: 1, version: 2, reset: false, messages: [user('b', 2)] });
    assert.deepEqual(ids(first.messages), ['a']);
    assert.deepEqual(EMPTY_CHAT.messages, []);
  });

  test('the key tells the main chat from a subagent and one session from another', () => {
    assert.notEqual(chatKey('s1', null), chatKey('s1', 'agent01'));
    assert.notEqual(chatKey('s1', null), chatKey('s2', null));
    assert.notEqual(chatKey('a', 'bc'), chatKey('ab', 'c'));
  });
});
