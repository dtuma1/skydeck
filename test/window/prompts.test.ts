import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  MAX_FIELD,
  MAX_INPUT,
  parsePermissionRequest,
} from '../../src/claude/permission-request.ts';
import type { HookReply, PermissionRequest } from '../../src/claude/permission-request.ts';
import {
  ANSWER_REFUSALS,
  createPrompts,
  EXPIRE_MS,
  GRACE_MS,
  UNSEEN_MS,
} from '../../src/window/prompts.ts';
import type { Prompts, SessionLook } from '../../src/window/prompts.ts';
import type { PromptPayload } from '../../src/window/protocol.ts';
import { fakeClock, S1, S2, T0 } from '../helpers/platform.ts';

/** What a hook body asks, in the fields a test varies. */
interface Ask {
  session: string;
  agent: string | null;
  agentType: string | null;
  tool: string;
  input: Record<string, unknown>;
  suggestions: unknown[];
}

function req(ask: Ask): PermissionRequest {
  const parsed = parsePermissionRequest({
    hook_event_name: 'PermissionRequest',
    session_id: ask.session,
    tool_name: ask.tool,
    tool_input: ask.input,
    permission_suggestions: ask.suggestions,
    ...(ask.agent === null ? {} : { agent_id: ask.agent }),
  });
  assert.ok(parsed !== null);
  return parsed;
}

const BASH: Ask = {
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
const ASK: Ask = {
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
  hold(ask: Ask, name?: string): string;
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
    hold(ask, name = 'r') {
      const got: HookReply[] = [];
      replies.set(name, got);
      const id = prompts.receive(req(ask), (body) => got.push(body));
      assert.ok(id !== null, 'held');
      return id;
    },
  };
}

const looks =
  (
    status: string | null,
    place: Partial<Omit<SessionLook, 'status'>> = {},
  ): ((session: string) => SessionLook) =>
  () => ({ status, running: true, open: true, selected: true, ...place });

const allowed = (decision: Record<string, unknown>): HookReply => ({
  hookSpecificOutput: { hookEventName: 'PermissionRequest', decision },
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
      hidden: false,
      allow: true,
      always: ['always allow Bash(ls:*) (local settings)'],
    } satisfies PromptPayload);
    assert.deepEqual(r.changes, [S1]);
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

  test('a character that can hide what runs: shown as <U+XXXX>, and the server refuses Allow', () => {
    const r = rig();
    const id = r.hold({ ...BASH, input: { command: 'ls \u202e; rm -rf ~' }, suggestions: [RULE] });
    const got = r.prompts.current(S1);
    assert.ok(got?.kind === 'permission');
    assert.equal(got.input, 'ls <U+202E>; rm -rf ~');
    assert.deepEqual([got.hidden, got.allow, got.always], [true, false, []]);
    for (const kind of ['allow', 'allow-always'] as const) {
      assert.deepEqual(r.prompts.answer(S1, id, { kind }), {
        ok: false,
        error: ANSWER_REFUSALS.hidden,
      });
    }
    assert.deepEqual(r.replies.get('r'), []);
  });

  test('ExitPlanMode and a question it cannot show are answered {} at once', () => {
    const r = rig();
    for (const input of [
      { ...BASH, tool: 'ExitPlanMode', input: { plan: 'one' } },
      { ...ASK, input: { questions: [{ question: 'q', options: [] }] } },
      { ...ASK, input: { questions: [{ question: 'q', options: [{ label: 'Yes\u202e' }] }] } },
    ]) {
      const got: HookReply[] = [];
      assert.equal(
        r.prompts.receive(req(input), (body) => got.push(body)),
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

  test('deny interrupts', () => {
    const r = rig();
    const id = r.hold(BASH);
    r.prompts.answer(S1, id, { kind: 'deny' });
    assert.deepEqual(r.replies.get('r'), [
      allowed({ behavior: 'deny', message: 'The user denied this tool call', interrupt: true }),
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
    r.prompts.look(looks('waiting', { running: false }));
    assert.deepEqual(r.replies.get('main'), [{}]);
    assert.deepEqual(r.replies.get('sub'), [{}]);
    assert.ok(r.logs.some((line) => line.endsWith('(terminal)')));
  });

  test('another session selected: a subagent’s request goes to the terminal, the main agent’s stays', () => {
    const r = rig();
    const main = r.hold(BASH, 'main');
    r.hold({ ...BASH, agent: 'sub1' }, 'sub');
    r.prompts.look(looks('waiting', { selected: false }));
    assert.deepEqual(r.replies.get('main'), []);
    assert.deepEqual(r.replies.get('sub'), [{}]);
    assert.equal(r.prompts.current(S1)?.id, main);
  });

  test('no page is open any more: every request goes back to the terminal', () => {
    const r = rig();
    r.hold(BASH, 'main');
    r.hold({ ...BASH, agent: 'sub1' }, 'sub');
    r.prompts.look(looks('waiting', { open: false, selected: false }));
    assert.deepEqual(r.replies.get('main'), [{}]);
    assert.deepEqual(r.replies.get('sub'), [{}]);
    assert.deepEqual(r.prompts.sessions(), []);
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
