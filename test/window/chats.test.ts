// The watched chats of the chat feed (docs/plans/chat-view.md, unit 1; S2 8.2.9): a page that
// watches a chat gets a full page and then only what changed; a chat nobody watches is dropped;
// a page that was behind gets a full page again when it drained. On real files in the sandbox, with
// the transcripts table as a list. Every text is synthetic.
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import type { ChatMessage } from '../../src/claude/chat-types.ts';
import type { Files } from '../../src/platform/types.ts';
import type { TranscriptRow } from '../../src/store/types.ts';
import { createChats } from '../../src/window/chats.ts';
import type { ChatPage, Chats } from '../../src/window/chats.ts';
import type { ChatFeedMessage } from '../../src/window/protocol.ts';
import { S1, S2, testPlatform } from '../helpers/platform.ts';

let counter = 0;
const line = (fields: Record<string, unknown>): string =>
  JSON.stringify({ uuid: `row-${++counter}`, timestamp: '2026-11-12T09:00:00.000Z', ...fields });
const prompt = (text: string): string =>
  line({ type: 'user', message: { role: 'user', content: text } });
const tool = (id: string): string =>
  line({
    type: 'assistant',
    message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'one' } }] },
  });
const done = (id: string, text: string): string =>
  line({
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: id, content: text }] },
  });
const rows = (...lines: string[]): string => lines.map((l) => `${l}\n`).join('');

interface Rig {
  chats: Chats;
  path: string;
  logs: string[];
  table: TranscriptRow[];
  files: Files;
  write(text: string): void;
  append(text: string): void;
}

function rig(
  t: TestContext,
  wrap: (files: Files) => Files = (files) => files,
  unwatched: (session: string) => void = () => {},
): Rig {
  const { platform, sandbox } = testPlatform(t);
  const path = join(sandbox.root, 'projects', 'demo', `${S1}.jsonl`);
  mkdirSync(dirname(path), { recursive: true });
  const table: TranscriptRow[] = [];
  const logs: string[] = [];
  const files = wrap(platform.files);
  const chats = createChats({
    files,
    store: { transcripts: () => table },
    log: (text) => logs.push(text),
    unwatched,
  });
  return {
    chats,
    path,
    logs,
    table,
    files,
    write: (text) => writeFileSync(path, text),
    append: (text) => appendFileSync(path, text),
  };
}

const row = (sessionId: string, path: string, missing = false): TranscriptRow => ({
  path,
  sessionId,
  sizeRead: 0,
  fileSize: 0,
  mtimeNs: 1n,
  firstCwd: null,
  entrypoint: null,
  aiTitle: null,
  customTitle: null,
  firstRecordNs: null,
  lastRecordNs: null,
  lastUserNs: null,
  lastTurnRole: null,
  missingSinceNs: missing ? 1n : null,
});

interface Viewer extends ChatPage {
  got: ChatFeedMessage[][];
  behind: boolean;
  frames(): ChatFeedMessage[];
  take(): ChatFeedMessage[];
}

function viewer(): Viewer {
  const v: Viewer = {
    got: [],
    behind: false,
    chat(frames) {
      if (v.behind) return false;
      v.got.push(frames);
      return true;
    },
    frames: () => v.got.flat(),
    take() {
      const frames = v.got.flat();
      v.got = [];
      return frames;
    },
  };
  return v;
}

const texts = (frames: ChatFeedMessage[]): string[] =>
  frames.flatMap((frame) => frame.messages.map((m) => ('text' in m ? m.text : m.id)));
const MAIN = { session: S1, agent: null };

test('a page that starts to watch a chat gets a full page at once', (t) => {
  const r = rig(t);
  r.table.push(row(S1, r.path));
  r.write(rows(prompt('alpha one'), prompt('beta two')));
  const page = viewer();
  r.chats.watch(page, [MAIN]);
  const [frame, ...more] = page.take();
  assert.equal(more.length, 0);
  assert.ok(frame !== undefined);
  assert.equal(frame.t, 'chat');
  assert.equal(frame.session, S1);
  assert.equal(frame.agent, null);
  assert.equal(frame.reset, true);
  assert.equal(frame.epoch, 1);
  assert.equal(frame.version, 2);
  assert.deepEqual(texts([frame]), ['alpha one', 'beta two']);
});

test('after that it gets the messages that changed, and nothing while nothing did', (t) => {
  const r = rig(t);
  r.table.push(row(S1, r.path));
  r.write(rows(prompt('alpha one'), tool('tool-1')));
  const page = viewer();
  r.chats.watch(page, [MAIN]);
  page.take();

  r.chats.tick();
  assert.equal(page.take().length, 0);

  r.append(rows(done('tool-1', 'result text'), prompt('gamma three')));
  r.chats.tick();
  const [frame, ...more] = page.take();
  assert.equal(more.length, 0);
  assert.ok(frame !== undefined);
  assert.equal(frame.reset, false);
  assert.equal(frame.version, 4);
  assert.deepEqual(
    frame.messages.map((m: ChatMessage) => [m.id, m.v]),
    [
      ['tool-1', 3],
      [frame.messages[1]?.id, 4],
    ],
  );
  assert.equal(frame.messages[0]?.role === 'tool' && frame.messages[0].result, 'result text');

  r.chats.tick();
  assert.equal(page.take().length, 0);
});

test('a half written last line is sent when its end is written', (t) => {
  const r = rig(t);
  r.table.push(row(S1, r.path));
  const full = prompt('alpha one');
  r.write(full.slice(0, 30));
  const page = viewer();
  r.chats.watch(page, [MAIN]);
  assert.deepEqual(texts(page.take()), []);
  r.append(`${full.slice(30)}\n`);
  r.chats.tick();
  assert.deepEqual(texts(page.take()), ['alpha one']);
});

test('each page gets its own delta, and one that comes later gets the whole chat', (t) => {
  const r = rig(t);
  r.table.push(row(S1, r.path));
  r.write(rows(prompt('alpha one')));
  const first = viewer();
  r.chats.watch(first, [MAIN]);
  r.append(rows(prompt('beta two')));
  r.chats.tick();
  const second = viewer();
  r.chats.watch(second, [MAIN]);
  assert.deepEqual(texts(first.take()), ['alpha one', 'beta two']);
  const [frame] = second.take();
  assert.equal(frame?.reset, true);
  assert.deepEqual(texts([frame as ChatFeedMessage]), ['alpha one', 'beta two']);
  r.append(rows(prompt('gamma')));
  r.chats.tick();
  assert.deepEqual(texts(first.take()), ['gamma']);
  assert.deepEqual(texts(second.take()), ['gamma']);
  assert.equal(r.chats.count(), 1);
});

test('watching a chat again keeps it; a list without it stops it; an empty list stops all', (t) => {
  const r = rig(t);
  r.table.push(row(S1, r.path));
  r.write(rows(prompt('alpha one')));
  const page = viewer();
  r.chats.watch(page, [MAIN]);
  page.take();
  r.chats.watch(page, [MAIN]);
  assert.equal(page.take().length, 0);

  r.chats.watch(page, [{ session: S1, agent: 'agent01' }]);
  assert.equal(r.chats.count(), 1);
  r.chats.watch(page, []);
  assert.equal(r.chats.count(), 0);
  page.take();
  r.append(rows(prompt('beta')));
  r.chats.tick();
  assert.equal(page.take().length, 0);
});

test('a chat that no page watches is dropped, and a page that is gone watches nothing', (t) => {
  const r = rig(t);
  r.table.push(row(S1, r.path));
  r.write(rows(prompt('alpha one')));
  const one = viewer();
  const two = viewer();
  r.chats.watch(one, [MAIN]);
  r.chats.watch(two, [MAIN]);
  r.chats.gone(one);
  assert.equal(r.chats.count(), 1);
  r.chats.gone(two);
  assert.equal(r.chats.count(), 0);
  r.chats.drained(one);
  r.chats.tick();
});

test('a session is watched while a page shows its main chat; the last to leave says so once', (t) => {
  const left: string[] = [];
  const r = rig(t, undefined, (session) => left.push(session));
  r.table.push(row(S1, r.path));
  const one = viewer();
  const two = viewer();
  const thread = { session: S1, agent: 'agent01' };
  r.chats.watch(one, [thread]);
  assert.equal(r.chats.watching(S1), false, 'a thread alone is not the session’s chat');
  r.chats.watch(one, [MAIN, thread]);
  r.chats.watch(two, [MAIN]);
  assert.equal(r.chats.watching(S1), true);
  assert.equal(r.chats.watching(S2), false);
  r.chats.watch(one, [thread]);
  assert.deepEqual(left, []);
  r.chats.gone(two);
  assert.deepEqual(left, [S1]);
  assert.equal(r.chats.watching(S1), false);
  r.chats.watch(one, [MAIN]);
  r.chats.watch(one, [{ session: S2, agent: null }]);
  assert.deepEqual(left, [S1, S1]);
  r.chats.watch(one, []);
  assert.deepEqual(left, [S1, S1, S2]);
});

test('a page that is behind misses nothing: it gets a full page when it has drained', (t) => {
  const r = rig(t);
  r.table.push(row(S1, r.path));
  r.write(rows(prompt('alpha one')));
  const page = viewer();
  r.chats.watch(page, [MAIN]);
  page.take();

  page.behind = true;
  r.append(rows(prompt('beta two')));
  r.chats.tick();
  r.append(rows(prompt('gamma three')));
  r.chats.tick();
  r.chats.drained(page);
  assert.equal(page.take().length, 0);

  page.behind = false;
  r.chats.drained(page);
  const [frame, ...more] = page.take();
  assert.equal(more.length, 0);
  assert.equal(frame?.reset, true);
  assert.deepEqual(texts([frame as ChatFeedMessage]), ['alpha one', 'beta two', 'gamma three']);

  r.append(rows(prompt('delta')));
  r.chats.tick();
  const [next] = page.take();
  assert.equal(next?.reset, false);
  assert.deepEqual(texts([next as ChatFeedMessage]), ['delta']);
});

test('a page that was behind while it started to watch gets its first page when it has drained', (t) => {
  const r = rig(t);
  r.table.push(row(S1, r.path));
  r.write(rows(prompt('alpha one')));
  const page = viewer();
  page.behind = true;
  r.chats.watch(page, [MAIN]);
  page.behind = false;
  r.chats.drained(page);
  assert.deepEqual(texts(page.take()), ['alpha one']);
});

test('a file that shrank or was replaced is sent again under a new epoch', (t) => {
  const r = rig(t);
  r.table.push(row(S1, r.path));
  r.write(rows(prompt('alpha one'), prompt('beta two')));
  const page = viewer();
  r.chats.watch(page, [MAIN]);
  page.take();
  r.write(rows(prompt('gamma')));
  r.chats.tick();
  const [frame] = page.take();
  assert.equal(frame?.reset, true);
  assert.equal(frame?.epoch, 2);
  assert.deepEqual(texts([frame as ChatFeedMessage]), ['gamma']);
});

test('a session with no transcript yet gives an empty first page, then what appears', (t) => {
  const r = rig(t);
  const page = viewer();
  r.chats.watch(page, [MAIN]);
  const [first] = page.take();
  assert.equal(first?.reset, true);
  assert.equal(first?.version, 0);
  assert.deepEqual(first?.messages, []);

  r.chats.tick();
  assert.equal(page.take().length, 0);

  r.table.push(row(S1, r.path));
  r.chats.tick();
  assert.equal(page.take().length, 0);
  r.write(rows(prompt('alpha one')));
  r.chats.tick();
  const [frame] = page.take();
  assert.equal(frame?.reset, true);
  assert.equal(frame?.epoch, 1);
  assert.deepEqual(texts([frame as ChatFeedMessage]), ['alpha one']);
});

test('what a page that was sent nothing gets first is a full page, even when it came late', (t) => {
  const r = rig(t);
  const page = viewer();
  r.chats.watch(page, [MAIN]);
  page.take();
  r.table.push(row(S1, r.path));
  r.write(rows(prompt('alpha one'), prompt('beta two')));
  r.chats.tick();
  const [frame, ...more] = page.take();
  assert.equal(more.length, 0);
  assert.equal(frame?.reset, true);
  assert.equal(frame?.version, 2);
  r.append(rows(prompt('gamma')));
  r.chats.tick();
  assert.equal(page.take()[0]?.reset, false);
});

test('a change larger than the behind limit goes out as a full page, a smaller one as a change', (t) => {
  const r = rig(t);
  r.table.push(row(S1, r.path));
  r.write(rows(prompt('alpha one')));
  const page = viewer();
  r.chats.watch(page, [MAIN]);
  page.take();
  r.append(rows(prompt('small')));
  r.chats.tick();
  assert.equal(page.take()[0]?.reset, false);
  r.append(rows(prompt('x'.repeat(600 * 1024)), prompt('y'.repeat(600 * 1024))));
  r.chats.tick();
  const frames = page.take();
  assert.equal(frames[0]?.reset, true);
  assert.equal(frames.filter((frame) => frame.reset).length, 1);
  assert.equal(texts(frames).length, 4);
  r.append(rows(prompt('after')));
  r.chats.tick();
  assert.equal(page.take()[0]?.reset, false);
});

test('a transcript marked missing, and the rows of other sessions, are not taken', (t) => {
  const r = rig(t);
  r.write(rows(prompt('alpha one')));
  r.table.push(row(S2, r.path), row(S1, r.path, true));
  const page = viewer();
  r.chats.watch(page, [MAIN]);
  assert.deepEqual(texts(page.take()), []);
});

test('a subagent chat is read from the subagents folder of the session, its own rows only', (t) => {
  const r = rig(t);
  r.table.push(row(S1, r.path));
  const dir = join(dirname(r.path), S1, 'subagents');
  mkdirSync(dir, { recursive: true });
  const side = (text: string): string =>
    line({ type: 'user', isSidechain: true, message: { role: 'user', content: text } });
  writeFileSync(join(dir, 'agent-agent01.jsonl'), rows(side('alpha side'), prompt('main row')));
  const page = viewer();
  r.chats.watch(page, [{ session: S1, agent: 'agent01' }]);
  const [frame] = page.take();
  assert.equal(frame?.agent, 'agent01');
  assert.deepEqual(texts([frame as ChatFeedMessage]), ['alpha side']);
  appendFileSync(join(dir, 'agent-agent01.jsonl'), rows(side('beta side')));
  r.chats.tick();
  assert.deepEqual(texts(page.take()), ['beta side']);
});

test('an agent id that is not a name is not read', (t) => {
  const r = rig(t);
  r.table.push(row(S1, r.path));
  const page = viewer();
  r.chats.watch(page, [{ session: S1, agent: '../../x' }]);
  assert.equal(r.chats.count(), 0);
  assert.equal(page.take().length, 0);
});

test('a long chat goes out in several messages of about the same size, the first a reset', (t) => {
  const r = rig(t);
  r.table.push(row(S1, r.path));
  const big = 'x'.repeat(100_000);
  r.write(rows(...[1, 2, 3, 4, 5, 6].map((n) => prompt(`${n}${big}`))));
  const page = viewer();
  r.chats.watch(page, [MAIN]);
  const [frames] = page.got;
  assert.ok(frames !== undefined && frames.length > 1);
  assert.deepEqual(
    frames.map((frame) => frame.reset),
    frames.map((_, i) => i === 0),
  );
  assert.equal(new Set(frames.map((frame) => frame.version)).size, 1);
  assert.deepEqual(
    texts(frames).map((text) => text.slice(0, 1)),
    ['1', '2', '3', '4', '5', '6'],
  );
  for (const frame of frames) assert.ok(JSON.stringify(frame).length < 600_000);
});

test('a read that fails is logged once by its kind, never by what it read, and tried again', (t) => {
  let failing = true;
  const r = rig(t, (files) => ({
    ...files,
    readBytes(path, start, end) {
      if (failing) throw Object.assign(new Error('alpha one secret'), { code: 'EIO' });
      return files.readBytes(path, start, end);
    },
  }));
  r.table.push(row(S1, r.path));
  r.write(rows(prompt('alpha one')));
  const page = viewer();
  r.chats.watch(page, [MAIN]);
  r.chats.tick();
  r.chats.tick();
  assert.equal(r.logs.length, 1);
  assert.ok(r.logs[0]?.includes('Error (EIO)'));
  assert.ok(!r.logs[0]?.includes('alpha'));
  failing = false;
  r.chats.tick();
  assert.deepEqual(texts(page.take()).slice(-1), ['alpha one']);
});

test('a table that cannot be read is logged by its kind and tried again', (t) => {
  const { platform } = testPlatform(t);
  const logs: string[] = [];
  let failing = true;
  const chats = createChats({
    files: platform.files,
    store: {
      transcripts() {
        if (failing) throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' });
        return [];
      },
    },
    log: (text) => logs.push(text),
  });
  const page = viewer();
  chats.watch(page, [MAIN]);
  chats.tick();
  assert.equal(logs.length, 1);
  assert.ok(!logs[0]?.includes('locked'));
  failing = false;
  chats.tick();
  assert.equal(logs.length, 1);
});

test('a message is sized in bytes, not in characters', (t) => {
  const r = rig(t);
  r.table.push(row(S1, r.path));
  const wide = '\u20ac'.repeat(60_000);
  r.write(rows(...[1, 2, 3].map((n) => prompt(`${n}${wide}`))));
  const page = viewer();
  r.chats.watch(page, [MAIN]);
  const [frames] = page.got;
  assert.equal(frames?.length, 3);
});

test('a path that is gone is looked up again, and a newer transcript is followed', (t) => {
  const r = rig(t);
  const newer = join(dirname(r.path), 'newer.jsonl');
  r.table.push(row(S1, r.path));
  r.write(rows(prompt('alpha one')));
  const page = viewer();
  r.chats.watch(page, [MAIN]);
  page.take();
  rmSync(r.path);
  r.table.splice(0, r.table.length, row(S1, newer));
  writeFileSync(newer, rows(prompt('alpha one'), prompt('beta two')));
  r.chats.tick();
  assert.ok(texts(page.take()).includes('beta two'));
});

test('a newer transcript beside the old one is followed at once, under a new epoch', (t) => {
  const r = rig(t);
  const newer = join(dirname(r.path), 'newer.jsonl');
  r.table.push(row(S1, r.path));
  r.write(rows(prompt('alpha one'), prompt('beta two')));
  const page = viewer();
  r.chats.watch(page, [MAIN]);
  page.take();
  writeFileSync(newer, rows(prompt('gamma')));
  r.table.push({ ...row(S1, newer), mtimeNs: 2n });
  r.chats.tick();
  const [frame, ...more] = page.take();
  assert.equal(more.length, 0);
  assert.equal(frame?.reset, true);
  assert.equal(frame?.epoch, 2);
  assert.deepEqual(texts([frame as ChatFeedMessage]), ['gamma']);
  r.chats.tick();
  assert.equal(page.take().length, 0);
});

test('of two transcripts with the same time the chat takes the one the list takes: the smaller path', (t) => {
  const r = rig(t);
  const a = join(dirname(r.path), 'a.jsonl');
  const b = join(dirname(r.path), 'b.jsonl');
  writeFileSync(a, rows(prompt('from a')));
  writeFileSync(b, rows(prompt('from b')));
  r.table.push(row(S1, b), row(S1, a));
  const page = viewer();
  r.chats.watch(page, [MAIN]);
  assert.deepEqual(texts(page.take()), ['from a']);
});

test('the transcripts table is listed once in a tick, whatever the number of chats', (t) => {
  const r = rig(t);
  let listed = 0;
  const chats = createChats({
    files: r.files,
    store: {
      transcripts: () => {
        listed++;
        return [];
      },
    },
    log: () => {},
  });
  const page = viewer();
  chats.watch(page, [MAIN, { session: S2, agent: null }]);
  listed = 0;
  chats.tick();
  assert.equal(listed, 1);
});
