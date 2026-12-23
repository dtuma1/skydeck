// Follow-up F39's short settings screen (web/settings-short.js), held against the server's table
// (src/window/settings.ts): its four groups and fifteen controls in order (the fourth group,
// Updates, is F38's; the window's Icon in Appearance; issue #184's Copy on select, the shell startup file hint and issue #236's
// Tell sessions about skydeck doctor and New sessions start in in The window;
// Web addresses in replies in Links), under plain labels; every
// key it names is a changeable one of the server's table, a choice's words name exactly the values
// the server takes and a switch's two sides the two it takes (of a key that is true or false, the
// texts of the two), so the page decides no rule (S2 4.3);
// the screen's Advanced holds every other key, and its button counts them.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SETTINGS } from '../../src/window/settings.ts';
import type { SettingKey } from '../../src/window/settings.ts';
import { SHORT, SHORT_KEYS } from '../../web/settings-short.js';
import { advancedText } from '../../web/settings-text.js';

const isKey = (key: string): key is SettingKey => Object.hasOwn(SETTINGS, key);

test('four groups, fifteen controls, in this order, under plain labels', () => {
  assert.deepEqual(
    SHORT.map((group) => [group.title, group.entries.map((entry) => entry.label)]),
    [
      ['Appearance', ['Mode', 'Colour theme', 'Icon']],
      ['Links', ['Open links in', 'Web addresses in replies', 'Ticket address']],
      [
        'The window',
        [
          'Keep WSL running',
          'Typed commands start sessions in',
          'Copy on select',
          'Shell startup file hint',
          'Tell sessions about skydeck doctor',
          'New sessions start in',
          'New sessions’ permission mode',
          'New sessions’ model',
        ],
      ],
      ['Updates', ['Check for updates']],
    ],
  );
  assert.deepEqual(
    SHORT.flatMap((group) =>
      group.entries.map((entry) => ('key' in entry ? entry.key : entry.local)),
    ),
    [
      'mode',
      'palette',
      'window.icon',
      'window.links',
      'window.webAddresses',
      'ticketUrl',
      'window.keepAlive',
      'terminal',
      'window.copyOnSelect',
      'window.envHint',
      'window.sessionHint',
      'window.newDir',
      'window.newMode',
      'window.newModel',
      'window.updateCheck',
    ],
  );
  assert.deepEqual(
    SHORT.map((group) => group.id),
    ['appearance', 'links', 'window', 'updates'],
  );
});

test('no label is a key name, and a hint is one short line', () => {
  for (const group of SHORT) {
    for (const entry of group.entries) {
      assert.ok(!isKey(entry.label), entry.label);
      assert.ok(!/[.{}]/.test(entry.label), `${entry.label}: plain words`);
      if (entry.hint !== null) {
        assert.ok(entry.hint.length <= 60, `${entry.label}: ${entry.hint.length} characters`);
        assert.doesNotMatch(entry.hint, /\n/);
      }
    }
  }
  // A hint only where the label alone would mislead.
  assert.deepEqual(
    SHORT.flatMap((group) => group.entries.filter((entry) => entry.hint !== null)).map(
      (entry) => entry.label,
    ),
    // Copy on select: its group is the window's, whose list and header text it does not copy.
    // Mode (issue #204): Claude Code's own colours follow it only with its /theme at Auto.
    // Web addresses in replies: a session already running keeps how it was started.
    // Shell startup file hint: which file, and newer than what (the window's environment).
    // Tell sessions about skydeck doctor: when (a session's start) and how (one line of context).
    [
      'Mode',
      'Colour theme',
      'Icon',
      'Web addresses in replies',
      'Ticket address',
      'Typed commands start sessions in',
      'Copy on select',
      'Shell startup file hint',
      'Tell sessions about skydeck doctor',
      'New sessions start in',
      'New sessions’ permission mode',
    ],
  );
});

test('every key is a changeable one of the server’s table, named once, its control the server’s', () => {
  const keys = SHORT.flatMap((group) =>
    group.entries.flatMap((entry) => ('key' in entry ? [entry] : [])),
  );
  assert.equal(new Set(keys.map((entry) => entry.key)).size, keys.length, 'each once');
  assert.deepEqual(
    [...SHORT_KEYS],
    keys.map((entry) => entry.key),
  );
  for (const entry of keys) {
    assert.ok(isKey(entry.key), `${entry.key} is a key of the server's table`);
    const row = SETTINGS[entry.key];
    assert.equal(row.kind, 'change', `${entry.key} is changed in the window`);
    if (entry.control === 'choice') {
      assert.equal(row.control, 'choice', entry.key);
      assert.deepEqual(
        Object.keys(entry.words),
        row.nullable ? ['', ...row.choices] : [...row.choices],
        `${entry.key}: every value, in order, after '' for null when it may be null`,
      );
      for (const word of Object.values(entry.words)) assert.notEqual(word, '');
    } else if (entry.control === 'switch' && row.control === 'switch') {
      // A key that is true or false: the sides are the texts of the two, which the page sends as
      // the values themselves (settings-text.js valueToSend).
      assert.deepEqual([entry.on, entry.off], ['true', 'false'], entry.key);
    } else if (entry.control === 'switch') {
      assert.equal(row.control, 'choice', entry.key);
      assert.deepEqual(
        [entry.on, entry.off].sort(),
        [...row.choices].sort(),
        `${entry.key}: the two sides are the two values`,
      );
    } else {
      assert.equal(row.control, 'text', entry.key);
    }
  }
  assert.deepEqual(
    keys.map((entry) => [entry.key, entry.control]),
    [
      ['window.icon', 'choice'],
      ['window.links', 'choice'],
      ['window.webAddresses', 'choice'],
      ['ticketUrl', 'text'],
      ['window.keepAlive', 'switch'],
      ['terminal', 'choice'],
      ['window.copyOnSelect', 'switch'],
      ['window.envHint', 'switch'],
      ['window.sessionHint', 'switch'],
      ['window.newDir', 'text'],
      ['window.newMode', 'choice'],
      ['window.newModel', 'choice'],
      ['window.updateCheck', 'choice'],
    ],
  );
  const keepAlive = keys.find((entry) => entry.key === 'window.keepAlive');
  assert.ok(keepAlive?.control === 'switch');
  assert.deepEqual([keepAlive.on, keepAlive.off], ['wsl', 'off'], 'on keeps WSL running');
  const updateCheck = keys.find((entry) => entry.key === 'window.updateCheck');
  assert.ok(updateCheck?.control === 'choice');
  assert.deepEqual(
    Object.entries(updateCheck.words),
    [
      ['off', 'Off'],
      ['15min', 'Every 15 minutes'],
      ['hourly', 'Every hour'],
      ['daily', 'Every day'],
    ],
    'how often, in the order of the server’s table',
  );
  const copyOnSelect = keys.find((entry) => entry.key === 'window.copyOnSelect');
  assert.ok(copyOnSelect?.control === 'switch');
  assert.deepEqual([copyOnSelect.on, copyOnSelect.off], ['true', 'false'], 'on copies');
  assert.equal(SETTINGS['window.copyOnSelect'].control, 'switch');
  const envHint = keys.find((entry) => entry.key === 'window.envHint');
  assert.ok(envHint?.control === 'switch');
  assert.deepEqual([envHint.on, envHint.off], ['on', 'off'], 'on shows the bar');
  assert.equal(envHint.hint, "A bar when one is newer than the window's environment.");
  const sessionHint = keys.find((entry) => entry.key === 'window.sessionHint');
  assert.ok(sessionHint?.control === 'switch');
  assert.deepEqual([sessionHint.on, sessionHint.off], ['on', 'off'], 'on tells the session');
  assert.equal(sessionHint.hint, 'One line of context when a session starts in the window.');
  const webAddresses = keys.find((entry) => entry.key === 'window.webAddresses');
  assert.ok(webAddresses?.control === 'choice');
  assert.deepEqual(Object.entries(webAddresses.words), [
    ['links', 'As links'],
    ['text', 'As plain text'],
  ]);
  const icon = keys.find((entry) => entry.key === 'window.icon');
  assert.ok(icon?.control === 'choice');
  assert.deepEqual(Object.entries(icon.words), [
    ['blue', 'Blue'],
    ['ember', 'Ember'],
  ]);
});

test("New sessions' permission mode and model: Claude's default first, every mode and model in plain words, Allow everything named so and its hint", () => {
  const mode = SHORT.flatMap((group) => group.entries).find(
    (entry) => 'key' in entry && entry.key === 'window.newMode',
  );
  assert.ok(mode !== undefined && 'key' in mode && mode.control === 'choice');
  assert.deepEqual(Object.entries(mode.words), [
    ['', 'Claude’s default'],
    ['manual', 'Ask before each action (manual)'],
    ['acceptEdits', 'Accept edits'],
    ['plan', 'Plan first'],
    ['auto', 'Auto, with safety checks'],
    ['dontAsk', 'Deny what would ask (dontAsk)'],
    ['bypassPermissions', 'Allow everything (bypass permissions)'],
  ]);
  assert.equal(mode.hint, 'Allow everything skips every permission prompt.');
  const model = SHORT.flatMap((group) => group.entries).find(
    (entry) => 'key' in entry && entry.key === 'window.newModel',
  );
  assert.ok(model !== undefined && 'key' in model && model.control === 'choice');
  assert.deepEqual(Object.entries(model.words), [
    ['', 'Claude’s default'],
    ['fable', 'Fable'],
    ['opus', 'Opus'],
    ['sonnet', 'Sonnet'],
    ['haiku', 'Haiku'],
    ['opusplan', 'Opus to plan, Sonnet to work (opusplan)'],
  ]);
});

test('Advanced holds every other key of the server’s table: 14 today, counted on its button', () => {
  const rest = Object.keys(SETTINGS).filter((key) => !SHORT_KEYS.has(key));
  assert.equal(rest.length, 14);
  assert.ok(rest.includes('groupPattern'), 'the group pattern went to Advanced');
  assert.equal(advancedText(14), 'Advanced (14 more settings)');
  assert.equal(advancedText(1), 'Advanced (1 more setting)');
});
