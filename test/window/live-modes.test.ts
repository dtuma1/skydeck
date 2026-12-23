import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { PermissionMode } from '../../src/claude/new-choices.ts';
import type { TerminalInfo } from '../../src/window/hub.ts';
import { createLiveModes } from '../../src/window/live-modes.ts';
import { S1, S2 } from '../helpers/platform.ts';

const TERM_A = 'aaaaaaaaaaaa';
const TERM_B = 'bbbbbbbbbbbb';
const PLAIN = ['manual', 'acceptEdits', 'plan', 'auto'];

const terminal = (id: string, sessionId: string, state = 'running'): TerminalInfo =>
  ({ id, sessionId, expectedSessionId: sessionId, state }) as TerminalInfo;

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

function setup() {
  const footers = new Map<string, PermissionMode | null>();
  const watched = new Set<string>([S1]);
  const launches = new Map<string, string[]>();
  let terminals = [terminal(TERM_A, S1), terminal(TERM_B, S2)];
  const reads: string[] = [];
  let pushes = 0;
  const modes = createLiveModes({
    hub: { list: () => terminals },
    read: (term) => {
      reads.push(term);
      return Promise.resolve(footers.get(term) ?? null);
    },
    watched: (session) => watched.has(session),
    launch: (session) => launches.get(session) ?? null,
    changed: () => {
      pushes += 1;
    },
    log: () => {},
  });
  return {
    modes,
    footers,
    watched,
    launches,
    reads,
    pushes: () => pushes,
    set terminals(next: TerminalInfo[]) {
      terminals = next;
    },
  };
}

describe('live modes', () => {
  test("only a running terminal whose session's chat is watched is read; a change pushes the lists once", async () => {
    const s = setup();
    s.footers.set(TERM_A, 'plan');
    s.footers.set(TERM_B, 'auto');
    s.modes.look();
    await settle();
    assert.deepEqual(s.reads, [TERM_A]);
    assert.deepEqual(s.modes.payload(TERM_A), { mode: 'plan', modes: PLAIN });
    assert.equal(s.modes.payload(TERM_B), undefined);
    assert.equal(s.pushes(), 1);
    s.modes.look();
    await settle();
    assert.equal(s.pushes(), 1, 'the same mode pushes nothing');
  });

  test('a read without a mode keeps the last one; a launch that allows bypass offers it', async () => {
    const s = setup();
    s.launches.set(S1, ['claude', '--allow-dangerously-skip-permissions']);
    s.footers.set(TERM_A, 'acceptEdits');
    s.modes.look();
    await settle();
    s.footers.set(TERM_A, null);
    s.modes.look();
    await settle();
    assert.deepEqual(s.modes.payload(TERM_A), {
      mode: 'acceptEdits',
      modes: ['manual', 'acceptEdits', 'plan', 'bypassPermissions', 'auto'],
    });
  });

  test('nothing read yet: the mode is null and the plain cycle is offered', async () => {
    const s = setup();
    s.modes.look();
    await settle();
    assert.deepEqual(s.modes.payload(TERM_A), { mode: null, modes: PLAIN });
  });

  test('a chat no longer watched, or a terminal that ended, is forgotten and the lists go out', async () => {
    const s = setup();
    s.footers.set(TERM_A, 'plan');
    s.modes.look();
    await settle();
    s.watched.clear();
    s.modes.look();
    assert.equal(s.modes.payload(TERM_A), undefined);
    assert.equal(s.pushes(), 2);

    s.watched.add(S1);
    s.modes.look();
    await settle();
    s.terminals = [terminal(TERM_A, S1, 'ended')];
    s.modes.look();
    assert.equal(s.modes.payload(TERM_A), undefined);
  });

  test('again() after a mode act reads once more, also when a read was in flight', async () => {
    const s = setup();
    s.footers.set(TERM_A, 'manual');
    s.modes.look();
    s.footers.set(TERM_A, 'plan');
    s.modes.again(TERM_A);
    await settle();
    await settle();
    assert.deepEqual(s.reads, [TERM_A, TERM_A]);
    assert.equal(s.modes.payload(TERM_A)?.mode, 'plan');
    s.modes.again(TERM_B);
    await settle();
    assert.deepEqual(s.reads, [TERM_A, TERM_A], 'a terminal that does not count is not read');
  });

  test("the read once more takes the terminal's session as it is then, not as it was", async () => {
    const s = setup();
    s.watched.add(S2);
    s.launches.set(S2, ['claude', '--allow-dangerously-skip-permissions']);
    s.footers.set(TERM_A, 'plan');
    s.modes.look();
    s.terminals = [terminal(TERM_A, S2)];
    s.modes.again(TERM_A);
    await settle();
    await settle();
    assert.deepEqual(s.modes.payload(TERM_A), {
      mode: 'plan',
      modes: ['manual', 'acceptEdits', 'plan', 'bypassPermissions', 'auto'],
    });
  });
});
