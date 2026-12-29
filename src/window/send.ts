/**
 * The chat composer's `send` (fork plan unit 3, S2 12.6): a prompt typed into the terminal of a
 * session of the window, only while that terminal shows Claude Code's empty input box, and Enter
 * only once the box shows the text and nothing else changed. The text exists only in memory: it is
 * never stored, logged or echoed. The composer's mode control goes the same way (Shift+Tab until the
 * footer shows the mode), and its model change runs here once Claude is idle and the box is empty.
 */
import { CYCLE, cycleModes, FOOTER_NAMES, readLiveMode, SHIFT_TAB } from '../claude/live-mode.ts';
import type { PermissionMode } from '../claude/new-choices.ts';
import { readPromptScreen } from '../claude/prompt-screen.ts';
import type { InputBox, PromptScreen, ScreenRow } from '../claude/prompt-screen.ts';
import type { Clock } from '../platform/types.ts';
import { RESTARTING } from './end-session.ts';
import type { TerminalHub } from './hub.ts';

export const PASTE_START = '\x1b[200~';
export const PASTE_END = '\x1b[201~';
/** How long the box may take to show the pasted text. */
export const SHOW_WAIT_MS = 2000;
/** How often the screen is read while the paste is awaited. */
export const SHOW_POLL_MS = 50;
/** The most Shift+Tabs one mode change writes: once round the longest cycle, and out of dontAsk. */
export const MAX_PRESSES = CYCLE.length + 1;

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

export type ModeRefusal =
  | SendRefusal
  | 'busy'
  | 'no-state'
  | 'no-mode'
  | 'unreachable'
  | 'not-in-cycle'
  | 'not-reached'
  | 'stuck'
  | 'moved';

export type ModeOutcome = { ok: true } | { ok: false; kind: ModeRefusal; error: string };

const MODE_REFUSALS: Readonly<Record<ModeRefusal, string>> = {
  ...SEND_REFUSALS,
  busy: 'Claude is working; change the mode once it is idle',
  'no-state': "Claude's state is not known now; change the mode once it is idle",
  'no-mode': "the terminal does not show Claude's permission mode; look at it first",
  unreachable: 'Shift+Tab does not reach that mode in this session; nothing was pressed',
  'not-in-cycle': 'Shift+Tab does not reach that mode in this session; the mode is as it was',
  'not-reached': 'Shift+Tab did not reach that mode in this session',
  stuck: 'the mode did not change in time; look at the terminal',
  moved: 'the terminal changed while the mode was set; look at the terminal',
};

export type IdleRefusal = SendRefusal | 'busy' | 'no-state' | 'no-mode';

/** The words of the model change's refusals: its own `busy`, the mode's `no-mode`, else send's. */
const MODEL_REFUSALS: Readonly<Record<IdleRefusal, string>> = {
  ...SEND_REFUSALS,
  busy: 'Claude is working; change the model once it is idle',
  'no-state': "Claude's state is not known now; change the model once it is idle",
  'no-mode': MODE_REFUSALS['no-mode'],
};

/** What `whenIdle` found: the terminal's session and the mode its footer shows. */
export interface IdleTerminal {
  sessionId: string;
  mode: PermissionMode;
}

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
const ENDS_IN_FILE = /(?:^|\s)@(?:"[^"\n]*"|\S+)$/;
const PASTED = /^\[Pasted text #\d+(?: \+(\d+) lines?)?\]$/;

/**
 * The text as it goes into the paste: line ends are LF, every control character but LF and tab
 * (so also ESC, which could end the paste) is dropped, the ends are trimmed.
 * @param text the prompt as typed
 */
export function cleanPrompt(text: string): string {
  return text.replace(LINE_ENDS, '\n').replace(CONTROLS, '').trim();
}

/** The clean text as pasted: a space after a last `@<path>` closes Claude Code's list of files. */
export function pasteOf(clean: string): string {
  return ENDS_IN_FILE.test(clean) ? `${clean} ` : clean;
}

export interface SendsDeps {
  hub: Pick<TerminalHub, 'list' | 'input'> & Required<Pick<TerminalHub, 'screenRows'>>;
  clock: Pick<Clock, 'after'>;
  /** A session's live status read now (not at the last tick); null: it has no live file. */
  live(sessionId: string): { status: string | null } | null;
  /** The session's recorded launch flags; null: none recorded. */
  launch(sessionId: string): readonly string[] | null;
  log: (line: string) => void;
}

export interface Sends {
  send(term: string, text: string): Promise<SendOutcome>;
  /** Shift+Tab until the footer shows `mode`, only into an empty box of an idle Claude. */
  mode(term: string, mode: PermissionMode): Promise<ModeOutcome>;
  /** Runs `job` only while Claude is idle, the box is empty and the footer names a mode, in order. */
  whenIdle<T>(
    term: string,
    job: (idle: IdleTerminal) => Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false; kind: IdleRefusal; error: string }>;
  /** The mode the terminal's footer shows now; null: no input box, or a footer without one. */
  liveMode(term: string): Promise<PermissionMode | null>;
}

/** Who holds the terminal: its session and its program. */
interface Owner {
  sessionId: string;
  pid: number | null;
}

type Look =
  | { refusal: SendRefusal }
  | { owner: Owner; screen: PromptScreen; rows: ScreenRow[]; status: string | null };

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

/** Why Claude is not idle for a mode or a model change: `busy`, or its state not known. */
function notIdle(status: string | null): 'busy' | 'no-state' | null {
  if (status === 'idle') return null;
  return status === 'busy' ? 'busy' : 'no-state';
}

/** Why a mode change stops after a Shift+Tab whose screen refuses the next one. */
function stepRefusal(kind: ModeRefusal): ModeRefusal {
  return kind === 'no-mode' || kind === 'busy' || kind === 'no-state' ? 'moved' : kind;
}

/** Why a mode change stops after a Shift+Tab that left `was`; null: it goes on. */
function stepStop(
  next: { owner: Owner; mode: PermissionMode },
  owner: Owner,
  was: PermissionMode,
  start: PermissionMode,
): ModeRefusal | null {
  if (next.owner.sessionId !== owner.sessionId || next.owner.pid !== owner.pid) return 'moved';
  if (next.mode === was) return 'stuck';
  return next.mode === start ? 'not-in-cycle' : null;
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
    return {
      owner: { sessionId, pid: info.program?.pid ?? null },
      screen: readPromptScreen(rows),
      rows,
      status: live.status,
    };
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
    if (
      deps.hub.input(term, encoder.encode(`${PASTE_START}${pasteOf(clean)}${PASTE_END}`)) !== 'ok'
    ) {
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

  const modeRefused = (kind: ModeRefusal): Extract<ModeOutcome, { ok: false }> => ({
    ok: false,
    kind,
    error: MODE_REFUSALS[kind],
  });

  /** The owner and the mode when Shift+Tab may go now: an empty box of an idle Claude. */
  function modeReady(seen: Look): ModeRefusal | { owner: Owner; mode: PermissionMode } {
    if ('refusal' in seen) return seen.refusal;
    const owner = before(seen);
    if (typeof owner === 'string') return owner;
    const idle = notIdle(seen.status);
    if (idle !== null) return idle;
    const mode = readLiveMode(seen.rows);
    return mode === null ? 'no-mode' : { owner, mode };
  }

  /** Reads the footer until it no longer shows `from`, or the wait is over. */
  async function left(term: string, from: PermissionMode): Promise<void> {
    for (let waited = 0; waited < SHOW_WAIT_MS; waited += SHOW_POLL_MS) {
      if (readLiveMode((await deps.hub.screenRows(term)) ?? []) !== from) return;
      await wait(SHOW_POLL_MS);
    }
  }

  /** A stop's refusal; it names the mode on now when that is not the one the change began in. */
  function stopped(kind: ModeRefusal, now: PermissionMode, start: PermissionMode): ModeOutcome {
    const refusal = modeRefused(kind);
    if (now === start) return refusal;
    return { ...refusal, error: `${refusal.error}; now the mode is ${FOOTER_NAMES[now]}` };
  }

  /** The mode the footer of `seen` shows when `owner` still holds the terminal; else `last`. */
  function modeNow(seen: Look, owner: Owner, last: PermissionMode): PermissionMode {
    if ('refusal' in seen) return last;
    if (seen.owner.sessionId !== owner.sessionId || seen.owner.pid !== owner.pid) return last;
    return readLiveMode(seen.rows) ?? last;
  }

  async function switchMode(term: string, target: PermissionMode): Promise<ModeOutcome> {
    const first = modeReady(await look(term));
    if (typeof first === 'string') return modeRefused(first);
    const { owner } = first;
    const start = first.mode;
    if (!cycleModes(deps.launch(owner.sessionId), start).includes(target)) {
      return modeRefused('unreachable');
    }
    let mode = start;
    for (let press = 0; press < MAX_PRESSES && mode !== target; press++) {
      if (deps.hub.input(term, encoder.encode(SHIFT_TAB)) !== 'ok') {
        return stopped('closed', mode, start);
      }
      await left(term, mode);
      const seen = await look(term);
      const next = modeReady(seen);
      const kind =
        typeof next === 'string' ? stepRefusal(next) : stepStop(next, owner, mode, start);
      if (kind !== null) {
        deps.log(`mode ${term}: stopped (${kind})`);
        return stopped(kind, modeNow(seen, owner, mode), start);
      }
      if (typeof next !== 'string') mode = next.mode;
    }
    return mode === target ? { ok: true } : stopped('not-reached', mode, start);
  }

  async function idleRun<T>(
    term: string,
    job: (idle: IdleTerminal) => Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false; kind: IdleRefusal; error: string }> {
    const seen = await look(term);
    const owner = before(seen);
    const refuse = (kind: IdleRefusal) => ({
      ok: false as const,
      kind,
      error: MODEL_REFUSALS[kind],
    });
    if (typeof owner === 'string') return refuse(owner);
    if ('refusal' in seen) return refuse(seen.refusal);
    const idle = notIdle(seen.status);
    if (idle !== null) return refuse(idle);
    const mode = readLiveMode(seen.rows);
    if (mode === null) return refuse('no-mode');
    const value = await job({ sessionId: owner.sessionId, mode });
    return { ok: true, value };
  }

  /** Runs `job` after every earlier one of the terminal, so that two never interleave bytes. */
  function queued<T>(term: string, job: () => Promise<T>): Promise<T> {
    const run = (tails.get(term) ?? Promise.resolve()).then(job);
    const tail = run.catch(() => {});
    tails.set(term, tail);
    void tail.then(() => {
      if (tails.get(term) === tail) tails.delete(term);
    });
    return run;
  }

  return {
    send(term, text) {
      const clean = cleanPrompt(text);
      if (clean === '') return Promise.resolve(refused('empty'));
      return queued(term, () => deliver(term, clean));
    },
    mode(term, mode) {
      return queued(term, () => switchMode(term, mode));
    },
    whenIdle(term, job) {
      return queued(term, () => idleRun(term, job));
    },
    async liveMode(term) {
      const rows = await deps.hub.screenRows(term);
      if (rows === null || readPromptScreen(rows).kind !== 'input') return null;
      return readLiveMode(rows);
    },
  };
}
