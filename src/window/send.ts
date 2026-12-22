/**
 * The chat composer's `send` (fork plan unit 3, S2 12.6): a prompt typed into the terminal of a
 * session of the window, only while that terminal shows Claude Code's empty input box, and Enter
 * only once the box shows the text and nothing else changed. The text exists only in memory: it is
 * never stored, logged or echoed.
 */
import { readPromptScreen } from '../claude/prompt-screen.ts';
import type { InputBox, PromptScreen } from '../claude/prompt-screen.ts';
import type { Clock } from '../platform/types.ts';
import { RESTARTING } from './end-session.ts';
import type { TerminalHub } from './hub.ts';

export const PASTE_START = '\x1b[200~';
export const PASTE_END = '\x1b[201~';
/** How long the box may take to show the pasted text. */
export const SHOW_WAIT_MS = 2000;
/** How often the screen is read while the paste is awaited. */
export const SHOW_POLL_MS = 50;

export type SendRefusal =
  | 'empty'
  | 'unknown'
  | 'not-running'
  | 'restarting'
  | 'no-status'
  | 'waiting'
  | 'dialog'
  | 'menu'
  | 'screen'
  | 'shell'
  | 'draft'
  | 'closed';

export type SendOutcome =
  | { ok: true }
  | { ok: false; kind: SendRefusal; error: string }
  | { ok: false; kind: 'typed'; error: string };

export const SEND_REFUSALS: Readonly<Record<SendRefusal, string>> = {
  empty: 'there is nothing to send',
  unknown: 'this terminal is no longer there',
  'not-running': 'this session does not run in this terminal now',
  restarting: RESTARTING,
  'no-status': "Claude's state cannot be read now; try again in a moment",
  waiting: 'Claude waits for an answer; answer it in the terminal first',
  dialog: 'the terminal shows a question or a dialog; answer it there first',
  menu: 'the terminal shows a menu or a search; close it there first',
  screen: "the terminal does not show Claude's prompt; look at it first",
  shell: "the terminal's prompt is in shell mode (!); leave it there first",
  draft: 'the terminal has a draft; send it or clear it there',
  closed: 'the terminal does not take input now',
};

/** Why a typed text was not sent: what the last look found. */
type Stop = 'dialog' | 'menu' | 'screen' | 'waiting' | 'changed' | 'stopped' | 'unseen';

const STOPS: Readonly<Record<Stop, string>> = {
  dialog: 'Claude opened a question or a dialog',
  menu: 'the terminal shows a menu',
  screen: "the terminal no longer shows Claude's prompt",
  waiting: 'Claude waits for an answer',
  changed: 'the session in the terminal changed',
  stopped: 'the session stopped running in the terminal',
  unseen: 'the text did not show in the prompt in time',
};

const LINE_ENDS = /\r\n?/g;
const CONTROLS = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;
const PASTED = /^\[Pasted text #\d+(?: \+(\d+) lines?)?\]$/;

/**
 * The text as it goes into the paste: line ends are LF, every control character but LF and tab
 * (so also ESC, which could end the paste) is dropped, the ends are trimmed.
 * @param text the prompt as typed
 */
export function cleanPrompt(text: string): string {
  return text.replace(LINE_ENDS, '\n').replace(CONTROLS, '').trim();
}

export interface SendsDeps {
  hub: Pick<TerminalHub, 'list' | 'input'> & Required<Pick<TerminalHub, 'screenRows'>>;
  clock: Pick<Clock, 'after'>;
  /** A session's live status read now (not at the last tick); null: it has no live file. */
  live(sessionId: string): { status: string | null } | null;
  log: (line: string) => void;
}

export interface Sends {
  send(term: string, text: string): Promise<SendOutcome>;
}

/** Who holds the terminal: its session and its program. */
interface Owner {
  sessionId: string;
  pid: number | null;
}

type Look = { refusal: SendRefusal } | { owner: Owner; screen: PromptScreen };

function refused(kind: SendRefusal): SendOutcome {
  return { ok: false, kind, error: SEND_REFUSALS[kind] };
}

function typed(stop: Stop): SendOutcome {
  return {
    ok: false,
    kind: 'typed',
    error: `the text is in the terminal but was not sent: ${STOPS[stop]}; check the terminal`,
  };
}

const squeezed = (text: string): string => text.replace(/\s+/g, '');

/**
 * Whether the box shows `clean`: its text, `!` and a shell command, or a long paste's line, whose
 * `+N lines` is the count of line feeds in the text (as Claude Code counts them).
 */
function shows(box: InputBox, clean: string): boolean {
  const pasted = PASTED.exec(box.text.trim());
  if (pasted !== null) return Number(pasted[1] ?? 0) === clean.split('\n').length - 1;
  const shown = box.mode === 'shell' ? `!${box.text}` : box.text;
  return squeezed(shown) === squeezed(clean);
}

function boxOf(screen: PromptScreen): InputBox | null {
  return screen.kind === 'input' || screen.kind === 'menu' ? screen.box : null;
}

/**
 * Whether Enter now sends `clean`: the box shows it, and nothing is over it but the popup of the
 * slash command it is (Enter runs that command).
 */
function ready(screen: PromptScreen, clean: string): boolean {
  const box = boxOf(screen);
  if (box === null || !shows(box, clean)) return false;
  return (
    screen.kind === 'input' ||
    (screen.kind === 'menu' &&
      screen.pick?.startsWith('/') === true &&
      screen.pick === clean.split(/\s/)[0])
  );
}

function stopOf(screen: PromptScreen): Stop {
  if (screen.kind === 'dialog') return 'dialog';
  if (screen.kind === 'menu') return 'menu';
  return screen.kind === 'unknown' ? 'screen' : 'unseen';
}

/**
 * Sends to one terminal run in order, so that two prompts never interleave their bytes.
 * @param deps the registry, the clock and the live status
 */
export function createSends(deps: SendsDeps): Sends {
  const encoder = new TextEncoder();
  const tails = new Map<string, Promise<unknown>>();
  const wait = (ms: number): Promise<void> =>
    new Promise((resolve) => deps.clock.after(ms, resolve));

  async function look(term: string): Promise<Look> {
    const info = deps.hub.list().find((one) => one.id === term);
    if (info === undefined) return { refusal: 'unknown' };
    if (info.restarting === true) return { refusal: 'restarting' };
    if (info.state !== 'running') return { refusal: 'not-running' };
    const sessionId = info.sessionId ?? info.expectedSessionId;
    const live = deps.live(sessionId);
    if (live === null) return { refusal: 'no-status' };
    if (live.status === 'waiting') return { refusal: 'waiting' };
    const rows = await deps.hub.screenRows(term);
    if (rows === null) return { refusal: 'unknown' };
    return { owner: { sessionId, pid: info.program?.pid ?? null }, screen: readPromptScreen(rows) };
  }

  function before(seen: Look): SendRefusal | Owner {
    if ('refusal' in seen) return seen.refusal;
    const { screen } = seen;
    if (screen.kind === 'dialog') return 'dialog';
    if (screen.kind === 'menu') return 'menu';
    if (screen.kind === 'unknown') return 'screen';
    if (screen.box.mode === 'shell') return 'shell';
    return screen.box.empty ? seen.owner : 'draft';
  }

  /** Reads the screen until the box shows the text, the box is gone, or the wait is over. */
  async function shown(term: string, clean: string): Promise<void> {
    for (let waited = 0; waited < SHOW_WAIT_MS; waited += SHOW_POLL_MS) {
      const rows = await deps.hub.screenRows(term);
      const screen = readPromptScreen(rows ?? []);
      const box = boxOf(screen);
      if (box === null || shows(box, clean)) return;
      await wait(SHOW_POLL_MS);
    }
  }

  /** The look just before Enter: null when Enter may go, else why not. */
  function after(seen: Look, owner: Owner, clean: string): Stop | 'closed' | null {
    if ('refusal' in seen) {
      if (seen.refusal === 'unknown') return 'closed';
      if (seen.refusal === 'not-running') return 'stopped';
      return seen.refusal === 'waiting' ? 'waiting' : 'changed';
    }
    if (seen.owner.sessionId !== owner.sessionId || seen.owner.pid !== owner.pid) return 'changed';
    return ready(seen.screen, clean) ? null : stopOf(seen.screen);
  }

  async function deliver(term: string, clean: string): Promise<SendOutcome> {
    const owner = before(await look(term));
    if (typeof owner === 'string') return refused(owner);
    if (deps.hub.input(term, encoder.encode(`${PASTE_START}${clean}${PASTE_END}`)) !== 'ok') {
      return refused('closed');
    }
    await shown(term, clean);
    const stop = after(await look(term), owner, clean);
    if (stop === 'closed') {
      deps.log(`send ${term}: the terminal closed before Enter`);
      return refused('closed');
    }
    if (stop !== null) {
      deps.log(`send ${term}: typed, not sent (${stop})`);
      return typed(stop);
    }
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
