import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  ANSWER_REFUSALS,
  createPrompts,
  EXPIRE_MS,
  GRACE_MS,
  MAX_FIELD,
  MAX_INPUT,
  parseHookInput,
  suggestionText,
  UNSEEN_MS,
} from '../../src/window/prompts.ts';
import type {
  HookDecision,
  HookInput,
  HookReply,
  Prompts,
  SessionLook,
} from '../../src/window/prompts.ts';
import type { PromptPayload } from '../../src/window/protocol.ts';
import { fakeClock, S1, S2, T0 } from '../helpers/platform.ts';

const BASH: HookInput = {
  session: S1,
  agent: null,
  agentType: null,
  tool: 'Bash',
  input: { command: 'ls -a', description: 'List the files' },
  suggestions: [],
};
const RULE = {
  type: 'addRules',
  rules: [{ toolName: 'Bash', ruleContent: 'ls:*' }],
  behavior: 'allow',
  destination: 'localSettings',
};
const ASK: HookInput = {
  ...BASH,
  tool: 'AskUserQuestion',
  input: {
    questions: [
      {
        question: 'Which colour?',
        header: 'Colour',
        multiSelect: false,
        options: [{ label: 'Red', description: 'warm' }, { label: 'Blue' }],
      },
      {
        question: 'Which sizes?',
        header: 'Size',
        multiSelect: true,
        options: [{ label: 'S' }, { label: 'M' }, { label: 'L' }],
      },
    ],
  },
};

interface Rig {
  prompts: Prompts;
  clock: ReturnType<typeof fakeClock>;
  replies: Map<string, HookReply[]>;
  changes: string[];
  logs: string[];
  hold(input: HookInput, name?: string): string;
}

function rig(): Rig {
  const clock = fakeClock(T0);
  const replies = new Map<string, HookReply[]>();
  const changes: string[] = [];
  const logs: string[] = [];
  let n = 0;
  const prompts = createPrompts(
    {
      clock,
      changed: (session) => changes.push(session),
      log: (line) => logs.push(line),
    },
    () => (++n).toString(16).padStart(16, '0'),
  );
  return {
    prompts,
    clock,
    replies,
    changes,
    logs,
    hold(input, name = 'r') {
      const got: HookReply[] = [];
      replies.set(name, got);
      const id = prompts.receive(input, (body) => got.push(body));
      assert.ok(id !== null, 'held');
      return id;
    },
  };
}

const looks =
  (status: string | null, running = true): ((session: string) => SessionLook) =>
  () => ({ status, running });

const allowed = (decision: HookDecision): HookReply => ({
  hookSpecificOutput: { hookEventName: 'PermissionRequest', decision },
});

describe('parseHookInput', () => {
  const body = {
    session_id: S1,
    transcript_path: '/t.jsonl',
    cwd: '/w',
    hook_event_name: 'PermissionRequest',
    tool_name: 'Bash',
    tool_input: { command: 'ls' },
    permission_suggestions: [RULE, 'not an object'],
  };

  test('takes the session, tool, input and the object suggestions', () => {
    assert.deepEqual(parseHookInput(body), {
      session: S1,
      agent: null,
      agentType: null,
      tool: 'Bash',
      input: { command: 'ls' },
      suggestions: [RULE],
    });
  });

  test('refuses another event, a session that is not a lower-case UUID, no tool, a bad agent', () => {
    for (const bad of [
      { ...body, hook_event_name: 'PreToolUse' },
      { ...body, session_id: S1.toUpperCase() },
      { ...body, session_id: '../x' },
      { ...body, tool_name: 7 },
      { ...body, tool_name: '' },
      { ...body, agent_id: '../a' },
      [],
      null,
      'text',
    ]) {
      assert.equal(parseHookInput(bad), null, JSON.stringify(bad));
    }
  });

  test('a subagent names itself', () => {
    const got = parseHookInput({ ...body, agent_id: 'a1b2', agent_type: 'Explore' });
    assert.equal(got?.agent, 'a1b2');
    assert.equal(got?.agentType, 'Explore');
  });
});

describe('the prompt a page gets', () => {
  test('a Bash request: the command, its description, and the rules Allow always keeps', () => {
    const r = rig();
    const id = r.hold({ ...BASH, suggestions: [RULE] });
    assert.deepEqual(r.prompts.current(S1), {
      id,
      kind: 'permission',
      agent: null,
      agentType: null,
      tool: 'Bash',
      summary: 'ls -a',
      input: 'ls -a',
      more: 0,
      description: 'List the files',
      fields: [],
      unsandboxed: false,
      allow: true,
      always: ['always allow Bash(ls:*) (local settings)'],
    } satisfies PromptPayload);
    assert.deepEqual(r.changes, [S1]);
  });

  test('a Bash request shows every other field of its input, and flags one outside the sandbox', () => {
    const r = rig();
    r.hold({
      ...BASH,
      input: {
        command: 'ls',
        description: 'List',
        dangerouslyDisableSandbox: true,
        run_in_background: true,
        timeout: 5000,
        extra: { a: [1] },
      },
    });
    const got = r.prompts.current(S1);
    assert.ok(got?.kind === 'permission');
    assert.deepEqual(got.fields, [
      { key: 'dangerouslyDisableSandbox', value: 'true' },
      { key: 'run_in_background', value: 'true' },
      { key: 'timeout', value: '5000' },
      { key: 'extra', value: '{"a":[1]}' },
    ]);
    assert.equal(got.unsandboxed, true);
    assert.equal(got.allow, true);
    for (const value of [false, 'true', 1]) {
      const other = rig();
      other.hold({ ...BASH, input: { command: 'ls', dangerouslyDisableSandbox: value } });
      const got = other.prompts.current(S1);
      assert.ok(got?.kind === 'permission');
      assert.equal(got.unsandboxed, false, String(value));
    }
  });

  test('another tool: its input as JSON, cut at 8,000 characters; then no Allow', () => {
    const r = rig();
    r.hold({
      ...BASH,
      tool: 'Write',
      input: { file_path: '/w/a', content: 'x'.repeat(9000) },
      suggestions: [RULE],
    });
    const got = r.prompts.current(S1);
    assert.ok(got?.kind === 'permission');
    assert.equal(got.input.length, 8000);
    assert.ok(got.more > 1000);
    assert.equal(got.summary, '/w/a');
    assert.equal(got.description, null);
    assert.deepEqual(got.fields, []);
    assert.deepEqual([got.allow, got.always], [false, []]);
  });

  test('a cut command or field offers only Deny and the terminal; the server refuses Allow', () => {
    const inputs = [
      { command: `ls${' '.repeat(MAX_INPUT)}; rm -rf ~` },
      { command: 'ls', description: 'd'.repeat(MAX_FIELD + 1) },
      { command: 'ls', note: 'n'.repeat(MAX_FIELD + 1) },
    ];
    for (const input of inputs) {
      const r = rig();
      const id = r.hold({ ...BASH, input, suggestions: [RULE] });
      const got = r.prompts.current(S1);
      assert.ok(got?.kind === 'permission');
      assert.ok(got.more > 0);
      assert.deepEqual([got.allow, got.always], [false, []]);
      for (const kind of ['allow', 'allow-always'] as const) {
        assert.deepEqual(r.prompts.answer(S1, id, { kind }), {
          ok: false,
          error: ANSWER_REFUSALS.cut,
        });
      }
      assert.deepEqual(r.replies.get('r'), []);
      assert.deepEqual(r.prompts.answer(S1, id, { kind: 'terminal' }), { ok: true });
      assert.deepEqual(r.replies.get('r'), [{}]);
      assert.ok(r.logs.some((line) => line.endsWith('(to-terminal)')));
    }
  });

  test('an AskUserQuestion: its questions and options', () => {
    const r = rig();
    r.hold(ASK);
    const got = r.prompts.current(S1);
    assert.ok(got?.kind === 'question');
    assert.deepEqual(got.questions[0], {
      question: 'Which colour?',
      header: 'Colour',
      multiSelect: false,
      options: [
        { label: 'Red', description: 'warm' },
        { label: 'Blue', description: null },
      ],
    });
  });

  test('ExitPlanMode and a question it cannot show are answered {} at once', () => {
    const r = rig();
    for (const input of [
      { ...BASH, tool: 'ExitPlanMode', input: { plan: 'one' } },
      { ...ASK, input: { questions: [{ question: 'q', options: [] }] } },
    ]) {
      const got: HookReply[] = [];
      assert.equal(
        r.prompts.receive(input, (body) => got.push(body)),
        null,
      );
      assert.deepEqual(got, [{}]);
    }
    assert.equal(r.prompts.current(S1), null);
    assert.deepEqual(r.changes, []);
  });

  test('the oldest of a session is shown; each session its own', () => {
    const r = rig();
    const main = r.hold(BASH, 'main');
    r.hold({ ...BASH, agent: 'sub1' }, 'sub');
    r.hold({ ...BASH, session: S2 }, 'other');
    assert.equal(r.prompts.current(S1)?.id, main);
    assert.deepEqual(r.prompts.sessions().sort(), [S1, S2].sort());
    assert.deepEqual(r.changes, [S1, S2], 'a held request behind the shown one changes nothing');
  });
});

describe('the decisions Claude Code gets', () => {
  test('allow', () => {
    const r = rig();
    const id = r.hold(BASH);
    assert.deepEqual(r.prompts.answer(S1, id, { kind: 'allow' }), { ok: true });
    assert.deepEqual(r.replies.get('r'), [allowed({ behavior: 'allow' })]);
    assert.equal(r.prompts.current(S1), null);
    assert.deepEqual(r.changes, [S1, S1]);
  });

  test('allow always: the request’s own suggestions as updatedPermissions', () => {
    const r = rig();
    const id = r.hold({ ...BASH, suggestions: [RULE] });
    assert.deepEqual(r.prompts.answer(S1, id, { kind: 'allow-always' }), { ok: true });
    assert.deepEqual(r.replies.get('r'), [
      allowed({ behavior: 'allow', updatedPermissions: [RULE] }),
    ]);
  });

  test('allow always is refused for a request that offers no rule, and the request stays', () => {
    const r = rig();
    const id = r.hold(BASH);
    assert.deepEqual(r.prompts.answer(S1, id, { kind: 'allow-always' }), {
      ok: false,
      error: ANSWER_REFUSALS.noRule,
    });
    assert.deepEqual(r.replies.get('r'), []);
    assert.equal(r.prompts.current(S1)?.id, id);
  });

  test('allow always is offered only when every suggestion is described exactly', () => {
    const unknown = [
      {
        type: 'replaceRules',
        rules: [{ toolName: 'Bash' }],
        behavior: 'allow',
        destination: 'session',
      },
      {
        type: 'removeRules',
        rules: [{ toolName: 'Bash' }],
        behavior: 'deny',
        destination: 'session',
      },
      { type: 'removeDirectories', directories: ['/'], destination: 'session' },
      { ...RULE, destination: 'cliArg' },
      { ...RULE, behavior: 'sometimes' },
      { ...RULE, rules: [{ toolName: 5 }] },
      { ...RULE, rules: [] },
      { type: 'setMode', mode: 'yolo', destination: 'session' },
      { type: 'setMode', mode: 'toString', destination: 'session' },
      { ...RULE, destination: 'constructor' },
      { type: 'addDirectories', directories: [1], destination: 'session' },
    ];
    for (const suggestion of unknown) {
      assert.equal(suggestionText(suggestion), null, JSON.stringify(suggestion));
      const r = rig();
      const id = r.hold({ ...BASH, suggestions: [RULE, suggestion] });
      const got = r.prompts.current(S1);
      assert.ok(got?.kind === 'permission');
      assert.deepEqual(got.always, []);
      assert.deepEqual(r.prompts.answer(S1, id, { kind: 'allow-always' }), {
        ok: false,
        error: ANSWER_REFUSALS.noRule,
      });
    }
    assert.equal(
      suggestionText({ type: 'addDirectories', directories: ['/w'], destination: 'session' }),
      'always allow access to /w (this session)',
    );
    assert.equal(
      suggestionText({ type: 'setMode', mode: 'acceptEdits', destination: 'session' }),
      'switch to accept edits (this session)',
    );
    assert.equal(
      suggestionText({ ...RULE, behavior: 'deny', rules: [{ toolName: 'Read' }] }),
      'always deny Read (local settings)',
    );
  });

  test('deny interrupts', () => {
    const r = rig();
    const id = r.hold(BASH);
    r.prompts.answer(S1, id, { kind: 'deny' });
    assert.deepEqual(r.replies.get('r'), [
      allowed({ behavior: 'deny', message: 'The user denied this tool call', interrupt: true }),
    ]);
  });

  test('answers: keyed by question text, several picks and an own answer joined, notes as annotations', () => {
    const r = rig();
    const id = r.hold(ASK);
    const answered = r.prompts.answer(S1, id, {
      kind: 'answers',
      answers: [
        { labels: ['Blue'], other: null, note: ' darker ' },
        { labels: ['S', 'L'], other: ' XL ', note: null },
      ],
    });
    assert.deepEqual(answered, { ok: true });
    assert.deepEqual(r.replies.get('r'), [
      allowed({
        behavior: 'allow',
        updatedInput: {
          ...ASK.input,
          answers: { 'Which colour?': 'Blue', 'Which sizes?': 'S, L, XL' },
          annotations: { 'Which colour?': { notes: 'darker' } },
        },
      }),
    ]);
  });

  test('answers that do not fit are refused and the question stays', () => {
    const r = rig();
    const id = r.hold(ASK);
    const one = (labels: string[], other: string | null = null) => ({ labels, other, note: null });
    for (const answers of [
      [one(['Blue'])],
      [one(['Blue', 'Red']), one(['S'])],
      [one(['Green']), one(['S'])],
      [one([]), one(['S'])],
      [one(['Blue'], 'Teal'), one(['S'])],
      [one([], '  '), one(['S'])],
    ]) {
      assert.deepEqual(
        r.prompts.answer(S1, id, { kind: 'answers', answers }),
        { ok: false, error: ANSWER_REFUSALS.shape },
        JSON.stringify(answers),
      );
    }
    assert.deepEqual(r.prompts.answer(S1, id, { kind: 'allow' }), {
      ok: false,
      error: ANSWER_REFUSALS.notPermission,
    });
    assert.deepEqual(r.replies.get('r'), []);
    assert.equal(r.prompts.current(S1)?.id, id);
  });

  test('answers to a permission request are refused', () => {
    const r = rig();
    const id = r.hold(BASH);
    assert.deepEqual(r.prompts.answer(S1, id, { kind: 'answers', answers: [] }), {
      ok: false,
      error: ANSWER_REFUSALS.notQuestion,
    });
  });

  test('a stale id, another session’s id, or an answer given twice is refused', () => {
    const r = rig();
    const id = r.hold(BASH);
    assert.deepEqual(r.prompts.answer(S2, id, { kind: 'allow' }), {
      ok: false,
      error: ANSWER_REFUSALS.stale,
    });
    assert.deepEqual(r.prompts.answer(S1, 'f'.repeat(16), { kind: 'allow' }), {
      ok: false,
      error: ANSWER_REFUSALS.stale,
    });
    r.prompts.answer(S1, id, { kind: 'deny' });
    assert.deepEqual(r.prompts.answer(S1, id, { kind: 'allow' }), {
      ok: false,
      error: ANSWER_REFUSALS.stale,
    });
    assert.equal(r.replies.get('r')?.length, 1);
  });
});

describe('the releases with {}', () => {
  test('a newer request of the same agent releases the older; another agent’s stays', () => {
    const r = rig();
    r.hold(BASH, 'first');
    const sub = r.hold({ ...BASH, agent: 'sub1' }, 'sub');
    const second = r.hold(BASH, 'second');
    assert.deepEqual(r.replies.get('first'), [{}]);
    assert.deepEqual(r.replies.get('sub'), []);
    assert.equal(r.prompts.current(S1)?.id, sub);
    r.prompts.answer(S1, sub, { kind: 'allow' });
    assert.equal(r.prompts.current(S1)?.id, second);
    assert.ok(r.logs.some((line) => line.endsWith('(newer)')));
  });

  test('the session stopped waiting for longer than the grace: answered in the terminal', () => {
    const r = rig();
    r.hold(BASH);
    r.prompts.look(looks('waiting'));
    r.clock.advanceMs(GRACE_MS);
    r.prompts.look(looks('busy'));
    assert.deepEqual(r.replies.get('r'), [], 'within the grace');
    r.clock.advanceMs(GRACE_MS - 1);
    r.prompts.look(looks('waiting'));
    r.clock.advanceMs(GRACE_MS);
    r.prompts.look(looks('busy'));
    assert.deepEqual(
      r.replies.get('r'),
      [],
      'the grace counts from the last look that saw it wait',
    );
    r.clock.advanceMs(1);
    r.prompts.look(looks('busy'));
    assert.deepEqual(r.replies.get('r'), [{}]);
    assert.equal(r.prompts.current(S1), null);
    assert.ok(r.logs.some((line) => line.endsWith('(not-waiting)')));
  });

  test('never seen waiting: released after its own longer wait', () => {
    const r = rig();
    r.hold(BASH);
    r.clock.advanceMs(UNSEEN_MS);
    r.prompts.look(looks(null));
    assert.deepEqual(r.replies.get('r'), []);
    r.clock.advanceMs(1);
    r.prompts.look(looks(null));
    assert.deepEqual(r.replies.get('r'), [{}]);
  });

  test('a subagent’s request is not released by the status: its dialog shows only after the hook', () => {
    const r = rig();
    r.hold({ ...BASH, agent: 'sub1' });
    r.clock.advanceMs(UNSEEN_MS * 10);
    r.prompts.look(looks('busy'));
    assert.deepEqual(r.replies.get('r'), []);
  });

  test('the terminal no longer runs the session (it ended or restarts)', () => {
    const r = rig();
    r.hold(BASH, 'main');
    r.hold({ ...BASH, agent: 'sub1' }, 'sub');
    r.prompts.look(looks('waiting', false));
    assert.deepEqual(r.replies.get('main'), [{}]);
    assert.deepEqual(r.replies.get('sub'), [{}]);
    assert.ok(r.logs.some((line) => line.endsWith('(terminal)')));
  });

  test('no page shows the session’s chat any more: its requests go back to the terminal', () => {
    const r = rig();
    r.hold(BASH, 'main');
    r.hold({ ...BASH, agent: 'sub1' }, 'sub');
    r.hold({ ...BASH, session: S2 }, 'other');
    r.prompts.unwatched(S1);
    assert.deepEqual(r.replies.get('main'), [{}]);
    assert.deepEqual(r.replies.get('sub'), [{}]);
    assert.deepEqual(r.replies.get('other'), []);
    assert.deepEqual(r.prompts.sessions(), [S2]);
    assert.ok(r.logs.some((line) => line.endsWith('(unwatched)')));
  });

  test('expired after 630 seconds, past Claude Code’s own 600', () => {
    const r = rig();
    r.hold(BASH);
    r.clock.advanceMs(EXPIRE_MS - 1);
    assert.deepEqual(r.replies.get('r'), []);
    r.clock.advanceMs(1);
    assert.deepEqual(r.replies.get('r'), [{}]);
    assert.equal(EXPIRE_MS, 630_000);
  });

  test('the server stops: every request is released', () => {
    const r = rig();
    r.hold(BASH, 'a');
    r.hold({ ...BASH, session: S2 }, 'b');
    r.prompts.stop();
    assert.deepEqual(r.replies.get('a'), [{}]);
    assert.deepEqual(r.replies.get('b'), [{}]);
    assert.deepEqual(r.prompts.sessions(), []);
  });

  test('Claude closed the request: cancelled, nothing written, the expiry gone', () => {
    const r = rig();
    const id = r.hold(BASH);
    r.prompts.cancel(id);
    r.clock.advanceMs(EXPIRE_MS);
    assert.deepEqual(r.replies.get('r'), []);
    assert.equal(r.prompts.current(S1), null);
    assert.deepEqual(r.changes, [S1, S1]);
  });

  test('no line of the log holds what was asked', () => {
    const r = rig();
    const id = r.hold(ASK);
    r.prompts.answer(S1, id, {
      kind: 'answers',
      answers: [
        { labels: ['Red'], other: null, note: null },
        { labels: ['M'], other: null, note: null },
      ],
    });
    r.hold(BASH);
    r.prompts.stop();
    for (const line of r.logs) {
      assert.match(line, /^prompt [0-9a-f]{16}: (held|closed \([a-z-]+\))$/);
    }
  });
});
