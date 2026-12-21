import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import type { Browser, Page } from 'playwright';

import type { ChatMessage } from '../src/claude/chat-types.ts';
import { isoFromNs } from '../src/platform/time.ts';
import { sleep } from '../test/helpers/keeper.ts';
import { S1, S2, S3 } from '../test/helpers/platform.ts';
import { browser, newPage } from './helpers/browser.ts';
import {
  clickRow,
  editWorld,
  launched,
  PAGE_WAIT_MS,
  scriptedList,
  TERM_A,
  TERM_B,
} from './helpers/shell.ts';
import type { EditWorld } from './helpers/shell.ts';

type Row = Record<string, unknown>;

const T0 = Date.parse('2026-11-12T09:00:00.000Z');

const user = (id: string, text: string, v = 1, ts: number | null = T0): ChatMessage => ({
  id,
  v,
  ts,
  role: 'user',
  text,
});
const agent = (id: string, text: string, v = 1, ts: number | null = T0): ChatMessage => ({
  id,
  v,
  ts,
  role: 'agent',
  text,
  model: 'claude-opus-4-5-20251101',
});
const thinking = (id: string, text: string, v = 1): ChatMessage => ({
  id,
  v,
  ts: T0,
  role: 'thinking',
  text,
  more: 0,
});
const tool = (
  id: string,
  v: number,
  result: string | null,
  more: Record<string, unknown> = {},
): ChatMessage =>
  ({
    id,
    v,
    ts: T0,
    role: 'tool',
    name: 'Bash',
    summary: 'git status',
    input: '{"command":"git status"}',
    inputMore: 0,
    result,
    ...more,
  }) as ChatMessage;
const system = (id: string, kind: string, text: string, more: Record<string, unknown> = {}) =>
  ({ id, v: 1, ts: T0, role: 'system', kind, text, ...more }) as ChatMessage;

const frame = (
  session: string,
  agentId: string | null,
  epoch: number,
  version: number,
  reset: boolean,
  messages: ChatMessage[],
): Row => ({ t: 'chat', session, agent: agentId, epoch, version, reset, messages });

interface World {
  page: Page;
  w: EditWorld;
  /** Lists S1 (running in TERM_A) and S2 (not running), with `change` applied to each row. */
  list(change?: (row: Row) => void): void;
  watches(): Row[][];
}

function listOf(change: (row: Row) => void = () => {}): Row {
  const list = scriptedList(
    [
      { id: S1, terminal: TERM_A, slot: 1 },
      { id: S2, terminal: null, slot: null },
      { id: S3, terminal: null, slot: null },
    ],
    [{ id: TERM_A, slot: 1, sessionId: S1 }],
  ) as { sections: { rows: Row[] }[] };
  for (const row of list.sections[0]?.rows ?? []) {
    change(row);
  }
  return list as unknown as Row;
}

async function world(
  t: TestContext,
  chromium: Browser,
  size = { width: 1280, height: 800 },
): Promise<World> {
  const page = await newPage(t, chromium);
  await page.setViewportSize(size);
  let change: (row: Row) => void = () => {};
  const w = await editWorld(t, page, () => listOf(change));
  return {
    page,
    w,
    list(next) {
      change = next ?? (() => {});
      w.list(() => listOf(change));
    },
    watches() {
      return w.sent
        .filter((message) => message['t'] === 'chat-watch')
        .map((message) => message['chats'] as Row[]);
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

async function untilWatches(world: World, wanted: Row[][]): Promise<void> {
  await until(
    async () => JSON.stringify(world.watches()) === JSON.stringify(wanted),
    `chat-watch ${JSON.stringify(wanted)}; got ${JSON.stringify(world.watches())}`,
  );
}

/** The chat's rows as `<kind>: <text>` lines, with the row's classes' kind first. */
async function rows(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('#chat .chat-inner > .chat-rows > .chat-row')].map(
      (row) => `${row.className}|${row.textContent ?? ''}`,
    ),
  );
}

async function untilRows(page: Page, wanted: number): Promise<void> {
  await until(async () => (await rows(page)).length === wanted, `${wanted} rows`);
}

async function headerButton(page: Page): Promise<string | null> {
  return page.evaluate(() => document.querySelector('#cards .header-chat')?.textContent ?? null);
}

async function chatShown(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const chat = document.getElementById('chat');
    const terminal = document.getElementById('terminal');
    return (
      document.getElementById('right-zone')?.dataset['chat'] === 'on' &&
      chat !== null &&
      chat.checkVisibility() &&
      terminal !== null &&
      !terminal.checkVisibility()
    );
  });
}

async function terminalShown(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const chat = document.getElementById('chat');
    return (
      document.getElementById('right-zone')?.dataset['chat'] !== 'on' &&
      chat !== null &&
      !chat.checkVisibility()
    );
  });
}

test('the chat view on the page', async (t) => {
  const chromium = await browser(t);

  await t.test(
    'the header offers Chat for a session that can show one, Terminal while it shows, and the choice is kept for each session across a reload',
    async (t) => {
      const l = await world(t, chromium);
      l.list((row) => {
        if (row['id'] === S3) row['marks'] = ['expired'];
      });
      await clickRow(l.page, S1);
      await until(async () => (await headerButton(l.page)) === 'Chat', 'Chat in the header');
      assert.ok(await terminalShown(l.page));
      assert.deepEqual(l.watches(), []);

      await l.page.locator('#cards .header-chat').click();
      await until(() => chatShown(l.page), 'the chat shows');
      assert.equal(await headerButton(l.page), 'Terminal');
      await untilWatches(l, [[{ session: S1, agent: null }]]);

      await clickRow(l.page, S2);
      await until(async () => (await headerButton(l.page)) === 'Chat', 'S2 starts on its terminal');
      assert.ok(await terminalShown(l.page));
      await untilWatches(l, [[{ session: S1, agent: null }], []]);

      await l.page.locator('#cards .header-chat').click();
      await until(() => chatShown(l.page), 'S2 shows as a chat');
      await untilWatches(l, [[{ session: S1, agent: null }], [], [{ session: S2, agent: null }]]);

      await clickRow(l.page, S3);
      await until(async () => (await headerButton(l.page)) === null, 'no switch for S3');
      assert.ok(await terminalShown(l.page));

      await l.page.reload();
      await clickRow(l.page, S1);
      await until(() => chatShown(l.page), 'S1 still a chat after a reload');
      await clickRow(l.page, S2);
      await until(() => chatShown(l.page), 'S2 still a chat after a reload');

      await l.page.locator('#cards .header-chat').click();
      await until(() => terminalShown(l.page), 'back to the terminal');
      assert.equal(await headerButton(l.page), 'Chat');
      await clickRow(l.page, S1);
      await until(() => chatShown(l.page), 'S1 kept its own choice');
    },
  );

  await t.test(
    'the control is in the header of a running, a not running and an elsewhere session, and not on the new form',
    async (t) => {
      const l = await world(t, chromium);
      l.list((row) => {
        if (row['id'] === S3) {
          row['elsewhere'] = { pid: 4242, tty: null, dir: '/home/u/project' };
          row['state'] = 'running';
        }
      });
      for (const id of [S1, S2, S3]) {
        await clickRow(l.page, id);
        await until(async () => (await headerButton(l.page)) === 'Chat', `Chat for ${id}`);
      }
      await l.page.locator('#new-button, #cards .header-chat').first().waitFor();
      await l.page.keyboard.press('Control+Shift+KeyN');
      await until(async () => (await headerButton(l.page)) === null, 'none on the new form');
    },
  );

  await t.test(
    'the control is as wide in one view as in the other and lies inside the header',
    async (t) => {
      const l = await world(t, chromium, { width: 1280, height: 800 });
      l.list();
      await clickRow(l.page, S2);
      const width = () =>
        l.page.evaluate(() => {
          const button = document.querySelector('#cards .header-chat') as HTMLElement;
          const head = document.querySelector('#cards .card-header') as HTMLElement;
          return {
            width: button.getBoundingClientRect().width,
            inside: button.getBoundingClientRect().right <= head.getBoundingClientRect().right,
          };
        });
      const before = await width();
      await l.page.locator('#cards .header-chat').click();
      await until(async () => (await headerButton(l.page)) === 'Terminal', 'Terminal');
      const after = await width();
      assert.equal(after.width, before.width);
      assert.ok(before.inside && after.inside);
    },
  );

  await t.test(
    'chat-watch names the session and its open threads, and an empty list goes out when the chat hides',
    async (t) => {
      const l = await world(t, chromium);
      l.list();
      await clickRow(l.page, S1);
      await l.page.locator('#cards .header-chat').click();
      await untilWatches(l, [[{ session: S1, agent: null }]]);
      l.w.send(
        frame(S1, null, 1, 2, true, [
          user('u1', 'start'),
          tool('t1', 2, null, { name: 'Agent', summary: 'look around', agentId: 'agent01' }),
        ]),
      );
      const card = l.page.locator('#chat .chat-thread .chat-thread-head');
      await card.waitFor({ timeout: PAGE_WAIT_MS });
      await card.click();
      await untilWatches(l, [
        [{ session: S1, agent: null }],
        [
          { session: S1, agent: null },
          { session: S1, agent: 'agent01' },
        ],
      ]);
      await l.page.locator('#cards .header-chat').click();
      await untilWatches(l, [
        [{ session: S1, agent: null }],
        [
          { session: S1, agent: null },
          { session: S1, agent: 'agent01' },
        ],
        [],
      ]);
    },
  );

  await t.test('the chat asks again for its chats after the connection is back', async (t) => {
    const l = await world(t, chromium);
    l.list();
    await clickRow(l.page, S1);
    await l.page.locator('#cards .header-chat').click();
    await untilWatches(l, [[{ session: S1, agent: null }]]);
    l.w.drop();
    await until(
      async () => l.watches().length === 2,
      `the watch is sent again; got ${JSON.stringify(l.watches())}`,
    );
    assert.deepEqual(l.watches()[1], [{ session: S1, agent: null }]);
  });

  await t.test(
    'a first page draws the rows: your text with its line breaks, Claude in Markdown under a header, a thinking line, a tool line, quiet system lines',
    async (t) => {
      const l = await world(t, chromium);
      l.list();
      await clickRow(l.page, S1);
      await l.page.locator('#cards .header-chat').click();
      await l.page.locator('#chat .chat-status').waitFor();
      assert.equal(await l.page.locator('#chat .chat-status').textContent(), 'Loading the chat…');
      l.w.send(
        frame(S1, null, 1, 9, true, [
          user('u1', 'first line\nsecond line'),
          agent('a1', '# Heading\n\nSome **bold** text and `code`.\n\n```ts\nlet a = 1;\n```', 2),
          thinking('k1', 'pondering the question\nmore', 3),
          tool('t1', 4, null),
          system('s1', 'command', '/model opus'),
          system('s2', 'interrupted', ''),
          system('s3', 'compact', 'x', {
            compact: { trigger: 'auto', preTokens: 84000, postTokens: 12000 },
          }),
          system('s4', 'error', 'it failed'),
          system('s5', 'output', 'out line 1\nout line 2'),
        ]),
      );
      await until(async () => (await rows(l.page)).length >= 10, 'rows drawn');
      const got = await l.page.evaluate(() => {
        const text = (selector: string) =>
          document.querySelector(`#chat ${selector}`)?.textContent ?? null;
        const userText = document.querySelector('#chat .chat-bubble-user .chat-text');
        return {
          userText: userText?.textContent,
          preWrap: userText === null ? null : getComputedStyle(userText).whiteSpace,
          header: text('.chat-header'),
          heading: text('.chat-bubble-agent h1'),
          strong: text('.chat-bubble-agent strong'),
          codeText: text('.chat-bubble-agent .md-code-text'),
          thinking: text('.chat-thinking .chat-quiet-text'),
          toolName: text('.chat-tool .chat-tool-name'),
          toolSummary: text('.chat-tool .chat-tool-summary'),
          toolState: text('.chat-tool .chat-tool-state'),
          command: text('.chat-command'),
          interrupted: text('.chat-interrupted'),
          compact: text('.chat-compact'),
          error: text('.chat-error'),
          output: text('.chat-output .chat-quiet-text'),
          statusHidden: document.querySelector('#chat .chat-status')?.hasAttribute('hidden'),
          bodies: document.querySelectorAll('#chat .chat-body').length,
        };
      });
      assert.equal(got.userText, 'first line\nsecond line');
      assert.equal(got.preWrap, 'pre-wrap');
      assert.match(got.header ?? '', /^ClaudeOpus 4\.5\d\d:\d\d$/);
      assert.equal(got.heading, 'Heading');
      assert.equal(got.strong, 'bold');
      assert.equal(got.codeText, 'let a = 1;');
      assert.equal(got.thinking, 'pondering the question');
      assert.equal(got.toolName, 'Bash');
      assert.equal(got.toolSummary, 'git status');
      assert.equal(got.toolState, 'no result');
      assert.equal(got.command, '/model opus');
      assert.equal(got.interrupted, 'Interrupted');
      assert.equal(got.compact, 'Compacted, 84k to 12k (context full)');
      assert.equal(got.error, 'it failed');
      assert.equal(got.output, 'out line 1');
      assert.equal(got.statusHidden, true);
      assert.equal(got.bodies, 0);
    },
  );

  await t.test(
    'a thinking line, a tool line and an output line open and close; a tool shows its input and result, a failure is tinted, a cut text says so',
    async (t) => {
      const l = await world(t, chromium);
      l.list();
      await clickRow(l.page, S1);
      await l.page.locator('#cards .header-chat').click();
      l.w.send(
        frame(S1, null, 1, 4, true, [
          thinking('k1', 'pondering\ndeeply'),
          tool('t1', 2, 'on branch main', { inputMore: 12 }),
          tool('t2', 3, 'boom', { isError: true, summary: 'false' }),
          system('s1', 'output', 'out 1\nout 2'),
        ]),
      );
      await l.page.locator('#chat .chat-tool').first().waitFor({ timeout: PAGE_WAIT_MS });
      const lines = l.page.locator('#chat .chat-line');
      assert.equal(await lines.count(), 4);
      assert.equal(await l.page.locator('#chat .chat-tool[data-error]').count(), 1);
      assert.equal(
        await l.page.locator('#chat .chat-tool[data-error] .chat-tool-state').textContent(),
        'failed',
      );

      await lines.nth(0).click();
      assert.equal(
        await l.page.locator('#chat .chat-thinking-text').textContent(),
        'pondering\ndeeply',
      );
      await l.page.locator('#chat .chat-line').nth(1).click();
      const open = await l.page.evaluate(() =>
        [...document.querySelectorAll('#chat .chat-tool .chat-body')].map((body) => ({
          labels: [...body.querySelectorAll('.chat-label')].map((label) => label.textContent),
          code: [...body.querySelectorAll('.md-code-text')].map((code) => code.textContent),
          more: body.querySelector('.chat-more')?.textContent ?? null,
        })),
      );
      assert.deepEqual(open, [
        {
          labels: ['Input', 'Result'],
          code: ['{"command":"git status"}', 'on branch main'],
          more: '12 more characters are not shown.',
        },
      ]);
      assert.equal(
        await l.page.locator('#chat .chat-line').nth(1).getAttribute('aria-expanded'),
        'true',
      );
      await l.page.locator('#chat .chat-line').nth(3).click();
      assert.equal(
        await l.page.locator('#chat .chat-output .md-code-text').textContent(),
        'out 1\nout 2',
      );
      await l.page.locator('#chat .chat-line').nth(1).click();
      assert.equal(await l.page.locator('#chat .chat-tool .chat-body').count(), 0);
    },
  );

  await t.test(
    'a delta updates a tool call in place: the same row, its result and state, and an open row stays open',
    async (t) => {
      const l = await world(t, chromium);
      l.list((row) => {
        if (row['id'] === S1) row['state'] = 'working';
      });
      await clickRow(l.page, S1);
      await l.page.locator('#cards .header-chat').click();
      l.w.send(frame(S1, null, 1, 2, true, [user('u1', 'go'), tool('t1', 2, null)]));
      await l.page.locator('#chat .chat-tool').waitFor({ timeout: PAGE_WAIT_MS });
      assert.equal(
        await l.page.locator('#chat .chat-tool .chat-tool-state').textContent(),
        'running…',
      );
      await l.page.locator('#chat .chat-tool .chat-line').click();
      await l.page.evaluate(() => {
        (document.querySelector('#chat .chat-user') as HTMLElement & { mark?: string }).mark =
          'kept';
      });

      l.w.send(frame(S1, null, 1, 3, false, [tool('t1', 3, 'clean'), agent('a1', 'done', 3)]));
      await until(
        async () => (await l.page.locator('#chat .chat-tool .md-code-text').count()) === 2,
        'the result shows',
      );
      const got = await l.page.evaluate(() => ({
        tools: document.querySelectorAll('#chat .chat-tool').length,
        state: document.querySelector('#chat .chat-tool .chat-tool-state')?.textContent ?? null,
        result: document.querySelectorAll('#chat .chat-tool .md-code-text')[1]?.textContent,
        kept: (document.querySelector('#chat .chat-user') as HTMLElement & { mark?: string }).mark,
        order: [...document.querySelectorAll('#chat .chat-inner > .chat-rows > .chat-row')].map(
          (row) => row.className.split(' ')[0],
        ),
      }));
      assert.equal(got.tools, 1);
      assert.equal(got.state, null);
      assert.equal(got.result, 'clean');
      assert.equal(got.kept, 'kept');
      assert.deepEqual(got.order, [
        'chat-user',
        'chat-header',
        'chat-tool',
        'chat-agent',
        'chat-working',
      ]);
    },
  );

  await t.test('a new epoch and a reset replace everything the page held', async (t) => {
    const l = await world(t, chromium);
    l.list();
    await clickRow(l.page, S1);
    await l.page.locator('#cards .header-chat').click();
    l.w.send(frame(S1, null, 1, 2, true, [user('u1', 'one'), user('u2', 'two')]));
    await untilRows(l.page, 2);
    l.w.send(frame(S1, null, 2, 1, false, [user('x1', 'fresh')]));
    await until(async () => {
      const got = await rows(l.page);
      return got.length === 1 && got[0]?.endsWith('fresh');
    }, 'the new epoch replaces the rows');
    l.w.send(frame(S1, null, 2, 3, true, [user('y1', 'again'), user('y2', 'more')]));
    await until(async () => {
      const got = await rows(l.page);
      return got.length === 2 && got[0]?.endsWith('again');
    }, 'a reset replaces the rows');
    l.w.send(frame(S1, null, 2, 3, false, [user('y3', 'follow')]));
    await untilRows(l.page, 3);
  });

  await t.test(
    'a frame of another session or of a thread nobody opened draws nothing',
    async (t) => {
      const l = await world(t, chromium);
      l.list();
      await clickRow(l.page, S1);
      await l.page.locator('#cards .header-chat').click();
      l.w.send(frame(S1, null, 1, 1, true, [user('u1', 'mine')]));
      await untilRows(l.page, 1);
      l.w.send(frame(S2, null, 1, 1, true, [user('o1', 'other session')]));
      l.w.send(frame(S1, 'agent77', 1, 1, true, [user('o2', 'other thread')]));
      await sleep(300);
      assert.deepEqual(
        (await rows(l.page)).map((row) => row.split('|')[1]),
        ['mine'],
      );
    },
  );

  await t.test(
    'an empty chat says so, and so does a chat whose messages are all hidden',
    async (t) => {
      const l = await world(t, chromium);
      l.list();
      await clickRow(l.page, S1);
      await l.page.locator('#cards .header-chat').click();
      l.w.send(frame(S1, null, 1, 0, true, []));
      await until(
        async () =>
          (await l.page.locator('#chat .chat-status').textContent()) === 'No messages yet.',
        'the empty text',
      );
      l.w.send(frame(S1, null, 1, 2, true, [thinking('k1', 'idea'), tool('t1', 2, 'ok')]));
      await l.page.locator('#chat .chat-tool').waitFor();
      await l.page.locator('#chat .chat-tools').click();
      await until(
        async () =>
          (await l.page.locator('#chat .chat-status').textContent()) ===
          'Tool calls are hidden. Show them with the button above.',
        'the all-hidden text',
      );
    },
  );

  await t.test(
    'the tool calls button hides tool and thinking rows, keeps a question that waits, and the choice is kept',
    async (t) => {
      const l = await world(t, chromium);
      l.list();
      await clickRow(l.page, S1);
      await l.page.locator('#cards .header-chat').click();
      l.w.send(
        frame(S1, null, 1, 5, true, [
          user('u1', 'ask'),
          thinking('k1', 'idea'),
          tool('t1', 2, 'ok'),
          tool('q1', 3, null, { name: 'AskUserQuestion', summary: 'which one?' }),
          agent('a1', 'reply', 4),
        ]),
      );
      await untilRows(l.page, 6);
      await l.page.locator('#chat .chat-tools').click();
      await until(async () => (await rows(l.page)).length === 4, 'tool rows hidden');
      const kinds = await l.page.evaluate(() =>
        [...document.querySelectorAll('#chat .chat-inner > .chat-rows > .chat-row')].map(
          (row) => row.className.split(' ')[0],
        ),
      );
      assert.deepEqual(kinds, ['chat-user', 'chat-header', 'chat-tool', 'chat-agent']);
      assert.equal(
        await l.page.locator('#chat .chat-tool .chat-tool-summary').textContent(),
        'which one?',
      );
      assert.equal(await l.page.locator('#chat .chat-tools').textContent(), 'Tool calls hidden');

      await l.page.reload();
      await clickRow(l.page, S1);
      await l.page.locator('#chat').waitFor({ state: 'visible' });
      l.w.send(frame(S1, null, 1, 5, true, [thinking('k1', 'idea'), agent('a1', 'reply', 4)]));
      await until(async () => (await rows(l.page)).length === 2, 'still hidden after a reload');
    },
  );

  await t.test(
    'keyboard focus stays on the opener of a row when the row opens, closes or is built again',
    async (t) => {
      const l = await world(t, chromium);
      l.list((row) => {
        if (row['id'] === S1) row['state'] = 'working';
      });
      await clickRow(l.page, S1);
      await l.page.locator('#cards .header-chat').click();
      l.w.send(
        frame(S1, null, 1, 2, true, [user('u1', 'go'), tool('t1', 2, 'one'), tool('t2', 2, null)]),
      );
      await until(
        async () => (await l.page.locator('#chat .chat-line').count()) === 2,
        'two tool lines',
      );
      const focused = () =>
        l.page.evaluate(
          () => (document.activeElement as HTMLElement | null)?.dataset['id'] ?? null,
        );
      const bodies = () => l.page.locator('#chat .chat-body').count();
      await l.page.locator('#chat .chat-line').first().focus();

      await l.page.keyboard.press('Enter');
      await until(async () => (await bodies()) === 1, 'the row opens');
      assert.equal(await focused(), 't1');
      await l.page.keyboard.press('Enter');
      await until(async () => (await bodies()) === 0, 'the row closes');
      assert.equal(await focused(), 't1');

      await l.page.locator('#chat .chat-line').nth(1).focus();
      l.list((row) => {
        if (row['id'] === S1) row['state'] = 'waiting';
      });
      await until(
        async () => (await l.page.locator('#chat .chat-tool-state').textContent()) === 'no result',
        'the pending row is built again',
      );
      assert.equal(await focused(), 't2');
    },
  );

  await t.test(
    'a row opened in one session is not open in another, and is again on return',
    async (t) => {
      const l = await world(t, chromium);
      l.list();
      const same = [user('u1', 'go'), tool('t1', 2, 'out')];
      await clickRow(l.page, S1);
      await l.page.locator('#cards .header-chat').click();
      l.w.send(frame(S1, null, 1, 2, true, same));
      await l.page.locator('#chat .chat-line').click();
      await l.page.locator('#chat .chat-body').waitFor({ timeout: PAGE_WAIT_MS });

      await clickRow(l.page, S2);
      await l.page.locator('#cards .header-chat').click();
      l.w.send(frame(S2, null, 1, 2, true, same));
      await l.page.locator('#chat .chat-line').waitFor({ timeout: PAGE_WAIT_MS });
      assert.equal(await l.page.locator('#chat .chat-body').count(), 0);

      await clickRow(l.page, S1);
      l.w.send(frame(S1, null, 2, 2, true, same));
      await l.page.locator('#chat .chat-body').waitFor({ timeout: PAGE_WAIT_MS });
    },
  );

  await t.test(
    'the key bar names the chat while it shows, and the header Shell turns the chat off and shows the shell that was shown before it',
    async (t) => {
      const page = await newPage(t, chromium);
      await page.setViewportSize({ width: 1280, height: 800 });
      await editWorld(t, page, () =>
        scriptedList(
          [
            { id: S1, terminal: TERM_A, slot: 1 },
            { id: S2, terminal: null, slot: null },
          ],
          [{ id: TERM_A, slot: 1, sessionId: S1 }],
          null,
          [{ id: TERM_B, of: TERM_A }],
        ),
      );
      const zone = () => page.locator('#focus-zone').textContent();
      const shellHidden = () =>
        page.evaluate(() => (document.getElementById('shell') as HTMLElement).hidden);
      await clickRow(page, S1);
      await page.locator('#cards .header-shell').click();
      await until(async () => !(await shellHidden()), 'the shell shows');

      await page.locator('#cards .header-chat').click();
      await until(() => chatShown(page), 'the chat shows');
      await page.locator('#chat .chat-scroll').focus();
      await until(async () => (await zone()) === 'Focus: chat', 'Focus: chat');

      await page.locator('#cards .header-chat').click();
      await until(() => terminalShown(page), 'the terminal shows');
      await until(async () => (await zone()) === 'Focus: terminal', 'Focus: terminal');

      await page.locator('#cards .header-chat').click();
      await until(() => chatShown(page), 'the chat shows again');
      await page.locator('#cards .header-shell').click();
      await until(() => terminalShown(page), 'the chat is off');
      await sleep(200);
      assert.equal(await shellHidden(), false, 'the shell stays shown');
    },
  );

  await t.test(
    'a working session shows the working row, with the running tool while tool calls are hidden; an idle one does not',
    async (t) => {
      const l = await world(t, chromium);
      l.list((row) => {
        if (row['id'] === S1) row['state'] = 'working';
      });
      await clickRow(l.page, S1);
      await l.page.locator('#cards .header-chat').click();
      l.w.send(frame(S1, null, 1, 2, true, [user('u1', 'go'), tool('t1', 2, null)]));
      await l.page.locator('#chat .chat-working').waitFor({ timeout: PAGE_WAIT_MS });
      assert.match(
        (await l.page.locator('#chat .chat-working').textContent()) ?? '',
        /^working\.\.\.$/,
      );
      await l.page.locator('#chat .chat-tools').click();
      await until(
        async () =>
          /^working\.\.\.Bashgit status$/.test(
            (await l.page.locator('#chat .chat-working').textContent()) ?? '',
          ),
        'the running tool on the working row',
      );
      await l.page.evaluate(() => {
        (document.querySelector('#chat .chat-user') as HTMLElement & { mark?: string }).mark =
          'kept';
      });
      l.list((row) => {
        if (row['id'] === S1) row['state'] = 'waiting';
      });
      await l.page.locator('#chat .chat-working').waitFor({ state: 'detached' });
      assert.equal(
        await l.page.evaluate(
          () =>
            (document.querySelector('#chat .chat-user') as HTMLElement & { mark?: string }).mark,
        ),
        'kept',
      );
      await l.page.locator('#chat .chat-tools').click();
      await l.page.locator('#chat .chat-tool .chat-tool-state').waitFor({ timeout: PAGE_WAIT_MS });
      assert.equal(
        await l.page.locator('#chat .chat-tool .chat-tool-state').textContent(),
        'no result',
      );
    },
  );

  await t.test(
    'a subagent card shows its state, opens to its thread inside it and closes; the thread follows its own frames',
    async (t) => {
      const l = await world(t, chromium);
      l.list();
      await clickRow(l.page, S1);
      await l.page.locator('#cards .header-chat').click();
      l.w.send(
        frame(S1, null, 1, 2, true, [
          user('u1', 'go'),
          tool('t1', 2, 'summary of the work', {
            name: 'Agent',
            summary: 'look around',
            agentId: 'agent01',
          }),
        ]),
      );
      const head = l.page.locator('#chat .chat-thread-head');
      await head.waitFor({ timeout: PAGE_WAIT_MS });
      assert.equal(await l.page.locator('#chat .chat-thread-state').textContent(), 'done');
      assert.equal(await l.page.locator('#chat .chat-thread-summary').textContent(), 'look around');
      assert.equal(await l.page.locator('#chat .chat-thread-body').count(), 0);

      await head.click();
      await l.page.locator('#chat .chat-thread-body .chat-status').waitFor();
      assert.equal(
        await l.page.locator('#chat .chat-thread-body .chat-status').textContent(),
        'Loading the thread…',
      );
      l.w.send(
        frame(S1, 'agent01', 1, 2, true, [
          user('s1', 'inner prompt'),
          tool('s2', 2, 'inner result', { summary: 'ls' }),
        ]),
      );
      await until(
        async () => (await l.page.locator('#chat .chat-thread-body .chat-row').count()) === 3,
        'the thread rows',
      );
      const inner = await l.page.evaluate(() =>
        [...document.querySelectorAll('#chat .chat-thread-body .chat-row')].map(
          (row) => row.textContent,
        ),
      );
      assert.ok(inner[0]?.includes('inner prompt'));
      l.w.send(frame(S1, 'agent01', 1, 3, false, [tool('s3', 3, 'second', { summary: 'pwd' })]));
      await until(
        async () => (await l.page.locator('#chat .chat-thread-body .chat-tool').count()) === 2,
        'the thread follows its delta',
      );
      assert.equal(
        (await l.page
          .locator('#chat > .chat-scroll .chat-inner > .chat-rows > .chat-row')
          .count()) >= 3,
        true,
      );

      await head.click();
      await l.page.locator('#chat .chat-thread-body').waitFor({ state: 'detached' });
      await untilWatches(l, [
        [{ session: S1, agent: null }],
        [
          { session: S1, agent: null },
          { session: S1, agent: 'agent01' },
        ],
        [{ session: S1, agent: null }],
      ]);
    },
  );

  await t.test(
    'at most seven threads open; the eighth card cannot be opened until one closes',
    async (t) => {
      const l = await world(t, chromium);
      l.list();
      await clickRow(l.page, S1);
      await l.page.locator('#cards .header-chat').click();
      const calls = Array.from({ length: 8 }, (_, i) =>
        tool(`t${i}`, i + 1, 'ok', { name: 'Agent', summary: `job ${i}`, agentId: `agent0${i}` }),
      );
      l.w.send(frame(S1, null, 1, 8, true, calls));
      await until(
        async () => (await l.page.locator('#chat .chat-thread-head').count()) === 8,
        'cards',
      );
      for (let i = 0; i < 7; i++) {
        await l.page.locator('#chat .chat-thread-head').nth(i).click();
      }
      await until(
        async () => (await l.page.locator('#chat .chat-thread-head:disabled').count()) === 1,
        'the eighth is disabled',
      );
      assert.equal(
        await l.page.locator('#chat .chat-thread-head').nth(7).getAttribute('title'),
        'at most 7 threads open: close one first',
      );
      const last = l.watches().at(-1) ?? [];
      assert.equal(last.length, 8);
      await l.page.locator('#chat .chat-thread-head').nth(0).click();
      await until(
        async () => (await l.page.locator('#chat .chat-thread-head:disabled').count()) === 0,
        'enabled again',
      );
    },
  );

  await t.test(
    'hostile text stays inert text: markup, scripts, event attributes and javascript links in every kind of row',
    async (t) => {
      const l = await world(t, chromium);
      l.list();
      await clickRow(l.page, S1);
      await l.page.locator('#cards .header-chat').click();
      const evil = '<img src=x onerror="window.__pwned = 1"><script>window.__pwned = 2</script>';
      l.w.send(
        frame(S1, null, 1, 7, true, [
          user('u1', evil),
          agent(
            'a1',
            `${evil}\n\n[x](javascript:window.__pwned=3) **b**\n\n\`\`\`html\n${evil}\n\`\`\``,
            2,
          ),
          thinking('k1', evil, 3),
          tool('t1', 4, evil, { summary: evil, input: evil, name: '<b>tool</b>' }),
          system('s1', 'notice', evil, { detail: evil }),
          system('s2', 'output', evil),
          system('s3', 'command', evil),
        ]),
      );
      await until(async () => (await rows(l.page)).length >= 8, 'rows');
      for (const index of [0, 1, 2, 3, 4]) {
        const line = l.page.locator('#chat .chat-line').nth(index);
        if (await line.count()) await line.click().catch(() => {});
      }
      const got = await l.page.evaluate(() => ({
        pwned: (window as unknown as { __pwned?: number }).__pwned ?? null,
        injected: document.querySelectorAll('#chat img, #chat script, #chat b, #chat [onerror]')
          .length,
        javascriptLinks: [...document.querySelectorAll('#chat a')].filter((a) =>
          /^\s*javascript:/i.test(a.getAttribute('href') ?? ''),
        ).length,
        text: document.querySelector('#chat .chat-bubble-user')?.textContent,
      }));
      assert.equal(got.pwned, null);
      assert.equal(got.injected, 0);
      assert.equal(got.javascriptLinks, 0);
      assert.equal(got.text, evil);
    },
  );

  await t.test(
    'the Copy button of a code block writes its text to the clipboard and says so',
    async (t) => {
      const l = await world(t, chromium);
      await l.page.addInitScript(() => {
        const w = window as unknown as { copied: string[]; labels: string[] };
        w.copied = [];
        w.labels = [];
        new MutationObserver((records) => {
          for (const record of records) {
            const node = record.target;
            const element = node instanceof Element ? node : node.parentElement;
            const button = element?.closest('.md-copy');
            const label = button?.textContent ?? '';
            if (button && label && w.labels.at(-1) !== label) w.labels.push(label);
          }
        }).observe(document, { subtree: true, childList: true, characterData: true });
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: {
            writeText: (text: string) => {
              (window as unknown as { copied: string[] }).copied.push(text);
              return Promise.resolve();
            },
          },
        });
      });
      await l.page.reload();
      l.list();
      await clickRow(l.page, S1);
      await l.page.locator('#cards .header-chat').click();
      l.w.send(frame(S1, null, 1, 1, true, [agent('a1', '```sh\necho "<hi>"\nls\n```')]));
      const copy = l.page.locator('#chat .md-code .md-copy');
      await copy.waitFor({ timeout: PAGE_WAIT_MS });
      await copy.click();
      const seen = () =>
        l.page.evaluate(() => (window as unknown as { labels: string[] }).labels.join(' > '));
      await until(async () => (await seen()).endsWith('Copied > Copy'), 'Copied, then Copy');
      assert.deepEqual(
        await l.page.evaluate(() => (window as unknown as { copied: string[] }).copied),
        ['echo "<hi>"\nls'],
      );
    },
  );

  await t.test('a link of a message opens through the window, not in the page', async (t) => {
    const l = await world(t, chromium);
    l.list();
    await clickRow(l.page, S1);
    await l.page.locator('#cards .header-chat').click();
    l.w.send(
      frame(S1, null, 1, 1, true, [agent('a1', 'see [the docs](https://example.com/docs)')]),
    );
    await l.page.locator('#chat a.md-link').click();
    const act = await l.w.act(1);
    assert.equal(act['kind'], 'open-link');
    assert.equal(act['url'], 'https://example.com/docs');
    assert.equal(l.page.url().startsWith('http://127.0.0.1'), true);
    assert.equal(l.page.context().pages().length, 1);
  });

  await t.test(
    'a middle click on a link of a message opens it through the window too',
    async (t) => {
      const l = await world(t, chromium);
      l.list();
      await clickRow(l.page, S1);
      await l.page.locator('#cards .header-chat').click();
      l.w.send(
        frame(S1, null, 1, 1, true, [agent('a1', 'see [the docs](https://example.com/docs)')]),
      );
      await l.page.locator('#chat a.md-link').click({ button: 'middle' });
      const act = await l.w.act(1);
      assert.equal(act['kind'], 'open-link');
      assert.equal(act['url'], 'https://example.com/docs');
      assert.equal(l.page.context().pages().length, 1);
    },
  );

  await t.test('a right click on a link of a message opens nothing', async (t) => {
    const l = await world(t, chromium);
    l.list();
    await clickRow(l.page, S1);
    await l.page.locator('#cards .header-chat').click();
    l.w.send(
      frame(S1, null, 1, 1, true, [agent('a1', 'see [the docs](https://example.com/docs)')]),
    );
    const link = l.page.locator('#chat a.md-link');
    await link.click({ button: 'right' });
    await sleep(300);
    assert.equal(l.w.sent.filter((message) => message['t'] === 'act').length, 0);
    await link.click({ button: 'middle' });
    const act = await l.w.act(1);
    assert.equal(act['url'], 'https://example.com/docs');
  });

  await t.test('a mailto link stays in the page and is not opened in a new tab', async (t) => {
    const l = await world(t, chromium);
    l.list();
    await clickRow(l.page, S1);
    await l.page.locator('#cards .header-chat').click();
    l.w.send(
      frame(S1, null, 1, 1, true, [
        agent('a1', 'write [me](mailto:a@b.co) or [see](https://example.com)'),
      ]),
    );
    await l.page.locator('#chat a.md-link').first().waitFor({ timeout: PAGE_WAIT_MS });
    const targets = await l.page.evaluate(() =>
      [...document.querySelectorAll('#chat a.md-link')].map((a) => [
        a.getAttribute('href'),
        (a as HTMLAnchorElement).target,
      ]),
    );
    assert.deepEqual(targets, [
      ['mailto:a@b.co', ''],
      ['https://example.com', '_blank'],
    ]);
  });

  await t.test(
    'keyboard focus stays on a row of an open thread when its card is built again',
    async (t) => {
      const l = await world(t, chromium);
      l.list();
      await clickRow(l.page, S1);
      await l.page.locator('#cards .header-chat').click();
      const call = (result: string | null, v: number) =>
        tool('t1', v, result, { name: 'Agent', summary: 'look around', agentId: 'agent01' });
      l.w.send(frame(S1, null, 1, 2, true, [user('u1', 'go'), call(null, 2)]));
      await l.page.locator('#chat .chat-thread-head').click();
      l.w.send(
        frame(S1, 'agent01', 1, 2, true, [user('s1', 'inner prompt'), tool('s2', 2, 'inner')]),
      );
      const inner = l.page.locator('#chat .chat-thread-body .chat-line');
      await inner.waitFor({ timeout: PAGE_WAIT_MS });
      await inner.focus();
      const focused = () =>
        l.page.evaluate(
          () => (document.activeElement as HTMLElement | null)?.dataset['id'] ?? null,
        );
      assert.equal(await focused(), 's2');
      l.w.send(frame(S1, null, 1, 3, true, [user('u1', 'go'), call('done', 3)]));
      await until(
        async () => (await l.page.locator('#chat .chat-thread-state').textContent()) === 'done',
        'the card is built again',
      );
      assert.equal(await focused(), 's2');
    },
  );

  await t.test(
    'focus on the earlier button goes into the chat when the button hides',
    async (t) => {
      const l = await world(t, chromium, { width: 1100, height: 600 });
      l.list();
      await clickRow(l.page, S1);
      await l.page.locator('#cards .header-chat').click();
      const messages = Array.from({ length: 400 }, (_, i) =>
        user(`u${i}`, `message ${i}`, i + 1, null),
      );
      l.w.send(frame(S1, null, 1, 400, true, messages));
      await untilRows(l.page, 300);
      const earlier = l.page.locator('#chat .chat-earlier');
      await earlier.focus();
      await l.page.keyboard.press('Enter');
      await earlier.waitFor({ state: 'hidden' });
      await sleep(100);
      const inChat = await l.page.evaluate(() => {
        const chat = document.getElementById('chat') as HTMLElement;
        const active = document.activeElement as HTMLElement;
        return chat.contains(active) && active.checkVisibility();
      });
      assert.equal(inChat, true);
    },
  );

  await t.test(
    'a Copy button in a row that is built again gives its focus to the row opener',
    async (t) => {
      const l = await world(t, chromium);
      l.list((row) => {
        if (row['id'] === S1) row['state'] = 'working';
      });
      await clickRow(l.page, S1);
      await l.page.locator('#cards .header-chat').click();
      l.w.send(frame(S1, null, 1, 2, true, [user('u1', 'go'), tool('t1', 2, null)]));
      await l.page.locator('#chat .chat-line').click();
      const copy = l.page.locator('#chat .md-copy').first();
      await copy.waitFor({ timeout: PAGE_WAIT_MS });
      await copy.focus();
      l.w.send(frame(S1, null, 1, 3, true, [user('u1', 'go'), tool('t1', 3, 'out')]));
      await until(
        async () => (await l.page.locator('#chat .chat-tool-state').count()) === 0,
        'the row is built again',
      );
      const id = await l.page.evaluate(
        () => (document.activeElement as HTMLElement | null)?.dataset['id'] ?? null,
      );
      assert.equal(id, 't1');
    },
  );

  await t.test('toggling the tool calls gives a header its spacing', async (t) => {
    const l = await world(t, chromium);
    l.list((row) => {
      if (row['id'] === S1) row['state'] = 'working';
    });
    await clickRow(l.page, S1);
    await l.page.locator('#cards .header-chat').click();
    const late = T0 + 10 * 60_000;
    l.w.send(frame(S1, null, 1, 2, true, [thinking('k1', 'idea'), agent('a1', 'reply', 2, late)]));
    const button = l.page.locator('#chat .chat-tools');
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    await untilRows(l.page, 5);
    await button.click();
    await untilRows(l.page, 3);
    assert.match((await rows(l.page))[0] ?? '', /chat-first/);
    await button.click();
    await untilRows(l.page, 5);
    const on = await rows(l.page);
    assert.match(on[2] ?? '', /chat-group-start/);
    assert.doesNotMatch(on[2] ?? '', /chat-first/);
  });

  await t.test('toggling the tool calls changes the spacing of the working row', async (t) => {
    const l = await world(t, chromium);
    l.list((row) => {
      if (row['id'] === S1) row['state'] = 'working';
    });
    await clickRow(l.page, S1);
    await l.page.locator('#cards .header-chat').click();
    l.w.send(frame(S1, null, 1, 1, true, [thinking('k1', 'idea')]));
    const button = l.page.locator('#chat .chat-tools');
    await untilRows(l.page, 3);
    await button.click();
    await untilRows(l.page, 1);
    assert.match((await rows(l.page))[0] ?? '', /chat-first/);
    await button.click();
    await untilRows(l.page, 3);
    assert.doesNotMatch((await rows(l.page))[2] ?? '', /chat-first/);
  });

  await t.test('a long language word of a code block stays inside the block', async (t) => {
    const l = await world(t, chromium, { width: 1000, height: 600 });
    l.list();
    await clickRow(l.page, S1);
    await l.page.locator('#cards .header-chat').click();
    l.w.send(frame(S1, null, 1, 1, true, [agent('a1', `\`\`\`${'x'.repeat(300)}\nok\n\`\`\``)]));
    await l.page.locator('#chat .md-code').waitFor({ timeout: PAGE_WAIT_MS });
    const got = await l.page.evaluate(() => {
      const block = document.querySelector('#chat .md-code') as HTMLElement;
      const scroll = document.querySelector('#chat .chat-scroll') as HTMLElement;
      return {
        lang: block.dataset['lang']?.length,
        over: block.scrollWidth - block.clientWidth,
        pageOver: scroll.scrollWidth - scroll.clientWidth,
      };
    });
    assert.equal(got.lang, 32);
    assert.ok(got.over <= 0, `the block overflows by ${got.over}px`);
    assert.ok(got.pageOver <= 0, `the chat scrolls sideways by ${got.pageOver}px`);
  });

  await t.test(
    'the chat sticks to the end while you are at it, keeps its place when you scrolled up and offers a button for the new messages',
    async (t) => {
      const l = await world(t, chromium, { width: 1100, height: 600 });
      l.list();
      await clickRow(l.page, S1);
      await l.page.locator('#cards .header-chat').click();
      const many = (from: number, to: number): ChatMessage[] =>
        Array.from({ length: to - from }, (_, i) =>
          user(`u${from + i}`, `message ${from + i}\nwith a second line`, from + i + 1),
        );
      const gap = () =>
        l.page.evaluate(() => {
          const el = document.querySelector('#chat .chat-scroll') as HTMLElement;
          return {
            fromEnd: el.scrollHeight - el.scrollTop - el.clientHeight,
            top: el.scrollTop,
            overflows: el.scrollHeight > el.clientHeight,
          };
        });
      const jumpShown = () =>
        l.page.evaluate(() => {
          const jump = document.querySelector('#chat .chat-jump') as HTMLElement;
          return { shown: jump.checkVisibility(), text: jump.textContent };
        });
      l.w.send(frame(S1, null, 1, 60, true, many(0, 60)));
      await untilRows(l.page, 60);
      await until(async () => (await gap()).overflows && (await gap()).fromEnd <= 1, 'at the end');
      assert.equal((await jumpShown()).shown, false);

      l.w.send(frame(S1, null, 1, 70, false, many(60, 70)));
      await untilRows(l.page, 70);
      await until(async () => (await gap()).fromEnd <= 1, 'still at the end after new messages');

      await l.page.evaluate(() => {
        (document.querySelector('#chat .chat-scroll') as HTMLElement).scrollTop = 200;
      });
      await until(async () => (await jumpShown()).shown, 'the jump button shows when scrolled up');
      assert.equal((await jumpShown()).text, '↓');
      l.w.send(frame(S1, null, 1, 75, false, many(70, 75)));
      await untilRows(l.page, 75);
      await until(
        async () => (await jumpShown()).text === 'New messages ↓',
        'the button says new messages',
      );
      const kept = await gap();
      assert.equal(kept.top, 200);

      await l.page.locator('#chat .chat-jump').click();
      await until(async () => (await gap()).fromEnd <= 1, 'the button goes to the end');
      assert.equal((await jumpShown()).shown, false);
      l.w.send(frame(S1, null, 1, 76, false, many(75, 76)));
      await untilRows(l.page, 76);
      await until(async () => (await gap()).fromEnd <= 1, 'sticks again');
    },
  );

  await t.test(
    'a long chat draws its last 300 rows with an earlier row that draws 300 more at a click and keeps the place',
    async (t) => {
      const l = await world(t, chromium, { width: 1100, height: 600 });
      l.list();
      await clickRow(l.page, S1);
      await l.page.locator('#cards .header-chat').click();
      const messages = Array.from({ length: 700 }, (_, i) =>
        user(`u${i}`, `message ${i}`, i + 1, null),
      );
      l.w.send(frame(S1, null, 1, 700, true, messages));
      await untilRows(l.page, 300);
      const earlier = l.page.locator('#chat .chat-earlier');
      assert.equal(await earlier.textContent(), '400 earlier messages');
      assert.match((await rows(l.page))[0] ?? '', /message 400$/);
      await l.page.evaluate(() => {
        (document.querySelector('#chat .chat-scroll') as HTMLElement).scrollTop = 0;
      });
      const before = await l.page.evaluate(() => {
        const first = document.querySelector('#chat .chat-rows > .chat-row') as HTMLElement;
        return first.getBoundingClientRect().top;
      });
      await earlier.click();
      await untilRows(l.page, 600);
      assert.equal(await earlier.textContent(), '100 earlier messages');
      const after = await l.page.evaluate(() => {
        const rowsList = [...document.querySelectorAll('#chat .chat-rows > .chat-row')];
        const old = rowsList.find((row) => row.textContent === 'message 400') as HTMLElement;
        return old.getBoundingClientRect().top;
      });
      assert.ok(Math.abs(after - before) < 2, `the row stays where it was (${before} → ${after})`);
      await earlier.click();
      await untilRows(l.page, 700);
      await earlier.waitFor({ state: 'hidden' });
    },
  );

  await t.test('the chat is a Tab stop that scrolls with the keyboard', async (t) => {
    const l = await world(t, chromium, { width: 1100, height: 500 });
    l.list();
    await clickRow(l.page, S1);
    await l.page.locator('#cards .header-chat').click();
    l.w.send(
      frame(
        S1,
        null,
        1,
        80,
        true,
        Array.from({ length: 80 }, (_, i) => user(`u${i}`, `message ${i}`, i + 1)),
      ),
    );
    await untilRows(l.page, 80);
    await l.page.evaluate(() =>
      (document.querySelector('#chat .chat-scroll') as HTMLElement).focus(),
    );
    await l.page.keyboard.press('Home');
    await until(
      async () =>
        (await l.page.evaluate(
          () => (document.querySelector('#chat .chat-scroll') as HTMLElement).scrollTop,
        )) === 0,
      'Home goes to the top',
    );
    await l.page.keyboard.press('End');
    await until(
      async () =>
        (await l.page.evaluate(() => {
          const el = document.querySelector('#chat .chat-scroll') as HTMLElement;
          return el.scrollHeight - el.scrollTop - el.clientHeight;
        })) <= 1,
      'End goes to the end',
    );
  });

  await t.test(
    'the terminal keeps its place under the chat: switching back shows the same terminal and the shell key brings the terminal first',
    async (t) => {
      const l = await world(t, chromium);
      l.list();
      await clickRow(l.page, S1);
      await l.page.locator('#cards .header-chat').click();
      await until(() => chatShown(l.page), 'chat');
      await l.page.keyboard.press('Control+Shift+KeyS');
      await until(() => terminalShown(l.page), 'the shell key shows the terminal');
      assert.equal(await headerButton(l.page), 'Chat');
    },
  );

  await t.test(
    'against a real server: the chat reads a synthetic transcript, a tool result that arrives later updates its call in place',
    async (t) => {
      const l = await launched(t, chromium);
      const { page, d } = l;
      d.resumable(S1);
      const folder = join(d.s.claudeHome, 'projects', 'project');
      mkdirSync(folder, { recursive: true });
      const path = join(folder, `${S1}.jsonl`);
      const stamp = isoFromNs(d.platform.clock.nowNs() - 60_000_000_000n);
      let counter = 0;
      const record = (fields: Record<string, unknown>): string =>
        `${JSON.stringify({
          uuid: `row-${++counter}`,
          timestamp: stamp,
          sessionId: S1,
          cwd: join(d.s.home, 'project'),
          entrypoint: 'cli',
          ...fields,
        })}\n`;
      writeFileSync(
        path,
        record({ type: 'user', message: { role: 'user', content: 'list the files' } }) +
          record({
            type: 'assistant',
            message: {
              role: 'assistant',
              model: 'claude-opus-4-5-20251101',
              content: [
                { type: 'text', text: 'Looking **now**.' },
                { type: 'tool_use', id: 'tool-1', name: 'Bash', input: { command: 'ls' } },
              ],
            },
          }),
      );
      await clickRow(page, S1);
      await page.locator('#cards .header-chat').click();
      await until(async () => (await rows(page)).length === 4, 'the transcript drawn');
      assert.equal(
        await page.locator('#chat .chat-tool .chat-tool-state').textContent(),
        'no result',
      );
      assert.equal(await page.locator('#chat .chat-bubble-agent strong').textContent(), 'now');

      appendFileSync(
        path,
        record({
          type: 'user',
          message: {
            role: 'user',
            content: [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'a.txt\nb.txt' }],
          },
        }),
      );
      await until(
        async () => (await page.locator('#chat .chat-tool .chat-tool-state').count()) === 0,
        'the tool call has its result',
      );
      assert.equal((await rows(page)).length, 4);
      await page.locator('#chat .chat-tool .chat-line').click();
      assert.equal(
        await page.locator('#chat .chat-tool .md-code-text').nth(1).textContent(),
        'a.txt\nb.txt',
      );

      await page.locator('#cards .header-chat').click();
      await until(() => terminalShown(page), 'back to the terminal');
    },
  );
});
