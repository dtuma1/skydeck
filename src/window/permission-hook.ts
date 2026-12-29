/**
 * The `command` PermissionRequest hook of the window's launches (fork plan unit 4, S2 8.2.10,
 * 15.3): the command, the settings file `--settings` names, and the route `POST /hook/permission`
 * on server.sock, which only the user's own processes reach.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { posix } from 'node:path';

import {
  permissionHookGroup,
  permissionHookSettingsText,
  readSettingsValue,
  withPermissionHook,
} from '../claude/hook-settings.ts';
import { settingsValues, withSettings } from '../claude/launch.ts';
import { NO_DECISION, parsePermissionRequest } from '../claude/permission-request.ts';
import type { HookReply } from '../claude/permission-request.ts';
import type { Files } from '../platform/types.ts';
import { shellJoin } from '../text/shell.ts';
import type { Prompts } from './prompts.ts';

export const HOOK_PATH = '/hook/permission';
/** The largest hook body read: a Write of a large file is in it. */
export const MAX_BODY = 10 * 1024 * 1024;
/** The hook program, from the checkout. */
export const HOOK_PROGRAM = 'bin/skydeck-permission-hook.mjs';

/** The hook's command: `node`, the program, and the socket it sends the request to. */
export const hookCommand = (node: string, appRoot: string, socket: string): string =>
  shellJoin([node, posix.join(appRoot, HOOK_PROGRAM), socket]);

/** The settings `--settings` names: one command PermissionRequest hook. */
export const hookSettingsJson = (command: string): string =>
  permissionHookSettingsText(permissionHookGroup(command));

/** Replaces `path` with a 0600 file through a rename: a symbolic link there is replaced, never followed. */
function writePrivate(files: Files, path: string, text: string): void {
  const temp = files.createTempBeside(path, text, 0o600);
  try {
    files.rename(temp, path);
  } catch (error) {
    files.remove(temp);
    throw error;
  }
}

/** Makes `dir` a directory only its owner reaches (0700); a symbolic link or a file there is refused. */
function privateDir(files: Files, dir: string): void {
  files.mkdirp(dir, 0o700);
  const info = files.lstat(dir);
  if (info?.kind !== 'dir') throw new Error(`${dir} is not a directory`);
  if ((info.mode & 0o077) !== 0) files.chmod(dir, 0o700);
}

/** Writes the settings file (mode 0600) unless it holds them already. */
export function writeHookSettings(files: Files, path: string, command: string): void {
  const text = hookSettingsJson(command);
  const info = files.lstat(path);
  if (info !== null && info.kind !== 'file') {
    throw new Error(`${path} is not a regular file; remove it and start the window again`);
  }
  if (info !== null && info.mode === 0o600 && files.readText(path) === text) return;
  writePrivate(files, path, text);
}

export interface LaunchSettingsDeps {
  files: Files;
  /** The server's settings file (`hookSettingsJson`). */
  file: string;
  /** Where a launch's own `--settings` goes with the hook added: `<term>.json` and `<term>.flag`. */
  dir: string;
  /** The hook group; null while the server has no settings file (a launch then gets none). */
  group(): Record<string, unknown> | null;
  /** The spool holds an event not ingested yet: a start in it may name a copy. */
  pending(): boolean;
  log(line: string): void;
}

export interface LaunchSettings {
  /** The command a window terminal `term` starts: `--settings` names the hook's settings. */
  argvFor(argv: readonly string[], cwd: string, term: string): string[];
  /** Removes the copies of terminals not in `keep`, once no start in the spool may name one. */
  sweep(keep: ReadonlySet<string>): void;
}

/**
 * S2 8.2.10: a launch without a `--settings` of its own names the server's file; one with (Claude
 * Code takes the last only) names a copy of the user's settings with the hook added, and the
 * user's value beside it, so that the recorded launch keeps the user's flag. A value that cannot
 * be read or merged is left as it is, and that session gets no answer panel.
 */
export function createLaunchSettings(deps: LaunchSettingsDeps): LaunchSettings {
  const { files, dir } = deps;
  const isCopy = (value: string): boolean => posix.dirname(value) === dir;
  return {
    argvFor(argv, cwd, term) {
      const group = deps.group();
      if (group === null) return [...argv];
      const own = settingsValues(argv).filter((value) => value !== deps.file && !isCopy(value));
      const user = own.at(-1);
      if (user === undefined) return withSettings(argv, deps.file);
      const read = readSettingsValue(files, user, cwd);
      const merged = read === null ? null : withPermissionHook(read, group);
      if (merged === null) {
        deps.log(`terminal ${term}: its own --settings could not take the permission hook`);
        return [...argv];
      }
      const copy = posix.join(dir, `${term}.json`);
      try {
        privateDir(files, dir);
        writePrivate(files, posix.join(dir, `${term}.flag`), user);
        writePrivate(files, copy, `${JSON.stringify(merged)}\n`);
      } catch {
        deps.log(`terminal ${term}: its --settings with the permission hook was not written`);
        return [...argv];
      }
      return withSettings(argv, copy);
    },
    sweep(keep) {
      if (deps.pending()) return;
      for (const name of files.list(dir)) {
        const term = name.replace(/\.(json|flag)$/, '');
        if (term !== name && !keep.has(term)) files.remove(posix.join(dir, name));
      }
    },
  };
}

export interface HookRouteDeps {
  prompts: Pick<Prompts, 'receive' | 'cancel'>;
  /** A terminal of the window runs the session now, and a page can answer its `agent` (null: main). */
  answerable(session: string, agent: string | null): boolean;
  log(line: string): void;
}

function answer(
  res: ServerResponse,
  status: number,
  body: string,
  extra: Record<string, string> = {},
): void {
  if (res.headersSent || res.destroyed) return;
  const bytes = Buffer.from(body);
  res.writeHead(status, {
    'Content-Type': status === 200 ? 'application/json' : 'text/plain; charset=utf-8',
    'Content-Length': String(bytes.byteLength),
    ...extra,
  });
  res.end(bytes);
}

function refuse(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  text: string,
  extra: Record<string, string> = {},
): void {
  answer(res, status, `${text}\n`, { Connection: 'close', ...extra });
  req.resume();
}

/**
 * `POST /hook/permission` on server.sock: another method → 405, a body above MAX_BODY → 413, a
 * body that is not a PermissionRequest of a session → 400. A session no terminal of the window
 * runs, or that no page can answer, is answered `{}` at once; any other request is held by
 * `prompts`, and the hook program's closing it cancels it.
 */
export function hookRoute(
  deps: HookRouteDeps,
): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    if (req.method !== 'POST') {
      refuse(req, res, 405, 'method not allowed', { Allow: 'POST' });
      return;
    }
    if (Number(req.headers['content-length'] ?? 0) > MAX_BODY) {
      refuse(req, res, 413, 'too large');
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on('data', (chunk: Buffer) => {
      if (over) return;
      size += chunk.byteLength;
      if (size > MAX_BODY) {
        over = true;
        refuse(req, res, 413, 'too large');
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', () => {
      res.destroy();
    });
    req.on('end', () => {
      if (over) return;
      let body: unknown;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        refuse(req, res, 400, 'bad hook request');
        return;
      }
      const request = parsePermissionRequest(body);
      if (request === null) {
        deps.log('hook: a request that is not a PermissionRequest of a session was refused');
        refuse(req, res, 400, 'bad hook request');
        return;
      }
      const reply = (decision: HookReply): void => {
        answer(res, 200, JSON.stringify(decision));
      };
      if (!deps.answerable(request.session, request.agent)) {
        reply(NO_DECISION);
        return;
      }
      const id = deps.prompts.receive(request, reply);
      if (id === null) return;
      res.on('close', () => {
        deps.prompts.cancel(id);
      });
      if (res.destroyed || req.socket.destroyed) deps.prompts.cancel(id);
    });
  };
}
