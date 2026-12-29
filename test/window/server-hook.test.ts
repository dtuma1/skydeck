import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { within } from '../helpers/keeper.ts';
import { S1, S2 } from '../helpers/platform.ts';
import { waitForRecord } from '../helpers/standin.ts';
import type { StandinRecord } from '../helpers/standin.ts';
import { connectTestPage, hooked, serverSandbox, WAIT_MS } from '../helpers/window.ts';

type StartRecord = Extract<StandinRecord, { ev: 'start' }>;

/** Runs the settings' hook command as Claude Code runs it: by sh, the request on stdin. */
function runHook(command: string, body: unknown): Promise<{ code: number | null; stdout: string }> {
  const child = spawn('/bin/sh', ['-c', command], { stdio: ['pipe', 'pipe', 'inherit'] });
  let stdout = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => (stdout += chunk));
  child.stdin.end(JSON.stringify(body));
  return new Promise((resolve) => {
    child.on('close', (code) => resolve({ code, stdout }));
  });
}

/** The command of the one hook in the server's settings file. */
function hookCommandOf(file: string): string {
  const settings = JSON.parse(readFileSync(file, 'utf8'));
  const [group] = settings.hooks.PermissionRequest;
  assert.equal(group.hooks[0].type, 'command');
  return group.hooks[0].command;
}

const NO_VIEW = { t: 'view', filter: '', unfolded: [], showDone: false, selected: null } as const;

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
    assert.equal(lstatSync(places.hookSettings).mode & 0o777, 0o600);
    const command = hookCommandOf(places.hookSettings);
    const sock = join(d.s.skydeckHome, 'run', 'server.sock');
    assert.ok(command.endsWith(` ${sock}`), command);

    const body = {
      session_id: S1,
      hook_event_name: 'PermissionRequest',
      tool_name: 'Bash',
      tool_input: { command: 'ls -a', description: 'List the files' },
      permission_suggestions: [],
    };
    const unshown = await runHook(command, { ...body, agent_id: 'sub1' });
    assert.deepEqual(unshown, { code: 0, stdout: '{}\n' }, 'a subagent of a session not selected');

    const answered = runHook(command, body);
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
    assert.equal(reply.code, 0);
    assert.deepEqual(JSON.parse(reply.stdout), {
      hookSpecificOutput: {
        hookEventName: 'PermissionRequest',
        decision: { behavior: 'deny', message: 'The user denied this tool call', interrupt: true },
      },
    });
    const closed = await page.next('prompt', 'the prompt closed', WAIT_MS);
    assert.deepEqual(closed, { t: 'prompt', session: S1, prompt: null });

    const late = await connectTestPage(t, d, started.server);
    const again = runHook(command, body);
    const toLate = await late.next('prompt', 'the prompt to a page that connects later', WAIT_MS);
    assert.equal(toLate.prompt?.kind, 'permission');
    assert.ok(toLate.prompt !== null);
    await late.act({
      kind: 'answer',
      session: S1,
      prompt: toLate.prompt.id,
      decision: { kind: 'terminal' },
    });
    assert.deepEqual(JSON.parse((await again).stdout), {}, 'left to the terminal');
    const left = await late.next('prompt', 'the prompt gone', WAIT_MS);
    assert.deepEqual(left, { t: 'prompt', session: S1, prompt: null });

    late.send({ ...NO_VIEW, selected: S1 });
    await late.next('list', 'the list of the view', WAIT_MS);
    const ofSubagent = runHook(command, { ...body, agent_id: 'sub1' });
    const asked = await late.next('prompt', 'the subagent’s prompt', WAIT_MS);
    assert.equal(asked.prompt?.agent, 'sub1');
    late.send(NO_VIEW);
    assert.deepEqual(JSON.parse((await ofSubagent).stdout), {}, 'released once not selected');
    await late.next('prompt', 'the subagent’s prompt gone', WAIT_MS);

    const atStop = runHook(command, body);
    await late.next('prompt', 'held again', WAIT_MS);
    await started.server.stop('test');
    assert.deepEqual(await atStop, { code: 0, stdout: '{}\n' });
    assert.deepEqual(await runHook(command, body), { code: 0, stdout: '{}\n' }, 'no server');

    for (const file of filesUnder(d.s.root)) {
      let text: string;
      try {
        text = readFileSync(file, 'latin1');
      } catch {
        continue;
      }
      assert.ok(!text.includes('ls -a'), `the command is in ${file}`);
    }
  },
);

test(
  'a held request is answered {} once its own terminal ends, and once the last page closes',
  { timeout: 90_000 },
  async (t) => {
    const d = serverSandbox(t);
    d.resumable(S1);
    d.resumable(S2);
    const started = await d.start();
    const page = await connectTestPage(t, d, started.server);
    await page.next('list', 'the first list');
    const terms = new Map<string, string>();
    for (const session of [S1, S2]) {
      const resumed = await page.act({ kind: 'resume', sessionId: session, cols: 80, rows: 24 });
      assert.equal(resumed.ok, true, JSON.stringify(resumed));
      const running = await page.list(
        (list) =>
          list.terminals.some((one) => one.sessionId === session && one.state === 'running'),
        'the terminal runs',
        WAIT_MS,
      );
      const term = running.terminals.find((one) => one.sessionId === session)!.id;
      terms.set(session, term);
      page.send({ t: 'input', term, data: '/waiting\r' });
    }

    const command = hookCommandOf(d.deck.places.hookSettings);
    const late = await connectTestPage(t, d, started.server);
    const held = async (
      session: string,
    ): Promise<{ id: string; reply: Promise<{ code: number | null; stdout: string }> }> => {
      const reply = runHook(command, {
        session_id: session,
        hook_event_name: 'PermissionRequest',
        tool_name: 'Bash',
        tool_input: { command: 'ls -a' },
        permission_suggestions: [],
      });
      for (;;) {
        const shown = await late.next('prompt', 'the prompt is held', WAIT_MS);
        if (shown.session === session && shown.prompt !== null)
          return { id: shown.prompt.id, reply };
      }
    };
    const other = await held(S2);
    const second = await held(S1);
    late.send({ t: 'input', term: terms.get(S1)!, data: '/exit\r' });
    const ended = await within(second.reply, 'the reply after the terminal ended', 8000);
    assert.deepEqual(ended, { code: 0, stdout: '{}\n' });

    const kept = await late.act({
      kind: 'answer',
      session: S2,
      prompt: other.id,
      decision: { kind: 'deny' },
    });
    assert.equal(
      kept.ok,
      true,
      `the other session's request is still held: ${JSON.stringify(kept)}`,
    );
    assert.equal(
      JSON.parse((await other.reply).stdout).hookSpecificOutput.decision.behavior,
      'deny',
    );

    const last = await held(S2);
    await page.close();
    await late.close();
    const closed = await within(last.reply, 'the reply after the last page closed', 8000);
    assert.deepEqual(closed, { code: 0, stdout: '{}\n' });
  },
);
