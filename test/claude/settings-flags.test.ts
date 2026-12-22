import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';

import { parseSpoolFile } from '../../src/claude/hookinput.ts';
import {
  buildResumeCommand,
  mapSettingsFlags,
  settingsValues,
  withSettings,
} from '../../src/claude/launch.ts';
import type { Deck } from '../../src/sessions/deck.ts';
import { spoolPending, storedSettingsValue } from '../../src/sessions/ingest.ts';
import { S1, T0, testPlatform } from '../helpers/platform.ts';
import { hookInput, spoolName, spoolText } from '../helpers/spool.ts';

const OURS = '/h/.local/state/skydeck/permission-hook.json';

describe('the --settings flags of a launch command', () => {
  test('settingsValues: each value, alone or glued, in order; not a value of another flag', () => {
    assert.deepEqual(
      settingsValues(['claude', '--settings', 'a.json', '--model', 'opus', '--settings={"x":1}']),
      ['a.json', '{"x":1}'],
    );
    assert.deepEqual(settingsValues(['claude', '--', '--settings', 'a.json']), []);
  });

  test('mapSettingsFlags: a value replaced in its own form, a null dropping the flag', () => {
    const argv = ['claude', '--settings', 'a', '-c', '--settings=b'];
    assert.deepEqual(
      mapSettingsFlags(argv, (value) => (value === 'a' ? null : `${value}2`)),
      ['claude', '-c', '--settings=b2'],
    );
  });

  test('withSettings: one --settings, right after the program', () => {
    assert.deepEqual(withSettings(['claude', '--resume', S1, '--settings', 'a'], OURS), [
      'claude',
      '--settings',
      OURS,
      '--resume',
      S1,
    ]);
    assert.deepEqual(withSettings([], OURS), []);
  });
});

describe('what is recorded of a window launch', () => {
  const recorded = (argv: string[], own: (value: string) => string | null) =>
    parseSpoolFile(
      spoolName({ event: 'SessionStart', timeNs: T0, pid: 4242, input: '' }, 1),
      spoolText({
        event: 'SessionStart',
        timeNs: T0,
        pid: 4242,
        argv,
        input: hookInput('SessionStart', S1, { source: 'resume', cwd: '/w' }),
      }),
      () => false,
      own,
    ).argv;

  test('the window’s own file is never stored, so a resume does not pass it on twice', () => {
    const own = (value: string): string | null => (value === OURS ? null : value);
    const argv = recorded(['claude', '--settings', OURS, '--resume', S1, '--model', 'opus'], own);
    assert.deepEqual(argv, ['claude', '--model', 'opus']);
    assert.deepEqual(
      buildResumeCommand({ claudeCommand: 'claude', launch: argv, sessionId: S1, label: null })
        .argv,
      ['claude', '--resume', S1, '--model', 'opus'],
    );
  });

  test('a copy made of the user’s settings is stored as the user’s value', (t) => {
    const { platform, sandbox, places } = testPlatform(t);
    mkdirSync(places.hookSettingsDir, { recursive: true });
    const copy = join(places.hookSettingsDir, 'abcdef012345.json');
    writeFileSync(copy, '{}');
    writeFileSync(join(places.hookSettingsDir, 'abcdef012345.flag'), '/w/mine.json');
    const own = storedSettingsValue({ platform, places } as Deck);
    assert.equal(own(places.hookSettings), null);
    assert.equal(own(copy), '/w/mine.json');
    assert.equal(own(join(places.hookSettingsDir, 'gone.json')), null);
    assert.equal(own(join(sandbox.home, 'other.json')), join(sandbox.home, 'other.json'));
    assert.deepEqual(recorded(['claude', '--settings', copy, '-c'], own), [
      'claude',
      '--settings',
      '/w/mine.json',
    ]);
  });

  test('spoolPending: an event file not ingested yet, not a temporary or a bad one', (t) => {
    const { platform, places } = testPlatform(t);
    const deck = { platform, places } as Deck;
    assert.equal(spoolPending(deck), false);
    mkdirSync(places.badDir, { recursive: true });
    writeFileSync(join(places.spoolDir, '.x.ev.tmp'), '');
    writeFileSync(join(places.badDir, 'y.ev'), '');
    assert.equal(spoolPending(deck), false);
    writeFileSync(join(places.spoolDir, '1-0-1.ev'), '');
    assert.equal(spoolPending(deck), true);
  });
});
