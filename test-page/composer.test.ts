import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import type { Browser, Page } from 'playwright';

import type { ChatMessage } from '../src/claude/chat-types.ts';
import { sleep } from '../test/helpers/keeper.ts';
import { S1, S2, S3 } from '../test/helpers/platform.ts';
import { browser, newPage } from './helpers/browser.ts';
import {
  clickRow,
  editWorld,
  PAGE_WAIT_MS,
  scriptedList,
  TERM_A,
  TERM_B,
} from './helpers/shell.ts';
import type { EditWorld } from './helpers/shell.ts';

type Row = Record<string, unknown>;

const user = (id: string, text: string, ts: number | null, v = 1): ChatMessage => ({
  id,
  v,
  ts,
  role: 'user',
  text,
});

const frame = (session: string, version: number, reset: boolean, messages: ChatMessage[]): Row => ({
  t: 'chat',
  session,
  agent: null,
  epoch: 1,
  version,
  reset,
  messages,
});

interface World {
  page: Page;
  w: EditWorld;
  list(change?: (row: Row) => void): void;
}

function listOf(change: (row: Row) => void = () => {}): Row {
  const list = scriptedList(
    [
      { id: S1, terminal: TERM_A, slot: 1 },
      { id: S2, terminal: TERM_B, slot: 2 },
      { id: S3, terminal: null, slot: null },
    ],
    [
      { id: TERM_A, slot: 1, sessionId: S1 },
      { id: TERM_B, slot: 2, sessionId: S2 },
    ],
  ) as { sections: { rows: Row[] }[] };
  for (const row of list.sections[0]?.rows ?? []) {
    change(row);
  }
  return list as unknown as Row;
}

async function world(t: TestContext, chromium: Browser): Promise<World> {
  const page = await newPage(t, chromium);
  await page.setViewportSize({ width: 1280, height: 800 });
  let change: (row: Row) => void = () => {};
  const w = await editWorld(t, page, () => listOf(change));
  return {
    page,
    w,
    list(next) {
      change = next ?? (() => {});
      w.list(() => listOf(change));
    },
  };
}

async function until<T>(read: () => Promise<T | null | false>, what: string): Promise<T> {
  const deadline = performance.now() + PAGE_WAIT_MS;
  for (;;) {
    const value = await read();
    if (value !== null && value !== false) return value;
    assert.ok(performance.now() < deadline, what);
    await sleep(25);
  }
}

async function showChat(l: World, id: string): Promise<void> {
  await clickRow(l.page, id);
  await l.page.locator('#cards .header-chat').waitFor();
  const shown = await l.page.evaluate(
    () => document.getElementById('right-zone')?.dataset['chat'] === 'on',
  );
  if (!shown) await l.page.locator('#cards .header-chat').click();
  await l.page.waitForFunction(
    () => document.getElementById('right-zone')?.dataset['chat'] === 'on',
  );
}

const box = (l: World) => l.page.locator('#chat .composer-input');
const note = (l: World) => l.page.locator('#chat .composer-note');
const pendingTexts = (l: World): Promise<string[]> =>
  l.page.evaluate(() =>
    [...document.querySelectorAll('#chat .chat-pending')].map((row) => row.textContent ?? ''),
  );
const inputsSent = (l: World): Row[] => l.w.sent.filter((message) => message['t'] === 'input');
const sends = (l: World): Row[] => l.w.acts().filter((act) => act['kind'] === 'send');

test('the composer under the chat', async (t) => {
  const chromium = await browser(t);

  await t.test(
    'it shows only with the chat, and the box is on for a running session',
    async (t) => {
      const l = await world(t, chromium);
      l.list();
      await clickRow(l.page, S1);
      assert.equal(await box(l).isVisible(), false);
      await showChat(l, S1);
      assert.equal(await box(l).isVisible(), true);
      assert.equal(await box(l).isDisabled(), false);
      assert.equal(await box(l).getAttribute('placeholder'), `Message session ${S1.slice(0, 8)}…`);
      assert.match(
        (await box(l).getAttribute('aria-description')) ?? '',
        /queues while Claude works/,
      );
      assert.equal(await note(l).isVisible(), false);
      await l.page.locator('#cards .header-chat').click();
      await until(async () => !(await box(l).isVisible()), 'the box hides with the chat');
    },
  );

  await t.test(
    'it is off with a one-line reason when the session cannot take a prompt',
    async (t) => {
      const l = await world(t, chromium);
      l.list((row) => {
        if (row['id'] === S2) {
          row['state'] = 'waiting';
          row['attention'] = { reason: 'asks', detail: null, sinceNs: null };
        }
      });
      await showChat(l, S3);
      assert.equal(await box(l).isDisabled(), true);
      assert.match((await note(l).textContent()) ?? '', /not running/);
      await showChat(l, S2);
      assert.equal(await box(l).isDisabled(), true);
      assert.match((await note(l).textContent()) ?? '', /waits for an answer/);
      l.list((row) => {
        if (row['id'] === S3) {
          row['elsewhere'] = { pid: 4242, tty: null, dir: '/home/u/project' };
          row['state'] = 'running';
        }
      });
      await showChat(l, S3);
      await until(
        async () => /outside the window/.test((await note(l).textContent()) ?? ''),
        'elsewhere',
      );
      assert.equal(await box(l).isDisabled(), true);
      l.list();
      await showChat(l, S2);
      await until(async () => !(await box(l).isDisabled()), 'S2 takes a prompt again');
      assert.equal(await note(l).isVisible(), false);
    },
  );

  await t.test(
    'Enter sends the act for the terminal, the box clears on success, and the prompt shows as pending',
    async (t) => {
      const l = await world(t, chromium);
      l.list();
      await showChat(l, S1);
      l.w.send(frame(S1, 1, true, []));
      await box(l).click();
      await l.page.keyboard.type('fix the build');
      await l.page.keyboard.press('Enter');
      const act = await l.w.act(1);
      assert.deepEqual(
        { kind: act['kind'], term: act['term'], text: act['text'] },
        { kind: 'send', term: TERM_A, text: 'fix the build' },
      );
      assert.equal(await box(l).inputValue(), 'fix the build');
      assert.equal(await box(l).evaluate((el) => (el as HTMLTextAreaElement).readOnly), true);
      assert.match((await note(l).textContent()) ?? '', /Sending/);
      l.w.answer(act, { ok: true });
      await until(async () => (await box(l).inputValue()) === '', 'the box clears');
      assert.deepEqual(await pendingTexts(l), ['fix the build']);
      assert.equal(await note(l).isVisible(), false);
      assert.deepEqual(inputsSent(l), []);

      l.w.send(frame(S1, 2, false, [user('u1', 'fix the build', Date.now() - 3_600_000, 2)]));
      await until(async () => (await pendingTexts(l)).length === 0, 'the transcript has it');
      assert.equal(
        await l.page.locator('#chat .chat-rows .chat-bubble-user').count(),
        1,
        'it shows once, as the transcript has it',
      );
    },
  );

  await t.test('a refusal keeps the text, says why, and shows no pending prompt', async (t) => {
    const l = await world(t, chromium);
    l.list();
    await showChat(l, S1);
    await box(l).click();
    await l.page.keyboard.type('hello');
    await l.page.keyboard.press('Enter');
    l.w.answer(await l.w.act(1), {
      ok: false,
      error: 'Claude waits for an answer; answer it in the terminal first',
    });
    await until(
      async () => /did not go/.test((await note(l).textContent()) ?? ''),
      'the refusal shows',
    );
    assert.match((await note(l).textContent()) ?? '', /Claude waits for an answer/);
    assert.equal(await box(l).inputValue(), 'hello');
    assert.deepEqual(await pendingTexts(l), []);
    await l.page.keyboard.type('!');
    await until(async () => !(await note(l).isVisible()), 'typing clears the refusal');
  });

  await t.test(
    'Shift+Enter adds a line, and an empty box or an IME composition sends nothing',
    async (t) => {
      const l = await world(t, chromium);
      l.list();
      await showChat(l, S1);
      await box(l).click();
      await l.page.keyboard.press('Enter');
      await l.page.keyboard.type('one');
      await l.page.keyboard.press('Shift+Enter');
      await l.page.keyboard.type('two');
      assert.equal(await box(l).inputValue(), 'one\ntwo');
      await box(l).evaluate((el) => {
        el.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Enter',
            isComposing: true,
            bubbles: true,
            cancelable: true,
          }),
        );
        el.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Enter',
            keyCode: 229,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
      await sleep(150);
      assert.deepEqual(sends(l), []);
      await l.page.keyboard.press('Enter');
      assert.equal((await l.w.act(1))['text'], 'one\ntwo');
    },
  );

  await t.test('the draft is kept for each session while switching, in memory only', async (t) => {
    const l = await world(t, chromium);
    l.list();
    await showChat(l, S1);
    await box(l).click();
    await l.page.keyboard.type('draft of one');
    await showChat(l, S2);
    assert.equal(await box(l).inputValue(), '');
    await box(l).click();
    await l.page.keyboard.type('draft of two');
    await clickRow(l.page, S1);
    await until(async () => (await box(l).inputValue()) === 'draft of one', 'S1 draft');
    await clickRow(l.page, S2);
    await until(async () => (await box(l).inputValue()) === 'draft of two', 'S2 draft');
    const stored = await l.page.evaluate(() =>
      JSON.stringify([
        Object.entries(localStorage),
        Object.entries(sessionStorage),
        document.cookie,
      ]),
    );
    assert.equal(stored.includes('draft of'), false);
  });

  await t.test(
    'a send to S1 answered after switching to S2 shows its pending prompt in S1 only',
    async (t) => {
      const l = await world(t, chromium);
      l.list();
      await showChat(l, S1);
      await box(l).click();
      await l.page.keyboard.type('for one');
      await l.page.keyboard.press('Enter');
      const act = await l.w.act(1);
      await showChat(l, S2);
      l.w.answer(act, { ok: true });
      await sleep(150);
      assert.deepEqual(await pendingTexts(l), []);
      assert.equal(await box(l).inputValue(), '');
      await clickRow(l.page, S1);
      await until(async () => (await pendingTexts(l)).length === 1, 'pending in S1');
      assert.equal(await box(l).inputValue(), '');
    },
  );

  await t.test(
    'an older message with the same text is not the send, whatever its time; the prompt stays while Claude works and goes when it is idle again',
    async (t) => {
      const l = await world(t, chromium);
      await l.page.clock.install();
      const working = (row: Row) => {
        if (row['id'] === S1) row['state'] = 'working';
      };
      l.list(working);
      await showChat(l, S1);
      l.w.send(frame(S1, 2, true, [user('u0', 'again', Date.now() + 3_600_000, 2)]));
      await box(l).click();
      await l.page.keyboard.type('again');
      await l.page.keyboard.press('Enter');
      l.w.answer(await l.w.act(1), { ok: true });
      await until(async () => (await pendingTexts(l)).length === 1, 'pending');
      await l.page.clock.fastForward('02:00');
      assert.deepEqual(await pendingTexts(l), ['again'], 'still queued after two minutes');
      l.list();
      await until(async () => (await pendingTexts(l)).length === 0, 'idle again: dropped');
    },
  );

  await t.test(
    'switching away and back during a send keeps the box read-only, and Enter sends nothing more',
    async (t) => {
      const l = await world(t, chromium);
      l.list();
      await showChat(l, S1);
      await box(l).click();
      await l.page.keyboard.type('only once');
      await l.page.keyboard.press('Enter');
      const act = await l.w.act(1);
      await showChat(l, S2);
      assert.equal(await box(l).evaluate((el) => (el as HTMLTextAreaElement).readOnly), false);
      await clickRow(l.page, S1);
      await until(async () => (await box(l).inputValue()) === 'only once', 'S1 draft back');
      assert.equal(await box(l).evaluate((el) => (el as HTMLTextAreaElement).readOnly), true);
      assert.match((await note(l).textContent()) ?? '', /Sending/);
      await box(l).focus();
      await l.page.keyboard.press('Enter');
      await sleep(150);
      assert.equal(sends(l).length, 1);
      l.w.answer(act, { ok: true });
      await until(async () => (await box(l).inputValue()) === '', 'the box clears');
    },
  );

  await t.test(
    'typed but not sent: the text stays, the line says so, no pending prompt',
    async (t) => {
      const l = await world(t, chromium);
      l.list();
      await showChat(l, S1);
      await box(l).click();
      await l.page.keyboard.type('run the tests');
      await l.page.keyboard.press('Enter');
      l.w.answer(await l.w.act(1), {
        ok: false,
        typed: true,
        error:
          'the text is in the terminal but was not sent: Claude opened a question or a dialog; check the terminal',
      });
      await until(
        async () =>
          /^The text is in the terminal but was not sent/.test((await note(l).textContent()) ?? ''),
        'the typed line',
      );
      assert.doesNotMatch((await note(l).textContent()) ?? '', /did not go/);
      assert.equal(await box(l).inputValue(), 'run the tests');
      assert.deepEqual(await pendingTexts(l), []);
    },
  );

  await t.test('a connection lost during a send says to check the terminal', async (t) => {
    const l = await world(t, chromium);
    l.list();
    await showChat(l, S1);
    await box(l).click();
    await l.page.keyboard.type('maybe sent');
    await l.page.keyboard.press('Enter');
    await l.w.act(1);
    l.w.drop();
    await until(
      async () => /connection dropped/.test((await note(l).textContent()) ?? ''),
      'the lost line',
    );
    assert.match((await note(l).textContent()) ?? '', /Check the terminal before you send again/);
    assert.equal(await box(l).inputValue(), 'maybe sent');
    assert.deepEqual(await pendingTexts(l), []);
  });

  await t.test(
    'the box turning off while it has the keyboard gives the keyboard to the chat',
    async (t) => {
      const l = await world(t, chromium);
      l.list();
      await showChat(l, S1);
      await box(l).click();
      l.list((row) => {
        if (row['id'] === S1) {
          row['state'] = 'waiting';
          row['attention'] = { reason: 'asks', detail: null, sinceNs: null };
        }
      });
      await until(async () => await box(l).isDisabled(), 'the box is off');
      await until(
        () =>
          l.page.evaluate(() => document.activeElement?.classList.contains('chat-scroll') === true),
        'the chat has the keyboard',
      );
    },
  );

  await t.test(
    'keys typed in the box never reach the terminal, and Esc moves the keyboard to the chat',
    async (t) => {
      const l = await world(t, chromium);
      l.list();
      await showChat(l, S1);
      await box(l).click();
      await l.page.keyboard.type('hello /x [A');
      for (const key of [
        'Shift+Enter',
        'Backspace',
        'ArrowLeft',
        'Tab',
        'Control+KeyA',
        'Control+KeyC',
      ]) {
        await l.page.keyboard.press(key);
      }
      assert.equal(
        await l.page.evaluate(() => document.getElementById('focus-zone')?.textContent ?? ''),
        'Focus: chat',
      );
      await sleep(150);
      assert.deepEqual(inputsSent(l), []);
      assert.match(await box(l).inputValue(), /^hello/);
      await box(l).focus();
      await l.page.keyboard.press('Escape');
      await until(
        () =>
          l.page.evaluate(() => document.activeElement?.classList.contains('chat-scroll') === true),
        'the chat has the keyboard',
      );
      assert.deepEqual(inputsSent(l), []);
      assert.deepEqual(sends(l), []);
    },
  );
});
