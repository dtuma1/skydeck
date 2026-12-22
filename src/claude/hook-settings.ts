/**
 * The settings a window launch gives Claude Code through `--settings` (S2 8.2.10). Claude Code
 * takes only the last `--settings` it is given, so a launch that has one of the user's gets a copy
 * of it with the window's PermissionRequest hook added, never a second flag.
 */
import { posix } from 'node:path';

import type { Files } from '../platform/types.ts';

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The settings a `--settings` value gives: inline JSON, or the file it names from `cwd`; null when they cannot be read. */
export function readSettingsValue(files: Files, value: string, cwd: string): Json | null {
  let text: string | null;
  if (value.trimStart().startsWith('{')) {
    text = value;
  } else {
    try {
      text = files.readText(posix.resolve(cwd, value));
    } catch {
      return null;
    }
  }
  if (text === null) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** `settings` with `group` added last to its PermissionRequest hooks; null when its `hooks` cannot take it. */
export function withPermissionHook(settings: Json, group: Json): Json | null {
  const hooks = settings['hooks'] ?? {};
  if (!isRecord(hooks)) return null;
  const groups = hooks['PermissionRequest'] ?? [];
  if (!Array.isArray(groups)) return null;
  return { ...settings, hooks: { ...hooks, PermissionRequest: [...groups, group] } };
}

/** Claude Code's own wait for the permission hook (the group's `timeout`), in seconds. */
export const HOOK_TIMEOUT_S = 600;

/** The PermissionRequest group that posts to `url`; the token goes in a header, never the address. */
export function permissionHookGroup(url: string, token: string): Json {
  const headers = { Authorization: `Bearer ${token}` };
  return { matcher: '*', hooks: [{ type: 'http', url, headers, timeout: HOOK_TIMEOUT_S }] };
}

/** Settings of one PermissionRequest group, as the text of a file. */
export function permissionHookSettingsText(group: Json): string {
  return `${JSON.stringify({ hooks: { PermissionRequest: [group] } })}\n`;
}
