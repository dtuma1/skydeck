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
  selectedRow,
  TERM_A,
  TERM_B,
} from './helpers/shell.ts';
import type { EditWorld } from './helpers/shell.ts';

type Row = Record<string, unknown>;
type LiveMode = { mode: string | null; modes: string[] };

const PLAIN = ['manual', 'acceptEdits', 'plan', 'auto'];
const BYPASS = ['manual', 'acceptEdits', 'plan', 'bypassPermissions', 'auto'];

const agent = (id: string, model: string, v: number): ChatMessage => ({
  id,
  v,
  ts: Date.now() - 60_000,
  role: 'agent',
  text: 'done',
  model,
});

const frame = (version: number, reset: boolean, messages: ChatMessage[]): Row => ({
  t: 'chat',
  session: S1,
  agent: null,
  epoch: 1,
  version,
  reset,
  messages,
});

interface World {
  page: Page;
  w: EditWorld;
  live(mode: LiveMode | undefined): void;
}

async function world(
  t: TestContext,
  chromium: Browser,
  first?: LiveMode,
  extra: Row = {},
): Promise<World> {
  const page = await newPage(t, chromium);
  await page.setViewportSize({ width: 1280, height: 800 });
  let live = first;
  const listOf = (): Row => {
    const list = scriptedList(
      [
        { id: S1, terminal: TERM_A, slot: 1, title: 'DE-1 fix the build' },
        { id: S2, terminal: TERM_B, slot: 2 },
        { id: S3, terminal: null, slot: null },
      ],
      [
        { id: TERM_A, slot: 1, sessionId: S1 },
        { id: TERM_B, slot: 2, sessionId: S2 },
      ],
    ) as { terminals: Row[] };
    const own = list.terminals[0];
    if (own !== undefined) Object.assign(own, extra, live === undefined ? {} : { liveMode: live });
    return list as unknown as Row;
  };
  const w = await editWorld(t, page, listOf);
  return {
    page,
    w,
    live(next) {
      live = next;
      w.list(listOf);
    },
  };
}

async function until(read: () => Promise<boolean>, what: string): Promise<void> {
  const deadline = performance.now() + PAGE_WAIT_MS;
  while (!(await read())) {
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

const modeButton = (l: World) => l.page.locator('#chat .composer-mode');
const modelButton = (l: World) => l.page.locator('#chat .composer-model');
const sendButton = (l: World) => l.page.locator('#chat .composer-send');
const note = (l: World) => l.page.locator('#chat .composer-note');
const menuRows = (l: World) =>
  l.page.locator('#chat .composer-menu:not([hidden]) .composer-row').allTextContents();
const checked = (l: World) =>
  l.page
    .locator('#chat .composer-menu:not([hidden]) .composer-row[aria-checked="true"]')
    .allTextContents();
const actsOf = (l: World, kind: string): Row[] => l.w.acts().filter((act) => act['kind'] === kind);
const text = async (l: World, read: () => Promise<string | null>, want: string, what: string) =>
  until(async () => (await read()) === want, `${what}: ${await read()}`);

test('the composer controls', async (t) => {
  const chromium = await browser(t);

  await t.test(
    "one box: the field on top, then the mode, the model and Send at its right; the session's title in the placeholder",
    async (t) => {
      const l = await world(t, chromium, { mode: 'bypassPermissions', modes: BYPASS });
      await showChat(l, S1);
      l.w.send(frame(1, true, [agent('a1', 'claude-opus-5-5', 1)]));
      const box = l.page.locator('#chat .composer-box');
      assert.equal(await box.locator('.composer-input').count(), 1);
      assert.equal(
        await box.locator('.composer-input').getAttribute('placeholder'),
        'Message DE-1 fix the build…',
      );
      await text(l, () => modeButton(l).textContent(), 'Approve everything', 'the mode');
      await text(l, () => modelButton(l).textContent(), 'Opus 5.5', 'the model');
      const order = await box
        .locator('.composer-bar > *')
        .evaluateAll((parts) => parts.map((part) => part.className));
      assert.deepEqual(order, ['composer-control', 'composer-control', 'composer-send']);
      const geometry = await box.evaluate((el) => {
        const outer = el.getBoundingClientRect();
        const send = el.querySelector('.composer-send')?.getBoundingClientRect();
        const field = el.querySelector('.composer-input')?.getBoundingClientRect();
        return {
          sendRight: outer.right - (send?.right ?? 0),
          sendSquare: send?.width === send?.height,
          fieldAbove: (field?.bottom ?? 0) <= (send?.top ?? 0),
          radius: getComputedStyle(el).borderTopLeftRadius,
        };
      });
      assert.ok(geometry.sendRight > 0 && geometry.sendRight < 16, JSON.stringify(geometry));
      assert.equal(geometry.sendSquare, true);
      assert.equal(geometry.fieldAbove, true);
      assert.equal(geometry.radius, '12px');
    },
  );

  await t.test('Send is off while the box is empty, and a click sends as Enter does', async (t) => {
    const l = await world(t, chromium, { mode: 'manual', modes: PLAIN });
    await showChat(l, S1);
    assert.equal(await sendButton(l).isDisabled(), true);
    await l.page.locator('#chat .composer-input').click();
    await l.page.keyboard.type('fix it');
    assert.equal(await sendButton(l).isDisabled(), false);
    await sendButton(l).click();
    const act = await l.w.act(1);
    assert.deepEqual(
      { kind: act['kind'], term: act['term'], text: act['text'] },
      { kind: 'send', term: TERM_A, text: 'fix it' },
    );
  });

  await t.test(
    'the mode menu lists the modes Shift+Tab reaches, the current one checked; a pick sends act mode',
    async (t) => {
      const l = await world(t, chromium, { mode: 'acceptEdits', modes: PLAIN });
      await showChat(l, S1);
      await text(l, () => modeButton(l).textContent(), 'Accept edits', 'the mode');
      await modeButton(l).click();
      assert.deepEqual(await menuRows(l), [
        'Ask for each tool',
        'Accept edits',
        'Plan',
        'Auto, with safety checks',
      ]);
      assert.deepEqual(await checked(l), ['Accept edits']);
      assert.equal(
        await l.page.evaluate(() => document.activeElement?.textContent),
        'Accept edits',
        'the current row has the keyboard',
      );
      await l.page.keyboard.press('ArrowDown');
      await l.page.keyboard.press('Enter');
      const act = await l.w.act(1);
      assert.deepEqual(
        { kind: act['kind'], term: act['term'], mode: act['mode'] },
        { kind: 'mode', term: TERM_A, mode: 'plan' },
      );
      assert.equal(await modeButton(l).getAttribute('aria-busy'), '');
      assert.equal(await l.page.locator('#chat .composer-menu:not([hidden])').count(), 0);
      l.w.answer(act, { ok: true });
      l.live({ mode: 'plan', modes: PLAIN });
      await text(l, () => modeButton(l).textContent(), 'Plan', 'the footer says plan');
      assert.equal(await modeButton(l).getAttribute('aria-busy'), null);
      assert.equal(await note(l).isVisible(), false);
    },
  );

  await t.test("a refused mode shows the server's words over the box", async (t) => {
    const l = await world(t, chromium, { mode: 'manual', modes: PLAIN });
    await showChat(l, S1);
    await modeButton(l).click();
    await l.page.locator('#chat .composer-row', { hasText: 'Plan' }).click();
    l.w.answer(await l.w.act(1), {
      ok: false,
      error: 'Claude is working; change the mode once it is idle',
    });
    await text(
      l,
      () => note(l).textContent(),
      'The mode was not set: Claude is working; change the mode once it is idle.',
      'the refusal',
    );
    assert.equal(await note(l).getAttribute('data-kind'), 'error');
  });

  await t.test(
    'the current mode, Esc and a click outside send nothing; Esc gives the keyboard back to the button',
    async (t) => {
      const l = await world(t, chromium, { mode: 'manual', modes: PLAIN });
      await showChat(l, S1);
      await modeButton(l).click();
      await l.page.locator('#chat .composer-row', { hasText: 'Ask for each tool' }).click();
      await modeButton(l).click();
      await l.page.keyboard.press('Escape');
      assert.equal(await l.page.locator('#chat .composer-menu:not([hidden])').count(), 0);
      assert.equal(
        await modeButton(l).evaluate((el) => el === document.activeElement),
        true,
        'Esc: the button has the keyboard',
      );
      await modeButton(l).click();
      await l.page.locator('#chat .chat-scroll').click({ position: { x: 20, y: 20 } });
      assert.equal(await l.page.locator('#chat .composer-menu:not([hidden])').count(), 0);
      await sleep(150);
      assert.deepEqual(actsOf(l, 'mode'), []);
    },
  );

  await t.test(
    'the arrows in a menu move in the menu only: the list keeps its selection, the terminal gets nothing',
    async (t) => {
      const l = await world(t, chromium, { mode: 'manual', modes: PLAIN });
      await showChat(l, S1);
      await modeButton(l).click();
      await l.page.keyboard.press('ArrowDown');
      await l.page.keyboard.press('ArrowDown');
      assert.equal(await l.page.evaluate(() => document.activeElement?.textContent), 'Plan');
      await l.page.keyboard.press('ArrowUp');
      await l.page.keyboard.press('End');
      assert.equal(
        await l.page.evaluate(() => document.activeElement?.textContent),
        'Auto, with safety checks',
      );
      assert.equal(await selectedRow(l.page), S1);
      assert.deepEqual(
        l.w.sent.filter((message) => message['t'] === 'input'),
        [],
        'nothing went to the terminal',
      );
    },
  );

  await t.test(
    'nothing read yet: the mode is off and says Mode; a session that cannot take a prompt has both off',
    async (t) => {
      const l = await world(t, chromium);
      await showChat(l, S1);
      await text(l, () => modeButton(l).textContent(), 'Mode', 'no mode');
      assert.equal(await modeButton(l).isDisabled(), true);
      assert.equal(await modelButton(l).isDisabled(), false);
      await showChat(l, S3);
      assert.equal(await modeButton(l).isDisabled(), true);
      assert.equal(await modelButton(l).isDisabled(), true);
      assert.equal(await sendButton(l).isDisabled(), true);
    },
  );

  await t.test(
    'the model menu: the aliases with the current family checked, nothing more; a pick shows until Claude names the model',
    async (t) => {
      const l = await world(t, chromium, { mode: 'manual', modes: PLAIN });
      await showChat(l, S1);
      l.w.send(frame(3, true, [agent('a1', 'claude-opus-5-5', 3)]));
      await text(l, () => modelButton(l).textContent(), 'Opus 5.5', 'the model');
      await modelButton(l).click();
      assert.deepEqual(await menuRows(l), [
        'Fable',
        'Opus',
        'Sonnet',
        'Haiku',
        'Opus to plan, Sonnet to work (opusplan)',
      ]);
      assert.deepEqual(await checked(l), ['Opus']);
      assert.equal(
        await l.page.locator('#chat .composer-menu:not([hidden]) > *:not(.composer-row)').count(),
        0,
      );
      await l.page.locator('#chat .composer-row', { hasText: /^Sonnet$/ }).click();
      const act = await l.w.act(1);
      assert.deepEqual(
        { kind: act['kind'], term: act['term'], model: act['model'] },
        { kind: 'model', term: TERM_A, model: 'sonnet' },
      );
      l.w.answer(act, { ok: true });
      await text(l, () => modelButton(l).textContent(), 'Sonnet', 'the pick');
      l.w.send(frame(4, false, [agent('a2', 'claude-sonnet-5-5', 4)]));
      await text(l, () => modelButton(l).textContent(), 'Sonnet 5.5', 'Claude names it');
    },
  );

  await t.test(
    "a terminal opened after Claude's last message shows its launch's --model; a launch with opusplan checks opusplan",
    async (t) => {
      const now = String(BigInt(Date.now()) * 1_000_000n);
      const l = await world(
        t,
        chromium,
        { mode: 'manual', modes: PLAIN },
        { launchModel: 'haiku', openedNs: now },
      );
      await showChat(l, S1);
      l.w.send(frame(3, true, [agent('a1', 'claude-opus-5-5', 3)]));
      await text(l, () => modelButton(l).textContent(), 'Haiku', 'the restarted launch');
      const later = { ...agent('a2', 'claude-haiku-4-5', 4), ts: Date.now() + 60_000 };
      l.w.send(frame(4, false, [later]));
      await text(l, () => modelButton(l).textContent(), 'Haiku 4.5', 'Claude names it');

      const plan = await world(
        t,
        chromium,
        { mode: 'manual', modes: PLAIN },
        { launchModel: 'opusplan' },
      );
      await showChat(plan, S1);
      plan.w.send(frame(3, true, [agent('a1', 'claude-sonnet-5-5', 3)]));
      await text(plan, () => modelButton(plan).textContent(), 'Sonnet 5.5', 'the model');
      await modelButton(plan).click();
      assert.deepEqual(await checked(plan), ['Opus to plan, Sonnet to work (opusplan)']);
    },
  );

  await t.test('a refused model keeps the model and says why', async (t) => {
    const l = await world(t, chromium, { mode: 'manual', modes: PLAIN });
    await showChat(l, S1);
    l.w.send(frame(3, true, [agent('a1', 'claude-opus-5-5', 3)]));
    await modelButton(l).click();
    await l.page.locator('#chat .composer-row', { hasText: 'Haiku' }).click();
    l.w.answer(await l.w.act(1), {
      ok: false,
      error: 'Claude is working; change the model once it is idle',
    });
    await text(
      l,
      () => note(l).textContent(),
      'The model did not change: Claude is working; change the model once it is idle.',
      'the refusal',
    );
    assert.equal(await modelButton(l).textContent(), 'Opus 5.5');
  });
});
