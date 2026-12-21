// The fork's chat feed through the real server (S2 8.2.9; docs/plans/chat-view.md, unit 1): a page
// watches a chat of a synthetic transcript in the sandbox and gets a full page, then a delta when
// the transcript grows, nothing once it stops watching, and a subagent's chat by its agent id. In
// the test process on the sandbox, never a real home. Every text is synthetic.
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import type { ChatMessage } from '../../src/claude/chat-types.ts';
import { S1 } from '../helpers/platform.ts';
import { serverSandbox, connectTestPage } from '../helpers/window.ts';
import type { ServerSandbox } from '../helpers/window.ts';

let counter = 0;
const row = (fields: Record<string, unknown>): string =>
  `${JSON.stringify({ uuid: `row-${++counter}`, timestamp: '2026-11-12T09:00:00.000Z', sessionId: S1, cwd: '/w', entrypoint: 'cli', ...fields })}\n`;
const prompt = (text: string): string =>
  row({ type: 'user', message: { role: 'user', content: text } });

const folder = (d: ServerSandbox): string => join(d.s.claudeHome, 'projects', 'demo');
const transcript = (d: ServerSandbox): string => join(folder(d), `${S1}.jsonl`);
const texts = (messages: ChatMessage[]): string[] =>
  messages.map((m) => ('text' in m ? m.text : m.id));

test('a page that watches a chat gets a full page, then what the transcript gains', async (t) => {
  const d = serverSandbox(t);
  mkdirSync(folder(d), { recursive: true });
  writeFileSync(transcript(d), prompt('alpha one') + prompt('beta two'));
  const { server } = await d.start();
  const page = await connectTestPage(t, d, server);

  page.send({ t: 'chat-watch', chats: [{ session: S1, agent: null }] });
  const first = await page.next('chat', 'the full page');
  assert.equal(first.session, S1);
  assert.equal(first.agent, null);
  assert.equal(first.reset, true);
  assert.equal(first.epoch, 1);
  assert.equal(first.version, 2);
  assert.deepEqual(texts(first.messages), ['alpha one', 'beta two']);

  appendFileSync(transcript(d), prompt('gamma three'));
  const delta = await page.next('chat', 'the delta');
  assert.equal(delta.reset, false);
  assert.equal(delta.epoch, 1);
  assert.equal(delta.version, 3);
  assert.deepEqual(texts(delta.messages), ['gamma three']);
});

test('a page that stops watching gets nothing more, and a subagent chat is read by its agent id', async (t) => {
  const d = serverSandbox(t);
  mkdirSync(join(folder(d), S1, 'subagents'), { recursive: true });
  writeFileSync(transcript(d), prompt('alpha one'));
  const side = row({
    type: 'user',
    isSidechain: true,
    message: { role: 'user', content: 'side one' },
  });
  writeFileSync(join(folder(d), S1, 'subagents', 'agent-agent01.jsonl'), side);
  const { server } = await d.start();
  const page = await connectTestPage(t, d, server);

  page.send({
    t: 'chat-watch',
    chats: [
      { session: S1, agent: null },
      { session: S1, agent: 'agent01' },
    ],
  });
  const one = await page.next('chat', 'the first chat');
  const two = await page.next('chat', 'the second chat');
  const byAgent = new Map([one, two].map((message) => [message.agent, message]));
  assert.deepEqual(texts(byAgent.get(null)?.messages ?? []), ['alpha one']);
  assert.deepEqual(texts(byAgent.get('agent01')?.messages ?? []), ['side one']);

  page.send({ t: 'chat-watch', chats: [] });
  page.send({ t: 'ping', n: 1 });
  await page.next('pong', 'the pong');
  appendFileSync(transcript(d), prompt('beta two'));
  await assert.rejects(page.next('chat', 'a chat after the stop', 2500), /timed out/);
});
