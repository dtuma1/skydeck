import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { ChatMessage } from '../../src/claude/chat-types.ts';
import type { RowPayload, TerminalPayload } from '../../src/window/protocol.ts';
import {
  COMPOSER_TEXTS,
  composerMode,
  controlNote,
  createDrafts,
  isSendKey,
  IDLE_GRACE_MS,
  modeChoices,
  modelChoices,
  openedMsOf,
  placeholderFor,
  promptOf,
  sendNote,
  stillPending,
} from '../../web/composer-text.js';
import type { Pane } from '../../web/pane.js';

const row = (more: Partial<RowPayload> = {}): RowPayload =>
  ({ state: 'running', ...more }) as RowPayload;
const term = (state: string): TerminalPayload => ({ id: '0123456789ab', state }) as TerminalPayload;
describe('composerMode', () => {
  test('a running terminal of the window takes a prompt', () => {
    const pane: Pane = { kind: 'terminal', row: row(), term: term('running'), ended: false };
    assert.deepEqual(composerMode(pane), {
      enabled: true,
      placeholder: COMPOSER_TEXTS.placeholder,
      reason: null,
      term: '0123456789ab',
    });
    assert.match(COMPOSER_TEXTS.hint, /queues while Claude works/);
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
  test('off while the answer panel shows a prompt of the session, with no note line', () => {
    const pane: Pane = { kind: 'terminal', row: row(), term: term('running'), ended: false };
    assert.deepEqual(composerMode(pane, 'main'), {
      enabled: false,
      placeholder: COMPOSER_TEXTS.asking,
      reason: null,
      term: null,
    });
    assert.match(COMPOSER_TEXTS.asking, /or in the terminal/);
  });
  test('a subagent’s prompt is not offered to the terminal: its dialog shows only after', () => {
    const pane: Pane = { kind: 'terminal', row: row(), term: term('running'), ended: false };
    const mode = composerMode(pane, 'subagent');
    assert.equal(mode.placeholder, COMPOSER_TEXTS.subagentAsks);
    assert.doesNotMatch(mode.placeholder, /terminal/);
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
  const EPOCH = 7;
  const sent = {
    id: 1,
    text: 'fix it',
    at: 100_000,
    after: { epoch: EPOCH, version: 10 },
    busy: false,
  };
  const msg = (text: string, v: number, ts: number | null = null): ChatMessage => ({
    id: `${text}-${v}`,
    v,
    ts,
    role: 'user',
    text,
  });
  const chat = (...messages: ChatMessage[]) => ({ epoch: EPOCH, messages });
  const NOW = 101_000;

  test('stays until a user message with its text comes after the chat version of the send', () => {
    assert.deepEqual(stillPending([sent], chat(), true, NOW), [{ ...sent, busy: true }]);
    assert.deepEqual(stillPending([sent], chat(msg('other', 11)), true, NOW).length, 1);
    assert.deepEqual(stillPending([sent], chat(msg('fix it', 11)), true, NOW), []);
    assert.deepEqual(stillPending([sent], chat(msg('fix it\n', 11)), true, NOW), []);
  });

  test('a message of the same text from before the send is not it, whatever its time says', () => {
    assert.equal(stillPending([sent], chat(msg('fix it', 10, NOW + 60_000)), true, NOW).length, 1);
    assert.equal(stillPending([sent], chat(msg('fix it', 3, NOW)), true, NOW).length, 1);
  });

  test('clocks that drift either way do not matter: only the order does', () => {
    for (const ts of [sent.at - 3_600_000, sent.at + 3_600_000, null]) {
      assert.deepEqual(stillPending([sent], chat(msg('fix it', 11, ts)), true, NOW), []);
    }
  });

  test('another epoch (the transcript was replaced) or no chat at the send: any message may be it', () => {
    assert.deepEqual(
      stillPending([sent], { epoch: 8, messages: [msg('fix it', 1)] }, true, NOW),
      [],
    );
    const unloaded = { ...sent, after: null };
    assert.deepEqual(stillPending([unloaded], chat(msg('fix it', 1)), true, NOW), []);
  });

  test('a message answers one send, the oldest', () => {
    const twice = { ...sent, id: 2 };
    assert.deepEqual(stillPending([sent, twice], chat(msg('fix it', 12)), false, NOW), [twice]);
  });

  test('stays while busy, also after a minute; goes once the session was busy and is idle', () => {
    const late = NOW + 600_000;
    const held = stillPending([sent], chat(), true, late);
    assert.deepEqual(held, [{ ...sent, busy: true }]);
    assert.deepEqual(stillPending(held, chat(), false, late), []);
  });

  test('never seen busy: stays idle for the grace, then goes', () => {
    assert.deepEqual(stillPending([sent], chat(), false, sent.at + IDLE_GRACE_MS - 1), [sent]);
    assert.deepEqual(stillPending([sent], chat(), false, sent.at + IDLE_GRACE_MS), []);
  });

  test('a slash command is answered by its command row, not by a user message', () => {
    const slash = { ...sent, text: '/compact keep the plan' };
    const command = {
      id: 'c',
      v: 11,
      ts: null,
      role: 'system',
      kind: 'command',
      text: '/compact keep the plan',
    } as ChatMessage;
    assert.deepEqual(stillPending([slash], chat(command), true, NOW), []);
    assert.equal(
      stillPending([slash], chat(msg('/compact keep the plan', 11)), true, NOW).length,
      1,
    );
  });

  test('a `!` command is answered by its user row `! <command>`', () => {
    const bang = { ...sent, text: '!ls -l' };
    assert.deepEqual(stillPending([bang], chat(msg('! ls -l', 11)), true, NOW), []);
  });

  test('an agent message with the same text is not an answer', () => {
    const agent = { id: 'x', v: 11, ts: null, role: 'agent', text: 'fix it' } as ChatMessage;
    assert.equal(stillPending([sent], chat(agent), true, NOW).length, 1);
  });
});

describe('sendNote', () => {
  const LOST = 'lost words';
  test('none for a send that went', () => {
    assert.equal(sendNote({ ok: true, error: null }, LOST), null);
  });
  test('typed: the server words as a sentence', () => {
    assert.equal(
      sendNote(
        {
          ok: false,
          error: 'the text is in the terminal but was not sent: x; check it',
          typed: true,
        },
        LOST,
      ),
      'The text is in the terminal but was not sent: x; check it.',
    );
  });
  test('a lost connection: look at the terminal before sending again', () => {
    assert.equal(sendNote({ ok: false, error: LOST }, LOST), COMPOSER_TEXTS.lost);
    assert.match(COMPOSER_TEXTS.lost, /Check the terminal before you send again/);
  });
  test('a refusal: did not go, with its words', () => {
    assert.equal(sendNote({ ok: false, error: 'no' }, LOST), 'The message did not go: no.');
  });
});

describe('placeholderFor', () => {
  test("the session's title, else Claude", () => {
    assert.equal(placeholderFor('DE-1 fix the build'), 'Message DE-1 fix the build…');
    assert.equal(placeholderFor('  '), 'Message Claude…');
    assert.equal(placeholderFor(null), 'Message Claude…');
  });
});

describe('modeChoices', () => {
  test("the footer's mode in agent-sesh-manager's words, the reachable modes as rows", () => {
    assert.deepEqual(
      modeChoices({ mode: 'bypassPermissions', modes: ['manual', 'plan', 'bypassPermissions'] }),
      {
        value: 'Approve everything',
        choices: [
          { mode: 'manual', label: 'Ask for each tool', current: false },
          { mode: 'plan', label: 'Plan', current: false },
          { mode: 'bypassPermissions', label: 'Approve everything', current: true },
        ],
      },
    );
  });
  test('nothing read: Mode and no rows; no mode in the footer yet: Mode with the rows', () => {
    assert.deepEqual(modeChoices(undefined), { value: 'Mode', choices: [] });
    assert.equal(modeChoices({ mode: null, modes: ['manual'] }).value, 'Mode');
    assert.equal(modeChoices({ mode: null, modes: ['manual'] }).choices.length, 1);
  });
});

describe('modelChoices', () => {
  const last = { model: 'claude-opus-5-5', v: 4, epoch: 1, ts: 1_000 };
  const current = (shown: ReturnType<typeof modelChoices>) =>
    shown.choices.filter((choice) => choice.current).map((choice) => choice.alias);
  const labels = ['fable', 'opus', 'sonnet', 'haiku', 'opusplan'];
  test("Claude's last model as the header says it, its family checked", () => {
    const shown = modelChoices(last, null);
    assert.equal(shown.value, 'Opus 5.5');
    assert.deepEqual(
      shown.choices.map((choice) => choice.alias),
      labels,
    );
    assert.deepEqual(
      shown.choices.filter((choice) => choice.current).map((choice) => choice.alias),
      ['opus'],
    );
    assert.equal(modelChoices(null, null).value, 'Model');
  });
  test('a pick shows until a message of Claude after it names the model', () => {
    const picked = { alias: 'sonnet' as const, after: { epoch: 1, version: 4 } };
    const kept = modelChoices(last, picked);
    assert.equal(kept.value, 'Sonnet');
    assert.equal(kept.picked, picked);
    assert.deepEqual(
      kept.choices.filter((choice) => choice.current).map((choice) => choice.alias),
      ['sonnet'],
    );
    const later = modelChoices({ model: 'claude-sonnet-5-5', v: 5, epoch: 1, ts: 2_000 }, picked);
    assert.equal(later.value, 'Sonnet 5.5');
    assert.equal(later.picked, null);
    assert.equal(modelChoices({ ...last, epoch: 2 }, picked).picked, null, 'another epoch');
    assert.equal(modelChoices(null, picked).value, 'Sonnet');
  });
  test("the launch's --model while Claude's last message is older than the terminal (a restart with a model)", () => {
    const restarted = { model: 'haiku' as const, openedMs: 1_500 };
    const shown = modelChoices(last, null, restarted);
    assert.equal(shown.value, 'Haiku');
    assert.deepEqual(current(shown), ['haiku']);
    assert.equal(modelChoices(null, null, restarted).value, 'Haiku', 'no message yet');
    const named = modelChoices({ ...last, model: 'claude-haiku-4-5', ts: 1_600 }, null, restarted);
    assert.equal(named.value, 'Haiku 4.5', "Claude's next message names it");
    assert.equal(modelChoices(last, null, { model: null, openedMs: 1_500 }).value, 'Opus 5.5');
    assert.equal(modelChoices({ ...last, ts: null }, null, restarted).value, 'Opus 5.5');
  });
  test('a launch with opusplan checks opusplan while Claude answers as Opus or Sonnet', () => {
    const plan = { model: 'opusplan' as const, openedMs: 500 };
    assert.deepEqual(current(modelChoices(last, null, plan)), ['opusplan']);
    const sonnet = { model: 'claude-sonnet-5-5', v: 5, epoch: 1, ts: 2_000 };
    const work = modelChoices(sonnet, null, plan);
    assert.equal(work.value, 'Sonnet 5.5');
    assert.deepEqual(current(work), ['opusplan']);
    const haiku = { model: 'claude-haiku-4-5', v: 6, epoch: 1, ts: 3_000 };
    assert.deepEqual(current(modelChoices(haiku, null, plan)), ['haiku'], 'a /model since');
  });
});

describe('openedMsOf', () => {
  test('nanoseconds as text to milliseconds; null for what is no number', () => {
    assert.equal(openedMsOf('1794470400000000000'), 1794470400000);
    assert.equal(openedMsOf(''), null);
    assert.equal(openedMsOf('12x'), null);
  });
});

describe('controlNote', () => {
  const lost = 'the connection was lost';
  test("none for an act that went; else the prefix and the server's words", () => {
    assert.equal(controlNote('The mode was not set', { ok: true, error: null }, lost), null);
    assert.equal(
      controlNote('The mode was not set', { ok: false, error: 'Claude is working' }, lost),
      'The mode was not set: Claude is working.',
    );
    assert.equal(
      controlNote(
        'The model did not change',
        { ok: false, error: 'typed, not sent', typed: true },
        lost,
      ),
      'Typed, not sent.',
    );
    assert.equal(
      controlNote('The mode was not set', { ok: false, error: lost }, lost),
      COMPOSER_TEXTS.lostControl,
    );
  });
});
