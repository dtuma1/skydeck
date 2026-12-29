import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, utimesSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import type { TestContext } from 'node:test';

import { realPlatform } from '../../src/platform/real.ts';
import {
  ATTACH_REFUSALS,
  createUploads,
  IDLE_MS,
  MAX_HELD,
  safeName,
} from '../../src/window/uploads.ts';
import type { AttachPart } from '../../src/window/uploads.ts';

const PAGE = '00112233445566aa';
const FILE = '0123456789abcdef';
const DAY_S = 24 * 60 * 60;

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'skydeck-uploads-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const timers = new Set<{ ms: number; fire: () => void }>();
  let ids = 0;
  let ahead = 0n;
  const uploads = createUploads({
    files: realPlatform().files,
    clock: {
      nowNs: () => BigInt(Date.now()) * 1_000_000n + ahead,
      after(ms, fire) {
        const timer = { ms, fire };
        timers.add(timer);
        return () => timers.delete(timer);
      },
    },
    dir: join(dir, 'attachments'),
    id: () => (++ids).toString(16).padStart(16, '0'),
    log: () => assert.fail('nothing goes wrong'),
  });
  const later = (ms: number): void => {
    ahead += BigInt(ms) * 1_000_000n;
  };
  return { uploads, timers, later };
}

const part = (bytes: Uint8Array | string, over: Partial<AttachPart> = {}): AttachPart => {
  const data = Buffer.from(bytes);
  return {
    file: FILE,
    name: 'shot.png',
    size: data.length,
    at: 0,
    data: data.toString('base64'),
    ...over,
  };
};

describe('the files the composer attaches (S2 8.2.3 attach)', () => {
  test('parts in order become one private file with the same bytes', (t) => {
    const { uploads, timers } = setup(t);
    const bytes = Uint8Array.from({ length: 700 }, (_, i) => i % 256);
    const first = uploads.part(PAGE, part(bytes.slice(0, 400), { size: 700 }));
    assert.deepEqual(first, { ok: true, path: null });
    const last = uploads.part(PAGE, part(bytes.slice(400), { size: 700, at: 400 }));
    assert.ok(last.ok && last.path !== null);
    assert.deepEqual(new Uint8Array(readFileSync(last.path)), bytes);
    assert.equal(basename(last.path), 'shot.png');
    assert.equal(statSync(last.path).mode & 0o777, 0o600);
    assert.equal(statSync(dirname(last.path)).mode & 0o777, 0o700);
    assert.equal(timers.size, 0);
  });

  test('an empty file is saved', (t) => {
    const saved = setup(t).uploads.part(PAGE, part(''));
    assert.ok(saved.ok && saved.path !== null);
    assert.equal(statSync(saved.path).size, 0);
  });

  test('a part out of order, too much and a file too large are refused', (t) => {
    const { uploads } = setup(t);
    const order = { ok: false, error: ATTACH_REFUSALS.order };
    assert.deepEqual(uploads.part(PAGE, part('late', { at: 4, size: 8 })), order);
    assert.deepEqual(uploads.part(PAGE, part('much', { size: 2 })), order);
    assert.deepEqual(uploads.part(PAGE, part('', { size: 2 })), order);
    const big = uploads.part(PAGE, part('x', { size: 30 * 1024 * 1024 + 1 }));
    assert.deepEqual(big, { ok: false, error: ATTACH_REFUSALS.big });
  });

  test('two pages with the same file id do not mix', (t) => {
    const { uploads } = setup(t);
    uploads.part(PAGE, part('ab', { size: 4 }));
    const other = uploads.part('ffffffffffffffff', part('cd', { size: 4, at: 2 }));
    assert.equal(other.ok, false);
    const own = uploads.part(PAGE, part('ef', { size: 4, at: 2 }));
    assert.ok(own.ok && own.path !== null);
    assert.equal(readFileSync(own.path, 'utf8'), 'abef');
  });

  test('files that stop on their way hold a place only until their time is out', (t) => {
    const { uploads, timers } = setup(t);
    for (let i = 0; i < MAX_HELD; i++) {
      uploads.part(PAGE, part('a', { file: `${i}`.padStart(16, '0'), size: 2 }));
    }
    assert.deepEqual(uploads.part(PAGE, part('a')), { ok: false, error: ATTACH_REFUSALS.many });
    for (const timer of timers) {
      assert.equal(timer.ms, IDLE_MS);
      timer.fire();
    }
    assert.equal(uploads.part(PAGE, part('a')).ok, true);
  });

  test('the sweep removes files older than seven days and keeps the others', (t) => {
    const { uploads, later } = setup(t);
    uploads.sweep();
    const old = uploads.part(PAGE, part('old'));
    const fresh = uploads.part(PAGE, part('new'));
    assert.ok(old.ok && old.path !== null && fresh.ok && fresh.path !== null);
    const then = Date.now() / 1000 - 8 * DAY_S;
    utimesSync(dirname(old.path), then, then);
    uploads.sweep();
    assert.equal(existsSync(old.path), true, 'swept less than an hour ago');
    later(60 * 60 * 1000);
    uploads.sweep();
    assert.equal(existsSync(dirname(old.path)), false);
    assert.equal(existsSync(fresh.path), true);
  });

  test('a saved name has no path, space or accent and keeps its extension', () => {
    assert.equal(safeName('../../etc/passwd'), 'etc-passwd');
    assert.equal(safeName('Snímek obrazovky (2).png'), 'Snimek-obrazovky-2-.png');
    assert.equal(safeName('日本'), 'file');
    assert.equal(safeName('.env'), 'env');
    const long = safeName(`${'a'.repeat(300)}.jpeg`);
    assert.equal(long.length, 100);
    assert.ok(long.endsWith('.jpeg'));
  });
});
