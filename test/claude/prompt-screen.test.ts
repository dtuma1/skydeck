import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { readPromptScreen } from '../../src/claude/prompt-screen.ts';
import type { PromptScreen, ScreenRow } from '../../src/claude/prompt-screen.ts';
import { createScreen } from '../../src/window/screen.ts';
import { loadXterm } from '../../src/window/xterm.ts';
import type { XtermModules } from '../../src/window/xterm.ts';

const checkout = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');
const VERSION = '2.1.352';

let modules: XtermModules;
before(async () => {
  modules = await loadXterm(checkout);
});

async function rowsOf(bytes: string, rows = 24): Promise<ScreenRow[]> {
  const screen = createScreen(modules, { cols: 80, rows, snapshot: null }, () => {});
  await screen.output(new TextEncoder().encode(bytes.replaceAll('\n', '\r\n')));
  const read = await screen.visibleRows();
  screen.dispose();
  return read;
}

async function fixture(name: string, rows = 24): Promise<PromptScreen> {
  const path = new URL(`../fixtures/claude/screens/${VERSION}-${name}.ans`, import.meta.url);
  return readPromptScreen(await rowsOf(readFileSync(path, 'utf8'), rows));
}

const input = (text: string, mode: 'prompt' | 'shell' = 'prompt'): PromptScreen => ({
  kind: 'input',
  box: { mode, text, empty: text === '' },
});

describe(`readPromptScreen on Claude Code ${VERSION}'s screens`, () => {
  test('the empty box, also under a dim placeholder with the cursor on its first letter', async () => {
    assert.deepEqual(await fixture('empty'), input(''));
    assert.deepEqual(await fixture('placeholder'), input(''));
  });

  test('the box of a named session: the name on its top rule', async () => {
    assert.deepEqual(await fixture('named'), input(''));
  });

  test('a busy session shows the empty box: it takes a prompt', async () => {
    assert.deepEqual(await fixture('busy'), input(''));
  });

  test('the shortcuts panel under the box is a footer', async () => {
    assert.deepEqual(await fixture('shortcuts'), input(''));
  });

  test('a draft, a multi-line draft, a pasted text and the long paste placeholder', async () => {
    assert.deepEqual(await fixture('draft'), input('hello draft'));
    assert.deepEqual(await fixture('draft-multiline'), input('first line\nsecond line'));
    assert.deepEqual(await fixture('paste-text'), input('pasted words'));
    assert.deepEqual(await fixture('paste-long'), input('[Pasted text #1 +39 lines]'));
  });

  test('shell mode: the `!` glyph, empty or with its command', async () => {
    assert.deepEqual(await fixture('shell-empty'), input('', 'shell'));
    assert.deepEqual(await fixture('shell-text'), input('echo hi', 'shell'));
  });

  test('the permission and trust dialogs are dialogs', async () => {
    assert.deepEqual(await fixture('permission'), { kind: 'dialog' });
    assert.deepEqual(await fixture('trust'), { kind: 'dialog' });
  });

  test('/model, the history search and the rewind list are menus', async () => {
    const menu = { kind: 'menu', box: null, pick: null };
    assert.deepEqual(await fixture('model'), menu);
    assert.deepEqual(await fixture('history'), menu);
    assert.deepEqual(await fixture('rewind'), menu);
  });

  test('a slash popup over the box is a menu with the box and the highlighted command', async () => {
    assert.deepEqual(await fixture('slash-popup'), {
      kind: 'menu',
      box: { mode: 'prompt', text: '/model', empty: false },
      pick: '/model',
    });
  });

  test('a box printed inside a dialog (its command preview) is the dialog, not the prompt', async () => {
    const rule = '─'.repeat(80);
    const fake = [rule, ' Bash command', rule, '❯\u00a0', rule, ' Do you want to proceed?'];
    const lines = `${[...fake, ' ❯ 1. Yes', '   2. No', '', ' esc to cancel'].join('\n')}\n`;
    assert.deepEqual(readPromptScreen(await rowsOf(lines)), { kind: 'dialog' });
  });

  test('a dialog drawn right over an empty box is the dialog, not the prompt', async () => {
    const rule = '─'.repeat(80);
    const dialog = [' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' esc to cancel'];
    const lines = `${[...dialog, rule, '❯\u00a0', rule].join('\n')}\n`;
    assert.deepEqual(readPromptScreen(await rowsOf(lines)), { kind: 'dialog' });
    const tight = `${[' Do you want to proceed?', ' ❯ 1. Yes', rule, '❯\u00a0', rule].join('\n')}\n`;
    assert.deepEqual(readPromptScreen(await rowsOf(tight)), { kind: 'dialog' });
    const footer = `${[' esc to cancel', rule, '❯\u00a0', rule].join('\n')}\n`;
    assert.deepEqual(readPromptScreen(await rowsOf(footer)), { kind: 'dialog' });
  });

  test('a dialog text above a blank row does not touch the box under it', async () => {
    const rule = '─'.repeat(80);
    const lines = `${[' esc to cancel', '', rule, '❯\u00a0', rule].join('\n')}\n`;
    assert.deepEqual(readPromptScreen(await rowsOf(lines)), input(''));
  });

  test('a screen that is not Claude Code is unknown', async () => {
    assert.deepEqual(await fixture('shell-prompt'), { kind: 'unknown' });
    assert.deepEqual(readPromptScreen([]), { kind: 'unknown' });
  });

  test('a scrolled screen reads its bottom: the box at the last rows of a full screen', async () => {
    const path = new URL(`../fixtures/claude/screens/${VERSION}-draft.ans`, import.meta.url);
    const lines = `${'earlier line\n'.repeat(40)}${readFileSync(path, 'utf8')}`;
    assert.deepEqual(readPromptScreen(await rowsOf(lines, 12)), input('hello draft'));
  });
});

describe('readPromptScreen: the empty box rule', () => {
  const cell = (chars: string, over: Partial<{ dim: boolean; inverse: boolean }> = {}) => ({
    chars,
    dim: false,
    inverse: false,
    ...over,
  });
  const rule = [...'─'.repeat(30)].map((chars) => cell(chars));
  const screen = (after: ScreenRow): PromptScreen =>
    readPromptScreen([rule, [cell('❯'), cell('\u00a0'), ...after], rule]);

  test('one character under the cursor is a draft, not a placeholder', () => {
    assert.deepEqual(screen([cell('x', { inverse: true })]), input('x'));
  });

  test('the cursor on a letter followed by a typed (not dim) letter is a draft', () => {
    assert.deepEqual(screen([cell('a', { inverse: true }), cell('b')]), input('ab'));
  });

  test('a dim text after a typed letter is a draft', () => {
    assert.deepEqual(screen([cell('a'), cell('b', { dim: true })]), input('ab'));
  });

  test('a glyph without the no-break space is not the box (a transcript echo)', () => {
    assert.deepEqual(readPromptScreen([rule, [cell('❯'), cell(' '), cell('x')], rule]), {
      kind: 'unknown',
    });
  });
});

describe('readPromptScreen: a named session’s top rule', () => {
  const row = (text: string): ScreenRow =>
    [...text].map((chars) => ({ chars, dim: false, inverse: false }));
  const rule = row('─'.repeat(30));
  const box = row('❯\u00a0');

  test('few or no dashes before a long name, also one cut with …', () => {
    for (const top of [`${'─'.repeat(7)} ${'n'.repeat(20)} ─`, ` ${'m'.repeat(26)}… ─`]) {
      assert.deepEqual(readPromptScreen([row(top), box, rule]), input(''), top);
    }
  });

  test('text that ends in ` ─` without dashes or `…` before it is not a rule', () => {
    const output = row(`⏺ ${'y'.repeat(25)} ─`);
    assert.deepEqual(readPromptScreen([output, box, rule]), { kind: 'unknown' });
  });

  test('a named rule that stops before the last cell is not a rule', () => {
    const short = row(`${'─'.repeat(10)} name ─   `);
    assert.deepEqual(readPromptScreen([short, box, rule]), { kind: 'unknown' });
  });

  test('a named rule is never the bottom one', () => {
    const named = row(`${'─'.repeat(10)} name ─`);
    const footer = row('  ⏵⏵ auto mode on (shift+tab to cycle)');
    assert.deepEqual(readPromptScreen([rule, box, named, footer]), { kind: 'unknown' });
  });

  test('a draft line that ends like a named rule: no box, so nothing is sent', () => {
    const draft = row(`  ${'─'.repeat(5)} draft ─`);
    assert.deepEqual(readPromptScreen([rule, row('❯\u00a0first'), draft, rule]), {
      kind: 'unknown',
    });
  });
});
