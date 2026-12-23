// The new form's two choices (S2 12.6): what the flags field sets of them itself, held to the
// server's rule (`withNewChoices` over `splitFlags`), and the warnings' modes. node:test on
// web/new-choices.js, which uses no DOM.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { withNewChoices } from '../../src/claude/launch.ts';
import { PERMISSION_MODES } from '../../src/claude/new-choices.ts';
import { splitFlags } from '../../src/window/flags.ts';
import { flagsChoices, MODE_WARNINGS, MODE_WORDS } from '../../web/new-choices.js';

const FIELDS = [
  '',
  '--verbose',
  '--model opus',
  '--model=opus',
  '--model=',
  '--model',
  '--permission-mode plan',
  '--permission-mode=plan',
  '--permission-mode',
  '--dangerously-skip-permissions',
  '--dangerously-skip-permissions=x',
  '--verbose --model sonnet --permission-mode acceptEdits',
  '--model --permission-mode',
  '--permission-mode --model',
  '-- --model opus',
  '--verbose -- --dangerously-skip-permissions',
  '--model -- --permission-mode plan',
  '--allow-dangerously-skip-permissions',
  '--fallback-model opus',
  '--models opus',
  '"--model" opus',
  "--add-dir '/a b' --model opus",
  'fix the --model bug',
  "--model 'unclosed",
  '-p --model opus',
];

test('the page finds a mode or model in the flags field exactly where the server leaves the pick out', () => {
  for (const field of FIELDS) {
    const split = splitFlags(field);
    const flags = split.ok ? split.flags : [];
    const front = withNewChoices(flags, { mode: 'plan', model: 'haiku' }).slice(
      0,
      -flags.length || undefined,
    );
    const server = split.ok
      ? { mode: !front.includes('--permission-mode'), model: !front.includes('--model') }
      : { mode: false, model: false };
    const page = flagsChoices(field);
    assert.deepEqual(
      { mode: page.mode !== null, model: page.model },
      server,
      JSON.stringify(field),
    );
  }
});

test("the mode the field sets: Allow everything for --dangerously-skip-permissions, else the last --permission-mode's value", () => {
  const cases: [string, string | null][] = [
    ['--verbose', null],
    ['--permission-mode dontAsk', 'dontAsk'],
    ['--permission-mode=bypassPermissions', 'bypassPermissions'],
    ['--permission-mode plan --permission-mode=auto', 'auto'],
    ['--permission-mode', ''],
    ['--dangerously-skip-permissions', 'bypassPermissions'],
    ['--permission-mode plan --dangerously-skip-permissions', 'bypassPermissions'],
    ['--dangerously-skip-permissions --permission-mode plan', 'bypassPermissions'],
    ['-- --dangerously-skip-permissions', null],
  ];
  for (const [field, mode] of cases) {
    assert.equal(flagsChoices(field).mode, mode, field);
  }
});

test('the warnings are for Allow everything and Deny what would ask, both modes the form offers', () => {
  assert.deepEqual(Object.keys(MODE_WARNINGS), ['bypassPermissions', 'dontAsk']);
  for (const mode of Object.keys(MODE_WARNINGS)) {
    assert.ok((PERMISSION_MODES as readonly string[]).includes(mode), mode);
    assert.ok(Object.hasOwn(MODE_WORDS, mode), mode);
  }
});
