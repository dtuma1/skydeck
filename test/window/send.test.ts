import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { SHIFT_TAB } from '../../src/claude/live-mode.ts';
import type { PermissionMode } from '../../src/claude/new-choices.ts';
import type { ScreenRow } from '../../src/claude/prompt-screen.ts';
import type { TerminalInfo } from '../../src/window/hub.ts';
import {
  cleanPrompt,
  createSends,
  MAX_PRESSES,
  PASTE_END,
  PASTE_START,
  SEND_REFUSALS,
  SHOW_POLL_MS,
  SHOW_WAIT_MS,
} from '../../src/window/send.ts';
import type { SendOutcome, SendRefusal, SendsDeps } from '../../src/window/send.ts';
import { S1, S2 } from '../helpers/platform.ts';

const TERM = '0123456789ab';
const RULE = '─'.repeat(40);

function terminal(over: Partial<TerminalInfo> = {}): TerminalInfo {
  return {
    id: TERM,
    slot: 1,
    state: 'running',
    expectedSessionId: S1,
    sessionId: S1,
    kind: 'resume',
    label: null,
    dir: '/w',
    program: { pid: 4242, procStart: 1 },
    openedNs: 0n,
    cols: 80,
    rows: 24,
    exit: null,
    notReported: false,
    ...over,
  } as TerminalInfo;
}

const row = (text: string): ScreenRow =>
  [...text].map((chars) => ({ chars, dim: false, inverse: false }));
const rows = (...texts: string[]): ScreenRow[] => texts.map(row);

const box = (text = '', glyph = '❯'): ScreenRow[] => {
  const [first = '', ...more] = text.split('\n');
  const lines = more.map((line) => `  ${line}`);
  return rows('standin', RULE, `${glyph}\u00a0${first}`, ...lines, RULE, '  ? for shortcuts');
};
const DIALOG = rows(
  RULE,
  ' Bash command',
  ' Do you want to proceed?',
  ' ❯ 1. Yes',
  ' esc to cancel',
);
const HISTORY = rows('  ❯ an earlier prompt', '  ⌕ Filter history…', '  ↑/↓ to navigate · esc');
const popup = (typed: string, pick: string): ScreenRow[] => [
  ...rows(`  ❯ ${pick}      Switch something`),
  ...box(typed),
];

interface Options {
  terminals?: () => TerminalInfo[];
  live?: () => { status: string | null } | null;
  /** The screens the reads see, in order; the last one stays. */
  screens?: ScreenRow[][];
  /** What the program does with what is written: the screens from then on. */
  onWrite?: (data: string, clean: string) => ScreenRow[][] | undefined;
  input?: (data: string) => 'ok' | 'full' | 'ended' | 'unknown';
  /** The session's recorded launch; none by default. */
  launch?: readonly string[];
}

function setup(options: Options = {}) {
  const written: string[] = [];
  const logs: string[] = [];
  let screens = options.screens ?? [box()];
  let reads = 0;
  let waits = 0;
  const deps: SendsDeps = {
    hub: {
      list: () => options.terminals?.() ?? [terminal()],
      input(_term, data) {
        const text = new TextDecoder().decode(data);
        const answer = options.input?.(text) ?? 'ok';
        if (answer !== 'ok') return answer;
        written.push(text);
        const clean = text.startsWith(PASTE_START)
          ? text.slice(PASTE_START.length, -PASTE_END.length)
          : '';
        const next = options.onWrite?.(text, clean) ?? (text === '\r' ? [box()] : [box(clean)]);
        screens = next;
        return 'ok';
      },
      screenRows() {
        reads += 1;
        const shown = screens.length > 1 ? (screens.shift() as ScreenRow[]) : screens[0];
        return Promise.resolve(shown ?? []);
      },
    },
    clock: {
      after(_ms, fire) {
        waits += 1;
        setImmediate(fire);
        return () => {};
      },
    },
    live: () => (options.live === undefined ? { status: 'idle' } : options.live()),
    launch: () => options.launch ?? null,
    log: (line) => logs.push(line),
  };
  return {
    sends: createSends(deps),
    written,
    logs,
    reads: () => reads,
    waits: () => waits,
  };
}

const refusal = (kind: SendRefusal): SendOutcome => ({
  ok: false,
  kind,
  error: SEND_REFUSALS[kind],
});

function typedBecause(outcome: SendOutcome, why: RegExp): void {
  assert.equal(outcome.ok, false);
  assert.equal(outcome.ok === false && outcome.kind, 'typed');
  assert.match(
    outcome.ok === false ? outcome.error : '',
    /^the text is in the terminal but was not sent: /,
  );
  assert.match(outcome.ok === false ? outcome.error : '', why);
}

describe('cleanPrompt', () => {
  test('line ends become LF, controls but LF and tab go, the ends are trimmed', () => {
    assert.equal(cleanPrompt('  a\r\nb\rc\td\x1b[201~e\x00\x7f\x9b f\n '), 'a\nb\nc\td[201~e f');
  });
  test('nothing but white space and controls is empty', () => {
    assert.equal(cleanPrompt(' \n\t\x1b\r '), '');
  });
});

describe('send: the bytes', () => {
  test('an empty box: the cleaned text as one bracketed paste, then Enter once the box shows it', async () => {
    const { sends, written } = setup();
    const outcome = await sends.send(TERM, ' line one\r\nline\x1b two\x1b[201~ ');
    assert.deepEqual(outcome, { ok: true });
    assert.deepEqual(written, [`${PASTE_START}line one\nline two[201~${PASTE_END}`, '\r']);
  });

  test('no Ctrl+U: nothing but the paste and Enter is written', async () => {
    const { sends, written } = setup();
    await sends.send(TERM, 'x');
    assert.equal(written.join('').includes('\x15'), false);
  });

  test('a busy session with its empty box takes the prompt (Claude queues it)', async () => {
    const { sends } = setup({ live: () => ({ status: 'busy' }) });
    assert.deepEqual(await sends.send(TERM, 'next'), { ok: true });
  });

  test('Enter waits until the box shows the text, reading the screen meanwhile', async () => {
    const { sends, written, reads } = setup({
      onWrite: (data, clean) => (data === '\r' ? [box()] : [box(), box(), box(clean)]),
    });
    assert.deepEqual(await sends.send(TERM, 'slow'), { ok: true });
    assert.equal(written.at(-1), '\r');
    assert.ok(reads() >= 5, `${reads()} reads`);
  });

  test("a long paste shown as Claude's placeholder line is the text", async () => {
    const { sends, written } = setup({
      onWrite: (data) => (data === '\r' ? [box()] : [box('[Pasted text #1 +39 lines]')]),
    });
    assert.deepEqual(await sends.send(TERM, Array(40).fill('x').join('\n')), { ok: true });
    assert.equal(written.at(-1), '\r');
  });

  test("a placeholder line with another line count than the text's is not the text", async () => {
    const { sends, written } = setup({
      onWrite: (data) => (data === '\r' ? [box()] : [box('[Pasted text #1 +39 lines]')]),
    });
    typedBecause(await sends.send(TERM, 'many\nlines'), /did not show/);
    assert.equal(written.includes('\r'), false);
  });

  test('a shell command: the box in shell mode shows it without its `!`', async () => {
    const { sends } = setup({
      onWrite: (data) => (data === '\r' ? [box()] : [box('ls -l', '!')]),
    });
    assert.deepEqual(await sends.send(TERM, '!ls -l'), { ok: true });
  });

  test('a slash command: Enter goes over the popup that picks that very command', async () => {
    const { sends, written } = setup({
      onWrite: (data, clean) => (data === '\r' ? [box()] : [popup(clean, '/compact')]),
    });
    assert.deepEqual(await sends.send(TERM, '/compact'), { ok: true });
    assert.equal(written.at(-1), '\r');
  });
});

describe('send: refused before anything is written', () => {
  const cases: [string, Options, string, SendRefusal][] = [
    ['empty', {}, ' \x1b ', 'empty'],
    ['unknown', { terminals: () => [] }, 'x', 'unknown'],
    ['ended', { terminals: () => [terminal({ state: 'ended' })] }, 'x', 'not-running'],
    ['starting', { terminals: () => [terminal({ state: 'starting' })] }, 'x', 'not-running'],
    ['restarting', { terminals: () => [terminal({ restarting: true })] }, 'x', 'restarting'],
    ['no live file', { live: () => null }, 'x', 'no-status'],
    ['waiting', { live: () => ({ status: 'waiting' }) }, 'x', 'waiting'],
    ['a dialog the status does not know yet', { screens: [DIALOG] }, 'x', 'dialog'],
    ['the history search', { screens: [HISTORY] }, 'x', 'menu'],
    ['a popup over the box', { screens: [popup('/mo', '/model')] }, 'x', 'menu'],
    ['not Claude', { screens: [rows('user@host:~$ ')] }, 'x', 'screen'],
    ['shell mode', { screens: [box('', '!')] }, 'x', 'shell'],
    ['a draft', { screens: [box('half typed')] }, 'x', 'draft'],
    ['a multi-line draft', { screens: [box('one\ntwo')] }, 'x', 'draft'],
    ['input full', { input: () => 'full' }, 'x', 'closed'],
  ];
  for (const [name, options, text, kind] of cases) {
    test(`${name}: ${kind}`, async () => {
      const made = setup(options);
      assert.deepEqual(await made.sends.send(TERM, text), refusal(kind));
      assert.deepEqual(made.written, []);
    });
  }
});

describe('send: typed, not sent (no Enter) when the gap changed something', () => {
  test('a dialog opens as the paste arrives: no Enter, and no wait for the text', async () => {
    const { sends, written, waits } = setup({ onWrite: () => [DIALOG] });
    typedBecause(await sends.send(TERM, 'run it'), /question or a dialog/);
    assert.equal(written.length, 1);
    assert.ok(written[0]?.startsWith(PASTE_START));
    assert.equal(waits(), 0);
  });

  test('a dialog opens after the box showed the text, before Enter', async () => {
    const { sends, written } = setup({ onWrite: (_data, clean) => [box(clean), DIALOG] });
    typedBecause(await sends.send(TERM, 'run it'), /question or a dialog/);
    assert.equal(written.includes('\r'), false);
  });

  test('a menu opens in the gap', async () => {
    const { sends, written } = setup({ onWrite: (_data, clean) => [box(clean), HISTORY] });
    typedBecause(await sends.send(TERM, 'x'), /menu/);
    assert.equal(written.includes('\r'), false);
  });

  test('the live status turns waiting in the gap', async () => {
    let calls = 0;
    const { sends, written } = setup({
      live: () => ({ status: ++calls === 1 ? 'busy' : 'waiting' }),
    });
    typedBecause(await sends.send(TERM, 'x'), /waits for an answer/);
    assert.equal(written.includes('\r'), false);
  });

  const owners: [string, Partial<Options>][] = [
    ['a new session id (/clear)', { terminals: () => [terminal({ sessionId: S2 })] }],
    [
      'a new process (restart)',
      { terminals: () => [terminal({ program: { pid: 99, procStart: 2 } })] },
    ],
    ['a restart begins', { terminals: () => [terminal({ restarting: true })] }],
  ];
  for (const [name, later] of owners) {
    test(`${name} in the gap`, async () => {
      let first = true;
      const { sends, written } = setup({
        terminals: () => {
          const now = first ? [terminal()] : (later.terminals?.() ?? []);
          first = false;
          return now;
        },
      });
      typedBecause(await sends.send(TERM, 'x'), /session in the terminal changed/);
      assert.equal(written.includes('\r'), false);
    });
  }

  test('the session loses its live file in the gap (its process took another session)', async () => {
    let calls = 0;
    const { sends, written } = setup({ live: () => (++calls === 1 ? { status: 'idle' } : null) });
    typedBecause(await sends.send(TERM, 'x'), /session in the terminal changed/);
    assert.equal(written.includes('\r'), false);
  });

  test('the program ends in the gap', async () => {
    let first = true;
    const { sends, written } = setup({
      terminals: () => {
        const now = [terminal(first ? {} : { state: 'ended' })];
        first = false;
        return now;
      },
    });
    typedBecause(await sends.send(TERM, 'x'), /stopped running/);
    assert.equal(written.includes('\r'), false);
  });

  test('the box never shows the text: Enter is not written after the wait', async () => {
    const { sends, written, waits } = setup({ onWrite: () => [box()] });
    typedBecause(await sends.send(TERM, 'lost'), /did not show/);
    assert.equal(written.includes('\r'), false);
    assert.equal(waits(), SHOW_WAIT_MS / SHOW_POLL_MS);
  });

  test('a popup that picks another command than the one typed', async () => {
    const { sends, written } = setup({ onWrite: (_d, clean) => [popup(clean, '/model')] });
    typedBecause(await sends.send(TERM, '/mo'), /menu/);
    assert.equal(written.includes('\r'), false);
  });

  test('a highlighted entry that is not a slash command never takes the Enter', async () => {
    const { sends, written } = setup({ onWrite: (_d, clean) => [popup(clean, 'Yes')] });
    typedBecause(await sends.send(TERM, 'Yes please'), /menu/);
    assert.equal(written.includes('\r'), false);
  });

  test('the log line names the reason and never the text', async () => {
    const { sends, logs } = setup({ onWrite: () => [DIALOG] });
    await sends.send(TERM, 'secret prompt');
    assert.equal(logs.length, 1);
    assert.equal(logs[0]?.includes('secret'), false);
  });
});

describe('send: the terminal closes', () => {
  test('before Enter: a refusal, logged without the text', async () => {
    let calls = 0;
    const { sends, logs } = setup({ input: () => (++calls === 1 ? 'ok' : 'ended') });
    assert.deepEqual(await sends.send(TERM, 'secret prompt'), refusal('closed'));
    assert.equal(logs.length, 1);
    assert.equal(logs[0]?.includes('secret'), false);
  });
});

describe('send: one at a time for a terminal', () => {
  test('the second paste starts after the first Enter', async () => {
    const { sends, written } = setup();
    const first = sends.send(TERM, 'one');
    const second = sends.send(TERM, 'two');
    assert.deepEqual(await Promise.all([first, second]), [{ ok: true }, { ok: true }]);
    assert.deepEqual(written, [
      `${PASTE_START}one${PASTE_END}`,
      '\r',
      `${PASTE_START}two${PASTE_END}`,
      '\r',
    ]);
  });
});

const FOOTERS: Readonly<Record<PermissionMode, string>> = {
  manual: '  ⏸ manual mode on · ? for shortcuts',
  acceptEdits: '  ⏵⏵ accept edits on (shift+tab to cycle)',
  plan: '  ⏸ plan mode on (shift+tab to cycle)',
  auto: '  ⏵⏵ auto mode on (shift+tab to cycle)',
  bypassPermissions: '  ⏵⏵ bypass permissions on (shift+tab to cycle)',
  dontAsk: "  ⏵⏵ don't ask on (shift+tab to cycle)",
};
const modeBox = (mode: PermissionMode, text = ''): ScreenRow[] => [
  ...box(text).slice(0, -1),
  row(FOOTERS[mode]),
];
const PLAIN: PermissionMode[] = ['manual', 'acceptEdits', 'plan', 'auto'];
const BYPASS: PermissionMode[] = ['manual', 'acceptEdits', 'plan', 'bypassPermissions', 'auto'];
const ALLOWS_BYPASS = ['claude', '--allow-dangerously-skip-permissions'];

/** A stand-in Claude whose Shift+Tab moves along `cycle` from `start`. */
function cycling(start: PermissionMode, cycle = PLAIN, options: Options = {}) {
  let at = cycle.indexOf(start);
  const made = setup({
    screens: [modeBox(start)],
    onWrite(data, clean) {
      if (data !== SHIFT_TAB)
        return data === '\r' ? [modeBox(cycle[at] ?? 'manual')] : [box(clean)];
      at = at < 0 ? 0 : (at + 1) % cycle.length;
      return [modeBox(cycle[at] ?? 'manual')];
    },
    ...options,
  });
  return { ...made, presses: () => made.written.filter((data) => data === SHIFT_TAB).length };
}

describe('mode: Shift+Tab until the footer shows the mode', () => {
  test('from manual to plan: two presses, then ok', async () => {
    const { sends, presses, written } = cycling('manual');
    assert.deepEqual(await sends.mode(TERM, 'plan'), { ok: true });
    assert.equal(presses(), 2);
    assert.deepEqual(written, [SHIFT_TAB, SHIFT_TAB]);
  });

  test('the mode already on: ok, nothing written', async () => {
    const { sends, written } = cycling('auto');
    assert.deepEqual(await sends.mode(TERM, 'auto'), { ok: true });
    assert.deepEqual(written, []);
  });

  test('out of dontAsk, which the cycle leaves for good', async () => {
    const { sends, presses } = cycling('dontAsk', PLAIN);
    assert.deepEqual(await sends.mode(TERM, 'acceptEdits'), { ok: true });
    assert.equal(presses(), 2);
  });

  test('a mode the cycle does not reach for this launch: refused before the first press', async () => {
    for (const [start, target] of [
      ['acceptEdits', 'bypassPermissions'],
      ['manual', 'dontAsk'],
    ] as const) {
      const { sends, written } = cycling(start, BYPASS);
      assert.deepEqual(await sends.mode(TERM, target), {
        ok: false,
        kind: 'unreachable',
        error: 'Shift+Tab does not reach that mode in this session; nothing was pressed',
      });
      assert.deepEqual(written, [], `${start} to ${target}`);
    }
  });

  test('a mode the cycle should have but this Claude Code leaves out: once round, back where it was', async () => {
    const { sends, presses, logs } = cycling('acceptEdits', ['manual', 'acceptEdits', 'plan']);
    assert.deepEqual(await sends.mode(TERM, 'auto'), {
      ok: false,
      kind: 'not-in-cycle',
      error: 'Shift+Tab does not reach that mode in this session; the mode is as it was',
    });
    assert.equal(presses(), 3);
    assert.deepEqual(logs, [`mode ${TERM}: stopped (not-in-cycle)`]);
  });

  test('bypassPermissions in a cycle that has it, for a launch that allows it', async () => {
    const { sends, presses } = cycling('auto', BYPASS, { launch: ALLOWS_BYPASS });
    assert.deepEqual(await sends.mode(TERM, 'bypassPermissions'), { ok: true });
    assert.equal(presses(), 4);
  });

  test('out of dontAsk, the pick never reached in MAX_PRESSES: refused with the mode on now', async () => {
    const { sends, presses } = cycling('dontAsk', ['manual', 'acceptEdits', 'plan']);
    assert.deepEqual(await sends.mode(TERM, 'auto'), {
      ok: false,
      kind: 'not-reached',
      error: 'Shift+Tab did not reach that mode in this session; now the mode is plan',
    });
    assert.equal(presses(), MAX_PRESSES);
  });

  test('never more than MAX_PRESSES, even when every press shows another mode', async () => {
    const shown: PermissionMode[] = ['plan', 'auto', 'dontAsk', 'plan', 'auto', 'dontAsk', 'plan'];
    const { sends, written } = setup({
      screens: [modeBox('manual')],
      onWrite: () => [modeBox(shown.shift() ?? 'auto')],
    });
    const outcome = await sends.mode(TERM, 'acceptEdits');
    assert.equal(outcome.ok === false && outcome.kind, 'not-reached');
    assert.equal(written.length, MAX_PRESSES);
  });

  test('a stop partway names the mode it left on: stuck in bypassPermissions, a dialog over it', async () => {
    const after = (second: ScreenRow[]) => {
      let presses = 0;
      return setup({
        screens: [modeBox('plan')],
        launch: ALLOWS_BYPASS,
        onWrite: () => [++presses === 1 ? modeBox('bypassPermissions') : second],
      });
    };
    const stuck = await after(modeBox('bypassPermissions')).sends.mode(TERM, 'auto');
    assert.deepEqual(stuck, {
      ok: false,
      kind: 'stuck',
      error:
        'the mode did not change in time; look at the terminal; now the mode is bypass permissions',
    });
    const dialog = await after(DIALOG).sends.mode(TERM, 'auto');
    assert.equal(dialog.ok === false && dialog.kind, 'dialog');
    assert.match(dialog.ok ? '' : dialog.error, /; now the mode is bypass permissions$/);
  });

  test('a busy or waiting Claude, a draft, a dialog, a menu, shell mode: refused, nothing written', async () => {
    const cases: [Options, string][] = [
      [{ live: () => ({ status: 'busy' }), screens: [modeBox('manual')] }, 'busy'],
      [{ live: () => ({ status: 'waiting' }), screens: [modeBox('manual')] }, 'waiting'],
      [{ live: () => null, screens: [modeBox('manual')] }, 'no-status'],
      [{ live: () => ({ status: null }), screens: [modeBox('manual')] }, 'no-state'],
      [{ screens: [modeBox('manual', 'a draft')] }, 'draft'],
      [{ screens: [DIALOG] }, 'dialog'],
      [{ screens: [HISTORY] }, 'menu'],
      [{ screens: [box('', '!')] }, 'shell'],
      [{ screens: [box()] }, 'no-mode'],
      [{ terminals: () => [terminal({ state: 'ended' })] }, 'not-running'],
      [{ terminals: () => [terminal({ restarting: true })] }, 'restarting'],
    ];
    for (const [options, kind] of cases) {
      const { sends, written } = setup(options);
      const outcome = await sends.mode(TERM, 'plan');
      assert.equal(outcome.ok === false && outcome.kind, kind, JSON.stringify(outcome));
      assert.deepEqual(written, [], kind);
    }
  });

  test('a press that changes nothing in time: stuck, after one press', async () => {
    const { sends, written, waits } = setup({
      screens: [modeBox('manual')],
      onWrite: () => [modeBox('manual')],
    });
    const outcome = await sends.mode(TERM, 'plan');
    assert.equal(outcome.ok === false && outcome.kind, 'stuck');
    assert.deepEqual(written, [SHIFT_TAB]);
    assert.ok(waits() >= SHOW_WAIT_MS / SHOW_POLL_MS - 1, `${waits()} waits`);
  });

  test('a dialog after a press (the warning of bypassPermissions): no more presses', async () => {
    const { sends, written } = setup({
      screens: [modeBox('plan')],
      onWrite: () => [DIALOG],
    });
    const outcome = await sends.mode(TERM, 'auto');
    assert.equal(outcome.ok === false && outcome.kind, 'dialog');
    assert.deepEqual(written, [SHIFT_TAB]);
  });

  test('Claude turns busy, or another program holds the terminal, after a press: moved', async () => {
    let busy = false;
    const first = setup({
      screens: [modeBox('manual')],
      live: () => ({ status: busy ? 'busy' : 'idle' }),
      onWrite: () => {
        busy = true;
        return [modeBox('acceptEdits')];
      },
    });
    const outcome = await first.sends.mode(TERM, 'auto');
    assert.deepEqual(outcome, {
      ok: false,
      kind: 'moved',
      error:
        'the terminal changed while the mode was set; look at the terminal; now the mode is accept edits',
    });
    assert.deepEqual(first.written, [SHIFT_TAB]);

    let pid = 4242;
    const second = setup({
      screens: [modeBox('manual')],
      terminals: () => [terminal({ program: { pid, procStart: 1 } })],
      onWrite: () => {
        pid = 9999;
        return [modeBox('acceptEdits')];
      },
    });
    const moved = await second.sends.mode(TERM, 'auto');
    assert.deepEqual(moved, {
      ok: false,
      kind: 'moved',
      error: 'the terminal changed while the mode was set; look at the terminal',
    });
    assert.deepEqual(second.written, [SHIFT_TAB]);
  });
});

describe('whenIdle: the model change runs only while Claude is idle and the box is empty', () => {
  test('an idle Claude, an empty box: the job runs with the session and the mode on now', async () => {
    const { sends, written } = setup({ screens: [modeBox('plan')] });
    const seen: unknown[] = [];
    const ran = await sends.whenIdle(TERM, (idle) => {
      seen.push(idle);
      return Promise.resolve('restarted');
    });
    assert.deepEqual(ran, { ok: true, value: 'restarted' });
    assert.deepEqual(seen, [{ sessionId: S1, mode: 'plan' }]);
    assert.deepEqual(written, []);
  });

  test("a footer without a mode (the shortcuts panel, other words): refused with the mode's words, the job never runs", async () => {
    let ran = false;
    const outcome = await setup().sends.whenIdle(TERM, () => {
      ran = true;
      return Promise.resolve(null);
    });
    assert.deepEqual(outcome, {
      ok: false,
      kind: 'no-mode',
      error: "the terminal does not show Claude's permission mode; look at it first",
    });
    assert.equal(ran, false);
  });

  test("Claude's state not known: its own refusal, not busy; the job never runs", async () => {
    let ran = false;
    const outcome = await setup({
      screens: [modeBox('plan')],
      live: () => ({ status: null }),
    }).sends.whenIdle(TERM, () => {
      ran = true;
      return Promise.resolve(null);
    });
    assert.deepEqual(outcome, {
      ok: false,
      kind: 'no-state',
      error: "Claude's state is not known now; change the model once it is idle",
    });
    assert.equal(ran, false);
  });

  test("a busy Claude, a draft, send's refusals: refused in plain words, the job never runs", async () => {
    const cases: [Options, string, string][] = [
      [
        { live: () => ({ status: 'busy' }) },
        'busy',
        'Claude is working; change the model once it is idle',
      ],
      [{ screens: [box('mine')] }, 'draft', SEND_REFUSALS.draft],
      [{ screens: [DIALOG] }, 'dialog', SEND_REFUSALS.dialog],
      [{ live: () => ({ status: 'waiting' }) }, 'waiting', SEND_REFUSALS.waiting],
      [
        { terminals: () => [terminal({ restarting: true })] },
        'restarting',
        SEND_REFUSALS.restarting,
      ],
    ];
    for (const [options, kind, error] of cases) {
      let ran = false;
      const outcome = await setup(options).sends.whenIdle(TERM, () => {
        ran = true;
        return Promise.resolve(null);
      });
      assert.deepEqual(outcome, { ok: false, kind, error }, kind);
      assert.equal(ran, false, kind);
    }
  });
});

describe('liveMode and the queue', () => {
  test('the mode of an input box; null under a dialog or without a mode', async () => {
    assert.equal(await setup({ screens: [modeBox('plan')] }).sends.liveMode(TERM), 'plan');
    assert.equal(await setup({ screens: [modeBox('plan', 'draft')] }).sends.liveMode(TERM), 'plan');
    assert.equal(await setup({ screens: [DIALOG] }).sends.liveMode(TERM), null);
    assert.equal(await setup({ screens: [box()] }).sends.liveMode(TERM), null);
  });

  test('a mode change and a send to one terminal never interleave', async () => {
    const { sends, written } = cycling('manual');
    const mode = sends.mode(TERM, 'plan');
    const sent = sends.send(TERM, 'go');
    assert.deepEqual(await Promise.all([mode, sent]), [{ ok: true }, { ok: true }]);
    assert.deepEqual(written, [SHIFT_TAB, SHIFT_TAB, `${PASTE_START}go${PASTE_END}`, '\r']);
  });
});
