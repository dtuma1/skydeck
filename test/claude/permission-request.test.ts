import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  allowAlwaysReply,
  allowReply,
  answersReply,
  denyReply,
  parsePermissionRequest,
  suggestionText,
} from '../../src/claude/permission-request.ts';
import type { PermissionRequest, RequestView } from '../../src/claude/permission-request.ts';
import { S1 } from '../helpers/platform.ts';

const RULE = {
  type: 'addRules',
  rules: [{ toolName: 'Bash', ruleContent: 'ls:*' }],
  behavior: 'allow',
  destination: 'localSettings',
};
const BODY = {
  session_id: S1,
  transcript_path: '/t.jsonl',
  cwd: '/w',
  hook_event_name: 'PermissionRequest',
  tool_name: 'Bash',
  tool_input: { command: 'ls -a', description: 'List the files' },
  permission_suggestions: [RULE, 'not an object'],
};
const QUESTIONS = [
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
];

function parsed(body: Record<string, unknown>): PermissionRequest {
  const got = parsePermissionRequest(body);
  assert.ok(got !== null, JSON.stringify(body));
  return got;
}

const viewOf = (tool: string, input: Record<string, unknown>, suggestions: unknown[] = []) =>
  parsed({ ...BODY, tool_name: tool, tool_input: input, permission_suggestions: suggestions }).view;

function permissionView(
  tool: string,
  input: Record<string, unknown>,
  suggestions: unknown[] = [],
): Extract<RequestView, { kind: 'permission' }> {
  const view = viewOf(tool, input, suggestions);
  assert.ok(view?.kind === 'permission');
  return view;
}

const ask = (questions: unknown): PermissionRequest =>
  parsed({ ...BODY, tool_name: 'AskUserQuestion', tool_input: { questions } });

const decided = (decision: Record<string, unknown>) => ({
  hookSpecificOutput: { hookEventName: 'PermissionRequest', decision },
});

describe('parsePermissionRequest', () => {
  test('takes the session, the agent, what a page is shown, and the input and object suggestions as they came', () => {
    assert.deepEqual(parsed(BODY), {
      session: S1,
      agent: null,
      agentType: null,
      view: {
        kind: 'permission',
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
      },
      raw: { input: BODY.tool_input, suggestions: [RULE] },
    } satisfies PermissionRequest);
  });

  test('refuses another event, a session that is not a lower-case UUID, no tool, a bad agent', () => {
    for (const bad of [
      { ...BODY, hook_event_name: 'PreToolUse' },
      { ...BODY, session_id: S1.toUpperCase() },
      { ...BODY, session_id: '../x' },
      { ...BODY, tool_name: 7 },
      { ...BODY, tool_name: '' },
      { ...BODY, agent_id: '../a' },
      [],
      null,
      'text',
    ]) {
      assert.equal(parsePermissionRequest(bad), null, JSON.stringify(bad));
    }
  });

  test('a subagent names itself', () => {
    const got = parsed({ ...BODY, agent_id: 'a1b2', agent_type: 'Explore' });
    assert.equal(got.agent, 'a1b2');
    assert.equal(got.agentType, 'Explore');
  });

  test('ExitPlanMode and a question it cannot show have no view', () => {
    assert.equal(viewOf('ExitPlanMode', { plan: 'one' }), null);
    assert.equal(ask([{ question: 'q', options: [] }]).view, null);
  });
});

describe('the view of a request', () => {
  test('a Bash request shows every other field of its input, and flags one outside the sandbox', () => {
    const got = permissionView('Bash', {
      command: 'ls',
      description: 'List',
      dangerouslyDisableSandbox: true,
      run_in_background: true,
      timeout: 5000,
      extra: { a: [1] },
    });
    assert.deepEqual(got.fields, [
      { key: 'dangerouslyDisableSandbox', value: 'true' },
      { key: 'run_in_background', value: 'true' },
      { key: 'timeout', value: '5000' },
      { key: 'extra', value: '{"a":[1]}' },
    ]);
    assert.equal(got.unsandboxed, true);
    assert.equal(got.allow, true);
    for (const value of [false, 'true', 1]) {
      const other = permissionView('Bash', { command: 'ls', dangerouslyDisableSandbox: value });
      assert.equal(other.unsandboxed, false, String(value));
    }
  });

  test('another tool: its input as JSON, cut at 8,000 characters; then no Allow', () => {
    const got = permissionView('Write', { file_path: '/w/a', content: 'x'.repeat(9000) }, [RULE]);
    assert.equal(got.input.length, 8000);
    assert.ok(got.more > 1000);
    assert.equal(got.summary, '/w/a');
    assert.equal(got.description, null);
    assert.deepEqual(got.fields, []);
    assert.deepEqual([got.allow, got.always], [false, []]);
  });

  test('an AskUserQuestion: its questions and options', () => {
    const got = ask(QUESTIONS).view;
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

  test('a character that can hide or reorder text shows as <U+XXXX>, and then no Allow', () => {
    const hiding = ['\u202e', '\u2066', '\u200f', '\u061c', '\u200b', '\r', '\x1b', '\u0085'];
    for (const c of hiding) {
      const why = `U+${c.codePointAt(0)!.toString(16)}`;
      const escape = `<U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`;
      const got = permissionView('Bash', { command: `ls ${c}x`, timeout: `5${c}` }, [RULE]);
      assert.equal(got.input, `ls ${escape}x`, why);
      assert.equal(got.summary, `ls ${escape}x`, why);
      assert.deepEqual(got.fields, [{ key: 'timeout', value: `5${escape}` }], why);
      assert.deepEqual([got.hidden, got.allow, got.always, got.more], [true, false, [], 0], why);
    }
    const shown = [
      permissionView(`Ba\u202esh`, { command: 'ls' }).tool,
      permissionView('Bash', { command: 'ls', description: 'L\u2067ist' }).description,
      permissionView('Write', { file_path: '/w/\u202ea' }).input,
    ];
    assert.deepEqual(shown, [
      'Ba<U+202E>sh',
      'L<U+2067>ist',
      '{\n  "file_path": "/w/<U+202E>a"\n}',
    ]);
    const rule = { ...RULE, rules: [{ toolName: 'Bash', ruleContent: 'ls\u202e:*' }] };
    assert.equal(permissionView('Bash', { command: 'ls' }, [rule]).allow, false);
    const typed = parsed({ ...BODY, agent_id: 'a1', agent_type: 'Ex\u202eplore' });
    assert.equal(typed.agentType, 'Ex<U+202E>plore');
    assert.equal(typed.view?.kind === 'permission' && typed.view.allow, false);
    const plain = permissionView('Bash', { command: 'printf "a\tb"\necho ok' });
    assert.deepEqual(
      [plain.hidden, plain.allow],
      [false, true],
      'a tab and a line break show as they are',
    );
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
      assert.deepEqual(permissionView('Bash', { command: 'ls' }, [RULE, suggestion]).always, []);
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
});

describe('the questions a page can answer', () => {
  const question = (n: number, options: unknown[]) => ({ question: `q${n}?`, options });
  const labels = (count: number) => Array.from({ length: count }, (_, i) => ({ label: `o${i}` }));

  test('up to what a page’s answer carries: 16 questions, 64 options, labels of 4096 UTF-8 bytes', () => {
    const most = Array.from({ length: 16 }, (_, n) => question(n, labels(64)));
    assert.equal(ask(most).view?.kind, 'question');
    assert.equal(ask([question(0, [{ label: 'é'.repeat(2048) }])]).view?.kind, 'question');
  });

  test('more than that, or a label a page cannot send back, and no page is asked', () => {
    for (const [why, questions] of [
      ['17 questions', Array.from({ length: 17 }, (_, n) => question(n, labels(1)))],
      ['65 options', [question(0, labels(65))]],
      ['a label of 4098 bytes', [question(0, [{ label: 'é'.repeat(2049) }])]],
      ['a lone surrogate', [question(0, [{ label: 'a\ud800' }])]],
      ['a bidirectional control in a label', [question(0, [{ label: 'Yes\u202e' }])]],
      ['a format character in a label', [question(0, [{ label: 'Y\u200bes' }])]],
      ['a control character in a label', [question(0, [{ label: 'Yes\r' }])]],
      ['one in a description', [question(0, [{ label: 'Yes', description: 'a\u2066b' }])]],
      ['one in the question', [{ question: 'Which\u202e?', options: [{ label: 'Yes' }] }]],
      ['one in the header', [{ ...question(0, labels(1)), header: 'H\u061c' }]],
    ] as const) {
      assert.equal(ask(questions).view, null, why);
    }
  });

  test('a malformed option is refused, never dropped', () => {
    for (const options of [
      [{ label: 'Red' }, 'Blue'],
      [{ label: 'Red' }, { label: 5 }],
      [{ label: 'Red' }, null],
    ]) {
      assert.equal(ask([question(0, options)]).view, null, JSON.stringify(options));
    }
  });

  test('a question named __proto__ keeps its answer and its note', () => {
    const request = ask([{ question: '__proto__', options: [{ label: 'Yes' }] }]);
    const got = answersReply(request, [{ labels: ['Yes'], other: null, note: 'sure' }]);
    assert.ok(got !== null && 'hookSpecificOutput' in got);
    const input = got.hookSpecificOutput.decision['updatedInput'] as Record<string, unknown>;
    assert.equal(JSON.stringify(input['answers']), '{"__proto__":"Yes"}');
    assert.equal(JSON.stringify(input['annotations']), '{"__proto__":{"notes":"sure"}}');
  });
});

describe('the replies Claude Code gets', () => {
  test('allow, allow always with the request’s own suggestions, deny with an interrupt', () => {
    assert.deepEqual(allowReply(), decided({ behavior: 'allow' }));
    assert.deepEqual(
      allowAlwaysReply(parsed(BODY)),
      decided({ behavior: 'allow', updatedPermissions: [RULE] }),
    );
    assert.deepEqual(
      denyReply(),
      decided({ behavior: 'deny', message: 'The user denied this tool call', interrupt: true }),
    );
  });

  test('answers: keyed by question text, several picks and an own answer joined, notes as annotations', () => {
    const got = answersReply(ask(QUESTIONS), [
      { labels: ['Blue'], other: null, note: ' darker ' },
      { labels: ['S', 'L'], other: ' XL ', note: null },
    ]);
    assert.deepEqual(
      got,
      decided({
        behavior: 'allow',
        updatedInput: {
          questions: QUESTIONS,
          answers: { 'Which colour?': 'Blue', 'Which sizes?': 'S, L, XL' },
          annotations: { 'Which colour?': { notes: 'darker' } },
        },
      }),
    );
  });

  test('answers that do not fit, or to a permission request, give no reply', () => {
    const one = (labels: string[], other: string | null = null) => ({ labels, other, note: null });
    for (const answers of [
      [one(['Blue'])],
      [one(['Blue', 'Red']), one(['S'])],
      [one(['Green']), one(['S'])],
      [one([]), one(['S'])],
      [one(['Blue'], 'Teal'), one(['S'])],
      [one([], '  '), one(['S'])],
    ]) {
      assert.equal(answersReply(ask(QUESTIONS), answers), null, JSON.stringify(answers));
    }
    assert.equal(answersReply(parsed(BODY), []), null);
  });
});

test('design principle 9: no module outside src/claude/ names a field of the hook’s body or reply', () => {
  const src = fileURLToPath(new URL('../../src/', import.meta.url));
  const fields =
    /\b(hook_event_name|tool_name|tool_input|permission_suggestions|agent_id|agent_type|hookSpecificOutput|hookEventName|updatedPermissions|updatedInput|dangerouslyDisableSandbox|addRules|addDirectories)\b/;
  const named = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.ts') && !path.startsWith('claude/'))
    .filter((path) => fields.test(readFileSync(join(src, path), 'utf8')));
  assert.deepEqual(named, []);
});
