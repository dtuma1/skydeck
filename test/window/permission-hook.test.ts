import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer, request } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { TestContext } from 'node:test';

import type { PermissionRequest } from '../../src/claude/permission-request.ts';
import { permissionHookGroup } from '../../src/claude/hook-settings.ts';
import {
  createLaunchSettings,
  HOOK_PATH,
  hookCommand,
  hookRoute,
  hookSettingsJson,
  MAX_BODY,
  writeHookSettings,
} from '../../src/window/permission-hook.ts';
import { createPrompts } from '../../src/window/prompts.ts';
import type { Prompts } from '../../src/window/prompts.ts';
import { fakeClock, S1, S2, T0, testPlatform } from '../helpers/platform.ts';

const COMMAND = "'/n o/node' /app/bin/skydeck-permission-hook.mjs /run/server.sock";
const mode = (path: string): number => lstatSync(path).mode & 0o777;

describe('the settings file', () => {
  test('one command PermissionRequest hook; its words are quoted for sh', () => {
    const command = hookCommand("/n o/node's", '/app', '/run/x/server.sock');
    assert.equal(
      command,
      "'/n o/node'\\''s' /app/bin/skydeck-permission-hook.mjs /run/x/server.sock",
    );
    assert.deepEqual(JSON.parse(hookSettingsJson(COMMAND)), {
      hooks: {
        PermissionRequest: [
          { matcher: '*', hooks: [{ type: 'command', command: COMMAND, timeout: 600 }] },
        ],
      },
    });
  });

  test('written with mode 0600, and rewritten when the command changed', (t) => {
    const { platform, sandbox } = testPlatform(t);
    const file = join(sandbox.home, 'hook.json');
    writeHookSettings(platform.files, file, COMMAND);
    assert.equal(mode(file), 0o600);
    assert.equal(readFileSync(file, 'utf8'), hookSettingsJson(COMMAND));
    writeHookSettings(platform.files, file, `${COMMAND}2`);
    assert.equal(readFileSync(file, 'utf8'), hookSettingsJson(`${COMMAND}2`));
    assert.equal(mode(file), 0o600);
  });
});

describe('the command a window terminal starts', () => {
  const rig = (
    t: TestContext,
    group: Record<string, unknown> | null = permissionHookGroup(COMMAND),
    pending: () => boolean = () => false,
  ) => {
    const { platform, sandbox } = testPlatform(t);
    const file = join(sandbox.home, 'state', 'permission-hook.json');
    const dir = join(sandbox.home, 'state', 'hook-settings');
    const logs: string[] = [];
    const settings = createLaunchSettings({
      files: platform.files,
      file,
      dir,
      group: () => group,
      pending,
      log: (line) => logs.push(line),
    });
    return { settings, file, dir, logs, home: sandbox.home, files: platform.files };
  };

  test('without --settings of its own: the server’s file, right after the program', (t) => {
    const { settings, file } = rig(t);
    assert.deepEqual(settings.argvFor(['claude', '--resume', S1, '--model', 'opus'], '/w', 't1'), [
      'claude',
      '--settings',
      file,
      '--resume',
      S1,
      '--model',
      'opus',
    ]);
  });

  test('the server’s own file given again is not doubled', (t) => {
    const { settings, file } = rig(t);
    assert.deepEqual(settings.argvFor(['claude', `--settings=${file}`, '-c'], '/w', 't1'), [
      'claude',
      '--settings',
      file,
      '-c',
    ]);
  });

  test('no settings file at the server: the command as it is', (t) => {
    const { settings } = rig(t, null);
    assert.deepEqual(settings.argvFor(['claude', '--resume', S1], '/w', 't1'), [
      'claude',
      '--resume',
      S1,
    ]);
  });

  test('a file of the user’s: a 0600 copy with the hook added, and the user’s value beside it', (t) => {
    const { settings, dir, home } = rig(t);
    const project = join(home, 'project');
    mkdirSync(project);
    const own = { model: 'opus', hooks: { PermissionRequest: [{ matcher: 'Bash', hooks: [] }] } };
    writeFileSync(join(project, 'mine.json'), JSON.stringify(own));
    const argv = settings.argvFor(
      ['claude', '--settings', 'mine.json', '--resume', S1],
      project,
      't1',
    );
    const copy = join(dir, 't1.json');
    assert.deepEqual(argv, ['claude', '--settings', copy, '--resume', S1]);
    assert.deepEqual(JSON.parse(readFileSync(copy, 'utf8')), {
      model: 'opus',
      hooks: { PermissionRequest: [{ matcher: 'Bash', hooks: [] }, permissionHookGroup(COMMAND)] },
    });
    assert.equal(mode(copy), 0o600);
    assert.equal(readFileSync(join(dir, 't1.flag'), 'utf8'), 'mine.json');
    assert.equal(mode(join(dir, 't1.flag')), 0o600);
  });

  test('inline JSON of the user’s, the last of two counting as Claude Code counts it', (t) => {
    const { settings, dir } = rig(t);
    const inline = '{"env":{"A":"1"}}';
    const argv = settings.argvFor(
      ['claude', '--settings', '/nowhere.json', '--settings', inline],
      '/w',
      't2',
    );
    assert.deepEqual(argv, ['claude', '--settings', join(dir, 't2.json')]);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 't2.json'), 'utf8')), {
      env: { A: '1' },
      hooks: { PermissionRequest: [permissionHookGroup(COMMAND)] },
    });
    assert.equal(readFileSync(join(dir, 't2.flag'), 'utf8'), inline);
  });

  test('settings it cannot read or add to: the command as it is, and a line in the log', (t) => {
    const { settings, logs } = rig(t);
    for (const value of [
      '/nowhere.json',
      '{not json',
      '{"hooks":[]}',
      '{"hooks":{"PermissionRequest":{}}}',
    ]) {
      const argv = ['claude', '--settings', value, '-c'];
      assert.deepEqual(settings.argvFor(argv, '/w', 't3'), argv, value);
    }
    assert.equal(logs.length, 4);
    assert.ok(logs.every((line) => !line.includes('nowhere')));
  });

  test('the copies never follow a link: a linked folder is refused, a linked file replaced', (t) => {
    const { settings, dir, home, logs } = rig(t);
    const outside = join(home, 'outside');
    mkdirSync(outside);
    mkdirSync(dirname(dir), { recursive: true });
    symlinkSync(outside, dir);
    const argv = ['claude', '--settings', '{}'];
    assert.deepEqual(settings.argvFor(argv, '/w', 't1'), argv);
    assert.deepEqual(readdirSync(outside), []);
    assert.equal(logs.length, 1);

    unlinkSync(dir);
    mkdirSync(dir, { mode: 0o755 });
    chmodSync(dir, 0o755);
    const victim = join(outside, 'victim');
    writeFileSync(victim, 'keep');
    symlinkSync(victim, join(dir, 't1.json'));
    symlinkSync(victim, join(dir, 't1.flag'));
    assert.deepEqual(settings.argvFor(argv, '/w', 't1'), [
      'claude',
      '--settings',
      join(dir, 't1.json'),
    ]);
    assert.equal(readFileSync(victim, 'utf8'), 'keep');
    assert.equal(lstatSync(join(dir, 't1.json')).isFile(), true);
    assert.equal(lstatSync(join(dir, 't1.flag')).isFile(), true);
    assert.equal(mode(dir), 0o700);
  });

  test('sweep: the copies of terminals that are gone', (t) => {
    const { settings, dir, files } = rig(t);
    settings.argvFor(['claude', '--settings', '{}'], '/w', 'keep');
    settings.argvFor(['claude', '--settings', '{}'], '/w', 'gone');
    settings.sweep(new Set(['keep']));
    assert.deepEqual(files.list(dir), ['keep.flag', 'keep.json']);
  });

  test('sweep keeps a gone terminal’s copies while a start in the spool may name them', (t) => {
    let pending = true;
    const { settings, dir, files } = rig(t, undefined, () => pending);
    settings.argvFor(['claude', '--settings', '{}'], '/w', 'gone');
    settings.sweep(new Set());
    assert.deepEqual(files.list(dir), ['gone.flag', 'gone.json']);
    assert.equal(files.readText(join(dir, 'gone.flag')), '{}');
    pending = false;
    settings.sweep(new Set());
    assert.deepEqual(files.list(dir), []);
  });
});

/** A route test whose check is gone holds its request: it fails at this deadline, never hangs. */
const LIMIT = { timeout: 10_000 };
const PROGRAM = fileURLToPath(new URL('../../bin/skydeck-permission-hook.mjs', import.meta.url));

interface Route {
  socket: string;
  /** Ends every connection, as a server that dies does. */
  drop(): void;
  prompts: Prompts;
  held: PermissionRequest[];
  logs: string[];
}

/** hookRoute on a socket in a 0700 directory of the sandbox, as server.sock is. */
async function route(
  t: TestContext,
  answerable: (session: string, agent: string | null) => boolean = (session) => session === S1,
): Promise<Route> {
  const { sandbox } = testPlatform(t);
  const clock = fakeClock(T0);
  const logs: string[] = [];
  const held: PermissionRequest[] = [];
  let n = 0;
  const prompts = createPrompts({ clock, changed: () => {}, log: (line) => logs.push(line) }, () =>
    (++n).toString(16).padStart(16, '0'),
  );
  const watched: Prompts = {
    ...prompts,
    receive(input, reply) {
      held.push(input);
      return prompts.receive(input, reply);
    },
  };
  const handle = hookRoute({ prompts: watched, answerable, log: () => {} });
  const dir = join(sandbox.root, 'run');
  mkdirSync(dir, { mode: 0o700 });
  chmodSync(dir, 0o700);
  const socket = join(dir, 'server.sock');
  const server = createServer((req: IncomingMessage, res: ServerResponse) => handle(req, res));
  await new Promise<void>((resolve) => server.listen(socket, resolve));
  t.after(() => {
    prompts.stop();
    server.closeAllConnections();
    server.close();
  });
  return { socket, drop: () => server.closeAllConnections(), prompts: watched, held, logs };
}

interface Sent {
  status: Promise<{ status: number; body: string }>;
  abort(): void;
}

function post(
  socket: string,
  options: { body?: string; method?: string; headers?: Record<string, string>; end?: boolean },
): Sent {
  const req = request({
    socketPath: socket,
    path: HOOK_PATH,
    method: options.method ?? 'POST',
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  const status = new Promise<{ status: number; body: string }>((resolve, reject) => {
    req.on('response', (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (text += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
    });
    req.on('error', reject);
  });
  status.catch(() => {});
  req.write(options.body ?? '');
  if (options.end !== false) req.end();
  return { status, abort: () => req.destroy() };
}

interface Ran {
  done: Promise<{ code: number | null; stdout: string }>;
  kill(): void;
}

/** The hook program as Claude Code runs it: the request on stdin, the reply on stdout. */
function runHook(socket: string, body: string): Ran {
  const child = spawn(process.execPath, [PROGRAM, socket], { stdio: ['pipe', 'pipe', 'inherit'] });
  let stdout = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => (stdout += chunk));
  const done = new Promise<{ code: number | null; stdout: string }>((resolve) => {
    child.on('close', (code) => resolve({ code, stdout }));
  });
  child.stdin.end(body);
  return { done, kill: () => child.kill('SIGTERM') };
}

const hookBody = (fields: Record<string, unknown> = {}): string =>
  JSON.stringify({
    session_id: S1,
    hook_event_name: 'PermissionRequest',
    tool_name: 'Bash',
    tool_input: { command: 'ls' },
    ...fields,
  });

const until = async (check: () => boolean, what: string): Promise<void> => {
  for (let i = 0; i < 500; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(`waited for ${what}`);
};

describe('POST /hook/permission', () => {
  test('a held request is answered once the page answers it', LIMIT, async (t) => {
    const r = await route(t);
    const sent = post(r.socket, { body: hookBody() });
    await until(() => r.prompts.current(S1) !== null, 'the request held');
    const id = r.prompts.current(S1)!.id;
    assert.deepEqual(r.prompts.answer(S1, id, { kind: 'allow' }), { ok: true });
    const got = await sent.status;
    assert.equal(got.status, 200);
    assert.deepEqual(JSON.parse(got.body), {
      hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } },
    });
  });

  test('a body still coming: nothing answered yet', LIMIT, async (t) => {
    const r = await route(t);
    const sent = post(r.socket, {
      body: '{"session_id":',
      headers: { 'Content-Length': '1000' },
      end: false,
    });
    const raced = await Promise.race([
      sent.status.then(() => 'answered'),
      new Promise((resolve) => setTimeout(() => resolve('waiting'), 200)),
    ]);
    assert.equal(raced, 'waiting');
    sent.abort();
  });

  test('another method is 405 with Allow: POST', LIMIT, async (t) => {
    const r = await route(t);
    const got = await post(r.socket, { method: 'GET' }).status;
    assert.equal(got.status, 405);
  });

  test('a body above the limit is 413', LIMIT, async (t) => {
    const r = await route(t);
    const told = await post(r.socket, {
      headers: { 'Content-Length': String(MAX_BODY + 1) },
      end: false,
    }).status;
    assert.equal(told.status, 413);
    const sent = await post(r.socket, { body: `{"x":"${'y'.repeat(MAX_BODY)}"}` }).status;
    assert.equal(sent.status, 413);
    assert.deepEqual(r.held, []);
  });

  test('a body that is not a PermissionRequest of a session is 400', LIMIT, async (t) => {
    const r = await route(t);
    for (const body of [
      'not json',
      '[]',
      hookBody({ hook_event_name: 'Stop' }),
      hookBody({ session_id: 'x' }),
    ]) {
      assert.equal((await post(r.socket, { body }).status).status, 400, body);
    }
    assert.deepEqual(r.held, []);
  });

  test(
    'a session the window cannot answer (no terminal, or no page for it) is answered {} at once',
    LIMIT,
    async (t) => {
      let shown = false;
      const r = await route(t, (session) => session === S1 && shown);
      for (const session of [S1, S2]) {
        const got = await post(r.socket, { body: hookBody({ session_id: session }) }).status;
        assert.deepEqual([got.status, got.body], [200, '{}'], session);
      }
      assert.deepEqual(r.held, []);
      shown = true;
      post(r.socket, { body: hookBody() });
      await until(() => r.prompts.current(S1) !== null, 'held once a page can answer');
    },
  );

  test(
    'the route asks for the request’s agent: a subagent’s can be refused alone',
    LIMIT,
    async (t) => {
      const r = await route(t, (session, agent) => session === S1 && agent === null);
      const got = await post(r.socket, { body: hookBody({ agent_id: 'sub1' }) }).status;
      assert.deepEqual([got.status, got.body], [200, '{}']);
      assert.deepEqual(r.held, []);
      post(r.socket, { body: hookBody() });
      await until(() => r.prompts.current(S1) !== null, 'the main agent’s is held');
    },
  );

  test('closing the request cancels it', LIMIT, async (t) => {
    const r = await route(t);
    const sent = post(r.socket, { body: hookBody() });
    await until(() => r.prompts.current(S1) !== null, 'the request held');
    sent.abort();
    await until(() => r.prompts.current(S1) === null, 'the request cancelled');
    assert.ok(r.logs.some((line) => line.endsWith('(cancelled)')));
  });
});

describe('the hook program', () => {
  test('prints the answer the page gave, and exits 0', LIMIT, async (t) => {
    const r = await route(t);
    const ran = runHook(r.socket, hookBody());
    await until(() => r.prompts.current(S1) !== null, 'the request held');
    r.prompts.answer(S1, r.prompts.current(S1)!.id, { kind: 'deny' });
    const { code, stdout } = await ran.done;
    assert.equal(code, 0);
    assert.deepEqual(JSON.parse(stdout), {
      hookSpecificOutput: {
        hookEventName: 'PermissionRequest',
        decision: { behavior: 'deny', message: 'The user denied this tool call', interrupt: true },
      },
    });
  });

  test('a request the server refuses or does not hold: {}', LIMIT, async (t) => {
    const r = await route(t);
    for (const body of ['not json', hookBody({ session_id: S2 })]) {
      assert.deepEqual(await runHook(r.socket, body).done, { code: 0, stdout: '{}\n' }, body);
    }
  });

  test(
    'no server, or a socket others could have made: {}, and nothing is sent',
    LIMIT,
    async (t) => {
      const r = await route(t);
      const run = dirname(r.socket);
      const body = hookBody();
      assert.deepEqual(await runHook(join(run, 'none.sock'), body).done, {
        code: 0,
        stdout: '{}\n',
      });
      symlinkSync(r.socket, join(run, 'link.sock'));
      assert.deepEqual(await runHook(join(run, 'link.sock'), body).done, {
        code: 0,
        stdout: '{}\n',
      });
      chmodSync(run, 0o755);
      assert.deepEqual(await runHook(r.socket, body).done, { code: 0, stdout: '{}\n' });
      chmodSync(run, 0o700);
      assert.deepEqual(r.held, []);
    },
  );

  test('the server dropping or stopping a held request: {}', LIMIT, async (t) => {
    const r = await route(t);
    const dropped = runHook(r.socket, hookBody());
    await until(() => r.prompts.current(S1) !== null, 'the request held');
    r.drop();
    assert.deepEqual(await dropped.done, { code: 0, stdout: '{}\n' });
    const stopped = runHook(r.socket, hookBody());
    await until(() => r.prompts.current(S1) !== null, 'held again');
    r.prompts.stop();
    assert.deepEqual(await stopped.done, { code: 0, stdout: '{}\n' });
  });

  test('a 200 reply that is not a JSON object: {}', LIMIT, async (t) => {
    const { sandbox } = testPlatform(t);
    const dir = join(sandbox.root, 'run');
    mkdirSync(dir, { mode: 0o700 });
    chmodSync(dir, 0o700);
    const socket = join(dir, 'server.sock');
    let reply = '';
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      req.resume();
      req.on('end', () => res.end(reply));
    });
    await new Promise<void>((resolve) => server.listen(socket, resolve));
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    for (const body of ['[]', '"allow"', 'null', '{"hookSpecificOutput":', '']) {
      reply = body;
      assert.deepEqual(await runHook(socket, hookBody()).done, { code: 0, stdout: '{}\n' }, body);
    }
  });

  test('a file that is not a socket: {}', LIMIT, async (t) => {
    const r = await route(t);
    const file = join(dirname(r.socket), 'file.sock');
    writeFileSync(file, '', { mode: 0o600 });
    assert.deepEqual(await runHook(file, hookBody()).done, { code: 0, stdout: '{}\n' });
    assert.deepEqual(r.held, []);
  });

  test('ended by Claude Code: its request is cancelled', LIMIT, async (t) => {
    const r = await route(t);
    const ran = runHook(r.socket, hookBody());
    await until(() => r.prompts.current(S1) !== null, 'the request held');
    ran.kill();
    await until(() => r.prompts.current(S1) === null, 'the request cancelled');
    assert.ok(r.logs.some((line) => line.endsWith('(cancelled)')));
  });
});
