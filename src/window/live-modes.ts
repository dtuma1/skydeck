/**
 * S2 12.6: the permission mode of each running terminal of the window whose session's chat a page
 * watches, read from its footer on the tick and after each mode act, for the lists' terminals.
 * A read that finds no mode keeps the last one: a footer shows other lines for a while.
 */
import { cycleModes } from '../claude/live-mode.ts';
import type { PermissionMode } from '../claude/new-choices.ts';
import type { TerminalHub } from './hub.ts';
import type { TerminalPayload } from './protocol.ts';

export type LiveModePayload = NonNullable<TerminalPayload['liveMode']>;

export interface LiveModesDeps {
  hub: Pick<TerminalHub, 'list'>;
  /** The mode the terminal's footer shows now; null: none. */
  read(term: string): Promise<PermissionMode | null>;
  /** Whether a page watches the session's main chat. */
  watched(session: string): boolean;
  /** The session's recorded launch flags; null: none recorded. */
  launch(session: string): readonly string[] | null;
  /** A terminal's payload changed: the lists go out again. */
  changed(): void;
  log: (line: string) => void;
}

export interface LiveModes {
  /** Reads the footer of every terminal that counts, and forgets the rest. */
  look(): void;
  /** Reads the footer of `term` again now (a mode act ended). */
  again(term: string): void;
  /** What the lists say of `term`; undefined: nothing read. */
  payload(term: string): LiveModePayload | undefined;
}

const same = (a: LiveModePayload | undefined, b: LiveModePayload): boolean =>
  a !== undefined && a.mode === b.mode && a.modes.join() === b.modes.join();

/**
 * @param deps the hub, the footer read, the watched chats, the launches and the lists' push
 */
export function createLiveModes(deps: LiveModesDeps): LiveModes {
  const held = new Map<string, LiveModePayload>();
  const reading = new Set<string>();
  /** The terminals read again once their read in flight ends: it may have started too early. */
  const later = new Set<string>();

  function counts(): Map<string, string> {
    const terms = new Map<string, string>();
    for (const term of deps.hub.list()) {
      const session = term.sessionId ?? term.expectedSessionId;
      if (term.state === 'running' && deps.watched(session)) terms.set(term.id, session);
    }
    return terms;
  }

  function read(term: string, session: string, again = false): void {
    if (reading.has(term)) {
      if (again) later.add(term);
      return;
    }
    reading.add(term);
    deps
      .read(term)
      .then((mode) => {
        if (!counts().has(term)) return;
        const last = held.get(term);
        const shown = mode ?? last?.mode ?? null;
        const next = { mode: shown, modes: cycleModes(deps.launch(session), shown) };
        if (same(last, next)) return;
        held.set(term, next);
        deps.changed();
      })
      .catch(() => {
        deps.log(`mode ${term}: the footer was not read`);
      })
      .finally(() => {
        reading.delete(term);
        if (!later.delete(term)) return;
        const now = counts().get(term);
        if (now !== undefined) read(term, now);
      });
  }

  return {
    look() {
      const terms = counts();
      let dropped = false;
      for (const term of held.keys()) {
        if (!terms.has(term)) dropped = held.delete(term) || dropped;
      }
      for (const [term, session] of terms) read(term, session);
      if (dropped) deps.changed();
    },
    again(term) {
      const session = counts().get(term);
      if (session !== undefined) read(term, session, true);
    },
    payload: (term) => held.get(term),
  };
}
