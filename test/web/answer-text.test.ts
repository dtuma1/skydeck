import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { visibleText as serverVisibleText } from '../../src/claude/permission-request.ts';
import { ANSWER_TEXT_BYTES } from '../../src/window/protocol.ts';
import type { PromptPayload, PromptQuestion } from '../../src/window/protocol.ts';
import {
  ANSWER_MAX_CHARS,
  agentLine,
  answerNote,
  answersOf,
  emptyDraft,
  moreLine,
  permissionOptions,
  pick,
  shownPrompt,
  titleOf,
  typeOther,
  visibleText,
} from '../../web/answer-text.js';

const ONE: PromptQuestion = {
  question: 'Which colour?',
  header: null,
  multiSelect: false,
  options: [
    { label: 'Red', description: null },
    { label: 'Blue', description: null },
  ],
};
const MANY: PromptQuestion = { ...ONE, question: 'Which sizes?', multiSelect: true };
const BASH = {
  id: '0123456789abcdef',
  kind: 'permission',
  agent: null,
  agentType: null,
  tool: 'Bash',
  summary: '',
  input: 'ls',
  more: 0,
  description: null,
  fields: [],
  unsandboxed: false,
  hidden: false,
  allow: true,
  always: [],
} satisfies PromptPayload;

describe('the panel’s words', () => {
  test('title, the subagent that asks, a cut input', () => {
    assert.equal(titleOf(BASH), 'Allow Bash?');
    assert.equal(titleOf({ ...BASH, kind: 'question', questions: [ONE] }), 'Claude asks');
    assert.equal(agentLine(BASH), null);
    assert.equal(agentLine({ ...BASH, agent: 'a1', agentType: 'Explore' }), 'asked by Explore');
    assert.equal(agentLine({ ...BASH, agent: 'a1' }), 'asked by a subagent');
    assert.equal(moreLine(0), null);
    assert.match(
      moreLine(12) ?? '',
      /^… 12 more characters, not shown\. Answer it in the terminal/,
    );
  });

  test('permissionOptions: Yes, one more for the offered rules, none when it may not allow', () => {
    assert.deepEqual(permissionOptions(BASH), [{ kind: 'allow', text: 'Yes' }]);
    assert.deepEqual(permissionOptions({ ...BASH, always: ['allow a', 'add b'] })[1], {
      kind: 'allow-always',
      text: 'Yes, and allow a; add b',
    });
    assert.deepEqual(permissionOptions({ ...BASH, allow: false }), []);
  });

  test('answerNote: none when taken, the lost line, else the server’s words', () => {
    assert.equal(answerNote({ ok: true, error: null }, 'lost'), null);
    assert.match(answerNote({ ok: false, error: 'lost' }, 'lost') ?? '', /connection dropped/);
    assert.equal(
      answerNote({ ok: false, error: 'Claude no longer asks this' }, 'lost'),
      'The answer did not go: Claude no longer asks this.',
    );
  });
});

describe('a question’s draft', () => {
  test('a single choice takes one pick, and drops its own answer', () => {
    const draft = typeOther(ONE, emptyDraft([ONE])[0]!, 'Teal');
    assert.deepEqual(pick(ONE, draft, 'Red'), { labels: ['Red'], other: '', note: '' });
    assert.deepEqual(pick(ONE, pick(ONE, draft, 'Red'), 'Blue').labels, ['Blue']);
  });

  test('its own answer replaces the pick of a single choice, not of a multiple one', () => {
    assert.deepEqual(typeOther(ONE, { labels: ['Red'], other: '', note: '' }, 'Teal').labels, []);
    assert.deepEqual(typeOther(ONE, { labels: ['Red'], other: '', note: '' }, ' ').labels, ['Red']);
    assert.deepEqual(typeOther(MANY, { labels: ['Red'], other: '', note: '' }, 'XL').labels, [
      'Red',
    ]);
  });

  test('a multiple choice turns each on and off, in the options’ order', () => {
    const start = emptyDraft([MANY])[0]!;
    const both = pick(MANY, pick(MANY, start, 'Blue'), 'Red');
    assert.deepEqual(both.labels, ['Red', 'Blue']);
    assert.deepEqual(pick(MANY, both, 'Red').labels, ['Blue']);
  });

  test('answersOf: null until every question has an answer; trimmed text, null when empty', () => {
    const drafts = emptyDraft([ONE, MANY]);
    assert.equal(answersOf([ONE, MANY], drafts), null);
    drafts[0] = { labels: ['Red'], other: '', note: '  ' };
    assert.equal(answersOf([ONE, MANY], drafts), null);
    drafts[1] = { labels: [], other: ' XL ', note: ' big ' };
    assert.deepEqual(answersOf([ONE, MANY], drafts), [
      { labels: ['Red'], other: null, note: null },
      { labels: [], other: 'XL', note: 'big' },
    ]);
    assert.equal(answersOf([ONE], [{ labels: ['Red'], other: 'Teal', note: '' }]), null);
  });
});

test('an own answer or a note the page takes fits the act’s limit at 3 UTF-8 bytes a unit', () => {
  assert.ok(ANSWER_MAX_CHARS * 3 <= ANSWER_TEXT_BYTES);
  assert.ok((ANSWER_MAX_CHARS + 1) * 3 > ANSWER_TEXT_BYTES);
});

describe('the characters that can hide or reorder text', () => {
  test('the page writes each as <U+XXXX>, as the server does, for every code point', () => {
    const differ: string[] = [];
    for (let cp = 0; cp <= 0x10ffff; cp++) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue;
      const c = String.fromCodePoint(cp);
      if (visibleText(c) !== serverVisibleText(c)) differ.push(cp.toString(16));
    }
    assert.deepEqual(differ, []);
    assert.equal(visibleText('a\u202eb\tc\nd\u{e0001}'), 'a<U+202E>b\tc\nd<U+E0001>');
  });

  test('shownPrompt: a permission with one offers no Allow, whatever the server said', () => {
    const got = shownPrompt({ ...BASH, input: 'ls \u2067x', always: ['r'] });
    assert.ok(got.kind === 'permission');
    assert.deepEqual(
      [got.input, got.hidden, got.allow, got.always],
      ['ls <U+2067>x', true, false, []],
    );
    assert.deepEqual(shownPrompt(BASH), BASH);
  });
});
