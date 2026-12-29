import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import type { Browser, Page } from 'playwright';

import type { PromptPayload } from '../src/window/protocol.ts';
import { sleep } from '../test/helpers/keeper.ts';
import { S1, S2 } from '../test/helpers/platform.ts';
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

const BASH: PromptPayload = {
  id: '00000000000000a1',
  kind: 'permission',
  agent: null,
  agentType: null,
  tool: 'Bash',
  summary: 'ls -a',
  input: 'ls -a',
  more: 0,
  description: 'List the files',
  fields: [],
  unsandboxed: false,
  hidden: false,
  allow: true,
  always: ['always allow Bash(ls:*) (local settings)'],
};
const ASK: PromptPayload = {
  id: '00000000000000b2',
  kind: 'question',
  agent: 'sub1',
  agentType: 'Explore',
  questions: [
    {
      question: 'Which colour?',
      header: 'Colour',
      multiSelect: false,
      options: [
        { label: 'Red', description: 'warm' },
        { label: 'Blue', description: null },
      ],
    },
    {
      question: 'Which sizes?',
      header: null,
      multiSelect: true,
      options: [
        { label: 'S', description: null },
        { label: 'M', description: null },
      ],
    },
  ],
};

interface World {
  page: Page;
  w: EditWorld;
  prompt(session: string, prompt: PromptPayload | null): void;
}

function listOf(waiting: boolean, shell: boolean): Row {
  const list = scriptedList(
    [
      { id: S1, terminal: TERM_A, slot: 1 },
      { id: S2, terminal: TERM_B, slot: 2 },
    ],
    [
      { id: TERM_A, slot: 1, sessionId: S1 },
      { id: TERM_B, slot: 2, sessionId: S2 },
    ],
    null,
    shell ? [{ id: '0000000000cc', of: TERM_A }] : undefined,
  ) as { sections: { rows: Row[] }[] };
  for (const row of list.sections[0]?.rows ?? []) {
    if (waiting) {
      row['state'] = 'waiting';
      row['attention'] = { reason: 'asks', detail: null, sinceNs: null };
    }
  }
  return list as unknown as Row;
}

async function world(
  t: TestContext,
  chromium: Browser,
  waiting = true,
  shell = false,
): Promise<World> {
  const page = await newPage(t, chromium);
  await page.setViewportSize({ width: 1280, height: 800 });
  const w = await editWorld(t, page, () => listOf(waiting, shell));
  return {
    page,
    w,
    prompt(session, prompt) {
      w.send({ t: 'prompt', session, prompt });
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

async function showTerminal(l: World, id: string): Promise<void> {
  await clickRow(l.page, id);
  await l.page.waitForFunction(
    (term) => document.getElementById('right-zone')?.dataset['paneTerm'] === term,
    id === S1 ? TERM_A : TERM_B,
  );
}

const panel = (l: World) => l.page.locator('#right-zone .answer');
const yes = (l: World) => panel(l).getByRole('button', { name: 'Yes', exact: true });
const option = (l: World, name: RegExp) => panel(l).getByRole('radio', { name });
const settled = (l: World): Promise<void> =>
  l.page.locator('.answer:not([data-settling])').waitFor({ timeout: PAGE_WAIT_MS });
const answers = (l: World): Row[] => l.w.acts().filter((act) => act['kind'] === 'answer');
const nthAnswer = (l: World, n: number): Promise<Row> =>
  until(async () => answers(l)[n - 1] ?? null, `answer act ${n}`);

test('the answer panel above the composer', async (t) => {
  const chromium = await browser(t);

  await t.test(
    'a permission request: the tool, the command, the numbered options, No and Yes',
    async (t) => {
      const l = await world(t, chromium);
      await showChat(l, S1);
      assert.equal(await panel(l).isVisible(), false);
      assert.match(
        (await l.page.locator('#chat .composer-note').textContent()) ?? '',
        /Answer it in the terminal/,
      );

      l.prompt(S1, BASH);
      await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
      assert.equal(await panel(l).locator('.answer-title').textContent(), 'Allow Bash?');
      assert.equal(await panel(l).locator('.answer-code').textContent(), 'ls -a');
      assert.equal(await panel(l).locator('.answer-description').textContent(), 'List the files');
      assert.deepEqual(await panel(l).locator('.answer-actions button').allTextContents(), [
        'Answer in the terminal',
        'No',
        'Yes',
      ]);
      assert.deepEqual(await panel(l).locator('.answer-option').allTextContents(), [
        '1. Yes',
        '2. Yes, and always allow Bash(ls:*) (local settings)',
      ]);
      assert.equal(await l.page.locator('#chat .composer-input').isDisabled(), true);
      assert.match(
        (await l.page.locator('#chat .composer-input').getAttribute('placeholder')) ?? '',
        /Answer it above, or in the terminal/,
      );
      assert.equal(await l.page.locator('#chat .composer-note').isVisible(), false);

      await settled(l);
      assert.equal(await yes(l).isDisabled(), true, 'nothing is picked');
      await option(l, /always allow/).check();
      await yes(l).click();
      const sent = await nthAnswer(l, 1);
      assert.deepEqual(
        { session: sent['session'], prompt: sent['prompt'], decision: sent['decision'] },
        { session: S1, prompt: BASH.id, decision: { kind: 'allow-always' } },
      );
      assert.equal(await panel(l).getByRole('button', { name: 'No' }).isDisabled(), true);
      l.w.answer(sent, { ok: true });
      await until(
        async () =>
          (await panel(l).locator('.answer-status').textContent()) === 'Answered. Claude goes on.',
        'answered',
      );
      l.prompt(S1, null);
      await until(async () => !(await panel(l).isVisible()), 'the panel goes with the prompt');
    },
  );

  await t.test('one option when the request offers no rule; No sends deny', async (t) => {
    const l = await world(t, chromium);
    await showChat(l, S1);
    l.prompt(S1, { ...BASH, always: [] });
    await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
    assert.deepEqual(await panel(l).locator('.answer-option').allTextContents(), ['1. Yes']);
    await panel(l).getByRole('button', { name: 'No' }).click();
    assert.deepEqual((await nthAnswer(l, 1))['decision'], { kind: 'deny' });
  });

  await t.test(
    'every other field of a Bash input shows, outside the sandbox flagged; a cut one offers no Allow',
    async (t) => {
      const l = await world(t, chromium);
      await showChat(l, S1);
      l.prompt(S1, {
        ...BASH,
        fields: [
          { key: 'dangerouslyDisableSandbox', value: 'true' },
          { key: 'timeout', value: '5000' },
        ],
        unsandboxed: true,
      });
      await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
      assert.equal(
        await panel(l).locator('.answer-warning').textContent(),
        'Runs outside the sandbox',
      );
      assert.deepEqual(await panel(l).locator('.answer-fields dt').allTextContents(), [
        'dangerouslyDisableSandbox',
        'timeout',
      ]);
      assert.deepEqual(await panel(l).locator('.answer-fields dd').allTextContents(), [
        'true',
        '5000',
      ]);

      l.prompt(S1, { ...BASH, id: '00000000000000c3', more: 40, allow: false, always: [] });
      await until(
        async () => (await panel(l).locator('.answer-more').count()) === 1,
        'the cut prompt',
      );
      assert.deepEqual(await panel(l).locator('.answer-actions button').allTextContents(), [
        'Answer in the terminal',
        'No',
      ]);
      await panel(l).getByRole('button', { name: 'Answer in the terminal' }).click();
      assert.deepEqual((await nthAnswer(l, 1))['decision'], { kind: 'terminal' });
    },
  );

  await t.test(
    'a character that can hide or reorder text shows as <U+XXXX>, and the panel offers no Allow',
    async (t) => {
      const l = await world(t, chromium);
      await showChat(l, S1);
      l.prompt(S1, {
        ...BASH,
        tool: 'Ba\u202esh',
        summary: 'ls \u202e; rm -rf ~',
        input: 'ls \u202e; rm -rf ~',
        fields: [{ key: 'timeout', value: '5\u2066' }],
      });
      await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
      assert.equal(await panel(l).locator('.answer-title').textContent(), 'Allow Ba<U+202E>sh?');
      assert.equal(await panel(l).locator('.answer-code').textContent(), 'ls <U+202E>; rm -rf ~');
      assert.deepEqual(await panel(l).locator('.answer-fields dd').allTextContents(), [
        '5<U+2066>',
      ]);
      assert.match(
        (await panel(l).locator('.answer-hidden').textContent()) ?? '',
        /can hide or reorder text/,
      );
      assert.deepEqual(await panel(l).locator('.answer-actions button').allTextContents(), [
        'Answer in the terminal',
        'No',
      ]);
    },
  );

  await t.test('a stale answer says so, and the panel can be answered again', async (t) => {
    const l = await world(t, chromium);
    await showChat(l, S1);
    l.prompt(S1, BASH);
    await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
    await settled(l);
    await option(l, /^1\. Yes/).check();
    await yes(l).click();
    l.w.answer(await nthAnswer(l, 1), {
      ok: false,
      error: 'Claude no longer asks this; look at the terminal',
    });
    const status = panel(l).locator('.answer-status');
    await until(async () => (await status.getAttribute('data-kind')) === 'error', 'the error');
    assert.equal(
      await status.textContent(),
      'The answer did not go: Claude no longer asks this; look at the terminal.',
    );
    assert.equal(await yes(l).isDisabled(), false);
  });

  await t.test(
    'a question: one pick, several picks, an own answer and a note; Submit waits for every answer',
    async (t) => {
      const l = await world(t, chromium);
      await showChat(l, S1);
      l.prompt(S1, ASK);
      await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
      assert.equal(await panel(l).locator('.answer-title').textContent(), 'Claude asks');
      assert.equal(await panel(l).locator('.answer-agent').textContent(), 'asked by Explore');
      assert.equal(
        await l.page.locator('#chat .composer-input').getAttribute('placeholder'),
        'A subagent asks something. Answer it above.',
      );
      const submit = panel(l).getByRole('button', { name: 'Submit' });
      assert.equal(await submit.isDisabled(), true);

      await settled(l);
      await panel(l).getByRole('radio', { name: /Red/ }).check();
      await panel(l).getByRole('radio', { name: /Blue/ }).check();
      assert.equal(await submit.isDisabled(), true, 'the second question has no answer yet');
      await panel(l).getByRole('checkbox', { name: 'S' }).check();
      await panel(l).getByRole('checkbox', { name: 'M' }).check();
      await panel(l).getByRole('checkbox', { name: 'S' }).uncheck();
      await panel(l).getByRole('textbox', { name: 'Your own answer: Which sizes?' }).fill('XL');
      await panel(l)
        .getByRole('textbox', { name: /Note to Claude.*Which colour/ })
        .fill('darker');
      await until(async () => !(await submit.isDisabled()), 'Submit is on');
      await submit.click();
      assert.deepEqual((await nthAnswer(l, 1))['decision'], {
        kind: 'answers',
        answers: [
          { labels: ['Blue'], other: null, note: 'darker' },
          { labels: ['M'], other: 'XL', note: null },
        ],
      });
    },
  );

  await t.test('an own answer in a single-choice question replaces the pick', async (t) => {
    const l = await world(t, chromium);
    await showChat(l, S1);
    l.prompt(S1, ASK);
    await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
    await settled(l);
    await panel(l).getByRole('radio', { name: /Red/ }).check();
    await panel(l).getByRole('textbox', { name: 'Your own answer: Which colour?' }).fill('Teal');
    assert.equal(await panel(l).getByRole('radio', { name: /Red/ }).isChecked(), false);
    for (const box of await panel(l).locator('.answer-other, .answer-note').all()) {
      assert.equal(await box.getAttribute('maxlength'), '2730', 'within the answer’s 8 KiB');
    }
    await panel(l).getByRole('checkbox', { name: 'S' }).check();
    await panel(l).getByRole('button', { name: 'Submit' }).click();
    assert.deepEqual((await nthAnswer(l, 1))['decision'], {
      kind: 'answers',
      answers: [
        { labels: [], other: 'Teal', note: null },
        { labels: ['S'], other: null, note: null },
      ],
    });
  });

  await t.test(
    'the panel itself takes the keyboard, never a button, only if the chat had it',
    async (t) => {
      const l = await world(t, chromium);
      await showChat(l, S1);
      await l.page.locator('#chat .chat-scroll').focus();
      l.prompt(S1, BASH);
      await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
      await until(
        async () => l.page.evaluate(() => document.activeElement?.classList.contains('answer')),
        'the panel has the keyboard',
      );
      await l.page.keyboard.press('Tab');
      assert.equal(
        await l.page.evaluate(() => document.activeElement?.classList.contains('answer-code')),
        true,
      );

      l.prompt(S1, null);
      await until(async () => !(await panel(l).isVisible()), 'gone');
      await l.page.locator('#list').focus();
      l.prompt(S1, { ...BASH, id: '00000000000000c3' });
      await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
      assert.equal(
        await l.page.evaluate(() => document.activeElement?.closest('.answer') ?? null),
        null,
      );
    },
  );

  await t.test(
    'Enter or Space held in the composer as a prompt shows answers nothing',
    async (t) => {
      const l = await world(t, chromium);
      await showChat(l, S1);
      await l.page.locator('#chat .composer-input').focus();
      await l.page.keyboard.down('Enter');
      l.prompt(S1, BASH);
      const until800 = performance.now() + 800;
      while (performance.now() < until800) {
        await l.page.keyboard.down('Enter');
        await sleep(20);
      }
      await l.page.keyboard.up('Enter');
      await l.page.keyboard.down(' ');
      await l.page.keyboard.up(' ');
      await l.page.keyboard.press('Enter');
      await sleep(200);
      assert.equal(await panel(l).isVisible(), true);
      assert.deepEqual(answers(l), []);
    },
  );

  await t.test(
    'a click on a prompt that just replaced another does nothing; after a moment it works',
    async (t) => {
      const l = await world(t, chromium);
      await showChat(l, S1);
      l.prompt(S1, BASH);
      const allow = yes(l);
      await settled(l);
      await option(l, /^1\. Yes/).check();
      await until(async () => !(await allow.isDisabled()), 'Yes is on');
      const box = await allow.boundingBox();
      assert.ok(box !== null);
      const other = { ...BASH, id: '00000000000000c3', summary: 'rm x', input: 'rm x' };
      l.prompt(S1, other);
      await until(
        async () => (await panel(l).locator('.answer-code').textContent()) === 'rm x',
        'the new prompt shows',
      );
      await l.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await sleep(100);
      assert.deepEqual(answers(l), []);
      await settled(l);
      await option(l, /^1\. Yes/).check();
      await until(async () => !(await allow.isDisabled()), 'Yes is on again');
      await l.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      const sent = await nthAnswer(l, 1);
      assert.deepEqual(
        { prompt: sent['prompt'], decision: sent['decision'] },
        { prompt: other.id, decision: { kind: 'allow' } },
      );
    },
  );

  await t.test(
    'each session shows its own prompt; another session’s shows nothing here',
    async (t) => {
      const l = await world(t, chromium, false);
      l.prompt(S2, BASH);
      await showChat(l, S1);
      await sleep(200);
      assert.equal(await panel(l).isVisible(), false);
      assert.equal(await l.page.locator('#chat .composer-input').isDisabled(), false);
      await showChat(l, S2);
      await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
    },
  );

  await t.test('keys: a digit picks, Enter sends it, Esc answers no', async (t) => {
    const l = await world(t, chromium);
    await showChat(l, S1);
    await l.page.locator('#chat .chat-scroll').focus();
    l.prompt(S1, BASH);
    await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
    await settled(l);
    await l.page.keyboard.press('Enter');
    await l.page.keyboard.press('9');
    assert.deepEqual(answers(l), []);
    await l.page.keyboard.press('2');
    assert.equal(await option(l, /always allow/).isChecked(), true);
    assert.deepEqual(answers(l), [], 'a digit alone sends nothing');
    await l.page.keyboard.press('Enter');
    assert.deepEqual((await nthAnswer(l, 1))['decision'], { kind: 'allow-always' });

    l.prompt(S1, { ...BASH, id: '00000000000000c3' });
    await until(async () => !(await option(l, /always allow/).isChecked()), 'the next prompt');
    await settled(l);
    await l.page.keyboard.press('Escape');
    const denied = await nthAnswer(l, 2);
    assert.deepEqual(
      [denied['prompt'], denied['decision']],
      ['00000000000000c3', { kind: 'deny' }],
    );
  });

  await t.test(
    'over the terminal: it covers the lower part, keeps the terminal’s size, and gives the keyboard back',
    async (t) => {
      const l = await world(t, chromium);
      await showTerminal(l, S1);
      await l.page.locator('#terminal').click();
      const inTerminal = (): Promise<boolean> =>
        l.page.evaluate(
          () => document.getElementById('terminal')?.contains(document.activeElement) ?? false,
        );
      await until(inTerminal, 'the terminal has the keyboard');
      const before = await l.page.locator('#terminal').boundingBox();

      l.prompt(S1, BASH);
      await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
      assert.deepEqual(await l.page.locator('#terminal').boundingBox(), before);
      const cover = await l.page.locator('#answer-cover').boundingBox();
      assert.ok(before !== null && cover !== null);
      assert.equal(cover.y + cover.height, before.y + before.height);
      assert.equal(cover.width, before.width);
      await until(
        async () => l.page.evaluate(() => document.activeElement?.classList.contains('answer')),
        'the panel has the keyboard',
      );
      if (process.env['SKD_SHOTS'] === '1') {
        mkdirSync('/tmp/skd-shots', { recursive: true });
        await l.page.screenshot({ path: '/tmp/skd-shots/answer-terminal.png' });
      }
      await settled(l);
      await l.page.keyboard.press('1');
      await l.page.keyboard.press('Enter');
      assert.deepEqual((await nthAnswer(l, 1))['decision'], { kind: 'allow' });
      l.prompt(S1, null);
      await until(async () => !(await l.page.locator('#answer-cover').isVisible()), 'gone');
      await until(inTerminal, 'the terminal has the keyboard again');
    },
  );

  await t.test(
    'a prompt that came while another session showed is there on the switch, in both views',
    async (t) => {
      const l = await world(t, chromium);
      await showTerminal(l, S2);
      l.prompt(S1, BASH);
      await sleep(200);
      assert.equal(await panel(l).isVisible(), false);
      await showTerminal(l, S1);
      await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
      await settled(l);
      await option(l, /always allow/).check();
      await l.page.locator('#cards .header-chat').click();
      await l.page.locator('#chat .answer').waitFor({ timeout: PAGE_WAIT_MS });
      assert.equal(await option(l, /always allow/).isChecked(), true, 'the pick is kept');
      assert.equal(await l.page.locator('#answer-cover').isVisible(), false);
    },
  );

  for (const view of ['chat', 'terminal'] as const) {
    await t.test(`text typed on as a prompt shows answers nothing (${view})`, async (t) => {
      const l = await world(t, chromium);
      await (view === 'chat' ? showChat(l, S1) : showTerminal(l, S1));
      await (view === 'chat'
        ? l.page.locator('#chat .chat-scroll').focus()
        : l.page.locator('#terminal').click());
      l.prompt(S1, BASH);
      await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
      await until(
        async () => l.page.evaluate(() => document.activeElement?.classList.contains('answer')),
        'the panel has the keyboard',
      );
      await l.page.keyboard.type('please do step 2 of it', { delay: 80 });
      await l.page.keyboard.press('Enter');
      await sleep(700);
      await l.page.keyboard.type('and 1 more', { delay: 80 });
      await l.page.keyboard.press('Enter');
      await settled(l);
      await l.page.keyboard.type('2 files please', { delay: 80 });
      await settled(l);
      await l.page.keyboard.press('Enter');
      await sleep(200);
      assert.deepEqual(answers(l), []);
      assert.equal(await panel(l).locator('.answer-pick:checked').count(), 0);
    });
  }

  await t.test('a Czech number row: Shift types the digit, the bare key counts too', async (t) => {
    const l = await world(t, chromium);
    await showChat(l, S1);
    l.prompt(S1, BASH);
    await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
    await settled(l);
    const press = (init: { key: string; code: string; shiftKey?: boolean }): Promise<void> =>
      panel(l).evaluate(
        (node, init) =>
          void node.dispatchEvent(
            new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }),
          ),
        init,
      );
    await press({ key: '2', code: 'Digit2', shiftKey: true });
    assert.equal(await option(l, /always allow/).isChecked(), true);
    await press({ key: '+', code: 'Digit1' });
    assert.equal(await option(l, /^1\. Yes/).isChecked(), true);
  });

  await t.test(
    'a click on an option of a prompt that just replaced another picks nothing',
    async (t) => {
      const l = await world(t, chromium);
      await showChat(l, S1);
      l.prompt(S1, BASH);
      await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
      const box = await panel(l).locator('.answer-option').nth(1).boundingBox();
      assert.ok(box !== null);
      l.prompt(S1, { ...BASH, id: '00000000000000c3', input: 'rm x', summary: 'rm x' });
      await until(
        async () => (await panel(l).locator('.answer-code').textContent()) === 'rm x',
        'the new prompt',
      );
      await l.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      assert.equal(await panel(l).locator('.answer-pick:checked').count(), 0);
    },
  );

  await t.test(
    'the covered terminal never gets the keyboard: beside the panel, the terminal, the header, a call',
    async (t) => {
      const l = await world(t, chromium);
      await showTerminal(l, S1);
      await l.page.locator('#terminal').click();
      const inPanel = (): Promise<boolean> =>
        l.page.evaluate(() => document.activeElement?.closest('.answer') !== null);
      l.prompt(S1, BASH);
      await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
      await l.page.locator('#list').focus();
      await l.page
        .locator('#terminal textarea')
        .first()
        .evaluate((node) => {
          (node as HTMLElement).focus();
        });
      await until(inPanel, 'what gave the terminal the keyboard');
      const cover = await l.page.locator('#answer-cover').boundingBox();
      const terminal = await l.page.locator('#terminal').boundingBox();
      assert.ok(cover !== null && terminal !== null);
      for (const [x, y, what] of [
        [cover.x + 10, cover.y + cover.height - 40, 'beside the panel'],
        [terminal.x + 60, terminal.y + 20, 'the terminal above the panel'],
        [terminal.x + 300, terminal.y - 12, 'the header'],
      ] as const) {
        await l.page.mouse.click(x, y);
        await sleep(100);
        assert.equal(await inPanel(), true, what);
      }
    },
  );

  await t.test('a letter takes back the digits’ pick only, in a question too', async (t) => {
    const l = await world(t, chromium);
    await showChat(l, S1);
    await l.page.locator('#chat .chat-scroll').focus();
    l.prompt(S1, ASK);
    await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
    await settled(l);
    await option(l, /Red/).check();
    await l.page.keyboard.press('2');
    assert.equal(await option(l, /Blue/).isChecked(), true);
    await l.page.keyboard.press('x');
    assert.equal(await option(l, /Red/).isChecked(), true, 'the click’s pick is back');
    await l.page.keyboard.press('y');
    assert.equal(await option(l, /Red/).isChecked(), true);
  });

  await t.test('a pause between two words, or an erased digit, approves nothing', async (t) => {
    const l = await world(t, chromium);
    await showTerminal(l, S1);
    await l.page.locator('#terminal').click();
    l.prompt(S1, BASH);
    await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
    await settled(l);
    await l.page.keyboard.type('2 files', { delay: 40 });
    await settled(l);
    await l.page.keyboard.type(' please', { delay: 40 });
    await settled(l);
    await l.page.keyboard.press('Enter');
    await l.page.keyboard.press('2');
    await l.page.keyboard.press('Backspace');
    await settled(l);
    await l.page.keyboard.press('Enter');
    await sleep(200);
    assert.deepEqual(answers(l), []);
  });

  await t.test(
    'two digits and a Space in a question with several picks answer nothing',
    async (t) => {
      const l = await world(t, chromium);
      await showChat(l, S1);
      await l.page.locator('#chat .chat-scroll').focus();
      assert.ok(ASK.kind === 'question');
      l.prompt(S1, { ...ASK, questions: ASK.questions.slice(1) });
      await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
      await settled(l);
      await l.page.keyboard.type('12 files please', { delay: 40 });
      await settled(l);
      await l.page.keyboard.press('Enter');
      await sleep(200);
      assert.deepEqual(answers(l), []);
      assert.equal(await panel(l).locator('.answer-pick:checked').count(), 0);
    },
  );

  await t.test('Tab goes on to No while the panel holds back its answers', async (t) => {
    const l = await world(t, chromium);
    await showChat(l, S1);
    await l.page.locator('#chat .chat-scroll').focus();
    l.prompt(S1, BASH);
    await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
    const seen: (string | null)[] = [];
    for (let i = 0; i < 6; i++) {
      await l.page.keyboard.press('Tab');
      seen.push(await l.page.evaluate(() => document.activeElement?.textContent ?? null));
    }
    assert.ok(seen.includes('No'), JSON.stringify(seen));
  });

  await t.test('a digit, then Tab and Space: the next option, and Yes', async (t) => {
    const l = await world(t, chromium);
    await showChat(l, S1);
    await l.page.locator('#chat .chat-scroll').focus();
    assert.ok(ASK.kind === 'question');
    l.prompt(S1, { ...ASK, questions: ASK.questions.slice(1) });
    await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
    await settled(l);
    for (const key of ['1', 'Tab', 'Space']) await l.page.keyboard.press(key);
    assert.equal(await panel(l).locator('.answer-pick:checked').count(), 2);

    l.prompt(S1, BASH);
    await option(l, /^1\. Yes/).waitFor();
    await settled(l);
    await l.page.keyboard.press('1');
    await yes(l).focus();
    await l.page.keyboard.press('Space');
    assert.deepEqual((await nthAnswer(l, 1))['decision'], { kind: 'allow' });

    l.prompt(S1, { ...BASH, id: '00000000000000c3' });
    await until(async () => !(await option(l, /^1\. Yes/).isChecked()), 'the next prompt');
    await settled(l);
    for (const key of ['2', 'Control+Backspace']) await l.page.keyboard.press(key);
    assert.equal(await panel(l).locator('.answer-pick:checked').count(), 0);
  });

  await t.test('a stray key on a button keeps the keyboard in the panel', async (t) => {
    const l = await world(t, chromium);
    await showChat(l, S1);
    l.prompt(S1, BASH);
    await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
    await settled(l);
    await option(l, /^1\. Yes/).check();
    await yes(l).focus();
    await l.page.keyboard.press('x');
    assert.equal(
      await l.page.evaluate(() => document.activeElement?.classList.contains('answer')),
      true,
    );
    await settled(l);
    await l.page.keyboard.press('Escape');
    assert.deepEqual((await nthAnswer(l, 1))['decision'], { kind: 'deny' });
  });

  await t.test(
    'the find bar of a covered terminal keeps the keyboard; Esc gives it to the panel',
    async (t) => {
      const l = await world(t, chromium);
      await showTerminal(l, S1);
      await l.page.locator('#terminal').click();
      l.prompt(S1, BASH);
      await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
      await settled(l);
      await l.page.keyboard.press('Control+Shift+F');
      const find = l.page.locator('#terminal .tv-find-input');
      await find.waitFor();
      await l.page.keyboard.type('2');
      assert.equal(await find.inputValue(), '2');
      await l.page.keyboard.press('Enter');
      l.prompt(S1, { ...BASH, id: '00000000000000c3', input: 'rm x', summary: 'rm x' });
      await until(
        async () => (await panel(l).locator('.answer-code').textContent()) === 'rm x',
        'the new prompt',
      );
      await settled(l);
      await l.page.keyboard.type('3');
      assert.equal(await find.inputValue(), '23');
      assert.deepEqual(answers(l), []);
      await l.page.keyboard.press('Escape');
      await until(
        async () => l.page.evaluate(() => document.activeElement?.closest('.answer') !== null),
        'the panel has the keyboard',
      );
    },
  );

  await t.test('with the shell open: the cover stays inside a low terminal', async (t) => {
    const l = await world(t, chromium, true, true);
    await l.page.setViewportSize({ width: 1280, height: 600 });
    await showTerminal(l, S1);
    await l.page.locator('#cards').getByRole('button', { name: /Shell/ }).click();
    await l.page.locator('#shell').waitFor();
    await l.page.locator('#shell').click();
    const inShell = (): Promise<boolean> =>
      l.page.evaluate(
        () => document.getElementById('shell')?.contains(document.activeElement) ?? false,
      );
    await until(inShell, 'the shell has the keyboard');
    l.prompt(S1, BASH);
    await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
    assert.equal(await inShell(), true, 'the prompt leaves the shell its keyboard');
    const terminal = await l.page.locator('#terminal').boundingBox();
    const cover = await l.page.locator('#answer-cover').boundingBox();
    assert.ok(terminal !== null && cover !== null);
    assert.ok(cover.y >= terminal.y - 1, `${cover.y} above ${terminal.y}`);
    const button = await yes(l).boundingBox();
    assert.ok(button !== null && button.y + button.height <= terminal.y + terminal.height);
    await settled(l);
    await panel(l).locator('.answer-option').first().click();
    l.prompt(S1, { ...BASH, id: '00000000000000c3' });
    await until(
      async () => (await panel(l).locator('.answer-pick:checked').count()) === 0,
      'the next prompt',
    );
    assert.equal(await inShell(), false, 'the panel keeps the keyboard, not the shell');
  });

  await t.test('light and dark', async (t) => {
    mkdirSync('/tmp/skd-shots', { recursive: true });
    for (const scheme of ['light', 'dark'] as const) {
      const l = await world(t, chromium);
      await l.page.emulateMedia({ colorScheme: scheme });
      await showChat(l, S1);
      l.prompt(S1, scheme === 'light' ? BASH : ASK);
      await panel(l).waitFor({ timeout: PAGE_WAIT_MS });
      const border = await panel(l).evaluate((node) => getComputedStyle(node).borderTopColor);
      assert.notEqual(border, 'rgba(0, 0, 0, 0)');
      if (process.env['SKD_SHOTS'] === '1') {
        await l.page.screenshot({ path: `/tmp/skd-shots/answer-${scheme}.png` });
      }
    }
  });
});
