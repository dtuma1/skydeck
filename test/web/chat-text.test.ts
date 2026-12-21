import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { ChatMessage, ToolMessage } from '../../src/claude/chat-types.ts';
import type { RowPayload, TerminalPayload } from '../../src/window/protocol.ts';
import type { Pane } from '../../web/pane.js';
import {
  atEnd,
  BETWEEN_GROUPS_GAP,
  chatControl,
  chatSessionOf,
  commandParts,
  compactText,
  firstLine,
  GROUP_GAP_MS,
  groupChat,
  imageLabel,
  IN_GROUP_GAP,
  isBusy,
  lastRows,
  messageTime,
  modelName,
  parseChosen,
  parseTools,
  runningTool,
  shows,
  systemOpens,
  threadState,
  toggleChosen,
  toolLabel,
  toolName,
  toolState,
  watchList,
  MAX_CHOSEN,
  MAX_THREADS,
} from '../../web/chat-text.js';
import type { ChatItem } from '../../web/chat-text.js';

const T0 = 1_800_000_000_000;
const MIN = 60_000;

const user = (id: string, ts: number | null = null): ChatMessage => ({
  id,
  v: 1,
  ts,
  role: 'user',
  text: id,
});
const agent = (id: string, ts: number | null = null, model?: string): ChatMessage => ({
  id,
  v: 1,
  ts,
  role: 'agent',
  text: id,
  ...(model === undefined ? {} : { model }),
});
const thinking = (id: string, ts: number | null = null): ChatMessage => ({
  id,
  v: 1,
  ts,
  role: 'thinking',
  text: id,
  more: 0,
});
const tool = (
  id: string,
  more: Partial<ToolMessage> = {},
  ts: number | null = null,
): ToolMessage => ({
  id,
  v: 1,
  ts,
  role: 'tool',
  name: 'Bash',
  summary: 'ls',
  input: '{}',
  inputMore: 0,
  result: 'ok',
  ...more,
});
const system = (
  id: string,
  kind: 'compact' | 'notice' | 'command' | 'output' | 'interrupted' | 'error' = 'notice',
  ts: number | null = null,
): ChatMessage => ({ id, v: 1, ts, role: 'system', kind, text: id });

const shape = (items: ChatItem[]): string =>
  items
    .map((item) =>
      item.kind === 'message'
        ? `${item.id}@${item.gap}`
        : item.kind === 'header'
          ? `H@${item.gap}`
          : `${item.kind}@${item.gap}`,
    )
    .join(' ');

describe('groups', () => {
  test('one author with less than 5 minutes between two messages is one group', () => {
    const items = groupChat([
      user('u1', T0),
      user('u2', T0 + MIN),
      agent('a1', T0 + 2 * MIN),
      agent('a2', T0 + 3 * MIN),
    ]);
    assert.equal(
      shape(items),
      `u1@0 u2@${IN_GROUP_GAP} H@${BETWEEN_GROUPS_GAP} a1@${IN_GROUP_GAP} a2@${IN_GROUP_GAP}`,
    );
  });

  test('5 minutes or more between two messages of one author start a new group', () => {
    const items = groupChat([agent('a1', T0), agent('a2', T0 + GROUP_GAP_MS)]);
    assert.equal(shape(items), `H@0 a1@${IN_GROUP_GAP} H@${BETWEEN_GROUPS_GAP} a2@${IN_GROUP_GAP}`);
  });

  test('a message with no time joins the group before it', () => {
    const items = groupChat([agent('a1', T0), agent('a2', null)]);
    assert.equal(shape(items), `H@0 a1@${IN_GROUP_GAP} a2@${IN_GROUP_GAP}`);
  });

  test('your messages have no header and a Claude group has one with the first model it names', () => {
    const items = groupChat([
      user('u1'),
      tool('t1'),
      agent('a1', null, 'claude-opus-4-5-20251101'),
    ]);
    const header = items.find((item) => item.kind === 'header');
    assert.equal(header?.kind === 'header' && header.model, 'claude-opus-4-5-20251101');
    assert.equal(items[0]?.kind, 'message');
  });

  test('a system line joins the group before it; one after a gap starts its own', () => {
    const items = groupChat([
      agent('a1', T0),
      system('s1', 'command', T0 + MIN),
      system('s2', 'output', T0 + MIN + 1000),
      system('s3', 'notice', T0 + 20 * MIN),
    ]);
    assert.equal(
      shape(items),
      `H@0 a1@${IN_GROUP_GAP} s1@${IN_GROUP_GAP} s2@${IN_GROUP_GAP} s3@${BETWEEN_GROUPS_GAP}`,
    );
  });

  test('a first system line starts a group with no header', () => {
    assert.equal(shape(groupChat([system('s1'), system('s2')])), `s1@0 s2@${IN_GROUP_GAP}`);
  });

  test('every item that starts a group says so, for the cut of a long chat', () => {
    const items = groupChat([user('u1'), agent('a1'), agent('a2'), user('u2')]);
    assert.deepEqual(
      items.map((item) => item.start),
      [true, true, false, false, true],
    );
  });
});

describe('the tool calls toggle', () => {
  test('shown, every message shows', () => {
    for (const message of [user('u'), agent('a'), thinking('t'), tool('x'), system('s')]) {
      assert.ok(shows(message, true));
    }
  });

  test('hidden, tool calls and thinking go; your messages, replies and system lines stay', () => {
    assert.ok(shows(user('u'), false));
    assert.ok(shows(agent('a'), false));
    assert.ok(shows(system('s'), false));
    assert.ok(!shows(thinking('t'), false));
    assert.ok(!shows(tool('x'), false));
    assert.ok(!shows(tool('x', { result: null }), false));
    assert.ok(!shows(tool('x', { isError: true }), false));
  });

  test('a question that waits for you stays, answered it goes', () => {
    for (const name of ['AskUserQuestion', 'ExitPlanMode']) {
      assert.ok(shows(tool('q', { name, result: null }), false));
      assert.ok(!shows(tool('q', { name, result: 'yes' }), false));
    }
  });

  test('a hidden message still counts for the group, and the header waits for the first row that shows', () => {
    const items = groupChat(
      [thinking('t1', T0), tool('x1', {}, T0 + MIN), agent('a1', T0 + 2 * MIN)],
      {
        showTools: false,
      },
    );
    assert.equal(shape(items), `H@0 a1@${IN_GROUP_GAP}`);
    const header = items[0];
    assert.equal(header?.kind === 'header' && header.ts, T0 + 2 * MIN);
  });

  test('a Claude group with nothing that shows has no header', () => {
    assert.deepEqual(groupChat([thinking('t1'), tool('x1')], { showTools: false }), []);
  });
});

describe('thread cards', () => {
  test('a call with an agent id gets one card after it, once, and nested chats get none', () => {
    const call = tool('c1', { name: 'Agent', agentId: 'agent01' });
    const again = tool('c2', { name: 'Agent', agentId: 'agent01' });
    const items = groupChat([call, again]);
    assert.deepEqual(
      items.map((item) => item.kind),
      ['header', 'message', 'thread', 'message'],
    );
    assert.deepEqual(
      groupChat([call], { threads: false }).map((item) => item.kind),
      ['header', 'message'],
    );
  });

  test('with tool calls hidden the card stays in place of its call', () => {
    const call = tool('c1', { name: 'Agent', agentId: 'agent01' });
    assert.deepEqual(
      groupChat([call], { showTools: false }).map((item) => item.kind),
      ['header', 'thread'],
    );
  });

  test('the card says running, done or stopped', () => {
    assert.deepEqual(threadState(tool('c', { result: null }), true), {
      text: 'running',
      kind: 'running',
    });
    assert.equal(threadState(tool('c', { result: null }), false).kind, 'stopped');
    assert.equal(threadState(tool('c'), false).kind, 'done');
    assert.equal(threadState(tool('c', { isError: true }), true).kind, 'stopped');
  });
});

describe('the working row', () => {
  test('comes last, in the group, with the running tool when it is given', () => {
    const running = tool('x', { result: null });
    const items = groupChat([agent('a')], { working: running });
    const last = items.at(-1);
    assert.equal(last?.kind, 'working');
    assert.equal(last?.kind === 'working' && last.tool, running);
    assert.equal(last?.gap, IN_GROUP_GAP);
  });

  test('is absent when not asked for, and alone in an empty chat it has no gap', () => {
    assert.ok(!groupChat([agent('a')]).some((item) => item.kind === 'working'));
    assert.equal(groupChat([], { working: true })[0]?.gap, 0);
  });

  test('runningTool is the last message when it is a tool with no result', () => {
    const open = tool('x', { result: null });
    assert.equal(runningTool([agent('a'), open]), open);
    assert.equal(runningTool([open, agent('a')]), null);
    assert.equal(runningTool([tool('x')]), null);
    assert.equal(runningTool([]), null);
  });

  test('the list row says busy only for working', () => {
    assert.ok(isBusy({ state: 'working' }));
    for (const state of ['waiting', 'running', 'not-running'] as const) {
      assert.ok(!isBusy({ state }));
    }
    assert.ok(!isBusy(null));
  });
});

describe('a long chat', () => {
  const many = (n: number): ChatItem[] =>
    groupChat(Array.from({ length: n }, (_, i) => user(`u${i}`, T0 + i * 10 * MIN)));

  test('the last rows show, with the count of those before them', () => {
    const cut = lastRows(many(10), 4);
    assert.equal(cut.items.length, 4);
    assert.equal(cut.earlier, 6);
    assert.equal(cut.items[0]?.id, 'u6');
  });

  test('the cut moves back to the start of its group so that a Claude group keeps its header', () => {
    const items = groupChat([user('u1'), agent('a1'), agent('a2'), agent('a3')]);
    const cut = lastRows(items, 2);
    assert.equal(cut.items[0]?.kind, 'header');
    assert.equal(cut.items.length, 4);
    assert.equal(cut.earlier, 1);
  });

  test('a group with no start near the cut is cut where it falls', () => {
    const items = groupChat(Array.from({ length: 200 }, (_, i) => user(`u${i}`)));
    const cut = lastRows(items, 50);
    assert.equal(cut.items.length, 50);
    assert.equal(cut.earlier, 150);
  });

  test('a chat within the limit is whole', () => {
    const cut = lastRows(many(3), 300);
    assert.equal(cut.items.length, 3);
    assert.equal(cut.earlier, 0);
  });
});

describe('words', () => {
  test('a tool line says running while the session works, no result when it does not, failed on an error', () => {
    assert.deepEqual(toolState(tool('x', { result: null }), true), {
      text: 'running…',
      kind: 'running',
    });
    assert.deepEqual(toolState(tool('x', { result: null }), false), {
      text: 'no result',
      kind: 'none',
    });
    assert.deepEqual(toolState(tool('x', { isError: true }), true), {
      text: 'failed',
      kind: 'failed',
    });
    assert.equal(toolState(tool('x'), true), null);
    assert.equal(toolState(tool('x', { result: '' }), true), null);
  });

  test('the label of a tool line names the tool, its summary and its state', () => {
    assert.equal(
      toolLabel(tool('x', { summary: 'git status', result: null }), true),
      'Tool Bash: git status, running…',
    );
    assert.equal(toolLabel(tool('x'), true), 'Tool Bash: ls, done');
  });

  test('an MCP tool shows as server · tool', () => {
    assert.equal(toolName('mcp__github__get_me'), 'github · get_me');
    assert.equal(toolName('mcp__plugin_serena_serena__find_symbol'), 'serena_serena · find_symbol');
    assert.equal(toolName('Bash'), 'Bash');
  });

  test('compaction says its sizes and why', () => {
    const base = system('c', 'compact');
    assert.equal(compactText(base as never), 'Compacted');
    const sized = {
      ...base,
      compact: { trigger: 'auto', preTokens: 84000, postTokens: 12000 },
    };
    assert.equal(compactText(sized as never), 'Compacted, 84k to 12k (context full)');
    const manual = { ...base, compact: { trigger: 'manual', preTokens: 5000 } };
    assert.equal(compactText(manual as never), 'Compacted');
  });

  test('a system line opens for output, and for a notice, error or compaction with detail', () => {
    const line = (kind: string, detail?: string) =>
      ({ ...system('s'), kind, ...(detail === undefined ? {} : { detail }) }) as never;
    assert.ok(systemOpens(line('output')));
    assert.ok(systemOpens(line('notice', 'more')));
    assert.ok(systemOpens(line('error', 'more')));
    assert.ok(systemOpens(line('compact', 'more')));
    assert.ok(!systemOpens(line('notice')));
    assert.ok(!systemOpens(line('notice', '')));
    assert.ok(!systemOpens(line('command', 'more')));
    assert.ok(!systemOpens(line('interrupted', 'more')));
  });

  test('a command line splits into its name and arguments', () => {
    assert.deepEqual(commandParts('/model opus'), { name: '/model', args: 'opus' });
    assert.deepEqual(commandParts('/clear'), { name: '/clear', args: '' });
    assert.deepEqual(commandParts(''), { name: '', args: '' });
  });

  test('the first line, the time and the model name', () => {
    assert.equal(firstLine('a\nb'), 'a');
    assert.equal(messageTime(null), null);
    const date = new Date(2026, 11, 21, 9, 5);
    assert.equal(messageTime(date.getTime()), '09:05');
    assert.equal(modelName('claude-opus-4-5-20251101'), 'Opus 4.5');
    assert.equal(modelName('claude-sonnet-5'), 'Sonnet 5');
    assert.equal(modelName('global.anthropic.claude-sonnet-5-5-v1:0'), 'Sonnet 5.5');
    assert.equal(modelName('weird model'), 'weird model');
    assert.equal(modelName(undefined), '');
  });

  test('an image says its type and size, or only that it is one', () => {
    assert.equal(imageLabel({ mime: 'image/png', size: 2048 }, 1, 1), 'image: png, 2 KB');
    assert.equal(imageLabel({ mime: 'image/jpeg', size: 90 }, 2, 3), 'image 2 of 3: jpeg, 90 B');
    assert.equal(imageLabel({ mime: null, size: null }, 1, 1), 'image');
  });
});

describe('the end of the chat', () => {
  test('within 40 px of the end counts as the end', () => {
    assert.ok(atEnd({ scrollTop: 560, clientHeight: 400, scrollHeight: 1000 }));
    assert.ok(atEnd({ scrollTop: 600, clientHeight: 400, scrollHeight: 1000 }));
    assert.ok(!atEnd({ scrollTop: 559, clientHeight: 400, scrollHeight: 1000 }));
    assert.ok(atEnd({ scrollTop: 0, clientHeight: 400, scrollHeight: 400 }));
  });
});

describe('the switch', () => {
  const S1 = '11111111-1111-4111-8111-111111111111';
  const row = (more: Partial<RowPayload> = {}): RowPayload =>
    ({ id: S1, starting: false, marks: [], elsewhere: null, ...more }) as RowPayload;
  const term = { id: 'aaaaaaaaaaaa', sessionId: S1 } as TerminalPayload;

  test('a terminal, an elsewhere and a resume pane offer the chat of their row', () => {
    const panes: Pane[] = [
      { kind: 'terminal', row: row(), term, ended: false },
      { kind: 'terminal', row: row(), term, ended: true },
      { kind: 'elsewhere', row: row() },
      { kind: 'resume', row: row() },
    ];
    for (const pane of panes) {
      assert.equal(chatSessionOf(pane), S1);
    }
  });

  test('no row, a starting row, an expired row and the other panes offer none', () => {
    const panes: Pane[] = [
      { kind: 'terminal', row: null, term, ended: false },
      { kind: 'terminal', row: row({ starting: true }), term, ended: false },
      { kind: 'resume', row: row({ marks: ['expired'] }) },
      { kind: 'new' },
      { kind: 'none' },
      { kind: 'group', section: 'open', group: 'g', size: 1, needYou: 0 },
    ];
    for (const pane of panes) {
      assert.equal(chatSessionOf(pane), null);
    }
  });

  test('the control names the view it switches to', () => {
    assert.equal(chatControl('terminal').text, 'Chat');
    assert.equal(chatControl('chat').text, 'Terminal');
    assert.notEqual(chatControl('chat').tip, chatControl('terminal').tip);
  });
});

describe('what is kept', () => {
  test('the sessions chosen come back from the stored text; damage gives none', () => {
    assert.deepEqual(parseChosen(null), []);
    assert.deepEqual(parseChosen('not json'), []);
    assert.deepEqual(parseChosen('{"a":1}'), []);
    assert.deepEqual(parseChosen('["a",3,"","b"]'), ['a', 'b']);
    assert.deepEqual(parseChosen(JSON.stringify(['x'.repeat(65)])), []);
  });

  test('a choice turns over, and the newest choices stay', () => {
    assert.deepEqual(toggleChosen([], 'a'), ['a']);
    assert.deepEqual(toggleChosen(['a', 'b'], 'a'), ['b']);
    const full = Array.from({ length: MAX_CHOSEN }, (_, i) => `s${i}`);
    const next = toggleChosen(full, 'new');
    assert.equal(next.length, MAX_CHOSEN);
    assert.equal(next.at(-1), 'new');
    assert.ok(!next.includes('s0'));
  });

  test('tool calls show unless the stored value says 0', () => {
    assert.ok(parseTools(null));
    assert.ok(parseTools('1'));
    assert.ok(parseTools('junk'));
    assert.ok(!parseTools('0'));
  });
});

describe('the chats a page watches', () => {
  test('none while no session shows; else the main chat then the open threads, at most 7', () => {
    assert.deepEqual(watchList(null, ['a']), []);
    assert.deepEqual(watchList('s', []), [{ session: 's', agent: null }]);
    assert.deepEqual(watchList('s', ['a', 'b']), [
      { session: 's', agent: null },
      { session: 's', agent: 'a' },
      { session: 's', agent: 'b' },
    ]);
    const nine = Array.from({ length: 9 }, (_, i) => `a${i}`);
    assert.equal(watchList('s', nine).length, MAX_THREADS + 1);
  });
});
