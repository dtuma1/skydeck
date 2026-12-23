import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { readPromptScreen } from '../src/claude/prompt-screen.ts';
import { controlClient } from '../src/window/client.ts';
import { S1 } from '../test/helpers/platform.ts';
import { hooked, startTestServer } from '../test/helpers/window.ts';
import { browser, newPage } from './helpers/browser.ts';
import { connection, pageUrl, PAGE_WAIT_MS, RECORDER } from './helpers/shell.ts';
import { hexOf, inputOf, recordsOf, resumeHere, until } from './helpers/terminal.ts';

test('the composer types into a real terminal of a real server, and the chat shows the prompt once the transcript has it', async (t) => {
  const chromium = await browser(t);
  const page = await newPage(t, chromium);
  await page.addInitScript(RECORDER);
  const started = await startTestServer(t);
  const { d } = started;
  d.resumable(S1);
  const { token } = await controlClient(d.platform.net, d.files.serverSock).token(30);
  await page.goto(pageUrl(started.server.port, token));
  await connection(page, 'open');
  await resumeHere(page, S1);

  const term = started.server.hub.list().find((info) => info.expectedSessionId === S1)?.id;
  assert.ok(term !== undefined, 'its terminal');
  started.server.hub.input(term, new TextEncoder().encode('/box\r'));
  await until(async () => {
    const seen = readPromptScreen((await started.server.hub.screenRows?.(term)) ?? []);
    return seen.kind === 'input' && seen.box.empty;
  }, "the stand-in draws Claude Code's empty box");

  await page.locator('#cards .header-chat').click();
  const box = page.locator('#chat .composer-input');
  await box.waitFor({ timeout: PAGE_WAIT_MS });
  await until(
    async () => !(await box.isDisabled()),
    `the box is on: ${await page.locator('#chat .composer-note').textContent()}`,
  );

  const record = d.platform.env['STANDIN_RECORD'] as string;
  const before = inputOf(record, S1);
  await box.click();
  await page.keyboard.type('check the build');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('then \u001b[201~tell me');
  await page.keyboard.press('Enter');

  const expected = `1b5b3230307e${hexOf('check the build\nthen [201~tell me')}1b5b3230317e0d`;
  await until(() => inputOf(record, S1).slice(before.length).endsWith(expected), 'the bytes');
  assert.equal(inputOf(record, S1).slice(before.length), expected);
  await until(async () => (await box.inputValue()) === '', 'the box clears');
  assert.equal(await page.locator('#chat .chat-pending').count(), 1);

  const transcript = join(d.s.claudeHome, 'projects', 'project', `${S1}.jsonl`);
  appendFileSync(
    transcript,
    `${JSON.stringify({
      uuid: 'row-sent',
      type: 'user',
      sessionId: S1,
      timestamp: new Date().toISOString(),
      message: { role: 'user', content: 'check the build\nthen [201~tell me' },
    })}\n`,
  );
  await until(async () => (await page.locator('#chat .chat-pending').count()) === 0, 'it left');
  assert.equal(await page.locator('#chat .chat-rows .chat-bubble-user').count(), 1);
});

test("the composer's mode presses Shift+Tab in a real terminal until the footer shows it, and its model restarts the same session with --model and the mode on", async (t) => {
  const chromium = await browser(t);
  const page = await newPage(t, chromium);
  await page.addInitScript(RECORDER);
  const started = await startTestServer(t);
  const { d } = started;
  d.resumable(S1);
  const { token } = await controlClient(d.platform.net, d.files.serverSock).token(30);
  await page.goto(pageUrl(started.server.port, token));
  await connection(page, 'open');
  await resumeHere(page, S1);

  const term = started.server.hub.list().find((info) => info.expectedSessionId === S1)?.id;
  assert.ok(term !== undefined, 'its terminal');
  started.server.hub.input(term, new TextEncoder().encode('/box\r'));
  await until(async () => {
    const seen = readPromptScreen((await started.server.hub.screenRows?.(term)) ?? []);
    return seen.kind === 'input' && seen.box.empty;
  }, "the stand-in draws Claude Code's empty box");

  await page.locator('#cards .header-chat').click();
  const mode = page.locator('#chat .composer-mode');
  await until(async () => (await mode.textContent()) === 'Ask', 'the footer is read: manual');

  const record = d.platform.env['STANDIN_RECORD'] as string;
  const before = inputOf(record, S1);
  await mode.click();
  await page.locator('#chat .composer-row', { hasText: 'Plan' }).click();
  await until(async () => (await mode.textContent()) === 'Plan', 'the footer says plan');
  assert.equal(inputOf(record, S1).slice(before.length), '1b5b5a1b5b5a');
  assert.equal(await page.locator('#chat .composer-note').isVisible(), false);

  const model = page.locator('#chat .composer-model');
  await model.click();
  await page.locator('#chat .composer-row', { hasText: /^Haiku$/ }).click();
  const starts = () =>
    recordsOf(record, S1).flatMap((one) => (one.ev === 'start' ? [one.argv] : []));
  await until(async () => starts().length === 2, 'the stand-in starts again');
  assert.deepEqual(
    starts().at(-1),
    hooked(d, ['--resume', S1, '--model', 'haiku', '--permission-mode', 'plan']),
  );
  assert.equal(inputOf(record, S1).slice(before.length), '1b5b5a1b5b5a', 'no /model typed');
  await until(async () => (await model.textContent()) === 'Haiku', 'the new model shows');
  await until(
    () => started.server.hub.list().some((info) => info.id !== term && info.sessionId === S1),
    'the same session in a new terminal',
  );
});
