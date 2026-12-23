import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { cycleModes, readLiveMode } from '../../src/claude/live-mode.ts';
import { readPromptScreen } from '../../src/claude/prompt-screen.ts';
import type { ScreenRow } from '../../src/claude/prompt-screen.ts';
import { createScreen } from '../../src/window/screen.ts';
import { loadXterm } from '../../src/window/xterm.ts';
import type { XtermModules } from '../../src/window/xterm.ts';

const checkout = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');

let modules: XtermModules;
before(async () => {
  modules = await loadXterm(checkout);
});

async function rowsOf(name: string): Promise<ScreenRow[]> {
  const path = new URL(`../fixtures/claude/screens/${name}.ans`, import.meta.url);
  const bytes = readFileSync(path, 'utf8');
  const screen = createScreen(modules, { cols: 80, rows: 24, snapshot: null }, () => {});
  await screen.output(new TextEncoder().encode(bytes.replaceAll('\n', '\r\n')));
  const read = await screen.visibleRows();
  screen.dispose();
  return read;
}

describe("readLiveMode on Claude Code 2.1.357's footers", () => {
  const footers = {
    manual: 'manual',
    'accept-edits': 'acceptEdits',
    plan: 'plan',
    auto: 'auto',
    bypass: 'bypassPermissions',
    'dont-ask': 'dontAsk',
  };
  for (const [name, mode] of Object.entries(footers)) {
    test(`${name}: the empty box with the mode ${mode}`, async () => {
      const rows = await rowsOf(`2.1.357-mode-${name}`);
      assert.deepEqual(readPromptScreen(rows), {
        kind: 'input',
        box: { mode: 'prompt', text: '', empty: true },
      });
      assert.equal(readLiveMode(rows), mode);
    });
  }
});

describe("readLiveMode on Claude Code 2.1.352's screens", () => {
  test('the footer of a busy session and of a draft still names the mode', async () => {
    assert.equal(readLiveMode(await rowsOf('2.1.352-busy')), 'manual');
    assert.equal(readLiveMode(await rowsOf('2.1.352-draft')), 'manual');
    assert.equal(readLiveMode(await rowsOf('2.1.352-empty')), 'manual');
  });

  test('a footer with other words, and a screen without a box, name none', async () => {
    assert.equal(readLiveMode(await rowsOf('2.1.352-paste-long')), null);
    assert.equal(readLiveMode(await rowsOf('2.1.352-shell-empty')), null);
    assert.equal(readLiveMode(await rowsOf('2.1.352-shortcuts')), null);
    assert.equal(readLiveMode(await rowsOf('2.1.352-model')), null);
    assert.equal(readLiveMode(await rowsOf('2.1.352-trust')), null);
    assert.equal(readLiveMode([]), null);
  });
});

describe('cycleModes', () => {
  const plain = ['manual', 'acceptEdits', 'plan', 'auto'];
  const withBypass = ['manual', 'acceptEdits', 'plan', 'bypassPermissions', 'auto'];

  test('a plain launch cycles without bypassPermissions, whatever the mode', () => {
    assert.deepEqual(cycleModes(null, null), plain);
    assert.deepEqual(cycleModes([], 'plan'), plain);
    assert.deepEqual(cycleModes(['--model', 'opus'], 'auto'), plain);
  });

  test('a launch that allows bypassPermissions, or that mode on, has it after plan', () => {
    assert.deepEqual(cycleModes(['--dangerously-skip-permissions'], 'auto'), withBypass);
    assert.deepEqual(cycleModes(['--allow-dangerously-skip-permissions'], 'manual'), withBypass);
    assert.deepEqual(cycleModes(['--permission-mode', 'bypassPermissions'], null), withBypass);
    assert.deepEqual(cycleModes(['--permission-mode=bypassPermissions'], null), withBypass);
    assert.deepEqual(cycleModes(null, 'bypassPermissions'), withBypass);
    assert.deepEqual(cycleModes(['--permission-mode', 'plan'], null), plain);
  });

  test('dontAsk is offered only while it is on: the cycle leaves it for good', () => {
    assert.deepEqual(cycleModes(['--permission-mode', 'dontAsk'], 'dontAsk'), [
      'dontAsk',
      ...plain,
    ]);
    assert.deepEqual(cycleModes(['--permission-mode', 'dontAsk'], 'manual'), plain);
  });
});
