import assert from 'node:assert/strict';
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
import type { TestContext } from 'node:test';

import type { PermissionRequest } from '../../src/claude/permission-request.ts';
import {
  createLaunchSettings,
  HOOK_PATH,
  hookGroup,
  hookRoute,
  hookSettingsJson,
  loadHookToken,
  MAX_BODY,
  sameToken,
  writeHookSettings,
} from '../../src/window/permission-hook.ts';
import { createPrompts } from '../../src/window/prompts.ts';
import type { Prompts } from '../../src/window/prompts.ts';
import { fakeClock, S1, S2, T0, testPlatform } from '../helpers/platform.ts';

const TOKEN = 'ab'.repeat(32);
const mode = (path: string): number => lstatSync(path).mode & 0o777;

describe('the token', () => {
  test('sameToken: exactly the token, nothing shorter, longer or absent', () => {
    assert.equal(sameToken(TOKEN, TOKEN), true);
    assert.equal(sameToken(TOKEN.slice(1), TOKEN), false);
    assert.equal(sameToken(`${TOKEN}0`, TOKEN), false);
    assert.equal(sameToken(TOKEN.replace(/.$/, 'c'), TOKEN), false);
    assert.equal(sameToken(null, TOKEN), false);
    assert.equal(sameToken('', TOKEN), false);
  });

  test('made once as 64 hex digits in a 0600 file, then read back; a file without one is replaced', (t) => {
    const { platform, sandbox } = testPlatform(t);
    const file = join(sandbox.home, 'token');
    const made = loadHookToken(platform.files, file, platform.randomBytes);
    assert.match(made, /^[0-9a-f]{64}$/);
    assert.equal(mode(file), 0o600);
    assert.equal(loadHookToken(platform.files, file, platform.randomBytes), made);
    writeFileSync(file, 'not a token');
    const again = loadHookToken(platform.files, file, platform.randomBytes);
    assert.match(again, /^[0-9a-f]{64}$/);
    assert.notEqual(again, made);
    assert.equal(mode(file), 0o600);
  });

  test('a symbolic link is refused', (t) => {
    const { platform, sandbox } = testPlatform(t);
    const file = join(sandbox.home, 'token');
    writeFileSync(join(sandbox.home, 'elsewhere'), TOKEN);
    symlinkSync(join(sandbox.home, 'elsewhere'), file);
    assert.throws(() => loadHookToken(platform.files, file, platform.randomBytes), /regular file/);
  });
});

describe('the settings file', () => {
  test('one http PermissionRequest hook to the server, with the token in a header, not the address', () => {
    assert.deepEqual(JSON.parse(hookSettingsJson(7681, TOKEN)), {
      hooks: {
        PermissionRequest: [
          {
            matcher: '*',
            hooks: [
              {
                type: 'http',
                url: 'http://127.0.0.1:7681/hook/permission',
                headers: { Authorization: `Bearer ${TOKEN}` },
                timeout: 600,
              },
            ],
          },
        ],
      },
    });
  });

  test('written with mode 0600, and rewritten when the port changed', (t) => {
    const { platform, sandbox } = testPlatform(t);
    const file = join(sandbox.home, 'hook.json');
    writeHookSettings(platform.files, file, 7681, TOKEN);
    assert.equal(mode(file), 0o600);
    assert.equal(readFileSync(file, 'utf8'), hookSettingsJson(7681, TOKEN));
    writeHookSettings(platform.files, file, 7682, TOKEN);
    assert.equal(readFileSync(file, 'utf8'), hookSettingsJson(7682, TOKEN));
    assert.equal(mode(file), 0o600);
  });
});

describe('the command a window terminal starts', () => {
  const rig = (
    t: TestContext,
    group: Record<string, unknown> | null = hookGroup(7681, TOKEN),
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
      hooks: { PermissionRequest: [{ matcher: 'Bash', hooks: [] }, hookGroup(7681, TOKEN)] },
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
      hooks: { PermissionRequest: [hookGroup(7681, TOKEN)] },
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
const LIMIT = { timeout: 5000 };

interface Route {
  port: number;
  prompts: Prompts;
  held: PermissionRequest[];
  logs: string[];
}

async function route(
  t: TestContext,
  answerable: (session: string) => boolean = (session) => session === S1,
): Promise<Route> {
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
  let port = 0;
  const handle = hookRoute({
    port: () => port,
    token: TOKEN,
    prompts: watched,
    answerable,
    log: () => {},
  });
  const server = createServer((req: IncomingMessage, res: ServerResponse) => handle(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as { port: number }).port;
  t.after(() => {
    prompts.stop();
    server.closeAllConnections();
    server.close();
  });
  return { port, prompts: watched, held, logs };
}

interface Sent {
  status: Promise<{ status: number; body: string }>;
  abort(): void;
}

function post(
  port: number,
  options: {
    token?: string | null;
    query?: string;
    body?: string;
    method?: string;
    headers?: Record<string, string>;
    end?: boolean;
  },
): Sent {
  const token = options.token === undefined ? TOKEN : options.token;
  const auth: Record<string, string> = token === null ? {} : { Authorization: `Bearer ${token}` };
  const body = options.body ?? '';
  const req = request({
    host: '127.0.0.1',
    port,
    path: `${HOOK_PATH}${options.query ?? ''}`,
    method: options.method ?? 'POST',
    headers: { 'Content-Type': 'application/json', ...auth, ...options.headers },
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
  req.write(body);
  if (options.end !== false) req.end();
  return { status, abort: () => req.destroy() };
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
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(`waited for ${what}`);
};

describe('POST /hook/permission', () => {
  test('a held request is answered once the page answers it', LIMIT, async (t) => {
    const r = await route(t);
    const sent = post(r.port, { body: hookBody() });
    await until(() => r.prompts.current(S1) !== null, 'the request held');
    const id = r.prompts.current(S1)!.id;
    assert.deepEqual(r.prompts.answer(S1, id, { kind: 'allow' }), { ok: true });
    const got = await sent.status;
    assert.equal(got.status, 200);
    assert.deepEqual(JSON.parse(got.body), {
      hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } },
    });
  });

  test('a wrong or missing token is refused before the body is read', LIMIT, async (t) => {
    const r = await route(t);
    for (const token of [null, '', TOKEN.slice(2), 'cd'.repeat(32)]) {
      const sent = post(r.port, {
        token,
        body: '{"session_id":',
        headers: { 'Content-Length': '100000' },
        end: false,
      });
      const got = await sent.status;
      assert.equal(got.status, 403, String(token));
      sent.abort();
    }
    assert.deepEqual(r.held, []);
  });

  test('a token in the address, or not as a Bearer header, is refused', LIMIT, async (t) => {
    const r = await route(t);
    const cases: { token?: null; query?: string; headers?: Record<string, string> }[] = [
      { token: null, query: `?token=${TOKEN}` },
      { query: `?token=${TOKEN}` },
      { query: '?x=1' },
      { token: null, headers: { Authorization: TOKEN } },
      { token: null, headers: { Authorization: `bearer ${TOKEN}` } },
      { token: null, headers: { 'X-Skydeck-Token': TOKEN } },
    ];
    for (const options of cases) {
      const got = await post(r.port, { ...options, body: hookBody() }).status;
      assert.equal(got.status, 403, JSON.stringify(options));
    }
    assert.deepEqual(r.held, []);
  });

  test('the right token with a body still coming: nothing answered yet', LIMIT, async (t) => {
    const r = await route(t);
    const sent = post(r.port, {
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

  test(
    'a browser’s request (it carries an Origin) is refused, also with the token',
    LIMIT,
    async (t) => {
      const r = await route(t);
      const got = await post(r.port, {
        body: hookBody(),
        headers: { Origin: 'http://127.0.0.1:1' },
      }).status;
      assert.equal(got.status, 403);
      assert.deepEqual(r.held, []);
    },
  );

  test('another method is 405 with Allow: POST', LIMIT, async (t) => {
    const r = await route(t);
    const got = await post(r.port, { method: 'GET' }).status;
    assert.equal(got.status, 405);
  });

  test('a body above the limit is 413', LIMIT, async (t) => {
    const r = await route(t);
    const told = await post(r.port, {
      headers: { 'Content-Length': String(MAX_BODY + 1) },
      end: false,
    }).status;
    assert.equal(told.status, 413);
    const sent = await post(r.port, { body: `{"x":"${'y'.repeat(MAX_BODY)}"}` }).status;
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
      assert.equal((await post(r.port, { body }).status).status, 400, body);
    }
    assert.deepEqual(r.held, []);
  });

  test(
    'a session the window cannot answer (no terminal, or no page shows its chat) is answered {} at once',
    LIMIT,
    async (t) => {
      let shown = false;
      const r = await route(t, (session) => session === S1 && shown);
      for (const session of [S1, S2]) {
        const got = await post(r.port, { body: hookBody({ session_id: session }) }).status;
        assert.deepEqual([got.status, got.body], [200, '{}'], session);
      }
      assert.deepEqual(r.held, []);
      shown = true;
      post(r.port, { body: hookBody() });
      await until(() => r.prompts.current(S1) !== null, 'held once its chat is shown');
    },
  );

  test('Claude closing the request cancels it', LIMIT, async (t) => {
    const r = await route(t);
    const sent = post(r.port, { body: hookBody() });
    await until(() => r.prompts.current(S1) !== null, 'the request held');
    sent.abort();
    await until(() => r.prompts.current(S1) === null, 'the request cancelled');
    assert.ok(r.logs.some((line) => line.endsWith('(cancelled)')));
  });
});
