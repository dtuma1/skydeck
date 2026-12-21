import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { ChatMessage } from '../../src/claude/chat-types.ts';
import type { RowPayload, TerminalPayload } from '../../src/window/protocol.ts';
import {
  COMPOSER_TEXTS,
  composerMode,
  createDrafts,
  isSendKey,
  PENDING_MS,
  promptOf,
  SENT_SLACK_MS,
  stillPending,
} from '../../web/composer-text.js';
import type { Pane } from '../../web/pane.js';

const row = (more: Partial<RowPayload> = {}): RowPayload =>
  ({ state: 'running', ...more }) as RowPayload;
const term = (state: string): TerminalPayload => ({ id: '0123456789ab', state }) as TerminalPayload;
const user = (text: string, ts: number | null): ChatMessage => ({
  id: text,
  v: 1,
  ts,
  role: 'user',
  text,
});

describe('composerMode', () => {
  test('a running terminal of the window takes a prompt', () => {
    const pane: Pane = { kind: 'terminal', row: row(), term: term('running'), ended: false };
    assert.deepEqual(composerMode(pane), {
      enabled: true,
      placeholder: COMPOSER_TEXTS.placeholder,
      reason: null,
      term: '0123456789ab',
    });
    assert.match(COMPOSER_TEXTS.placeholder, /queues while Claude works/);
  });
  test('an idle session (row state waiting, no dialog) takes it', () => {
    const pane: Pane = {
      kind: 'terminal',
      row: row({ state: 'waiting' }),
      term: term('running'),
      ended: false,
    };
    assert.equal(composerMode(pane).enabled, true);
  });
  test('a busy session takes it too', () => {
    const pane: Pane = {
      kind: 'terminal',
      row: row({ state: 'working' }),
      term: term('running'),
      ended: false,
    };
    assert.equal(composerMode(pane).enabled, true);
  });
  test('off with a reason: elsewhere, not running, ended, starting, waiting, no session', () => {
    const cases: [Pane, string][] = [
      [{ kind: 'elsewhere', row: row() }, COMPOSER_TEXTS.elsewhere],
      [{ kind: 'resume', row: row() }, COMPOSER_TEXTS.notRunning],
      [{ kind: 'terminal', row: row(), term: term('ended'), ended: true }, COMPOSER_TEXTS.ended],
      [
        { kind: 'terminal', row: row(), term: term('starting'), ended: false },
        COMPOSER_TEXTS.notReady,
      ],
      [
        {
          kind: 'terminal',
          row: row({
            state: 'waiting',
            attention: { reason: 'asks', detail: null, sinceNs: null },
          }),
          term: term('running'),
          ended: false,
        },
        COMPOSER_TEXTS.waiting,
      ],
      [{ kind: 'none' }, COMPOSER_TEXTS.none],
    ];
    for (const [pane, reason] of cases) {
      assert.deepEqual(composerMode(pane), {
        enabled: false,
        placeholder: reason,
        reason,
        term: null,
      });
    }
  });
});

describe('isSendKey', () => {
  const key = (more: Record<string, unknown> = {}) => ({
    key: 'Enter',
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    isComposing: false,
    keyCode: 13,
    ...more,
  });
  test('Enter alone sends', () => {
    assert.equal(isSendKey(key()), true);
  });
  test('Shift+Enter, other chords, an IME composition and other keys do not', () => {
    assert.equal(isSendKey(key({ shiftKey: true })), false);
    assert.equal(isSendKey(key({ ctrlKey: true })), false);
    assert.equal(isSendKey(key({ altKey: true })), false);
    assert.equal(isSendKey(key({ metaKey: true })), false);
    assert.equal(isSendKey(key({ isComposing: true })), false);
    assert.equal(isSendKey(key({ keyCode: 229 })), false);
    assert.equal(isSendKey(key({ key: 'a' })), false);
  });
});

describe('promptOf', () => {
  test('line ends become LF and the ends are trimmed', () => {
    assert.equal(promptOf('  a\r\nb\rc \n'), 'a\nb\nc');
    assert.equal(promptOf(' \n\t '), '');
    assert.equal(promptOf('a\x1b[201~b\x07\tc'), 'a[201~b\tc');
  });
});

describe('createDrafts', () => {
  test('keeps a text for each session and forgets an emptied one', () => {
    const drafts = createDrafts();
    drafts.set('a', 'one');
    drafts.set('b', 'two');
    assert.deepEqual([drafts.get('a'), drafts.get('b'), drafts.get('c')], ['one', 'two', '']);
    drafts.set('a', '');
    assert.equal(drafts.get('a'), '');
  });
});

describe('stillPending', () => {
  const sent = { id: 1, text: 'fix it', at: 100_000 };
  test('stays until a user message with its text, stamped not before the send, comes', () => {
    assert.deepEqual(stillPending([sent], [], 101_000), [sent]);
    assert.deepEqual(stillPending([sent], [user('other', 100_500)], 101_000), [sent]);
    assert.deepEqual(stillPending([sent], [user('fix it', 100_500)], 101_000), []);
    assert.deepEqual(stillPending([sent], [user('fix it', null)], 101_000), []);
    assert.deepEqual(stillPending([sent], [user('fix it\n', 100_500)], 101_000), []);
  });
  test('an older message with the same text is not the send', () => {
    assert.deepEqual(stillPending([sent], [user('fix it', 100_000 - SENT_SLACK_MS - 1)], 101_000), [
      sent,
    ]);
    assert.deepEqual(stillPending([sent], [user('fix it', 100_000 - SENT_SLACK_MS)], 101_000), []);
  });
  test('a message answers one send, the oldest', () => {
    const twice = { id: 2, text: 'fix it', at: 100_500 };
    assert.deepEqual(stillPending([sent, twice], [user('fix it', 100_600)], 101_000), [twice]);
  });
  test('goes after 60 seconds', () => {
    assert.deepEqual(stillPending([sent], [], sent.at + PENDING_MS - 1), [sent]);
    assert.deepEqual(stillPending([sent], [], sent.at + PENDING_MS), []);
  });
  test('an agent message with the same text is not an answer', () => {
    const agent = {
      id: 'x',
      v: 1,
      ts: 100_500,
      role: 'agent',
      text: 'fix it',
      model: null,
    } as unknown as ChatMessage;
    assert.deepEqual(stillPending([sent], [agent], 101_000), [sent]);
  });
});
