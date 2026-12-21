import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { TerminalInfo } from '../../src/window/hub.ts';
import {
  CLEAR_DRAFT,
  cleanPrompt,
  createSends,
  ENTER_DELAY_MS,
  PASTE_END,
  PASTE_START,
  SEND_REFUSALS,
} from '../../src/window/send.ts';
import type { SendsDeps } from '../../src/window/send.ts';
import { S1 } from '../helpers/platform.ts';

const TERM = '0123456789ab';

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
    program: null,
    openedNs: 0n,
    cols: 80,
    rows: 24,
    exit: null,
    notReported: false,
    ...over,
  } as TerminalInfo;
}

function setup(
  options: {
    terminals?: TerminalInfo[];
    status?: string | null;
    input?: (data: string) => 'ok' | 'full' | 'ended' | 'unknown';
  } = {},
) {
  const written: string[] = [];
  const timers: { ms: number; fire: () => void }[] = [];
  const logs: string[] = [];
  const deps: SendsDeps = {
    hub: {
      list: () => options.terminals ?? [terminal()],
      input(_term, data) {
        const text = new TextDecoder().decode(data);
        const answer = options.input?.(text) ?? 'ok';
        if (answer === 'ok') written.push(text);
        return answer;
      },
    },
    clock: {
      after(ms, fire) {
        timers.push({ ms, fire });
        return () => {};
      },
    },
    status: () => options.status ?? null,
    log: (line) => logs.push(line),
  };
  return { sends: createSends(deps), written, timers, logs };
}

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('cleanPrompt', () => {
  test('line ends become LF, controls but LF and tab go, the ends are trimmed', () => {
    assert.equal(cleanPrompt('  a\r\nb\rc\td\x1b[201~e\x00\x7f\x9b f\n '), 'a\nb\nc\td[201~e f');
  });
  test('nothing but white space and controls is empty', () => {
    assert.equal(cleanPrompt(' \n\t\x1b\r '), '');
  });
});

describe('send', () => {
  test('clears the draft, pastes the cleaned text, and presses Enter after the delay', async () => {
    const { sends, written, timers } = setup();
    const done = sends.send(TERM, ' line one\r\nline\x1b two\x1b[201~ ');
    await flush();
    assert.deepEqual(written, [`${CLEAR_DRAFT}${PASTE_START}line one\nline two[201~${PASTE_END}`]);
    assert.equal(written[0]?.startsWith('\x15\x15\x1b[200~'), true);
    assert.equal(timers.length, 1);
    assert.equal(timers[0]?.ms, ENTER_DELAY_MS);
    timers[0]?.fire();
    assert.deepEqual(await done, { ok: true });
    assert.equal(written[1], '\r');
    assert.equal(written.length, 2);
  });

  test('a busy session takes the prompt (Claude queues it)', async () => {
    const { sends, timers } = setup({ status: 'busy' });
    const done = sends.send(TERM, 'next');
    await flush();
    timers[0]?.fire();
    assert.deepEqual(await done, { ok: true });
  });

  test('refusals: empty, unknown, not running, restarting, waiting, closed; nothing is written', async () => {
    const cases: [string, ReturnType<typeof setup>, string, string][] = [
      ['empty', setup(), ' \x1b ', 'empty'],
      ['unknown', setup({ terminals: [] }), 'x', 'unknown'],
      ['not-running', setup({ terminals: [terminal({ state: 'ended' })] }), 'x', 'not-running'],
      ['not-running', setup({ terminals: [terminal({ state: 'starting' })] }), 'x', 'not-running'],
      ['restarting', setup({ terminals: [terminal({ restarting: true })] }), 'x', 'restarting'],
      ['waiting', setup({ status: 'waiting' }), 'x', 'waiting'],
      ['closed', setup({ input: () => 'full' }), 'x', 'closed'],
    ];
    for (const [kind, made, text] of cases.map(([k, m, t]) => [k, m, t] as const)) {
      const outcome = await made.sends.send(TERM, text);
      assert.deepEqual(outcome, {
        ok: false,
        kind,
        error: SEND_REFUSALS[kind as keyof typeof SEND_REFUSALS],
      });
      assert.deepEqual(made.written, []);
      assert.equal(made.timers.length, 0);
    }
  });

  test('the terminal closing before Enter is a refusal and is logged without the text', async () => {
    let calls = 0;
    const { sends, timers, logs } = setup({ input: () => (++calls === 1 ? 'ok' : 'ended') });
    const done = sends.send(TERM, 'secret prompt');
    await flush();
    timers[0]?.fire();
    const outcome = await done;
    assert.equal(outcome.ok, false);
    assert.equal(logs.length, 1);
    assert.equal(logs[0]?.includes('secret'), false);
  });

  test('two sends to one terminal go in order: the second starts after the first ended', async () => {
    const { sends, written, timers } = setup();
    const first = sends.send(TERM, 'one');
    const second = sends.send(TERM, 'two');
    await flush();
    assert.equal(written.length, 1);
    timers[0]?.fire();
    await first;
    await flush();
    assert.equal(written.length, 3);
    assert.equal(written[1], '\r');
    assert.match(written[2] ?? '', /two/);
    timers[1]?.fire();
    assert.deepEqual(await second, { ok: true });
    assert.equal(written[3], '\r');
  });
});
