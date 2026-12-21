/**
 * The chat composer's `send` (fork plan unit 3, S2 12.6): a prompt typed into the terminal of a
 * session of the window. The text exists only in memory: it is never stored, logged or echoed.
 */
import type { Clock } from '../platform/types.ts';
import { RESTARTING } from './end-session.ts';
import type { TerminalHub } from './hub.ts';

/** Ctrl+U twice: clears Claude's draft. */
export const CLEAR_DRAFT = '\x15\x15';
export const PASTE_START = '\x1b[200~';
export const PASTE_END = '\x1b[201~';
/** The wait between the paste and Enter, so that Claude has taken the paste. */
export const ENTER_DELAY_MS = 500;

export type SendRefusal = 'empty' | 'unknown' | 'not-running' | 'restarting' | 'waiting' | 'closed';

export type SendOutcome = { ok: true } | { ok: false; kind: SendRefusal; error: string };

export const SEND_REFUSALS: Readonly<Record<SendRefusal, string>> = {
  empty: 'there is nothing to send',
  unknown: 'this terminal is no longer there',
  'not-running': 'this session does not run in this terminal now',
  restarting: RESTARTING,
  waiting: 'Claude waits for an answer; answer it in the terminal first',
  closed: 'the terminal does not take input now',
};

const LINE_ENDS = /\r\n?/g;
const CONTROLS = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

/**
 * The text as it goes into the paste: line ends are LF, every control character but LF and tab
 * (so also ESC, which could end the paste) is dropped, the ends are trimmed.
 * @param text the prompt as typed
 */
export function cleanPrompt(text: string): string {
  return text.replace(LINE_ENDS, '\n').replace(CONTROLS, '').trim();
}

export interface SendsDeps {
  hub: Pick<TerminalHub, 'list' | 'input'>;
  clock: Pick<Clock, 'after'>;
  /** The live status of a session at the server's last look; null when unknown. */
  status(sessionId: string): string | null;
  log: (line: string) => void;
}

export interface Sends {
  send(term: string, text: string): Promise<SendOutcome>;
}

function refused(kind: SendRefusal): SendOutcome {
  return { ok: false, kind, error: SEND_REFUSALS[kind] };
}

/**
 * Sends to one terminal run in order, so that two prompts never interleave their bytes.
 * @param deps the registry, the clock and the live status
 */
export function createSends(deps: SendsDeps): Sends {
  const encoder = new TextEncoder();
  const tails = new Map<string, Promise<unknown>>();

  function gate(term: string): SendRefusal | null {
    const info = deps.hub.list().find((one) => one.id === term);
    if (info === undefined) return 'unknown';
    if (info.restarting === true) return 'restarting';
    if (info.state !== 'running') return 'not-running';
    return deps.status(info.sessionId ?? info.expectedSessionId) === 'waiting' ? 'waiting' : null;
  }

  async function deliver(term: string, clean: string): Promise<SendOutcome> {
    const blocked = gate(term);
    if (blocked !== null) return refused(blocked);
    const paste = encoder.encode(`${CLEAR_DRAFT}${PASTE_START}${clean}${PASTE_END}`);
    if (deps.hub.input(term, paste) !== 'ok') return refused('closed');
    await new Promise<void>((resolve) => deps.clock.after(ENTER_DELAY_MS, resolve));
    if (deps.hub.input(term, encoder.encode('\r')) !== 'ok') {
      deps.log(`send ${term}: the terminal closed before Enter`);
      return refused('closed');
    }
    return { ok: true };
  }

  return {
    send(term, text) {
      const clean = cleanPrompt(text);
      if (clean === '') return Promise.resolve(refused('empty'));
      const run = (tails.get(term) ?? Promise.resolve()).then(() => deliver(term, clean));
      const tail = run.catch(() => {});
      tails.set(term, tail);
      void tail.then(() => {
        if (tails.get(term) === tail) tails.delete(term);
      });
      return run;
    },
  };
}
