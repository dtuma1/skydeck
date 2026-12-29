/**
 * The files the chat's composer attaches (S2 8.2.3 `attach`, 12.6): a page sends a file in parts,
 * in order, and the last part saves it as `<stateDir>/attachments/<id>/<name>`, so that the prompt
 * can name it as `@<path>`. The one conversation content skydeck writes to a file (design 2,
 * principle 4): readable by the user only, and removed after `KEEP_DAYS`.
 */
import { join } from 'node:path';

import { NS_PER_SECOND } from '../platform/time.ts';
import type { Clock, Files } from '../platform/types.ts';
import { MAX_ATTACHMENT } from './protocol.ts';
import type { ActMessage } from './protocol.ts';

/** How many files may be on their way at once. */
export const MAX_HELD = 4;
/** A file whose next part does not come for this long is given up. */
export const IDLE_MS = 60_000;
export const KEEP_DAYS = 7;
const KEEP_NS = BigInt(KEEP_DAYS * 24 * 60 * 60) * NS_PER_SECOND;
const SWEEP_EVERY_NS = BigInt(60 * 60) * NS_PER_SECOND;
const FOLDER = /^[0-9a-f]{16}$/;
const NAME_LIMIT = 100;

export type AttachPart = Pick<
  Extract<ActMessage, { kind: 'attach' }>,
  'file' | 'name' | 'size' | 'at' | 'data'
>;

/** `path` is null until the last part saved the file. */
export type AttachOutcome = { ok: true; path: string | null } | { ok: false; error: string };

export const ATTACH_REFUSALS = {
  big: `the file is too large: at most ${MAX_ATTACHMENT / 1024 / 1024} MB`,
  many: 'too many files are being attached; try again in a moment',
  order: 'the file did not arrive whole; attach it again',
};

export interface UploadsDeps {
  files: Files;
  clock: Pick<Clock, 'nowNs' | 'after'>;
  dir: string;
  /** A new folder's name: 16 hexadecimal digits. */
  id: () => string;
  log: (line: string) => void;
}

export interface Uploads {
  /** Takes the next part of a file of the page `windowId`. Throws when it cannot be saved. */
  part(windowId: string, part: AttachPart): AttachOutcome;
  /** Removes the files kept longer than `KEEP_DAYS`, at most once an hour. Never throws. */
  sweep(): void;
}

interface Held {
  size: number;
  got: number;
  chunks: Buffer[];
  stop: () => void;
}

/**
 * The name a file is saved under: ASCII letters, digits, `.`, `_` and `-`, so that `@<path>` ends
 * where the name does; the extension is kept when the name is cut.
 */
export function safeName(name: string): string {
  const plain = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '');
  if (plain.length <= NAME_LIMIT) return plain === '' ? 'file' : plain;
  const ending = /\.[A-Za-z0-9]{1,10}$/.exec(plain)?.[0] ?? '';
  return plain.slice(0, NAME_LIMIT - ending.length) + ending;
}

export function createUploads(deps: UploadsDeps): Uploads {
  const { files, clock, dir } = deps;
  const held = new Map<string, Held>();

  const forget = (key: string): void => {
    held.get(key)?.stop();
    held.delete(key);
  };

  let swept: bigint | null = null;

  function attempt(job: () => void): void {
    try {
      job();
    } catch {
      deps.log('attachments: old files were not removed');
    }
  }

  function sweep(): void {
    const now = clock.nowNs();
    if (swept !== null && now >= swept && now - swept < SWEEP_EVERY_NS) return;
    swept = now;
    attempt(() => {
      for (const name of files.list(dir)) {
        if (!FOLDER.test(name)) continue;
        attempt(() => {
          const path = join(dir, name);
          const info = files.lstat(path);
          if (info?.kind === 'dir' && info.mtimeNs < now - KEEP_NS) files.removeTree(path);
        });
      }
    });
  }

  function save(name: string, bytes: Uint8Array): string {
    const folder = join(dir, deps.id());
    files.mkdirp(folder, 0o700);
    const path = join(folder, safeName(name));
    files.writeNewBytes(path, bytes, 0o600);
    return path;
  }

  return {
    part(windowId, part) {
      const key = `${windowId} ${part.file}`;
      const before = held.get(key);
      forget(key);
      if (part.size > MAX_ATTACHMENT) return { ok: false, error: ATTACH_REFUSALS.big };
      if (before === undefined && held.size >= MAX_HELD) {
        return { ok: false, error: ATTACH_REFUSALS.many };
      }
      const chunk = Buffer.from(part.data, 'base64');
      const got = (before?.got ?? 0) + chunk.length;
      const fits =
        part.at === (before?.got ?? 0) &&
        part.size === (before?.size ?? part.size) &&
        got <= part.size &&
        (chunk.length > 0 || part.size === 0);
      if (!fits) return { ok: false, error: ATTACH_REFUSALS.order };
      const chunks = [...(before?.chunks ?? []), chunk];
      if (got === part.size) return { ok: true, path: save(part.name, Buffer.concat(chunks)) };
      const stop = clock.after(IDLE_MS, () => held.delete(key));
      held.set(key, { size: part.size, got, chunks, stop });
      return { ok: true, path: null };
    },
    sweep,
  };
}
