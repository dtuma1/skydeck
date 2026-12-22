// Restarting a session from the window (issue #166, with #188's flags) end to end on the server:
// sessions resumed into the window's terminals, real keepers running the stand-in, which ends on
// its hang-up (at once, or `/hup-late <s>` seconds later) as Claude Code does for a closed
// terminal. A page's `act restart`: one hang-up, then the session resumed as a plain resume (or
// with the flags given) in a terminal with the same number and at the same place in Open — after a
// move too, with all nine numbers taken and a tenth terminal waiting, with a terminal opened during
// the restart, in a second window, of a parked session, which stays parked and, unparked with all
// nine taken, waits at its old place before the tenth —; not marked done, an ordinary end. When it
// is given up, and when the server stops meanwhile, nothing is resumed. In the test process (A19).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TestContext } from 'node:test';

import { loadRows } from '../../src/sessions/load.ts';
import { ENDED_IN_WINDOW } from '../../src/store/types.ts';
import type { ListMessage, RowPayload } from '../../src/window/protocol.ts';
import { S1, S2, S3 } from '../helpers/platform.ts';
import { readRecords } from '../helpers/standin.ts';
import type { StandinRecord } from '../helpers/standin.ts';
import { connectTestPage, serverSandbox, hooked } from '../helpers/window.ts';
import type {
  ServerSandbox,
  ServerSandboxOptions,
  TestPage,
  TestServer,
} from '../helpers/window.ts';

const RESTARTING = 'skydeck is restarting this session';

/** Session ids 4 to 11, after the helpers' S1–S3. */
const MORE = Array.from(
  { length: 8 },
  (_, at) => `${(at + 4).toString(16).padStart(8, '0')}-1111-4111-8111-${'0'.repeat(11)}${at}`,
);
const NAMES = new Map([S1, S2, S3, ...MORE].map((id, at) => [id, `S${at + 1}`]));

function drawn(list: ListMessage, name: 'open' | 'parked' | 'week' = 'open'): string[] {
  return (list.sections.find((section) => section.name === name)?.rows ?? []).map(
    (row) => `${NAMES.get(row.id) ?? row.id}:${row.slot ?? '-'}`,
  );
}

const reads = (order: string[]) => (list: ListMessage) =>
  JSON.stringify(drawn(list)) === JSON.stringify(order);

function rowOf(list: ListMessage, sessionId: string): RowPayload | undefined {
  return list.sections.flatMap((section) => section.rows).find((row) => row.id === sessionId);
}

function termOf(list: ListMessage, sessionId: string): string {
  const term = rowOf(list, sessionId)?.terminal ?? null;
  assert.ok(term !== null, `a terminal on the row of ${NAMES.get(sessionId) ?? sessionId}`);
  return term;
}

function assertNoNumberTwice(list: ListMessage): void {
  const slots = list.terminals.flatMap((term) => (term.slot === null ? [] : [term.slot]));
  assert.equal(new Set(slots).size, slots.length, `numbers: ${slots.join(' ')}`);
}

type Start = Extract<StandinRecord, { ev: 'start' }>;

/** The stand-in's starts of `sessionId`, in order: their arguments. */
function startsOf(d: ServerSandbox, sessionId: string): string[][] {
  return readRecords(d.record)
    .filter((one): one is Start => one.ev === 'start' && one.argv.includes(sessionId))
    .map((one) => one.argv);
}

const hups = (d: ServerSandbox): number =>
  readRecords(d.record).filter((one) => one.ev === 'hup').length;

/** `list` when it passes `test` already, else the next list that does (the server sends a list only
 *  when it changed). */
async function listWhere(
  page: TestPage,
  list: ListMessage,
  test: (list: ListMessage) => boolean,
  what: string,
  timeoutMs?: number,
): Promise<ListMessage> {
  return test(list) ? list : page.list(test, what, timeoutMs);
}

/** Waits until the stand-in has recorded `count` starts of `sessionId`. */
async function untilStarts(d: ServerSandbox, sessionId: string, count: number): Promise<void> {
  const deadline = performance.now() + 15_000;
  while (startsOf(d, sessionId).length < count) {
    assert.ok(performance.now() < deadline, `${count} starts of ${NAMES.get(sessionId)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** `/hup-late <seconds>` typed into terminal `term`, once its stand-in has read it (a hang-up sent
 *  before that would end the program at once). */
async function hupLate(
  page: TestPage,
  d: ServerSandbox,
  term: string,
  seconds: number,
): Promise<void> {
  const before = readRecords(d.record).filter((one) => one.ev === 'hup-late').length;
  page.send({ t: 'input', term, data: `/hup-late ${seconds}\r` });
  const deadline = performance.now() + 15_000;
  while (readRecords(d.record).filter((one) => one.ev === 'hup-late').length <= before) {
    assert.ok(performance.now() < deadline, `/hup-late ${seconds} read`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function resume(page: TestPage, sessionId: string): Promise<void> {
  const result = await page.act({ kind: 'resume', sessionId, cols: 80, rows: 24 });
  assert.equal(result.ok, true, JSON.stringify(result));
}

/** `sessions` resumed in this order, each in a terminal of the window (numbers 1, 2, …). */
async function started(
  t: TestContext,
  sessions: readonly string[],
  options: ServerSandboxOptions & { focused?: boolean } = {},
): Promise<{ d: ServerSandbox; server: TestServer; page: TestPage; list: ListMessage }> {
  const { focused, ...sandbox } = options;
  const d = serverSandbox(t, sandbox);
  for (const id of [S1, S2, S3, ...MORE]) d.resumable(id);
  const server = await d.start();
  const page = await connectTestPage(t, d, server.server, focused === undefined ? {} : { focused });
  for (const sessionId of sessions) await resume(page, sessionId);
  const order = sessions.map((id, at) => `${NAMES.get(id)}:${at < 9 ? at + 1 : '-'}`);
  const list = await page.list(
    (candidate) =>
      reads(order)(candidate) &&
      sessions.every((id) => rowOf(candidate, id)?.state !== 'not-running'),
    `Open reads ${order.join(' ')}, every session running`,
  );
  return { d, server, page, list };
}

/** A list in which `sessionId` runs again in a terminal other than `old`. */
async function runsAgain(page: TestPage, sessionId: string, old: string): Promise<ListMessage> {
  return page.list(
    (list) => {
      const row = rowOf(list, sessionId);
      return (
        row !== undefined &&
        row.terminal !== null &&
        row.terminal !== old &&
        row.state !== 'not-running' &&
        !list.terminals.some((one) => one.id === old)
      );
    },
    `${NAMES.get(sessionId)} running again in a new terminal, the old one gone`,
  );
}

describe('restarting a session from the window (#166)', () => {
  test('with other flags, then plainly: one hang-up each, the same number and place, the flags given and then those passed on; not done, an ordinary end; the header’s flags follow', async (t) => {
    const { d, page, list } = await started(t, [S1, S2, S3]);
    page.view({ selected: S2 });
    const old = termOf(list, S2);
    const flagged = await page.act(
      { kind: 'restart', term: old, sessionId: S2, flags: '--model example' },
      20_000,
    );
    assert.deepEqual(
      [flagged.ok, flagged.ended, flagged.sessionId, flagged.error],
      [true, true, S2, null],
      JSON.stringify(flagged),
    );
    const again = await runsAgain(page, S2, old);
    assert.deepEqual(drawn(again), ['S1:1', 'S2:2', 'S3:3']);
    assertNoNumberTwice(again);
    assert.deepEqual(startsOf(d, S2).at(-1), hooked(d, ['--resume', S2, '--model', 'example']));
    await listWhere(
      page,
      again,
      (candidate) =>
        JSON.stringify(candidate.selected?.launchFlags) === JSON.stringify(['--model', 'example']),
      'the header says --model example once the stand-in has started',
    );
    // Plainly: the flags of the latest start are passed on.
    const next = termOf(again, S2);
    const plain = await page.act({ kind: 'restart', term: next, sessionId: S2 }, 20_000);
    assert.deepEqual([plain.ok, plain.ended], [true, true], JSON.stringify(plain));
    const third = await runsAgain(page, S2, next);
    assert.deepEqual(drawn(third), ['S1:1', 'S2:2', 'S3:3']);
    assert.deepEqual(startsOf(d, S2).at(-1), hooked(d, ['--resume', S2, '--model', 'example']));
    assert.equal(hups(d), 2, 'one hang-up per restart');
    assert.equal(d.deck.store.meta(S2)?.doneAtNs ?? null, null, 'never marked done');
    const ends = d.deck.store
      .events()
      .filter((event) => event.sessionId === S2 && event.rawDetail === ENDED_IN_WINDOW);
    assert.equal(ends.length, 2, 'each end recorded as one the user asked for');
    const row = loadRows(d.deck).find((one) => one.id === S2);
    assert.deepEqual(row?.marks, [], 'never ended unexpectedly');
  });

  test('after a move (Open’s order kept): the restarted row keeps its place and number', async (t) => {
    const { d, page, list } = await started(t, [S1, S2, S3]);
    const moved = await page.act({ kind: 'reorder', sessionId: S3, direction: 'up' });
    assert.equal(moved.ok, true, JSON.stringify(moved));
    await page.list(reads(['S1:1', 'S3:2', 'S2:3']), 'moved');
    const order = d.deck.store.getKv('window_open_order');
    const old = termOf(list, S3);
    const result = await page.act({ kind: 'restart', term: old, sessionId: S3 }, 20_000);
    assert.equal(result.ok, true, JSON.stringify(result));
    const again = await runsAgain(page, S3, old);
    assert.deepEqual(drawn(again), ['S1:1', 'S3:2', 'S2:3']);
    assert.equal(d.deck.store.getKv('window_open_order'), order, 'the kept order unchanged');
  });

  test('all nine numbers taken and a tenth terminal waiting (#189: a freed number goes to it): the restart keeps its number, which nobody gets meanwhile; a terminal opened during the restart takes another number freed meanwhile, never the held one', async (t) => {
    const ten = [S1, S2, S3, ...MORE.slice(0, 7)];
    const { d, page, list } = await started(t, ten);
    const fourth = termOf(list, MORE[0] as string);
    const numberOf = (candidate: ListMessage, name: string): string | undefined =>
      new Map(drawn(candidate).map((one) => one.split(':') as [string, string])).get(name);
    // S7's program ends: its number goes to the tenth terminal at once (#189).
    page.send({ t: 'input', term: termOf(list, MORE[3] as string), data: '/exit\r' });
    await page.list((candidate) => numberOf(candidate, 'S10') === '7', 'S10 took number 7');
    await hupLate(page, d, fourth, 3);
    const restarting = page.act(
      { kind: 'restart', term: fourth, sessionId: MORE[0] as string },
      30_000,
    );
    await page.list(
      (candidate) =>
        candidate.terminals.some((one) => one.id === fourth && one.restarting === true),
      'S4 restarting',
    );
    // S11 opened during the restart: every number is taken (4 is held), so it waits.
    await resume(page, MORE[7] as string);
    const waiting = await page.list(
      (candidate) => numberOf(candidate, 'S11') === '-',
      'S11 waits for a number',
    );
    assert.ok(waiting.terminals.some((one) => one.id === fourth && one.restarting === true));
    // S9's program ends during the restart: S11 takes 9, never the held 4.
    page.send({ t: 'input', term: termOf(list, MORE[5] as string), data: '/exit\r' });
    const nine = await page.list(
      (candidate) => numberOf(candidate, 'S11') === '9',
      'S11 took number 9',
    );
    assert.ok(
      nine.terminals.some((one) => one.id === fourth && one.restarting === true),
      'while S4 was still restarting',
    );
    const result = await restarting;
    assert.equal(result.ok, true, JSON.stringify(result));
    const after = await runsAgain(page, MORE[0] as string, fourth);
    assert.deepEqual(
      ['S4', 'S10', 'S11'].map((name) => numberOf(after, name)),
      ['4', '7', '9'],
    );
    assertNoNumberTwice(after);
  });

  test('a second window: its list shows the new terminal on the session’s row, with its number', async (t) => {
    const { d, server, page, list } = await started(t, [S1, S2]);
    const other = await connectTestPage(t, d, server.server, { view: { selected: S1 } });
    const old = termOf(list, S1);
    await other.list((candidate) => rowOf(candidate, S1)?.terminal === old, 'the second window');
    const result = await page.act({ kind: 'restart', term: old, sessionId: S1 }, 20_000);
    assert.equal(result.ok, true, JSON.stringify(result));
    const seen = await runsAgain(other, S1, old);
    assert.deepEqual(drawn(seen), ['S1:1', 'S2:2']);
    assert.equal(seen.selected?.sessionId, S1);
  });

  test('one at a time: while a restart waits for the end, a second restart, an end, a resume, a done mark and Close are refused', async (t) => {
    const { d, page, list } = await started(t, [S1]);
    const old = termOf(list, S1);
    await hupLate(page, d, old, 2);
    const first = page.act({ kind: 'restart', term: old, sessionId: S1 }, 30_000);
    await page.list(
      (candidate) => candidate.terminals.some((one) => one.id === old && one.restarting === true),
      'S1 restarting',
    );
    for (const action of [
      { kind: 'restart' as const, term: old, sessionId: S1 },
      { kind: 'end-session' as const, term: old, sessionId: S1 },
      { kind: 'resume' as const, sessionId: S1, cols: 80, rows: 24 },
      { kind: 'done' as const, sessionId: S1 },
      { kind: 'close-terminal' as const, term: old },
    ]) {
      const answer = await page.act(action);
      assert.deepEqual([answer.ok, answer.error], [false, RESTARTING], action.kind);
    }
    assert.equal((await first).ok, true);
    await untilStarts(d, S1, 2);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(hups(d), 1);
    assert.equal(startsOf(d, S1).length, 2, 'one resume');
  });
});

describe('restarting a parked session (#166 with F44)', () => {
  test('a parked session that runs in a terminal of the window is restarted as any other: it stays parked (a start brings no session back, as after an end and a plain resume), its terminals hold no number through the restart, and the other numbers are untouched; unparked, it takes the lowest free number', async (t) => {
    const { d, page, list } = await started(t, [S1, S2]);
    const old = termOf(list, S1);
    const parked = await page.act({ kind: 'park', sessionId: S1 });
    assert.equal(parked.ok, true, JSON.stringify(parked));
    const before = await page.list(
      (candidate) =>
        JSON.stringify(drawn(candidate, 'parked')) === JSON.stringify(['S1:-']) &&
        candidate.terminals.some((one) => one.id === old && one.slot === null),
      'S1 under Parked, its terminal without a number',
    );
    assert.deepEqual(drawn(before), ['S2:2']);
    assert.equal(rowOf(before, S1)?.endable, true, 'it can be ended, so restarted');
    const parkedAt = d.deck.store.meta(S1)?.parkedAtNs ?? null;
    assert.notEqual(parkedAt, null);
    const result = await page.act({ kind: 'restart', term: old, sessionId: S1 }, 20_000);
    assert.deepEqual([result.ok, result.ended], [true, true], JSON.stringify(result));
    const after = await page.list((candidate) => {
      const row = rowOf(candidate, S1);
      return (
        row !== undefined &&
        row.terminal !== null &&
        row.terminal !== old &&
        row.state !== 'not-running' &&
        !candidate.terminals.some((one) => one.id === old)
      );
    }, 'S1 running again in a new terminal');
    assert.deepEqual(drawn(after, 'parked'), ['S1:-'], 'still parked, no number');
    assert.deepEqual(drawn(after), ['S2:2']);
    const next = termOf(after, S1);
    assert.equal(after.terminals.find((one) => one.id === next)?.slot, null);
    assert.equal(d.deck.store.meta(S1)?.parkedAtNs ?? null, parkedAt, 'the mark untouched');
    assert.equal(rowOf(after, S1)?.parked, true);
    // Unparked, it takes the lowest free number, as any terminal leaving the withheld ones.
    const unparked = await page.act({ kind: 'unpark', sessionId: S1 });
    assert.equal(unparked.ok, true, JSON.stringify(unparked));
    const back = await page.list(
      (candidate) => drawn(candidate).includes('S1:1'),
      'S1 back under Open with number 1',
    );
    assertNoNumberTwice(back);
  });

  test('nine numbers taken and a tenth terminal waiting (#189): a parked session restarted and then unparked stands without a number at its old place, before the tenth, so it is the first that waits and takes the next freed number', async (t) => {
    const { d, page, list } = await started(t, [S1, S2, S3, ...MORE.slice(0, 7)]);
    const numberOf = (candidate: ListMessage, name: string): string | undefined =>
      new Map(drawn(candidate).map((one) => one.split(':') as [string, string])).get(name);
    const old = termOf(list, S1);
    // Parked: S1's number 1 goes to the terminal that waited, S10 (#189).
    const parked = await page.act({ kind: 'park', sessionId: S1 });
    assert.equal(parked.ok, true, JSON.stringify(parked));
    await page.list(
      (candidate) =>
        JSON.stringify(drawn(candidate, 'parked')) === JSON.stringify(['S1:-']) &&
        numberOf(candidate, 'S10') === '1',
      'S1 under Parked, S10 took number 1',
    );
    // The tenth: S11, opened before the restart, so S1's next terminal is opened after it.
    await resume(page, MORE[7] as string);
    await page.list((candidate) => numberOf(candidate, 'S11') === '-', 'S11 waits for a number');
    const result = await page.act({ kind: 'restart', term: old, sessionId: S1 }, 20_000);
    assert.deepEqual([result.ok, result.ended], [true, true], JSON.stringify(result));
    const after = await page.list((candidate) => {
      const row = rowOf(candidate, S1);
      return (
        row !== undefined &&
        row.terminal !== null &&
        row.terminal !== old &&
        row.state !== 'not-running' &&
        !candidate.terminals.some((one) => one.id === old)
      );
    }, 'S1 running again in a new terminal');
    assert.deepEqual(drawn(after, 'parked'), ['S1:-'], 'still parked, no number');
    const next = termOf(after, S1);
    const opened = (id: string): bigint =>
      BigInt(after.terminals.find((one) => one.id === id)?.openedNs ?? '0');
    assert.ok(
      opened(next) > opened(termOf(after, MORE[7] as string)),
      'S1’s next terminal was opened after the tenth’s',
    );
    // Unparked: no number is free, so it waits, at its old place (the restart kept it): before S11.
    const unparked = await page.act({ kind: 'unpark', sessionId: S1 });
    assert.equal(unparked.ok, true, JSON.stringify(unparked));
    const back = await page.list(
      (candidate) => drawn(candidate).includes('S1:-'),
      'S1 back under Open without a number',
    );
    assert.deepEqual(drawn(back).slice(-2), ['S1:-', 'S11:-'], drawn(back).join(' '));
    // S5's program ends: its number goes to the first that waits, S1, not the tenth.
    page.send({ t: 'input', term: termOf(back, MORE[1] as string), data: '/exit\r' });
    const given = await page.list(
      (candidate) => numberOf(candidate, 'S1') === '5',
      'S1 took number 5',
    );
    assert.equal(numberOf(given, 'S11'), '-', 'the tenth still waits');
    assertNoNumberTwice(given);
    assert.equal(d.deck.store.meta(S1)?.parkedAtNs ?? null, null, 'unparked');
  });
});

describe('restarting a session makes no noise (#166)', () => {
  test('a session restarted in the middle of a turn: no notification, no attention mark, before or after; a program that crashes beside it does notify (the check is not vacuous)', async (t) => {
    // No page has focus: a session that starts to need you is notified to this one (S2 13).
    const { page, list } = await started(t, [S1, S2], { focused: false });
    const old = termOf(list, S1);
    page.send({ t: 'input', term: old, data: '/busy\r' });
    await page.list((candidate) => rowOf(candidate, S1)?.state === 'working', 'S1 working');
    const result = await page.act({ kind: 'restart', term: old, sessionId: S1 }, 20_000);
    assert.equal(result.ok, true, JSON.stringify(result));
    const again = await runsAgain(page, S1, old);
    // Several looks of attention (one a second) and refreshes after the restart.
    await new Promise((resolve) => setTimeout(resolve, 3000));
    page.view({});
    const later = await page.list(() => true, 'a list after the looks');
    for (const seen of [again, later]) {
      assert.equal(rowOf(seen, S1)?.attention, null, 'S1 needs nothing');
      assert.equal(seen.needYou.count, 0);
    }
    const notifies = (): string[] =>
      page.all.flatMap((one) =>
        'text' in one && one.text.t === 'notify' ? [one.text.sessionId] : [],
      );
    assert.deepEqual(notifies(), [], 'no notification');
    // The control: S2's program crashes (no end of its own): it needs you, and this page hears it.
    page.send({ t: 'input', term: termOf(list, S2), data: '/fail 1\r' });
    const notified = await page.next('notify', 'the crash of S2 notified', 20_000);
    assert.equal(notified.sessionId, S2);
    assert.deepEqual(notifies(), [S2], 'nothing for S1');
  });
});

describe('restarting a session: when it does not work (#166)', () => {
  test('not ended within the wait: given up and said so; the session runs on with its number; its later end is an ordinary one, nothing resumed', async (t) => {
    const { d, page, list } = await started(t, [S1, S2], {
      env: { SKYDECK_TEST_END_WAIT_MS: '1000' },
      focused: false,
    });
    const old = termOf(list, S1);
    await hupLate(page, d, old, 3);
    const result = await page.act({ kind: 'restart', term: old, sessionId: S1 }, 20_000);
    assert.deepEqual(
      [result.ok, result.ended, result.error],
      [
        false,
        false,
        'it has not ended within 10 seconds; if it ends later, resume it from its bar',
      ],
    );
    const running = await page.list(
      (candidate) => !candidate.terminals.some((one) => one.restarting === true),
      'no longer restarting',
    );
    assert.deepEqual(drawn(running), ['S1:1', 'S2:2']);
    // Its ended terminal is there, with its bar, under Recent without a number.
    await page.list(
      (candidate) =>
        candidate.terminals.some((one) => one.id === old && one.state === 'ended') &&
        rowOf(candidate, S1)?.terminal === old &&
        drawn(candidate, 'week').includes('S1:-'),
      'its program ended later: its ended terminal under Recent',
      15_000,
    );
    assert.equal(startsOf(d, S1).length, 1, 'never resumed');
    assert.equal(d.deck.store.meta(S1)?.doneAtNs ?? null, null);
    const deadline = performance.now() + 10_000;
    while (
      !d.deck.store
        .events()
        .some((event) => event.sessionId === S1 && event.rawDetail === ENDED_IN_WINDOW)
    ) {
      assert.ok(performance.now() < deadline, 'its end recorded as one the user asked for');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    // Within 60 s of the hang-up its end is the user's: it needs nothing, and nobody is told.
    await new Promise((resolve) => setTimeout(resolve, 3000));
    page.view({});
    const later = await page.list(() => true, 'a list after the looks');
    assert.equal(rowOf(later, S1)?.attention ?? null, null);
    assert.equal(
      page.all.some((one) => 'text' in one && one.text.t === 'notify'),
      false,
      'no notification',
    );
  });

  test('a given-up restart is followed for a time only: an end after it is an ordinary one, which needs you and is notified', async (t) => {
    // The 60 s of the product, shortened to 2 s; the program ends 4 s after its hang-up.
    const { d, page, list } = await started(t, [S1, S2], {
      env: { SKYDECK_TEST_END_WAIT_MS: '1000', SKYDECK_TEST_RESTART_FOLLOW_MS: '2000' },
      focused: false,
    });
    const old = termOf(list, S1);
    await hupLate(page, d, old, 4);
    const result = await page.act({ kind: 'restart', term: old, sessionId: S1 }, 20_000);
    assert.deepEqual([result.ok, result.ended], [false, false]);
    const notified = await page.next('notify', 'the late end notified', 30_000);
    assert.equal(notified.sessionId, S1);
    assert.equal(
      d.deck.store
        .events()
        .some((event) => event.sessionId === S1 && event.rawDetail === ENDED_IN_WINDOW),
      false,
      'not recorded as the user’s end',
    );
    assert.equal(startsOf(d, S1).length, 1, 'never resumed');
  });

  test('the server stops while the program ends: after its next start the terminal is an ordinary ended one without a number, and nothing resumes the session', async (t) => {
    const { d, server, page, list } = await started(t, [S1, S2]);
    const old = termOf(list, S1);
    await hupLate(page, d, old, 3);
    void page.act({ kind: 'restart', term: old, sessionId: S1 }, 30_000).catch(() => {});
    await page.list(
      (candidate) => candidate.terminals.some((one) => one.id === old && one.restarting === true),
      'S1 restarting',
    );
    await server.server.stop('the test restarts it');
    const again = await d.start();
    const later = await connectTestPage(t, d, again.server);
    const ended = await later.list(
      (candidate) =>
        candidate.terminals.some((one) => one.id === old && one.state === 'ended') &&
        rowOf(candidate, S1)?.terminal === old &&
        JSON.stringify(drawn(candidate)) === JSON.stringify(['S2:2']),
      'its terminal found, its program ended, S1 under Recent',
      20_000,
    );
    const term = ended.terminals.find((one) => one.id === old);
    assert.deepEqual([term?.slot, term?.restarting], [null, undefined]);
    assert.ok(drawn(ended, 'week').includes('S1:-'));
    await new Promise((resolve) => setTimeout(resolve, 2000));
    assert.equal(startsOf(d, S1).length, 1, 'nothing resumed it');
    assert.equal(d.deck.store.meta(S1)?.doneAtNs ?? null, null);
  });
});

describe("a restart keeps the session's shell (issue #199, S2 7.10)", () => {
  test('A6: after act restart the same shell, with the same program, belongs to the new terminal', async (t) => {
    const { server, page, list } = await started(t, [S1]);
    const old = termOf(list, S1);
    const opened = await page.act({ kind: 'shell', term: old, cols: 80, rows: 12 });
    assert.equal(opened.ok, true, JSON.stringify(opened));
    const [shell, ...more] = server.server.hub.shells?.() ?? [];
    assert.ok(shell !== undefined && shell.program !== null && shell.of === old);
    assert.deepEqual(more, []);

    const result = await page.act({ kind: 'restart', term: old, sessionId: S1 }, 20_000);
    assert.deepEqual([result.ok, result.ended], [true, true], JSON.stringify(result));
    const again = await runsAgain(page, S1, old);
    const next = termOf(again, S1);

    const after = await listWhere(
      page,
      again,
      (candidate) => (candidate.shells ?? []).some((one) => one.of === next),
      'the shell under the new terminal',
    );
    assert.deepEqual(
      (after.shells ?? []).map((one) => [one.id, one.of]),
      [[shell.id, next]],
    );
    const moved = (server.server.hub.shells?.() ?? []).find((one) => one.id === shell.id);
    assert.deepEqual(moved?.program, shell.program, 'the same program');
    assert.equal(moved?.of, next);
  });
});
