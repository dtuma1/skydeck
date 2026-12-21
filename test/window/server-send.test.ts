import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { ListMessage, RowPayload } from '../../src/window/protocol.ts';
import { sleep } from '../helpers/keeper.ts';
import { S1 } from '../helpers/platform.ts';
import { readRecords } from '../helpers/standin.ts';
import { connectTestPage, rowsOf, serverSandbox, WAIT_MS } from '../helpers/window.ts';
import type { ServerSandbox, TestPage } from '../helpers/window.ts';

function openRow(list: ListMessage): RowPayload | undefined {
  return rowsOf(list).find((row) => row.id === S1);
}

async function runningInWindow(
  t: Parameters<typeof serverSandbox>[0],
): Promise<{ d: ServerSandbox; page: TestPage; term: string }> {
  const d = serverSandbox(t);
  d.resumable(S1);
  const started = await d.start();
  const page = await connectTestPage(t, d, started.server, { view: { selected: S1 } });
  await page.list((list) => openRow(list) !== undefined, 'S1 listed');
  const resumed = await page.act({ kind: 'resume', sessionId: S1, cols: 80, rows: 24 });
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  const list = await page.list((candidate) => {
    const row = openRow(candidate);
    return row !== undefined && row.state !== 'not-running' && row.terminal !== null;
  }, 'S1 running in Open');
  return { d, page, term: openRow(list)?.terminal as string };
}

/** Everything the stand-in read as input so far, as text. */
function received(d: ServerSandbox): string {
  const hex = readRecords(d.platform.env['STANDIN_RECORD'] as string).flatMap((record) =>
    record.ev === 'input' ? [record.hex] : [],
  );
  return Buffer.from(hex.join(''), 'hex').toString('latin1');
}

async function until(read: () => boolean, what: string): Promise<void> {
  const deadline = performance.now() + WAIT_MS;
  while (!read()) {
    assert.ok(performance.now() < deadline, what);
    await sleep(25);
  }
}

describe('act send (S2 12.6)', () => {
  test('writes Ctrl+U twice, the cleaned text as one bracketed paste, then Enter', async (t) => {
    const { d, page, term } = await runningInWindow(t);
    const before = received(d);
    const sent = await page.act({
      kind: 'send',
      term,
      text: '  first line\r\nsecond\x1b[201~ line\x07  ',
    });
    assert.deepEqual([sent.ok, sent.error], [true, null], JSON.stringify(sent));
    const expected = '\x15\x15\x1b[200~first line\nsecond[201~ line\x1b[201~\r';
    await until(() => received(d).slice(before.length).endsWith('\r'), 'Enter arrived');
    assert.equal(received(d).slice(before.length), expected);
  });

  test('is refused while the session waits for an answer; nothing is written', async (t) => {
    const { d, page, term } = await runningInWindow(t);
    page.send({ t: 'input', term, data: '/waiting a question\r' });
    await page.list((list) => openRow(list)?.attention?.reason === 'asks', 'S1 asks');
    const before = received(d);
    const sent = await page.act({ kind: 'send', term, text: 'ignored prompt' });
    assert.equal(sent.ok, false);
    assert.match(sent.error ?? '', /waits for an answer/);
    await sleep(800);
    assert.equal(received(d), before);
    assert.equal(received(d).includes('ignored'), false);
  });

  test('is refused for a terminal that is not there, and for an empty prompt', async (t) => {
    const { page, term } = await runningInWindow(t);
    const gone = await page.act({ kind: 'send', term: 'ffffffffffff', text: 'x' });
    assert.deepEqual([gone.ok, gone.error], [false, 'this terminal is no longer there']);
    const empty = await page.act({ kind: 'send', term, text: ' \n ' });
    assert.deepEqual([empty.ok, empty.error], [false, 'there is nothing to send']);
  });
});
