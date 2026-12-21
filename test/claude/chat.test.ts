// The chat feed's reducer over transcript records (docs/plans/chat-view.md, unit 1): each kind of
// record, a tool call paired with its result, clipping, sidechains, the link of a subagent, and the
// file reader that goes on from an offset. Every text is synthetic.
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  foldChat,
  linkAgents,
  MAX_TEXT,
  newChat,
  readChat,
  subagentsDir,
  versionsAfter,
} from '../../src/claude/chat.ts';
import type { ChatState } from '../../src/claude/chat.ts';
import type { ChatMessage, ToolMessage } from '../../src/claude/chat-types.ts';
import { S1, testPlatform } from '../helpers/platform.ts';

let counter = 0;
const uuid = (): string => `row-${String(++counter).padStart(4, '0')}`;
const TS = '2026-11-12T09:00:00.000Z';
const MS = Date.parse(TS);

const line = (fields: Record<string, unknown>): string =>
  JSON.stringify({ uuid: uuid(), timestamp: TS, sessionId: S1, ...fields });
const prompt = (text: unknown, fields: Record<string, unknown> = {}): string =>
  line({ type: 'user', message: { role: 'user', content: text }, ...fields });
const assistant = (content: unknown[], fields: Record<string, unknown> = {}): string =>
  line({ type: 'assistant', message: { role: 'assistant', content, model: 'model-a' }, ...fields });
const result = (
  toolUseId: string,
  content: unknown,
  fields: Record<string, unknown> = {},
): string =>
  line({
    type: 'user',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content }] },
    ...fields,
  });

const fold = (lines: string[], sidechain = false): ChatState =>
  foldChat(newChat(1), lines, sidechain);
const all = (state: ChatState): ChatMessage[] => [...state.messages.values()];
const only = (state: ChatState): ChatMessage => {
  const messages = all(state);
  assert.equal(messages.length, 1);
  return messages[0] as ChatMessage;
};

test('a prompt of the user is a user message with the id and time of its record', () => {
  const id = 'row-fixed';
  const state = fold([prompt('alpha one', { uuid: id, origin: { kind: 'human' } })]);
  assert.deepEqual(only(state), { id, v: 1, ts: MS, role: 'user', text: 'alpha one' });
  assert.equal(state.version, 1);
});

test('a prompt without an origin (an older version) and one made of text blocks are the user', () => {
  const state = fold([
    prompt('alpha one'),
    prompt([
      { type: 'text', text: 'beta' },
      { type: 'text', text: 'two' },
    ]),
  ]);
  assert.deepEqual(
    all(state).map((m) => (m.role === 'user' ? m.text : null)),
    ['alpha one', 'beta\ntwo'],
  );
});

test('a record without a uuid, one seen before, and one that is not an object add nothing', () => {
  const same = prompt('alpha one', { uuid: 'row-same' });
  const state = fold([
    JSON.stringify({ type: 'user', message: { content: 'no uuid' } }),
    same,
    same,
    '[1]',
    'not json',
    '"text"',
  ]);
  assert.equal(all(state).length, 1);
});

test('a meta record is dropped', () => {
  assert.equal(all(fold([prompt('alpha one', { isMeta: true })])).length, 0);
});

test('an assistant record becomes one message per block, with the id uuid:index', () => {
  const id = 'row-blocks';
  const state = fold([
    assistant(
      [
        { type: 'text', text: 'alpha one' },
        { type: 'text', text: '   ' },
        { type: 'thinking', thinking: 'beta two' },
        { type: 'tool_use', id: 'tool-1', name: 'Read', input: { file_path: '/w/a.txt' } },
      ],
      { uuid: id },
    ),
  ]);
  const [text, thinking, tool] = all(state);
  assert.deepEqual(text, {
    id: `${id}:0`,
    v: 1,
    ts: MS,
    role: 'agent',
    text: 'alpha one',
    model: 'model-a',
  });
  assert.deepEqual(thinking, {
    id: `${id}:2`,
    v: 2,
    ts: MS,
    role: 'thinking',
    text: 'beta two',
    more: 0,
  });
  assert.deepEqual(tool, {
    id: 'tool-1',
    v: 3,
    ts: MS,
    role: 'tool',
    name: 'Read',
    summary: '/w/a.txt',
    input: JSON.stringify({ file_path: '/w/a.txt' }, null, 2),
    inputMore: 0,
    result: null,
  });
});

test('the synthetic model is left out, and an API error text is an error line', () => {
  const synthetic = line({
    type: 'assistant',
    message: {
      role: 'assistant',
      model: '<synthetic>',
      content: [{ type: 'text', text: 'alpha' }],
    },
  });
  const failed = assistant([{ type: 'text', text: 'beta' }], { isApiErrorMessage: true });
  const [agent, error] = all(fold([synthetic, failed]));
  assert.ok(agent !== undefined && agent.role === 'agent' && !('model' in agent));
  assert.ok(error !== undefined && error.role === 'system' && error.kind === 'error');
});

test('a tool result completes its call and gives it a new version', () => {
  const state = fold([
    assistant([
      { type: 'tool_use', id: 'tool-1', name: 'Bash', input: { command: 'echo one\ntwo' } },
    ]),
    assistant([{ type: 'text', text: 'alpha' }]),
  ]);
  const before = state.version;
  foldChat(
    state,
    [result('tool-1', [{ type: 'text', text: 'one' }, { type: 'image' }], {})],
    false,
  );
  const tool = state.messages.get('tool-1') as ToolMessage;
  assert.equal(tool.input, 'echo one\ntwo');
  assert.equal(tool.summary, 'echo one');
  assert.equal(tool.result, 'one\n[image]');
  assert.equal(tool.resultMore, 0);
  assert.equal(tool.isError, false);
  assert.equal(tool.v, before + 1);
  assert.equal(state.version, before + 1);
  assert.deepEqual(
    versionsAfter(state, before).map((m) => m.id),
    ['tool-1'],
  );
});

test('a result of a failed call is marked, and a result of an unknown call is ignored', () => {
  const state = fold([assistant([{ type: 'tool_use', id: 'tool-1', name: 'Bash', input: {} }])]);
  foldChat(
    state,
    [
      line({
        type: 'user',
        message: {
          content: [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'bad', is_error: true }],
        },
      }),
      result('tool-unknown', 'x'),
    ],
    false,
  );
  assert.equal((state.messages.get('tool-1') as ToolMessage).isError, true);
  assert.equal(state.messages.size, 1);
});

test('a long thinking, input and result are cut at 8000 characters and say how many were cut', () => {
  const long = 'a'.repeat(MAX_TEXT + 25);
  const state = fold([
    assistant([
      { type: 'thinking', thinking: long },
      { type: 'tool_use', id: 'tool-1', name: 'Bash', input: { command: long } },
    ]),
  ]);
  foldChat(state, [result('tool-1', long)], false);
  const [thinking, tool] = all(state) as [ChatMessage, ToolMessage];
  assert.ok(thinking.role === 'thinking');
  assert.equal(thinking.text.length, MAX_TEXT);
  assert.equal(thinking.more, 25);
  assert.equal(tool.input.length, MAX_TEXT);
  assert.equal(tool.inputMore, 25);
  assert.equal(tool.result?.length, MAX_TEXT);
  assert.equal(tool.resultMore, 25);
});

test('AskUserQuestion keeps its questions and summarises them', () => {
  const questions = [
    { question: 'Which one?', options: [{ label: 'alpha' }, { label: 'beta' }] },
    { question: 'And then?', options: [{ label: 'gamma' }] },
  ];
  const state = fold([
    assistant([{ type: 'tool_use', id: 'tool-q', name: 'AskUserQuestion', input: { questions } }]),
  ]);
  const tool = only(state) as ToolMessage;
  assert.equal(tool.summary, 'Which one? · And then?');
  assert.deepEqual(tool.questions, questions);
});

test('the summary of a tool is its first usual field, cut to one line of 160 characters', () => {
  const state = fold([
    assistant([
      {
        type: 'tool_use',
        id: 'tool-1',
        name: 'Grep',
        input: { other: 'x', pattern: 'p'.repeat(200) },
      },
      { type: 'tool_use', id: 'tool-2', name: 'Odd', input: { thing: 'first\nsecond' } },
      { type: 'tool_use', id: 'tool-3', name: 'None', input: { count: 1 } },
    ]),
  ]);
  const [one, two, three] = all(state) as ToolMessage[];
  assert.equal(one?.summary, 'p'.repeat(160));
  assert.equal(two?.summary, 'first');
  assert.equal(three?.summary, '');
});

test('a compact boundary and a compaction summary are compact lines', () => {
  const state = fold([
    line({
      type: 'system',
      subtype: 'compact_boundary',
      compactMetadata: { trigger: 'manual', preTokens: 900, postTokens: 90 },
    }),
    line({
      type: 'system',
      subtype: 'compact_boundary',
      compactMetadata: { trigger: 'odd', preTokens: 5 },
    }),
    line({ type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'auto' } }),
    prompt('summary text', { isCompactSummary: true }),
  ]);
  const [a, b, c, d] = all(state);
  assert.deepEqual(a, {
    id: (a as ChatMessage).id,
    v: 1,
    ts: MS,
    role: 'system',
    kind: 'compact',
    text: 'Conversation compacted',
    compact: { trigger: 'manual', preTokens: 900, postTokens: 90 },
  });
  assert.deepEqual((b as { compact?: unknown }).compact, { trigger: 'auto', preTokens: 5 });
  assert.ok(!('compact' in (c as object)));
  assert.ok(d?.role === 'system' && d.kind === 'compact' && d.detail === 'summary text');
});

test('a slash command, a bash command, their output, an interrupt and a notification', () => {
  const state = fold([
    prompt('<command-name>/model</command-name><command-args>fast</command-args>'),
    prompt('<local-command-stdout>\u001b[1mset to fast\u001b[0m</local-command-stdout>'),
    prompt('<bash-input>ls</bash-input>'),
    prompt('<bash-stdout>one</bash-stdout><bash-stderr>two</bash-stderr>'),
    prompt('<local-command-stdout></local-command-stdout>'),
    prompt('[Request interrupted by user]'),
    prompt('<task-notification><summary>job done</summary></task-notification>'),
    prompt('alpha', { origin: { kind: 'peer', name: 'other' } }),
  ]);
  const shown = all(state).map((m) =>
    m.role === 'system'
      ? `${m.role}/${m.kind}:${m.text}`
      : `${m.role}:${'text' in m ? m.text : ''}`,
  );
  assert.deepEqual(shown, [
    'system/command:/model fast',
    'system/output:set to fast',
    'user:! ls',
    'system/output:one\ntwo',
    'system/interrupted:interrupted',
    'system/notice:job done',
    'system/notice:message from other',
  ]);
  const notice = all(state)[5];
  assert.ok(notice?.role === 'system' && notice.detail?.startsWith('<task-notification>'));
});

test('a message queued while Claude works is a user message, or a notice by its origin', () => {
  const queued = (attachment: Record<string, unknown>): string =>
    line({ type: 'attachment', attachment: { type: 'queued_command', ...attachment } });
  const state = fold([
    queued({ prompt: 'alpha one' }),
    queued({ prompt: 'beta', origin: { kind: 'human' } }),
    queued({
      prompt: '<task-notification><summary>later</summary></task-notification>',
      commandMode: 'task-notification',
    }),
    queued({ prompt: '' }),
    line({ type: 'attachment', attachment: { type: 'other', prompt: 'x' } }),
  ]);
  const [a, b, c] = all(state);
  assert.equal(all(state).length, 3);
  assert.ok(a?.role === 'user' && a.text === 'alpha one');
  assert.ok(b?.role === 'user' && b.text === 'beta');
  assert.ok(c?.role === 'system' && c.kind === 'notice' && c.text === 'later');
});

test('local_command system rows are a command line and its output', () => {
  const state = fold([
    line({
      type: 'system',
      subtype: 'local_command',
      content: '<command-name>/help</command-name>',
    }),
    line({
      type: 'system',
      subtype: 'local_command',
      content: '<local-command-stdout>shown</local-command-stdout>',
    }),
    line({ type: 'system', subtype: 'local_command', content: '/plain arg' }),
    line({ type: 'system', subtype: 'local_command', content: 'something else' }),
    line({ type: 'system', subtype: 'other', content: '/ignored' }),
  ]);
  assert.deepEqual(
    all(state).map((m) => (m.role === 'system' ? `${m.kind}:${m.text}` : '')),
    ['command:/help', 'output:shown', 'command:/plain arg'],
  );
});

test('a command line replaces the same text the user typed before it, and "Compacted" output goes', () => {
  const state = fold([
    prompt('/compact'),
    line({
      type: 'system',
      subtype: 'local_command',
      content: '<command-name>/compact</command-name>',
    }),
  ]);
  const message = only(state);
  assert.ok(message.role === 'system' && message.kind === 'command' && message.text === '/compact');
  assert.equal(message.v, 2);

  const compacted = fold([
    line({
      type: 'system',
      subtype: 'compact_boundary',
      compactMetadata: { trigger: 'manual', preTokens: 1 },
    }),
    line({
      type: 'system',
      subtype: 'local_command',
      content: '<local-command-stdout>Compacted</local-command-stdout>',
    }),
  ]);
  assert.equal(all(compacted).length, 1);
});

test('only the main chat takes the records of the main thread, only a subagent the sidechain ones', () => {
  const main = prompt('alpha');
  const side = prompt('beta', { isSidechain: true });
  assert.deepEqual(
    all(fold([main, side], false)).map((m) => ('text' in m ? m.text : '')),
    ['alpha'],
  );
  assert.deepEqual(
    all(fold([main, side], true)).map((m) => ('text' in m ? m.text : '')),
    ['beta'],
  );
});

test('a tool call that starts a subagent gets its agent id from the result', () => {
  const state = fold([
    assistant([{ type: 'tool_use', id: 'tool-a', name: 'Agent', input: { description: 'look' } }]),
  ]);
  assert.deepEqual([...state.unlinked], ['tool-a']);
  foldChat(state, [result('tool-a', 'done', { toolUseResult: { agentId: 'agent01' } })], false);
  assert.equal((state.messages.get('tool-a') as ToolMessage).agentId, 'agent01');
  assert.equal(state.unlinked.size, 0);
});

test('a call whose result names no agent is linked by the meta file of the subagent', () => {
  const state = fold([
    assistant([{ type: 'tool_use', id: 'tool-a', name: 'Task', input: {} }]),
    assistant([{ type: 'tool_use', id: 'tool-b', name: 'Read', input: {} }]),
  ]);
  const before = state.version;
  linkAgents(state, [{ agentId: 'agent02', toolUseId: 'tool-a' }]);
  const tool = state.messages.get('tool-a') as ToolMessage;
  assert.equal(tool.agentId, 'agent02');
  assert.equal(tool.v, before + 1);
  assert.equal(state.unlinked.size, 0);
  linkAgents(state, [{ agentId: 'agent02', toolUseId: 'tool-a' }]);
  assert.equal(state.version, before + 1);
});

test('the images of a prompt are described, never sent, and the marks before them are dropped', () => {
  const png = Buffer.from('synthetic bytes').toString('base64');
  const state = fold([
    prompt(
      [
        { type: 'text', text: '[Image #1]' },
        { type: 'text', text: 'look' },
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } },
        { type: 'image', source: { type: 'url', url: 'x' } },
      ],
      { origin: { kind: 'human' } },
    ),
  ]);
  const message = only(state);
  assert.ok(message.role === 'user');
  assert.equal(message.text, 'look');
  assert.deepEqual(message.images, [
    { mime: 'image/png', size: Buffer.from('synthetic bytes').length },
    { mime: null, size: null },
  ]);
  assert.ok(!JSON.stringify(message).includes(png));
});

test('records folded in two calls keep one version line, and versionsAfter lists what changed', () => {
  const state = fold([
    prompt('alpha'),
    assistant([{ type: 'tool_use', id: 'tool-1', name: 'Bash', input: {} }]),
  ]);
  assert.equal(state.version, 2);
  foldChat(state, [prompt('beta'), result('tool-1', 'x')], false);
  assert.equal(state.version, 4);
  assert.deepEqual(
    versionsAfter(state, 2).map((m) => [m.id === 'tool-1' ? 'tool' : m.role, m.v]),
    [
      ['tool', 4],
      ['user', 3],
    ],
  );
  assert.equal(versionsAfter(state, 4).length, 0);
});

const rowsOf = (...lines: string[]): string => lines.map((l) => `${l}\n`).join('');

test('readChat reads a file, then only what was appended, and leaves a half line for later', (t) => {
  const { platform, sandbox } = testPlatform(t);
  const path = join(sandbox.root, 'chat.jsonl');
  const first = prompt('alpha one');
  const second = prompt('beta two');
  writeFileSync(path, rowsOf(first) + second.slice(0, 20));
  const one = readChat(platform.files, path, null, false)!;
  assert.deepEqual(
    all(one).map((m) => ('text' in m ? m.text : '')),
    ['alpha one'],
  );
  assert.equal(one.epoch, 1);
  assert.equal(one.offset, Buffer.byteLength(first) + 1);

  appendFileSync(path, `${second.slice(20)}\n`);
  const two = readChat(platform.files, path, one, false)!;
  assert.equal(two, one);
  assert.deepEqual(
    all(two).map((m) => ('text' in m ? m.text : '')),
    ['alpha one', 'beta two'],
  );
  assert.equal(two.epoch, 1);
  assert.equal(two.version, 2);
});

test('readChat starts again with a new epoch when the file shrank or was replaced', (t) => {
  const { platform, sandbox } = testPlatform(t);
  const path = join(sandbox.root, 'chat.jsonl');
  writeFileSync(path, rowsOf(prompt('alpha one'), prompt('beta two')));
  const one = readChat(platform.files, path, null, false)!;

  writeFileSync(path, rowsOf(prompt('gamma')));
  const shrunk = readChat(platform.files, path, one, false)!;
  assert.equal(shrunk.epoch, 2);
  assert.deepEqual(
    all(shrunk).map((m) => ('text' in m ? m.text : '')),
    ['gamma'],
  );

  const padded = prompt('delta') + 'x'.repeat(500);
  writeFileSync(path, `${padded}\n${rowsOf(prompt('epsilon'))}`);
  const replaced = readChat(platform.files, path, shrunk, false)!;
  assert.equal(replaced.epoch, 3);
  assert.equal(replaced.version, 1);
  assert.deepEqual(
    all(replaced).map((m) => ('text' in m ? m.text : '')),
    ['epsilon'],
  );
});

test('an agent id the validator refuses, from a result, is not set on the call', () => {
  const state = fold([
    assistant([{ type: 'tool_use', id: 'tool-a', name: 'Agent', input: {} }]),
    result('tool-a', 'done', { toolUseResult: { agentId: `mate@session-${S1}` } }),
  ]);
  assert.equal((state.messages.get('tool-a') as ToolMessage).agentId, undefined);
});

test('a tool call id repeated in a row with a new uuid keeps one entry in the order', () => {
  const call = (command: string): string =>
    assistant([{ type: 'tool_use', id: 'tool-a', name: 'Bash', input: { command } }]);
  const state = fold([call('one'), call('two')]);
  assert.deepEqual(
    state.order.map((m) => m.id),
    ['tool-a'],
  );
  assert.equal(versionsAfter(state, 0).length, 1);
  assert.equal((state.order[0] as ToolMessage).input, 'two');
});

test('a tool call id repeated after its result keeps the result, the error mark and the agent id', () => {
  const call = (name: string): string =>
    assistant([{ type: 'tool_use', id: 'tool-a', name, input: { description: 'look' } }]);
  const state = fold([
    call('Agent'),
    result('tool-a', 'done', { toolUseResult: { agentId: 'agent01' } }),
    call('Agent'),
  ]);
  const tool = state.messages.get('tool-a') as ToolMessage;
  assert.equal(tool.result, 'done');
  assert.equal(tool.agentId, 'agent01');
  assert.equal(tool.isError, false);
  assert.equal(state.unlinked.size, 0);
  assert.deepEqual(
    state.order.map((m) => m.id),
    ['tool-a'],
  );
  assert.equal(tool.v, state.version);
});

test('a tool call id repeated before its agent id is known stays unlinked', () => {
  const call = (): string =>
    assistant([{ type: 'tool_use', id: 'tool-a', name: 'Agent', input: { description: 'look' } }]);
  const state = fold([call(), call()]);
  assert.deepEqual([...state.unlinked], ['tool-a']);
});

test('readChat of a file that does not exist gives the state it was given, or nothing', (t) => {
  const { platform, sandbox } = testPlatform(t);
  const path = join(sandbox.root, 'none.jsonl');
  assert.equal(readChat(platform.files, path, null, false), null);
  const state = newChat(4);
  assert.equal(readChat(platform.files, path, state, false), state);
});

test('readChat links a subagent call by the meta files in the subagents folder', (t) => {
  const { platform, sandbox } = testPlatform(t);
  const path = join(sandbox.root, `${S1}.jsonl`);
  const dir = subagentsDir(path, false);
  assert.equal(dir, join(sandbox.root, S1, 'subagents'));
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path,
    rowsOf(assistant([{ type: 'tool_use', id: 'tool-a', name: 'Agent', input: {} }])),
  );
  writeFileSync(join(dir, 'agent-agent03.meta.json'), JSON.stringify({ toolUseId: 'tool-a' }));
  writeFileSync(join(dir, 'agent-agent04.meta.json'), 'not json');
  writeFileSync(join(dir, 'agent-agent03.jsonl'), '');
  const state = readChat(platform.files, path, null, false)!;
  assert.equal((state.messages.get('tool-a') as ToolMessage).agentId, 'agent03');
  assert.equal(state.unlinked.size, 0);
  rmSync(join(dir, 'agent-agent03.meta.json'));
});

test('a meta file whose agent id the validator refuses links nothing', (t) => {
  const { platform, sandbox } = testPlatform(t);
  const path = join(sandbox.root, `${S1}.jsonl`);
  const dir = subagentsDir(path, false);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path,
    rowsOf(assistant([{ type: 'tool_use', id: 'tool-a', name: 'Agent', input: {} }])),
  );
  writeFileSync(
    join(dir, `agent-mate@session-${S1}.meta.json`),
    JSON.stringify({ toolUseId: 'tool-a' }),
  );
  const state = readChat(platform.files, path, null, false)!;
  assert.equal((state.messages.get('tool-a') as ToolMessage).agentId, undefined);
});

test('the subagent folder of a subagent chat is the folder of its own file', () => {
  assert.equal(subagentsDir('/p/s/subagents/agent-x.jsonl', true), '/p/s/subagents');
});
