import assert from 'node:assert/strict';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';

import { S1 } from '../helpers/platform.ts';
import { readRecords, waitForRecord } from '../helpers/standin.ts';
import type { StandinRecord } from '../helpers/standin.ts';
import { connectTestPage, hooked, serverSandbox, WAIT_MS } from '../helpers/window.ts';

type StartRecord = Extract<StandinRecord, { ev: 'start' }>;

function hookPost(
  port: number,
  token: string,
  body: unknown,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({
      host: '127.0.0.1',
      port,
      path: '/hook/permission',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    });
    req.on('response', (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (text += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
    });
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}

const filesUnder = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));

test(
  'a window launch gets the hook; a synthetic request is shown to the page and answered from it',
  { timeout: 90_000 },
  async (t) => {
    const d = serverSandbox(t);
    d.resumable(S1);
    const started = await d.start();
    const page = await connectTestPage(t, d, started.server);
    await page.next('list', 'the first list');

    const resumed = await page.act({ kind: 'resume', sessionId: S1, cols: 80, rows: 24 });
    assert.equal(resumed.ok, true, JSON.stringify(resumed));
    const start = await waitForRecord(
      d.record,
      (record): record is StartRecord => record.ev === 'start' && record.argv.includes(S1),
      WAIT_MS,
    );
    assert.deepEqual(start.argv, hooked(d, ['--resume', S1]));
    await page.list(
      (list) => list.terminals.some((term) => term.sessionId === S1 && term.state === 'running'),
      'the terminal runs',
      WAIT_MS,
    );

    const { places } = d.deck;
    const token = readFileSync(places.hookToken, 'utf8').trim();
    assert.match(token, /^[0-9a-f]{64}$/);
    assert.equal(lstatSync(places.hookToken).mode & 0o777, 0o600);
    assert.equal(lstatSync(places.hookSettings).mode & 0o777, 0o600);
    const settings = readFileSync(places.hookSettings, 'utf8');
    assert.ok(settings.includes(`"Authorization":"Bearer ${token}"`));
    assert.ok(!settings.includes('?'), 'no query string in the hook address');

    const body = {
      session_id: S1,
      hook_event_name: 'PermissionRequest',
      tool_name: 'Bash',
      tool_input: { command: 'ls -a', description: 'List the files' },
      permission_suggestions: [],
    };
    const refused = await hookPost(started.server.port, 'cd'.repeat(32), body);
    assert.equal(refused.status, 403);

    const unshown = await hookPost(started.server.port, token, body);
    assert.deepEqual([unshown.status, unshown.body], [200, '{}'], 'no page shows the chat');
    page.send({ t: 'chat-watch', chats: [{ session: S1, agent: null }] });
    await page.next('chat', 'the chat is watched', WAIT_MS);

    const answered = hookPost(started.server.port, token, body);
    const shown = await page.next('prompt', 'the prompt', WAIT_MS);
    assert.equal(shown.session, S1);
    assert.ok(shown.prompt?.kind === 'permission');
    assert.equal(shown.prompt.input, 'ls -a');

    const stale = await page.act({
      kind: 'answer',
      session: S1,
      prompt: 'f'.repeat(16),
      decision: { kind: 'allow' },
    });
    assert.deepEqual(
      [stale.ok, stale.error],
      [false, 'Claude no longer asks this; look at the terminal'],
    );

    const result = await page.act({
      kind: 'answer',
      session: S1,
      prompt: shown.prompt.id,
      decision: { kind: 'deny' },
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    const reply = await answered;
    assert.equal(reply.status, 200);
    assert.deepEqual(JSON.parse(reply.body), {
      hookSpecificOutput: {
        hookEventName: 'PermissionRequest',
        decision: { behavior: 'deny', message: 'The user denied this tool call', interrupt: true },
      },
    });
    const closed = await page.next('prompt', 'the prompt closed', WAIT_MS);
    assert.deepEqual(closed, { t: 'prompt', session: S1, prompt: null });

    const late = await connectTestPage(t, d, started.server);
    const again = hookPost(started.server.port, token, body);
    const toLate = await late.next('prompt', 'the prompt to a page that connects later', WAIT_MS);
    assert.equal(toLate.prompt?.kind, 'permission');
    page.send({ t: 'chat-watch', chats: [] });
    assert.deepEqual(JSON.parse((await again).body), {}, 'released once no page shows the chat');
    const left = await late.next('prompt', 'the prompt gone', WAIT_MS);
    assert.deepEqual(left, { t: 'prompt', session: S1, prompt: null });

    page.send({ t: 'chat-watch', chats: [{ session: S1, agent: null }] });
    await page.next('chat', 'the chat is watched again', WAIT_MS);
    const atStop = hookPost(started.server.port, token, body);
    await late.next('prompt', 'held again', WAIT_MS);
    await started.server.stop('test');
    assert.deepEqual(JSON.parse((await atStop).body), {});

    for (const file of [...filesUnder(d.s.root)].filter(
      (path) => !path.endsWith('permission-hook-token') && !path.endsWith('permission-hook.json'),
    )) {
      let text: string;
      try {
        text = readFileSync(file, 'latin1');
      } catch {
        continue;
      }
      assert.ok(!text.includes(token), `the token is in ${file}`);
      assert.ok(!text.includes('ls -a'), `the command is in ${file}`);
    }
    assert.ok(
      readRecords(d.record).every((record) => !JSON.stringify(record).includes(token)),
      'no command line holds the token',
    );
  },
);
