import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { readPromptScreen } from '../../src/claude/prompt-screen.ts';
import type { PromptScreen } from '../../src/claude/prompt-screen.ts';
import type { ListMessage, RowPayload } from '../../src/window/protocol.ts';
import type { RunningServer } from '../../src/window/server.ts';
import { sleep } from '../helpers/keeper.ts';
import { S1 } from '../helpers/platform.ts';
import { readRecords } from '../helpers/standin.ts';
import { connectTestPage, rowsOf, serverSandbox, WAIT_MS } from '../helpers/window.ts';
import type { ServerSandbox, TestPage } from '../helpers/window.ts';

function openRow(list: ListMessage): RowPayload | undefined {
  return rowsOf(list).find((row) => row.id === S1);
}

interface Running {
  d: ServerSandbox;
  page: TestPage;
  server: RunningServer;
  term: string;
}

/** S1 resumed in a window terminal, its stand-in drawing Claude Code's input box (`/box`). */
async function boxedInWindow(t: Parameters<typeof serverSandbox>[0]): Promise<Running> {
  const d = serverSandbox(t);
  d.resumable(S1);
  const { server } = await d.start();
  const page = await connectTestPage(t, d, server, { view: { selected: S1 } });
  await page.list((list) => openRow(list) !== undefined, 'S1 listed');
  const resumed = await page.act({ kind: 'resume', sessionId: S1, cols: 80, rows: 24 });
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  const list = await page.list((candidate) => {
    const row = openRow(candidate);
    return row !== undefined && row.state !== 'not-running' && row.terminal !== null;
  }, 'S1 running in Open');
  const running = { d, page, server, term: openRow(list)?.terminal as string };
  page.send({ t: 'input', term: running.term, data: '/box\r' });
  await screen(running, (seen) => seen.kind === 'input' && seen.box.empty, 'the empty box');
  return running;
}

/** Waits until the server's screen side of the terminal reads as `test` wants. */
async function screen(
  { server, term }: Running,
  test: (seen: PromptScreen) => boolean,
  what: string,
): Promise<void> {
  let seen: PromptScreen = { kind: 'unknown' };
  await until(
    async () => {
      seen = readPromptScreen((await server.hub.screenRows?.(term)) ?? []);
      return test(seen);
    },
    () => `${what}: ${JSON.stringify(seen)}`,
  );
}

/** Types a stand-in command into the box (it runs at Enter) and waits for the screen it draws. */
async function command(
  running: Running,
  text: string,
  test: (seen: PromptScreen) => boolean,
): Promise<void> {
  running.page.send({ t: 'input', term: running.term, data: `${text}\r` });
  await until(() => received(running.d).endsWith(`${text}\r`), `${text} read`);
  await screen(running, test, text);
}

const emptyBox = (seen: PromptScreen): boolean => seen.kind === 'input' && seen.box.empty;

/** Everything the stand-in read as input so far, as text. */
function received(d: ServerSandbox): string {
  const hex = readRecords(d.platform.env['STANDIN_RECORD'] as string).flatMap((record) =>
    record.ev === 'input' ? [record.hex] : [],
  );
  return Buffer.from(hex.join(''), 'hex').toString('utf8');
}

async function until(
  read: () => boolean | Promise<boolean>,
  what: string | (() => string),
): Promise<void> {
  const deadline = performance.now() + WAIT_MS;
  while (!(await read())) {
    assert.ok(performance.now() < deadline, typeof what === 'string' ? what : what());
    await sleep(25);
  }
}

const PASTE = (text: string): string => `\x1b[200~${text}\x1b[201~`;

describe('act send (S2 12.6)', () => {
  test('into the empty box: the cleaned text as one bracketed paste, then Enter, exactly', async (t) => {
    const running = await boxedInWindow(t);
    const before = received(running.d);
    const sent = await running.page.act({
      kind: 'send',
      term: running.term,
      text: '  /lines 2\r\nsecond\x1b[201~ line\x07  ',
    });
    assert.deepEqual([sent.ok, sent.error], [true, null], JSON.stringify(sent));
    await until(() => received(running.d).slice(before.length).endsWith('\r'), 'Enter arrived');
    assert.equal(
      received(running.d).slice(before.length),
      `${PASTE('/lines 2\nsecond[201~ line')}\r`,
    );
  });

  test('a file attached in two parts is saved, and a prompt that ends in it is sent', async (t) => {
    const running = await boxedInWindow(t);
    const part = { kind: 'attach' as const, file: '0123456789abcdef', name: 'a b.txt', size: 5 };
    const data = (text: string): string => Buffer.from(text).toString('base64');
    const first = await running.page.act({ ...part, at: 0, data: data('hel') });
    assert.deepEqual([first.ok, first.path], [true, undefined], JSON.stringify(first));
    const last = await running.page.act({ ...part, at: 3, data: data('lo') });
    assert.match(last.path ?? '', /\/attachments\/[0-9a-f]{16}\/a-b\.txt$/);
    assert.equal(readFileSync(last.path as string, 'utf8'), 'hello');
    const before = received(running.d);
    const text = `see\n@${last.path}`;
    const sent = await running.page.act({ kind: 'send', term: running.term, text });
    assert.deepEqual([sent.ok, sent.error], [true, null], JSON.stringify(sent));
    await until(() => received(running.d).slice(before.length).endsWith('\r'), 'Enter arrived');
    assert.equal(received(running.d).slice(before.length), `${PASTE(`${text} `)}\r`);
  });

  test('a dialog on the screen before the send: refused, nothing written', async (t) => {
    const running = await boxedInWindow(t);
    await command(running, '/dialog', (seen) => seen.kind === 'dialog');
    const before = received(running.d);
    const sent = await running.page.act({ kind: 'send', term: running.term, text: 'no' });
    assert.deepEqual(
      [sent.ok, sent.error],
      [false, 'the terminal shows a question or a dialog; answer it there first'],
    );
    await sleep(300);
    assert.equal(received(running.d), before);
  });

  test('a dialog that opens as the paste arrives: the text is typed, Enter is not written', async (t) => {
    const running = await boxedInWindow(t);
    await command(running, '/dialog-on-paste', emptyBox);
    const before = received(running.d);
    const sent = await running.page.act({ kind: 'send', term: running.term, text: 'run it' });
    assert.equal(sent.ok, false);
    assert.match(
      sent.error ?? '',
      /^the text is in the terminal but was not sent: Claude opened a question or a dialog/,
    );
    await sleep(300);
    assert.equal(received(running.d).slice(before.length), PASTE('run it'));
  });

  test('the history search (a menu): refused, nothing written', async (t) => {
    const running = await boxedInWindow(t);
    await command(running, '/menu', (seen) => seen.kind === 'menu');
    const before = received(running.d);
    const sent = await running.page.act({ kind: 'send', term: running.term, text: 'x' });
    assert.deepEqual(
      [sent.ok, sent.error],
      [false, 'the terminal shows a menu or a search; close it there first'],
    );
    await sleep(300);
    assert.equal(received(running.d), before);
  });

  test('a draft in the box: refused, nothing written', async (t) => {
    const running = await boxedInWindow(t);
    running.page.send({ t: 'input', term: running.term, data: 'half typed' });
    await screen(
      running,
      (seen) => seen.kind === 'input' && seen.box.text === 'half typed',
      'draft',
    );
    const before = received(running.d);
    const sent = await running.page.act({ kind: 'send', term: running.term, text: 'x' });
    assert.deepEqual(
      [sent.ok, sent.error],
      [false, 'the terminal has a draft; send it or clear it there'],
    );
    assert.equal(received(running.d), before);
  });

  test('a new session id in the gap (the process took another session): Enter is not written', async (t) => {
    const running = await boxedInWindow(t);
    await command(running, '/clear-on-paste', emptyBox);
    const before = received(running.d);
    const sent = await running.page.act({ kind: 'send', term: running.term, text: 'next' });
    assert.equal(sent.ok, false);
    assert.match(sent.error ?? '', /not sent: the session in the terminal changed/);
    await sleep(300);
    assert.equal(received(running.d).slice(before.length), PASTE('next'));
  });

  test('is refused while the session waits for an answer; nothing is written', async (t) => {
    const running = await boxedInWindow(t);
    await command(running, '/waiting a question', emptyBox);
    await running.page.list((list) => openRow(list)?.attention?.reason === 'asks', 'S1 asks');
    const before = received(running.d);
    const sent = await running.page.act({
      kind: 'send',
      term: running.term,
      text: 'ignored prompt',
    });
    assert.equal(sent.ok, false);
    assert.match(sent.error ?? '', /waits for an answer/);
    await sleep(300);
    assert.equal(received(running.d), before);
  });

  test('is refused for a terminal that is not there, and for an empty prompt', async (t) => {
    const running = await boxedInWindow(t);
    const gone = await running.page.act({ kind: 'send', term: 'ffffffffffff', text: 'x' });
    assert.deepEqual([gone.ok, gone.error], [false, 'this terminal is no longer there']);
    const empty = await running.page.act({ kind: 'send', term: running.term, text: ' \n ' });
    assert.deepEqual([empty.ok, empty.error], [false, 'there is nothing to send']);
  });
});
