/**
 * The server's side of every keeper (S2 7.1–7.8, 8.1, 8.2.4, 10.1, 14; plan task 16): spawning
 * keepers, claiming them, rebuilding each screen from snapshot and tail, keeping each screen side
 * live, forwarding records to attached sinks in stream order, parking, and what a gap, an exit, a
 * lost keeper and a reconnection mean. It implements `TerminalHub` for the pages (A1).
 *
 * It never decides whether a program may start (`start` and `refuse` are for the window terminal,
 * task 21) and knows nothing of sessions beyond the keeper's `meta` and what `setSession` tells it.
 *
 * Record numbers: the keeper numbers its records from 1 (S2 8.1). After a claim the snapshot
 * covers records up to `snapSeq` and the tail brings the stream to the hello's `seq`. The server
 * counts every record it hands to the screen side; a park names the last record its snapshot
 * covers. The tail's first record is the hello's `tailFrom` (ruled, task 16): `snapSeq + 1`, or
 * later when the keeper dropped records (gap), so the count is exact after a gap too.
 */
import { dirname } from 'node:path';

import type { Ns, Platform } from '../platform/types.ts';
import {
  decodeSnapshot,
  encodeResize,
  encodeSnapshot,
  KEEPER_PROTOCOL,
  keeperEnds,
  MAX_PAYLOAD,
} from './frames.ts';
import { isShellHello, parseExit, parseHello, parseResize, parseStarted } from './frames.ts';
import type {
  Frame,
  KeeperExit,
  KeeperHello,
  KeeperMeta,
  KeeperSpec,
  KeeperStarted,
  ShellHello,
  ShellMeta,
  ShellSpec,
} from './frames.ts';
import type {
  ShellInfo,
  SlotHold,
  StreamSink,
  TerminalHub,
  TerminalInfo,
  TerminalState,
} from './hub.ts';
import { isBusy } from './busy.ts';
import { claimKeeper } from './keeper-link.ts';
import { lostProgramMayRun } from './mapping.ts';
import type { KeeperLink } from './keeper-link.ts';
import { parsePidLine, pidLineState } from './pidline.ts';
import type { ThemePayload } from './protocol.ts';
import { keepersThatMayLive, listKeeperLines, removeDeadKeeperFiles } from './runtime.ts';
import type { RuntimeFiles } from './runtime.ts';
import type { ScreenRow } from '../claude/prompt-screen.ts';
import { createScreen } from './screen.ts';
import type { ScreenSide } from './screen.ts';
import type { XtermModules } from './xterm.ts';

export interface RegistryEvents {
  /** A hello arrived. `origin`: 'spawned' — the hello that resolved spawn() within its 5 s (the
   *  caller of spawn decides about G); 'late' — after spawn() rejected with 'no-hello'; 'found' —
   *  after rediscover() or a reconnect. Only 'late' and 'found' hellos with started false go
   *  through decideFoundKeeper (task 23). */
  hello(term: TerminalInfo, hello: KeeperHello, origin: 'spawned' | 'late' | 'found'): void;
  started(term: TerminalInfo, started: KeeperStarted): void;
  /** A lost keeper sent no X: its exit is made up (ruled) — a started program
   *  `{ code: null, signal: 1 }` (SIGHUP, S2 7.8), one never started `{ code: null, signal: null,
   *  notStarted: 'the keeper ended before the program started' }`. */
  exited(term: TerminalInfo, exit: KeeperExit, lost: boolean): void;
}

export interface RegistryDeps {
  platform: Platform;
  files: RuntimeFiles;
  xterm: XtermModules;
  /** S2 16.5: <runtimeDir>/keeper-<build>.py. */
  keeperFile: string;
  keepersLog: string;
  log: (line: string) => void;
  events: RegistryEvents;
  /** F37, F42 (S2 7.6): the slots moved by hand that the store kept, by terminal id
   *  (`window_slots`); null is "no slot although its meta has one", which only a move writes;
   *  absent: none. Applied at each terminal's hello, over the slot of its keeper's meta. */
  movedSlots?: ReadonlyMap<string, number | null>;
  /** F44 (S2 7.6): the terminals whose slot the server withholds that the store kept
   *  (`window_slots_withheld`); absent: none. Applied at each terminal's hello: it takes no slot. */
  withheldSlots?: ReadonlySet<string>;
  /** F37: writes the moved slots, the whole map (empty: none), and (F44) the withheld terminals,
   *  the whole set (empty: none), both in one write; absent, nothing is written. A throw of it
   *  refuses a move (`setSlots`) and a withholding (`withholdSlots`); elsewhere it is logged and
   *  tried again (`flushSlots`). */
  persistSlots?: (moved: ReadonlyMap<string, number | null>, withheld: ReadonlySet<string>) => void;
}

export interface Registry extends TerminalHub {
  /** S2 7.1: `python3 -I <keeperFile>`, detached, cwd /, stdout /dev/null, stderr appended to
   *  keepers.log, the spec on stdin; then claim and attach. Resolves after `hello`; rejects with
   *  KeeperStartError: kind 'python-missing' (S2 14's message), 'path-too-long', 'spawn-failed' —
   *  nothing was started, or the keeper ended; the terminal is forgotten — 'stopping' (ruled by the
   *  plan owner, task 21): the registry was stopped while the keeper it started had not sent its
   *  hello; the terminal is forgotten, but the keeper may live and a later server finds it — or
   *  'no-hello' (none within 5 s): the keeper may still be starting, so the registry KEEPS the
   *  terminal, goes on claiming its socket, and reports its hello through `events.hello` when it
   *  comes. Sends no G. */
  spawn(spec: KeeperSpec): Promise<TerminalInfo>;
  /** S2 7.3: connects to every keeper of terms/ whose .pid line is alive or unknown (ruled:
   *  nothing is removed on unknown); removes dead ones' files. Resolves once each found screen is
   *  rebuilt. */
  rediscover(): Promise<TerminalInfo[]>;
  start(termId: string): void; // G
  refuse(termId: string, reason: string): void; // N
  /** The lowest free slot 1–9, or null (S2 7.6): not held by a listed terminal, nor moved to a
   *  keeper still being found (F37: it keeps its place). F43: a slot is held while the terminal's
   *  program may run; it is free once its exit is applied (ended, not started), a hello says it
   *  exited, or a lost keeper's program may no longer run — the ended terminal stays listed
   *  without one. A terminal is opened with it in its keeper's meta; a slot moved later
   *  (`setSlots`, `giveSlots`), or none, wins over the meta's. */
  nextSlot(): number | null;
  /**
   * Issue #213 (S2 7.1): the opening stamp (`openedNs` of a keeper's meta) for the terminal about
   * to be spawned: the clock's value when it is later than every opening stamp this registry
   * knows — each one it gave, each spawn's meta, each hello's (so also every terminal found again
   * after a restart) —, else the highest of them plus 1 ns. So no two terminals of one server share
   * a stamp, and the stamps rise in opening order also while the clock holds (it never goes back:
   * while the wall clock is behind its last value it gives that value again).
   */
  nextOpenedNs(): Ns;
  /**
   * #189 (S2 7.6): gives the free slots, lowest first, one each to the first of `candidates`
   * (terminal ids in the caller's order: Open's) that may take one — listed, without a slot, its
   * program may run (not ended, lost or not started, no exit waiting to be applied), its slot never
   * freed (F43) and not withheld (F44: its session is parked) —, until none is free. Free is
   * `nextSlot`'s rule (`takenSlots`), so whatever that counts as held is never given. Never takes a
   * slot from a terminal. Nothing while a keeper is still being found (its slot is known only at
   * its hello, so a slot that looks free may be its own): 'finding'; nothing once `stopAll` ran:
   * 'stopping'. The moved slots and the withheld set (F44: as it is, pruned, as every write of the
   * slots outside a move), and the slots given, are written by `write` before any is applied: a
   * write that throws is thrown from here, nothing changed. Nothing to give: nothing written,
   * nothing announced.
   */
  giveSlots(
    candidates: readonly string[],
    write: (
      moved: ReadonlyMap<string, number | null>,
      withheld: ReadonlySet<string>,
      given: ReadonlyMap<string, number>,
    ) => void,
  ): 'ok' | 'finding' | 'stopping';
  /**
   * F37, F42 (S2 7.6, 12.9): gives listed terminals other slots, all at once; null takes a
   * terminal's slot away, and a terminal without one can gain one. Refused, nothing changed:
   * 'changed' when an id is not listed, the values after (none counted) are not the values before
   * in another order, two terminals would end with one slot, or (F43) a slot would go to a terminal
   * whose program is over; 'stopping' once `stopAll` ran. The
   * moved slots are written — by `write` when given (called also when nothing changes: a move
   * writes Open's order), else by `persistSlots` — before any is applied: a write that throws is
   * thrown from here, nothing changed.
   */
  setSlots(
    changes: ReadonlyMap<string, number | null>,
    write?: (moved: ReadonlyMap<string, number | null>) => void,
  ): 'ok' | 'changed' | 'stopping';
  /**
   * F44 (S2 7.6): the listed terminals whose slot is withheld are from now on exactly `termIds` (a
   * terminal whose slot the server withholds: its session is parked; the registry knows no
   * session). Ids not listed, and terminals whose program is over, are ignored. One that enters
   * gives its slot up at once (it holds none, and its moved entry goes); one that leaves takes the
   * lowest free slot, or none while all nine are held (several: by opening time, then id), and its
   * moved entry is that slot when it is not its meta's (null when it has none and its meta has
   * one). Written (`persistSlots`, the moved slots and the withheld set) before anything is
   * applied: a write that throws changes nothing ('failed'), is logged once by kind, and the next
   * call tries again. 'unchanged': nothing enters or leaves, nothing written. 'stopping' once
   * `stopAll` ran. Synchronous: no terminal opens between the reading of the slots and the change.
   */
  withholdSlots(termIds: ReadonlySet<string>): 'ok' | 'unchanged' | 'failed' | 'stopping';
  /** F37: writes the moved slots again when a write outside `setSlots` failed (the server calls it
   *  after every refresh); nothing once stopped. Never throws. */
  flushSlots(): void;
  /** From the mapping (task 21): the session the terminal shows, and "started, not reported". */
  setSession(termId: string, sessionId: string | null, notReported: boolean): void;
  /** S2 5.5: park every terminal, close every connection; keepers keep running. */
  stopAll(): Promise<void>;
  /** F30: the hub's `end`, which the registry always has: `E` on the claim of an endable terminal. */
  end(termId: string): 'ok' | 'cannot' | 'unknown';
  /** Issue #166: the hub's `holdSlot`, which the registry always has. */
  holdSlot(termId: string): SlotHold | null;
  /** Fork plan unit 3: the hub's `screenRows`, which the registry always has. */
  screenRows(termId: string): Promise<ScreenRow[] | null>;
  /**
   * Issue #199 (S2 7.10): the sessions' shells, each while the session terminal it belongs to is
   * listed and it starts, runs or is reconnected to. Never in `list()` nor in `rediscover`'s
   * answer; it has no slot, no session and no event.
   */
  shells(): readonly ShellInfo[];
  /**
   * Issue #199: spawns a session's shell's keeper as `spawn` spawns a terminal's (the same checks
   * and errors, and sends no G), the shell belonging to `spec.meta.of`. Rejects with
   * KeeperStartError kind 'unseen', before anything is started, while a keeper of terms/ that may
   * live and that the registry does not hold is a shell's or cannot be told (it could be that
   * terminal's own shell). `ended` is called once, with the exit, when the shell is forgotten at
   * its exit (or the loss of its keeper).
   */
  spawnShell(spec: ShellSpec, ended?: (exit: KeeperExit) => void): Promise<ShellInfo>;
}

export class KeeperStartError extends Error {
  readonly kind:
    'python-missing' | 'path-too-long' | 'spawn-failed' | 'stopping' | 'no-hello' | 'unseen';
  constructor(kind: KeeperStartError['kind'], message: string) {
    super(message);
    this.name = 'KeeperStartError';
    this.kind = kind;
  }
}

const MiB = 1024 * 1024;
/** S2 7.1: the hello a spawned keeper must send within this time. */
const HELLO_MS = 5000;
/** How often a spawned keeper's socket is tried while it starts. */
const SOCKET_POLL_MS = 50;
/** S2 7.8: a keeper alive but not answering is reconnected to every second. */
const RECONNECT_MS = 1000;
/** S2 7.3, plan task 16: park past 1 MiB of tail, or 30 s after output, since the last park. */
const PARK_BYTES = MiB;
const PARK_MS = 30_000;
/** No park while more than this waits unwritten to the keeper. */
const PARK_UNWRITTEN = MiB;
/**
 * Ruled (review 2): the server stops reading a keeper while more than this many bytes of records
 * wait for the screen side, and reads again below a quarter of it (1 MiB). The keeper then closes
 * the claim at its send cap (S2 7.1 step 7) and the registry rebuilds from snapshot and tail.
 */
const BACKLOG_HIGH = 4 * MiB;
/** Ruled (review 2): a claim whose tail stops coming is given up after this long. */
const TAIL_STALL_MS = 10_000;
/** S2 7.1 step 5: input is refused while more than this waits unwritten to the keeper. */
const INPUT_UNWRITTEN = 4 * MiB;
/** S2 7.1 step 5: the server sends at most 64 KiB per input frame. */
const INPUT_CHUNK = 64 * 1024;
/** Plan 2.3: an N reason is at most 1,024 bytes of UTF-8 (the keeper closes on a longer one). */
const MAX_REASON = 1024;
/** Ruled (task 12's review): a requested size is clamped before it reaches keeper and screen. */
const MAX_COLS = 1000;
const MAX_ROWS = 500;
/** A unix socket path must be shorter than this many bytes (S2 4.2). */
const SOCKET_PATH_LIMIT = 108;
/** The forced redraw's two resizes need a pause between them (stand-in review, #40: ≥ 50 ms). */
const REDRAW_PAUSE_MS = 100;
/** How long stopAll waits for a connection to take its park before it is closed anyway. */
const STOP_WAIT_MS = 2000;

const PYTHON_MISSING =
  'python3 3.9 or newer is needed to open terminals in the window (sudo apt install python3)';
const GAP_TEXT = "part of this terminal's output was lost while skydeck's server was not running";
/** Ruled (review 2, K1): the gap after the server fell behind a flood is not the server's absence. */
const SKIPPED_TEXT =
  "part of this terminal's output was skipped: it came faster than skydeck could show it";
const NEWER_TEXT = 'this terminal was started by a newer skydeck; run skydeck window --restart';
/** A lost keeper that had not started its program: nothing ran (S2 7.8). */
const LOST_BEFORE_START = 'the keeper ended before the program started';
/** SIGHUP: what a lost keeper's program got from its pty (S2 7.8, section 21). */
const SIGHUP = 1;

/** A test setting (A31): a whole number of at least 1 from `SKYDECK_TEST_<name>`, else `fallback`. */
function testNumber(platform: Platform, name: string, fallback: number): number {
  const text = platform.env[`SKYDECK_TEST_${name}`];
  return text !== undefined && /^[1-9][0-9]{0,9}$/.test(text) ? Number(text) : fallback;
}

/** A requested size within 1–1000 columns and 1–500 rows; null for one that is not whole numbers. */
function clampSize(cols: number, rows: number): { cols: number; rows: number } | null {
  if (!Number.isInteger(cols) || !Number.isInteger(rows)) return null;
  return {
    cols: Math.min(Math.max(cols, 1), MAX_COLS),
    rows: Math.min(Math.max(rows, 1), MAX_ROWS),
  };
}

/** `text` cut to at most `limit` bytes of UTF-8, at a character boundary. */
function cutUtf8(text: string, limit: number): Uint8Array {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= limit) return bytes;
  let end = limit;
  while (end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  return bytes.slice(0, end);
}

function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

/** A hello of either kind of terminal: a session terminal's, or a session's shell's (S2 7.10). */
type AnyHello = KeeperHello | ShellHello;

/** A shell's states that `shells()` lists. */
const SHELL_STATES: ReadonlySet<TerminalState> = new Set(['starting', 'running', 'reconnecting']);
/** Issue #199: an ended shell's keeper that sent no exit this long after its `E` is logged once. */
const SHELL_END_LOG_MS = 10_000;
/** Issue #199 (S2 7.10): what the registry logs when it ends a shell (kinds only). */
const SHELL_HUNG_UP = "its session's terminal is over; the shell is hung up";
const SHELL_SECOND = "another shell belongs to its session's terminal; the shell is hung up";
const SHELL_NOT_FOUND = "its session's terminal is not found; the shell is left running";
/** The N reason of a shell that is not started (its keeper shows no one this text). */
const SHELL_NOT_STARTED = 'the shell was not started in time';

/** A sink and where its stream starts: records after `from` (the internal count) reach it. */
interface Attached {
  sink: StreamSink;
  from: number;
  /** Records held back until the attach's promise has been answered (then delivered in order). */
  held: (() => void)[] | null;
}

/** One connection's progress through the claim's answer (S2 8.1). */
interface Claim {
  link: KeeperLink;
  hello: AnyHello | null;
  /** 'hello': nothing yet; 'snapshot': S must come next; 'maybe': S may come next; 'records'. */
  phase: 'hello' | 'snapshot' | 'maybe' | 'records';
  /** Whether a snapshot that comes rebuilds the screen (false: the screen is built already). */
  useS: boolean;
  /** The keeper's number of the last record read on this connection. */
  position: number;
  /** Records up to this keeper number are on the screen already (a reconnect continues it). */
  skipUntil: number;
  /** Resolves when the hello came and the tail is on the screen; the claim's answer. */
  settle: ((ok: boolean) => void) | null;
  /** Frames read on this connection, for the idle check while the tail is replayed. */
  frames: number;
  stopIdle: (() => void) | null;
  /** The server stopped reading this connection (its screen side fell behind) at some point. */
  fellBehind: boolean;
}

interface Term {
  info: TerminalInfo;
  /** The slot of the keeper's meta (the one it was opened with); `info.slot` differs from it once
   *  moved by hand (F37). */
  metaSlot: number | null;
  /** F43: its program is over and its slot was freed: `setSlots` never gives it one again. */
  slotFreed: boolean;
  /** F43: stops the watch that frees a lost terminal's slot once its program may no longer run. */
  lostHold: (() => void) | null;
  /** Issue #166: a restart's hold on its number (`holdSlot`), null while none. */
  hold: Hold | null;
  /**
   * Issue #199: what makes the terminal a session's shell (S2 7.10), null for a session terminal.
   * Its `info` is the registry's own then: no slot, no session, and it never leaves the registry.
   */
  shell: Shell | null;
  /** Issue #199: a session terminal's `meta.shell`, the shell a restart moved to it; null: none. */
  metaShell: string | null;
  /** Whether it is known which kind it is: from the spawn, else from the first hello. */
  kindKnown: boolean;
  hello: AnyHello | null;
  claim: Claim | null;
  screen: ScreenSide | null;
  /** Records handed to the screen side so far (internal count, never reset). */
  count: number;
  /** The keeper's number of the last record handed to the screen side (or that it stands for). */
  keeperSeq: number;
  /** Query answers go to the keeper (false while a claim's tail is replayed). */
  answering: boolean;
  /** The last forwarding step, so that what comes after a record waits for it. */
  last: Promise<void>;
  sinks: Set<Attached>;
  /** Payload bytes of records since the start and at the last park's point. */
  bytes: number;
  parkedAt: number;
  /** The park in progress, if any. */
  parking: Promise<void> | null;
  /** The gap notice the terminal shows (also to a page that attaches later), or null. */
  gap: string | null;
  /** The claim that ended last had fallen behind: a gap the next claim finds is the flood's. */
  behind: boolean;
  reconnect: (() => void) | null;
  forgotten: boolean;
  /** The 'late' or 'found' origin the next hello is reported with ('spawned' while spawn waits). */
  origin: 'spawned' | 'late' | 'found';
  /** Attaches waiting for the screen a claim is rebuilding (restarted by newScreen). */
  waiting: (() => void)[];
  /** The last claim problem logged, so that a keeper that keeps failing logs it once. */
  note: string | null;
  /** Bytes of records handed to the screen side and not applied yet; reading paused above the mark. */
  backlog: number;
  paused: boolean;
  /** A claim started less than a second ago: reconnect attempts are at most one a second. */
  cooling: boolean;
  /** The size the forced redraw goes back to, until it has or a page resized. */
  redrawTo: { cols: number; rows: number; due: boolean } | null;
}

/** Issue #199: what the registry keeps of a session's shell (S2 7.10). */
interface Shell {
  /**
   * The session terminal it belongs to, always sure: the one it was spawned under or a restart
   * moved it to; for a shell found after a server restart null until resolved (`resolveOwner`),
   * then kept, whatever becomes of that terminal (the end rule decides).
   */
  of: string | null;
  /** Its meta's `of`: the session terminal it was opened under. */
  metaOf: string;
  /** Being ended (`endShell`): out of `shells()`, no G, input refused. */
  ending: boolean;
  /** `E` was sent (once). */
  hungUp: boolean;
  /** `N` was sent (once). */
  refused: boolean;
  /** The "not found" line was logged (once). */
  notFoundLogged: boolean;
  /** The listener `spawnShell` was given, told once at the shell's exit; null once told. */
  ended: ((exit: KeeperExit) => void) | null;
}

const newShell = (of: string | null, metaOf: string): Shell => ({
  of,
  metaOf,
  ending: false,
  hungUp: false,
  refused: false,
  notFoundLogged: false,
  ended: null,
});

/** Issue #166: what the registry keeps of a restart's hold (`holdSlot`). */
interface Hold {
  /** The program is over and the slot would have been freed (F43): `release` frees it then. */
  over: boolean;
  /** The next terminal took the slot (`take`). */
  taken: boolean;
  /** The id of the terminal that took it, until that terminal is made (its place). */
  newId: string | null;
}

export function createRegistry(deps: RegistryDeps): Registry {
  const { platform, files, events } = deps;
  const clock = platform.clock;
  const terms = new Map<string, Term>();
  const listeners = new Set<() => void>();
  let theme: ThemePayload | null = null;
  let stopped = false;
  const parkBytes = testNumber(platform, 'PARK_BYTES', PARK_BYTES);
  const parkMs = testNumber(platform, 'PARK_MS', PARK_MS);
  const backlogHigh = testNumber(platform, 'BACKLOG_BYTES', BACKLOG_HIGH);
  const backlogLow = Math.floor(backlogHigh / 4);
  const finding = new Set<string>();
  /** Issue #199: the keepers being found whose `.pid` line says `shell`: they hold no slot. */
  const findingShells = new Set<string>();
  /** Issue #199: shells forgotten at their end whose keeper's files are not gone yet. */
  const endedShells = new Set<string>();
  /** Issue #166: the place among the terminals without a number that a terminal about to be
   *  spawned takes from the terminal a restart held (`take`), by the new terminal's id. */
  const placed = new Map<string, bigint>();
  /** Issue #213: the highest opening stamp known (`nextOpenedNs`), 0 before any. */
  let lastOpenedNs: Ns = 0n;
  const knowOpened = (openedNs: Ns): void => {
    if (openedNs > lastOpenedNs) lastOpenedNs = openedNs;
  };
  /** F37: the slots moved by hand, by terminal id: every live terminal whose slot is not its
   *  meta's, and those the store kept for keepers still being found. F42: null is a slot a move
   *  took away (only a move writes one). */
  let moved = new Map<string, number | null>(deps.movedSlots ?? []);
  /** F44: the terminals whose slot is withheld (`withholdSlots`): each holds no slot, has no moved
   *  entry and takes none at its hello; also those the store kept for keepers still being found. */
  let withheld = new Set<string>(deps.withheldSlots ?? []);
  /** A write of `moved` outside `setSlots` failed: `flushSlots` tries again. */
  let movedDirty = false;
  /** The kind of the last failed write, so that a failure that repeats is logged once. */
  let movedFailure: string | null = null;
  /** F44: the kind of the last failed write of a withholding, logged once while it repeats. */
  let withholdFailure: string | null = null;

  const log = (id: string, kind: string): void => {
    deps.log(`terminal ${id}: ${kind}`);
  };

  /** `next` without the entries of terminals neither listed nor being found, and without those
   *  equal to their terminal's meta slot. */
  function prunedSlots(next: ReadonlyMap<string, number | null>): Map<string, number | null> {
    const kept = new Map<string, number | null>();
    for (const [id, slot] of next) {
      const term = terms.get(id);
      if (term !== undefined ? slot !== term.metaSlot : finding.has(id)) {
        kept.set(id, slot);
      }
    }
    return kept;
  }

  /** F44: `next` without the ids of terminals neither listed nor being found. */
  function prunedWithheld(next: ReadonlySet<string>): Set<string> {
    return new Set([...next].filter((id) => terms.has(id) || finding.has(id)));
  }

  const failureOf = (error: unknown): string =>
    isBusy(error) ? 'the database is busy' : ((error as Error)?.name ?? 'error');

  /** Writes `moved` (pruned) and the withheld set (pruned) outside a move: a failure of any kind is
   *  logged once by kind and left for `flushSlots`; nothing is written once stopped. Never throws. */
  function saveSlots(): void {
    if (stopped || deps.persistSlots === undefined) return;
    const next = prunedSlots(moved);
    const nextWithheld = prunedWithheld(withheld);
    try {
      deps.persistSlots(next, nextWithheld);
    } catch (error) {
      movedDirty = true;
      const kind = failureOf(error);
      if (movedFailure !== kind) {
        movedFailure = kind;
        deps.log(`terminal registry: the moved slots were not saved (${kind})`);
      }
      return;
    }
    moved = next;
    withheld = nextWithheld;
    movedDirty = false;
    movedFailure = null;
  }

  /** The slots held by every listed terminal but `exceptId`, and those moved to keepers still
   *  being found but `exceptId` (F37: a keeper not yet heard from keeps its place). */
  function takenSlots(exceptId: string | null): Set<number> {
    const taken = new Set<number>();
    for (const [id, term] of terms) {
      if (id !== exceptId && term.shell === null && term.info.slot !== null) {
        taken.add(term.info.slot);
      }
    }
    for (const id of finding) {
      const slot = moved.get(id);
      if (id !== exceptId && !terms.has(id) && typeof slot === 'number') taken.add(slot);
    }
    return taken;
  }

  function lowestFree(taken: ReadonlySet<number>): number | null {
    for (let slot = 1; slot <= 9; slot++) {
      if (!taken.has(slot)) return slot;
    }
    return null;
  }

  /**
   * F37 (S2 7.6): the slot a terminal takes at its hello — the one moved by hand (F42: or none,
   * when a move took it), else its meta's; when another terminal holds that one (or it is kept for
   * a keeper being found), the lowest free slot, null only when all nine are held. A slot that
   * differs from what `moved` said is kept in `moved` and written; none, or the meta's, is left out
   * (so a terminal that found all nine taken gets its meta's back at a later hello). F43: a
   * terminal whose hello says its program exited (`over`) takes none (`freeSlot`); no hello comes
   * after an applied exit or a loss (no reconnect then). F44: a withheld terminal takes none,
   * whatever `moved` or its meta say, and nothing is written. Once stopped the slot is left as it
   * is.
   */
  function slotAtHello(term: Term, metaSlot: number | null, over: boolean): void {
    term.metaSlot = metaSlot;
    if (stopped) return;
    if (over) {
      freeSlot(term);
      return;
    }
    const id = term.info.id;
    if (withheld.has(id)) {
      term.info.slot = null;
      return;
    }
    const wanted = moved.has(id) ? (moved.get(id) ?? null) : metaSlot;
    let slot = wanted;
    if (wanted !== null) {
      const taken = takenSlots(id);
      if (taken.has(wanted)) {
        slot = lowestFree(taken);
        log(
          id,
          `slot ${wanted} is another terminal's; it takes ${slot === null ? 'no slot' : `slot ${slot}`}`,
        );
      }
    }
    term.info.slot = slot;
    if (slot !== wanted) {
      if (slot === null || slot === metaSlot) moved.delete(id);
      else moved.set(id, slot);
      saveSlots();
    }
  }

  /**
   * F43 (S2 7.6): the terminal's program is over, so its slot is free at once and for good: no
   * slot, none from a later move (`slotFreed`, read by `setSlots`), and its moved entry gone (F44:
   * and its withheld one), written, so that no later server applies it. No null is written for it:
   * a hello of its keeper says its program exited.
   * True when the terminal had a slot (the caller announces the change). Once stopped nothing
   * changes.
   */
  function freeSlot(term: Term): boolean {
    if (stopped) return false;
    if (term.hold !== null) {
      // Issue #166: held by a restart: the slot stays on it until the next terminal takes it, or
      // the hold is let go (`release` frees it then).
      term.hold.over = true;
      return false;
    }
    term.slotFreed = true;
    const had = term.info.slot !== null;
    term.info.slot = null;
    const hadMoved = moved.delete(term.info.id);
    if (withheld.delete(term.info.id) || hadMoved) saveSlots();
    return had;
  }

  /**
   * F43 (S2 7.5, 7.6): a lost keeper's program may still run for a moment (`lostProgramMayRun`, the
   * one rule: the program its keeper reported, alive by design 5.5 or unreadable, less than 60 s
   * after the loss), and its terminal keeps its slot meanwhile. Freed at once when the rule does
   * not hold (no program, or it is gone), else at the first second it no longer does, announced.
   * The watch ends with the terminal (`forget`) and with the registry (`stopAll`).
   */
  function holdLostSlot(term: Term): void {
    const over = (): boolean => !lostProgramMayRun(term.info, platform.proc, clock.nowNs());
    if (over()) {
      freeSlot(term); // announced with the loss
      return;
    }
    const stop = clock.every(RECONNECT_MS, () => {
      if (term.forgotten || stopped) {
        stop();
        return;
      }
      if (!over()) return;
      stop();
      term.lostHold = null;
      if (freeSlot(term)) changed();
    });
    term.lostHold = stop;
  }

  /**
   * The server ends a claim itself (a frame it refuses, no hello, a stalled tail): logged once
   * while it repeats, and never reconnected to at once as a claim that fell behind is (ruled,
   * review 2: a keeper that lies must not get many claims a second that way).
   */
  const drop = (term: Term, claim: Claim | null, kind: string): void => {
    if (claim === null) return;
    claim.fellBehind = false;
    note(term, kind);
    claim.link.destroy();
  };
  /** A claim's problem, logged once while the same one repeats (a keeper that keeps failing). */
  const note = (term: Term, kind: string): void => {
    if (term.note !== kind) {
      term.note = kind;
      log(term.info.id, kind);
    }
  };

  /**
   * Issue #199: `settleShells`, whose throw is logged and goes no further: not into the pages'
   * lists (`changed`), nor into `find` (a server's start, its session terminals included) or the
   * one-second watch's timer (`settleAndAnnounce`). Whether it resolved or ended something.
   */
  function safeSettle(): boolean {
    try {
      return settleShells();
    } catch (error) {
      deps.log(
        `terminal registry: the shells' settle failed (${(error as Error)?.name ?? 'error'})`,
      );
      return false;
    }
  }

  function changed(): void {
    // Issue #199: the shells' owners and ends, before the listeners read.
    safeSettle();
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        deps.log(
          `terminal registry: a change listener failed (${(error as Error)?.name ?? 'error'})`,
        );
      }
    }
  }

  const copy = (term: Term): TerminalInfo => ({
    ...term.info,
    program: term.info.program === null ? null : { ...term.info.program },
    exit: term.info.exit === null ? null : { ...term.info.exit },
    endable: endable(term),
    ...(term.hold === null ? {} : { restarting: true as const }),
  });

  /**
   * F30: whether `E` may go to the terminal's keeper now: its program runs (started, no exit, the
   * state `running`), and the hello of the claim it is connected through names a keeper that knows
   * `E` (version 3 or later; an older one would close the connection on it).
   */
  function endable(term: Term): boolean {
    const claim = usable(term);
    return (
      claim !== null &&
      claim.hello !== null &&
      keeperEnds(claim.hello.keeper) &&
      claim.hello.protocol === KEEPER_PROTOCOL &&
      term.info.state === 'running' &&
      term.info.program !== null &&
      term.info.exit === null &&
      !term.forgotten
    );
  }

  /** Calls an event handler; one that throws is logged by name and changes nothing here. */
  function emit(name: string, call: () => void): void {
    try {
      call();
    } catch (error) {
      deps.log(
        `terminal registry: the ${name} handler failed (${(error as Error)?.name ?? 'error'})`,
      );
    }
  }

  function setState(term: Term, state: TerminalState): void {
    if (term.info.state !== state) {
      term.info.state = state;
      changed();
    }
  }

  const isOver = (state: TerminalState): boolean =>
    state === 'ended' || state === 'lost' || state === 'not-started';

  // -------------------------------------------------------------------------------------------
  // Sinks

  /** Hands `deliver` to every sink whose stream includes record `n`, held ones in their queue. */
  function toSinks(term: Term, n: number, deliver: (sink: StreamSink) => void): void {
    for (const entry of term.sinks) {
      if (n <= entry.from) continue;
      if (entry.held !== null) entry.held.push(() => deliver(entry.sink));
      else callSink(term, () => deliver(entry.sink));
    }
  }

  /** What is not a record (exit, notices) goes to every sink, after the records before it. */
  function toAllSinks(term: Term, deliver: (sink: StreamSink) => void): void {
    for (const entry of term.sinks) {
      if (entry.held !== null) entry.held.push(() => deliver(entry.sink));
      else callSink(term, () => deliver(entry.sink));
    }
  }

  function callSink(term: Term, call: () => void): void {
    try {
      call();
    } catch (error) {
      log(term.info.id, `a sink failed (${(error as Error)?.name ?? 'error'})`);
    }
  }

  // -------------------------------------------------------------------------------------------
  // The screen side

  function newScreen(term: Term, cols: number, rows: number, snapshot: string | null): void {
    term.screen?.dispose();
    const screen = createScreen(deps.xterm, { cols, rows, snapshot }, (bytes) => {
      // Only answers of records the program sent while a screen side was there (S2 7.3).
      if (term.answering && term.screen === screen) {
        term.claim?.link.send('I', bytes);
      }
    });
    screen.goLive();
    screen.setTheme(theme);
    term.screen = screen;
    term.last = Promise.resolve();
    for (const restart of term.waiting.splice(0)) restart();
  }

  /** One record from the keeper, in stream order: applied, then forwarded. */
  function record(term: Term, frame: Frame): void {
    const screen = term.screen;
    if (screen === null) return;
    let size: { cols: number; rows: number } | null = null;
    if (frame.type === 'R') {
      const parsed = parseResize(frame.payload);
      if (!parsed.ok || parsed.value.cols > MAX_COLS || parsed.value.rows > MAX_ROWS) {
        // The keeper is only ever given clamped sizes: a larger one is not its record.
        drop(
          term,
          term.claim,
          parsed.ok ? 'resize record too large' : `bad resize record (${parsed.kind})`,
        );
        return;
      }
      size = parsed.value;
    }
    term.count += 1;
    const n = term.count;
    const length = frame.payload.length;
    term.bytes += length;
    held(term, length);
    if (size === null) {
      const bytes = frame.payload;
      const applied = screen.output(bytes);
      term.last = applied.then(
        () => {
          appliedNow(term, length);
          forwardOutput(term, n, bytes);
        },
        () => {
          appliedNow(term, length); // answer failed: the record was applied all the same
          forwardOutput(term, n, bytes);
        },
      );
      return;
    }
    const { cols, rows } = size;
    term.last = screen.resize(cols, rows).then(
      () => {
        appliedNow(term, length);
        // Forwarded like an output record, also from a screen a rebuild replaced.
        if (term.screen === screen && (term.info.cols !== cols || term.info.rows !== rows)) {
          term.info.cols = cols;
          term.info.rows = rows;
          changed();
        }
        toSinks(term, n, (sink) => {
          sink.size(cols, rows);
        });
      },
      () => {
        appliedNow(term, length);
        log(term.info.id, 'resize record refused by the screen side');
      },
    );
  }

  /** A record waits for the screen side: above the mark the keeper's socket is not read. */
  function held(term: Term, length: number): void {
    term.backlog += length;
    if (!term.paused && term.backlog > backlogHigh) {
      term.paused = true;
      if (term.claim !== null) {
        term.claim.link.pause();
        term.claim.fellBehind = true;
      }
    }
  }

  /** A record was applied: below a quarter of the mark the keeper's socket is read again. */
  function appliedNow(term: Term, length: number): void {
    term.backlog -= length;
    if (term.paused && term.backlog < backlogLow) {
      term.paused = false;
      term.claim?.link.resume();
    }
  }

  function forwardOutput(term: Term, n: number, bytes: Uint8Array): void {
    toSinks(term, n, (sink) => {
      sink.output(bytes);
    });
    if (term.bytes - term.parkedAt > parkBytes) {
      void park(term);
    }
  }

  // -------------------------------------------------------------------------------------------
  // Parking (S2 7.3)

  function park(term: Term): Promise<void> {
    const claim = term.claim;
    const screen = term.screen;
    if (term.parking !== null) return term.parking;
    if (
      claim === null ||
      claim.phase !== 'records' ||
      screen === null ||
      !claim.link.isOpen() ||
      claim.link.unwritten() > PARK_UNWRITTEN ||
      isOver(term.info.state)
    ) {
      return Promise.resolve();
    }
    const seq = term.keeperSeq;
    const bytes = term.bytes;
    const run = screen
      .snapshot()
      .then((snap) => {
        if (
          term.claim !== claim ||
          !claim.link.isOpen() ||
          claim.link.unwritten() > PARK_UNWRITTEN
        ) {
          return;
        }
        const payload = encodeSnapshot(seq, snap.cols, snap.rows, snap.data);
        if (payload.length > MAX_PAYLOAD) {
          log(term.info.id, 'snapshot too large to park');
          return;
        }
        claim.link.send('P', payload);
        term.parkedAt = bytes;
      })
      .catch(() => {
        log(term.info.id, 'park failed');
      })
      .finally(() => {
        term.parking = null;
      });
    term.parking = run;
    return run;
  }

  const parkTimer = clock.every(parkMs, () => {
    for (const term of terms.values()) {
      if (term.bytes > term.parkedAt) {
        void park(term);
      }
    }
  });

  // -------------------------------------------------------------------------------------------
  // Claims: the hello, the snapshot, the tail (S2 7.3, 8.1)

  /**
   * A terminal of either kind from its meta; `kindKnown` false for one known only by its id (a
   * found keeper, `unknownMeta`) until its first hello. A shell's `info` holds no session.
   */
  function newTerm(
    id: string,
    meta: KeeperMeta | ShellMeta,
    cols: number,
    rows: number,
    kindKnown: boolean,
  ): Term {
    const placeNs = placed.get(id);
    placed.delete(id);
    knowOpened(BigInt(meta.openedNs)); // a spawn's stamp (a found keeper's is known at its hello)
    const shell = meta.kind === 'shell';
    return {
      metaSlot: shell ? null : meta.slot,
      slotFreed: false,
      lostHold: null,
      hold: null,
      shell: shell ? newShell(meta.of, meta.of) : null,
      metaShell: shell ? null : (meta.shell ?? null),
      kindKnown,
      info: {
        id,
        slot: shell ? null : meta.slot,
        state: 'starting',
        expectedSessionId: shell ? '' : meta.sessionId,
        sessionId: null,
        kind: shell ? 'resume' : meta.kind,
        label: shell ? null : meta.label,
        dir: meta.dir,
        program: null,
        openedNs: BigInt(meta.openedNs),
        cols,
        rows,
        exit: null,
        notReported: false,
        ...(placeNs === undefined ? {} : { placeNs }),
      },
      hello: null,
      claim: null,
      screen: null,
      count: 0,
      keeperSeq: 0,
      answering: false,
      last: Promise.resolve(),
      sinks: new Set(),
      bytes: 0,
      parkedAt: 0,
      parking: null,
      gap: null,
      behind: false,
      reconnect: null,
      forgotten: false,
      origin: 'found',
      waiting: [],
      note: null,
      backlog: 0,
      paused: false,
      cooling: false,
      redrawTo: null,
    };
  }

  /**
   * Connects to `term`'s keeper and claims it. Resolves true once the hello came and the tail is
   * on the screen (or the keeper is newer), false when the connection ended or no hello came within
   * `helloMs`. Rejects as connectUnix does.
   */
  async function connect(term: Term, helloMs: number): Promise<boolean> {
    const id = term.info.id;
    let claim: Claim | null = null;
    let settled = false;
    let resolveClaim: (ok: boolean) => void = () => {};
    const answered = new Promise<boolean>((resolve) => {
      resolveClaim = resolve;
    });
    const settle = (ok: boolean): void => {
      if (!settled) {
        settled = true;
        resolveClaim(ok);
      }
    };
    const link = await claimKeeper(
      platform.net,
      files.termSock(id),
      {
        frame: (frame) => {
          if (claim !== null) onFrame(term, claim, frame);
        },
        refused: (kind) => {
          if (claim !== null) claim.fellBehind = false; // the server ends it, as in drop()
          note(term, `keeper sent a frame the codec refuses (${kind})`);
        },
        closed: () => {
          settle(false);
          if (claim !== null) {
            claim.stopIdle?.();
            onClosed(term, claim);
          }
        },
      },
      (error) => {
        log(id, `frame handling failed (${(error as Error)?.name ?? 'error'})`);
      },
    );
    claim = {
      link,
      hello: null,
      phase: 'hello',
      useS: true,
      position: 0,
      skipUntil: 0,
      settle,
      frames: 0,
      stopIdle: null,
      fellBehind: false,
    };
    if (stopped || term.forgotten) {
      link.destroy();
      return false;
    }
    const previous = term.claim;
    term.claim = claim;
    previous?.link.destroy();
    if (term.paused) {
      link.pause(); // the screen side is still behind: wait before reading on
      claim.fellBehind = true;
    }
    term.cooling = true;
    clock.after(RECONNECT_MS, () => {
      term.cooling = false;
      // A claim that settled and still stands a second later: a later problem is news again.
      if (term.claim === claim && claim.settle === null && claim.hello !== null) term.note = null;
    });
    // The hello's wait counts only time while the server reads: a claim started paused (the
    // screen side still behind) cannot see its hello before the backlog drained.
    let cancel = (): void => {};
    const arm = (ms: number): void => {
      cancel = clock.after(ms, () => {
        if (claim === null || claim.hello !== null || term.claim !== claim) return;
        if (term.paused) {
          arm(helloMs);
          return;
        }
        settle(false);
        drop(term, claim, 'no hello');
      });
    };
    arm(helloMs);
    const ok = await answered;
    cancel();
    return ok;
  }

  function onFrame(term: Term, claim: Claim, frame: Frame): void {
    if (term.claim !== claim || term.forgotten) return;
    claim.frames += 1;
    if (claim.phase === 'hello') {
      if (frame.type !== 'H') {
        drop(term, claim, 'first frame not a hello');
        return;
      }
      const parsed = parseHello(frame.payload);
      if (!parsed.ok) {
        drop(term, claim, `bad hello (${parsed.kind})`);
        return;
      }
      onHello(term, claim, parsed.value);
      return;
    }
    if (frame.type === 'S' && (claim.phase === 'snapshot' || claim.phase === 'maybe')) {
      const hello = claim.hello as AnyHello;
      const snap = decodeSnapshot(frame.payload);
      if (
        snap === null ||
        snap.seq !== hello.snapSeq ||
        snap.cols > MAX_COLS ||
        snap.rows > MAX_ROWS
      ) {
        drop(term, claim, 'bad snapshot');
        return;
      }
      claim.phase = 'records';
      if (claim.useS) {
        newScreen(term, snap.cols, snap.rows, snap.data);
        setSize(term, snap.cols, snap.rows);
      }
      replayed(term, claim);
      return;
    }
    if (claim.phase === 'snapshot') {
      drop(term, claim, 'snapshot missing');
      return;
    }
    if (claim.phase === 'maybe') {
      claim.phase = 'records';
      if (claim.useS) {
        // No snapshot was ever parked: the tail starts from the first record, at the hello's
        // size. The first size is in no frame (the server parks record 0 at once, so this is a
        // keeper that lost its first server before that park): the hello's is the best known.
        const hello = claim.hello as AnyHello;
        newScreen(term, hello.cols, hello.rows, null);
        setSize(term, hello.cols, hello.rows);
      }
    }
    switch (frame.type) {
      case 'D':
      case 'R':
        claim.position += 1;
        if (claim.position > claim.skipUntil) {
          // (records up to skipUntil are on the screen already: a reconnect continues it)
          term.keeperSeq = claim.position;
          record(term, frame);
        }
        replayed(term, claim);
        return;
      case 'T': {
        const parsed = parseStarted(frame.payload);
        if (!parsed.ok) {
          note(term, `bad started (${parsed.kind})`);
          return;
        }
        onStarted(term, parsed.value);
        return;
      }
      case 'X': {
        const parsed = parseExit(frame.payload);
        if (!parsed.ok) {
          note(term, `bad exit (${parsed.kind})`);
          return;
        }
        onExit(term, claim, parsed.value);
        return;
      }
      default:
        drop(term, claim, `unexpected frame ${frame.type}`);
    }
  }

  function onHello(term: Term, claim: Claim, hello: AnyHello): void {
    const id = term.info.id;
    if (hello.id !== id) {
      drop(term, claim, 'hello of another terminal');
      return;
    }
    if (hello.cols > MAX_COLS || hello.rows > MAX_ROWS) {
      // The keeper is only ever given clamped sizes (ruled): a larger one is not its own.
      drop(term, claim, 'hello with a size above 1000 x 500');
      return;
    }
    // Issue #199: a terminal's kind never changes: a keeper that says otherwise is not its own.
    if (term.kindKnown && (term.shell !== null) !== isShellHello(hello)) {
      drop(term, claim, isShellHello(hello) ? 'hello of a shell' : 'hello of a session terminal');
      return;
    }
    term.kindKnown = true;
    claim.hello = hello;
    term.hello = hello;
    const info = term.info;
    if (isShellHello(hello)) {
      // S2 7.10: no slot, no session; it belongs to the terminal it was opened under.
      // Found after a restart: its owner is resolved once, at a settle (`resolveOwner`).
      if (term.shell === null) term.shell = newShell(null, hello.meta.of);
      info.dir = hello.meta.dir;
    } else {
      term.metaShell = hello.meta.shell ?? null;
      slotAtHello(term, hello.meta.slot, hello.exited !== null);
      info.expectedSessionId = hello.meta.sessionId;
      info.kind = hello.meta.kind;
      info.label = hello.meta.label;
      info.dir = hello.meta.dir;
    }
    info.openedNs = BigInt(hello.meta.openedNs);
    knowOpened(info.openedNs); // issue #213: also a keeper found again after a restart
    info.program =
      hello.pid !== null && hello.procStart !== null
        ? { pid: hello.pid, procStart: hello.procStart }
        : null;
    const origin = term.origin;
    term.origin = 'found';
    stopReconnecting(term);
    if (!terms.has(id) && !stopped) {
      terms.set(id, term); // a found keeper is listed from its hello on
    }
    if (hello.protocol > KEEPER_PROTOCOL) {
      // S2 7.7: never attached; its program keeps running.
      log(id, 'newer keeper');
      info.cols = hello.cols;
      info.rows = hello.rows;
      claim.phase = 'records';
      // The sinks get the notice before the change is announced: one that attaches inside the
      // announcement has it from the state already, and must not get it twice.
      info.state = 'newer-keeper';
      toAllSinks(term, (sink) => {
        sink.notice('newer-keeper', NEWER_TEXT);
      });
      changed();
      term.claim = null;
      claim.link.destroy();
      if (!isShellHello(hello)) emit('hello', () => events.hello(copy(term), hello, origin));
      claim.settle?.(true);
      return;
    }
    // A screen that holds every record before the tail goes on (a reconnect): nothing was lost
    // for it, whatever the keeper dropped meanwhile; the records it has are skipped.
    const continues =
      term.screen !== null && term.keeperSeq >= hello.tailFrom - 1 && term.keeperSeq <= hello.seq;
    // Answers wait until the tail is on the screen: its queries were answered when they were new,
    // or went unanswered while no server was there (S2 7.3, 14).
    term.answering = false;
    // The tail's records are numbered from tailFrom (ruled, task 16).
    claim.position = hello.tailFrom - 1;
    claim.phase = hello.snapSeq > 0 ? 'snapshot' : 'maybe';
    const lost = !continues && hello.gap;
    if (continues) {
      claim.useS = false;
      claim.skipUntil = term.keeperSeq;
    } else {
      claim.useS = true;
      claim.skipUntil = 0;
      // The old screen goes at once: until S or the first record makes the new one, attaches
      // wait for it, and a claim that ends meanwhile cannot leave the old screen to go on with.
      term.screen?.dispose();
      term.screen = null;
      setSize(term, hello.cols, hello.rows);
      // The rebuilt screen stands for every record up to the tail's start, lost ones included.
      term.keeperSeq = hello.tailFrom - 1;
      if (hello.snapSeq === 0 && hello.tailFrom > hello.seq) {
        // Nothing parked but maybe the empty screen of record 0, and an empty tail: the screen
        // is empty at the hello's size, made at once (no frame needs to follow the hello); an S
        // that comes can only be that empty screen, at an older size, and is ignored (S2 8.1).
        claim.useS = false;
        newScreen(term, hello.cols, hello.rows, null);
        setSize(term, hello.cols, hello.rows);
        if (hello.seq === 0) {
          // A fresh keeper: park its empty screen at once (record 0), so that every later claim
          // learns the first size from its snapshot (a hello carries only the current one).
          claim.link.send('P', encodeSnapshot(0, hello.cols, hello.rows, ''));
        }
      }
    }
    const state: TerminalState = hello.started ? 'running' : 'starting';
    if (!isOver(info.state)) setState(term, state);
    changed();
    // A gap after a claim that fell behind a flood is the flood's, not the server's absence.
    const behind = term.behind;
    term.behind = false;
    if (lost) {
      const text = behind ? SKIPPED_TEXT : GAP_TEXT;
      term.gap = text;
      log(id, behind ? 'gap (skipped)' : 'gap');
      toAllSinks(term, (sink) => {
        sink.notice('gap', text);
      });
      redraw(term, claim, hello.cols, hello.rows);
    }
    if (!isShellHello(hello)) {
      emit('hello', () => events.hello(copy(term), hello, origin));
    } else if (term.shell?.ending === true) {
      hangUpShell(term); // S2 7.10: one of the ending step's three occasions
    } else if (origin !== 'spawned' && !hello.started && hello.exited === null) {
      // A shell's keeper whose start nobody waits for any more (a spawn that gave up, a server
      // that restarted before G): it is never started; forgotten at its X.
      // Marked ending too: out of `shells()`, no input, no G, so that an open of its terminal
      // meanwhile opens a shell of its own instead of finding this one.
      log(id, 'a shell not started is refused');
      if (term.shell !== null) term.shell.ending = true;
      refuseShell(term, claim);
    }
    watchTail(term, claim);
    replayed(term, claim);
  }

  /**
   * A tail that stops coming (a keeper stopped while it sends, or one whose `seq` promises more
   * than it sends) would leave the claim unsettled for ever: with no frame for TAIL_STALL_MS
   * (ruled; time while the server itself does not read is not counted) the connection is closed,
   * and S2 7.8's reconnection takes over.
   */
  function watchTail(term: Term, claim: Claim): void {
    let seen = claim.frames;
    let idle = 0;
    const stop = clock.every(RECONNECT_MS, () => {
      if (claim.settle === null || term.claim !== claim) {
        stop();
        return;
      }
      idle = claim.frames === seen && !term.paused ? idle + RECONNECT_MS : 0;
      seen = claim.frames;
      if (idle >= TAIL_STALL_MS) {
        stop();
        const settle = claim.settle;
        claim.settle = null;
        settle(false);
        drop(term, claim, 'the tail stopped coming');
      }
    });
    claim.stopIdle = stop;
  }

  function setSize(term: Term, cols: number, rows: number): void {
    if (term.info.cols !== cols || term.info.rows !== rows) {
      term.info.cols = cols;
      term.info.rows = rows;
      changed();
    }
  }

  /** Once the claim's tail is on the screen: answers go to the keeper again; the claim settles. */
  function replayed(term: Term, claim: Claim): void {
    const hello = claim.hello;
    if (hello === null || claim.settle === null || term.screen === null) return;
    if (claim.phase === 'snapshot') return;
    if (claim.position < hello.seq) return;
    if (hello.exited !== null && term.info.exit === null) return; // its X follows the tail
    const settle = claim.settle;
    claim.settle = null;
    void term.last.then(() => {
      if (term.claim === claim) {
        term.answering = true;
        claim.stopIdle?.();
        redrawBack(term); // a redraw cut short by a broken connection goes on here
        settle(true);
      }
    });
  }

  /** S2 7.3: makes the program redraw by changing the width by one column and back. */
  function redraw(term: Term, claim: Claim, cols: number, rows: number): void {
    const narrow = cols > 1 ? cols - 1 : cols + 1;
    claim.link.send('Z', encodeResize(narrow, rows));
    const back = { cols, rows, due: false };
    term.redrawTo = back;
    clock.after(REDRAW_PAUSE_MS, () => {
      back.due = true;
      redrawBack(term);
    });
  }

  /**
   * The redraw's second resize, on whatever connection there is: without one it waits for the
   * next claim that settles. A page's resize meanwhile has won (`redrawTo` is cleared).
   */
  function redrawBack(term: Term): void {
    const back = term.redrawTo;
    const now = usable(term);
    if (back === null || !back.due || now === null || isOver(term.info.state)) return;
    term.redrawTo = null;
    now.link.send('Z', encodeResize(back.cols, back.rows));
  }

  function onStarted(term: Term, started: KeeperStarted): void {
    term.info.program = { pid: started.pid, procStart: started.procStart };
    if (term.info.state === 'starting') term.info.state = 'running';
    changed();
    if (term.shell === null) emit('started', () => events.started(copy(term), started));
    else hangUpShell(term); // an ending shell whose G was on the wire: its E now
  }

  function onExit(term: Term, claim: Claim, exit: KeeperExit): void {
    // One exit per terminal: a second X (a keeper that repeats it) only gets its A.
    if (term.info.exit !== null) {
      claim.link.send('A');
      return;
    }
    // Stored at once: a connection that breaks before the screen side caught up is not
    // reconnected to, nor the terminal made lost (onClosed, lose).
    term.info.exit = exit;
    void term.last.then(() => {
      if (term.forgotten) return;
      term.info.state = exit.notStarted === null ? 'ended' : 'not-started';
      if (term.shell !== null) {
        shellGone(term, exit, false, claim);
        return;
      }
      freeSlot(term); // F43: the keeper reaped the program; announced with the state below
      // The sinks first, then the announcement: a sink attached inside it has the exit from the
      // state already (shown), and must not get it twice.
      toAllSinks(term, (sink) => {
        sink.exit(exit, false);
      });
      for (const restart of term.waiting.splice(0)) restart(); // over: attaches wait no more
      changed();
      emit('exited', () => events.exited(copy(term), exit, false));
      replayed(term, claim);
      // S2 8.1: the server has the exit; the keeper may end (7.8). Sent once the exit is applied
      // and the claim settled, so that the keeper's closing cannot cut the claim short.
      claim.link.send('A');
    });
  }

  // -------------------------------------------------------------------------------------------
  // A connection that ended without X (S2 7.8)

  function onClosed(term: Term, claim: Claim): void {
    if (term.claim === claim) term.claim = null;
    if (stopped || term.forgotten || term.claim !== null) return;
    if (isOver(term.info.state) || term.info.state === 'newer-keeper') return;
    // The exit came (it may still be on its way through the screen side): nothing to reconnect to.
    if (term.info.exit !== null) return;
    if (term.hello === null) return; // a spawn or a find still waits for its first hello
    term.behind = claim.fellBehind;
    // Ruled (review 2, K1): a claim the keeper closed because the server fell behind is claimed
    // again at once, so that input is refused for milliseconds, not a second.
    startReconnecting(term, claim.fellBehind);
  }

  /**
   * Ruled (review 2): attempts to one keeper are at most one a second (S2 7.8), the claim that just
   * ended counting as one: a keeper whose stream keeps failing after its hello is not claimed
   * again and again. After a claim that lived a second or more the first attempt is at once, and
   * after one that fell behind a flood too (`now`, ruled: K1).
   */
  function startReconnecting(term: Term, now: boolean): void {
    if (term.reconnect !== null) return;
    setState(term, 'reconnecting');
    let busy = false;
    const attempt = (force = false): void => {
      if (busy || (term.cooling && !force) || term.forgotten || stopped) return;
      busy = true;
      void tryReconnect(term).finally(() => {
        busy = false;
      });
    };
    term.reconnect = clock.every(RECONNECT_MS, () => {
      attempt();
    });
    attempt(now);
  }

  function stopReconnecting(term: Term): void {
    term.reconnect?.();
    term.reconnect = null;
  }

  /** One reconnection attempt: lost when the pid line is dead or the socket refuses. */
  async function tryReconnect(term: Term): Promise<void> {
    if (keeperState(term.info.id) === 'dead') {
      lose(term);
      return;
    }
    try {
      await connect(term, HELLO_MS);
    } catch (error) {
      const code = errorCode(error);
      if (code === 'ECONNREFUSED' || code === 'ENOENT') lose(term);
    }
  }

  /** Design 5.5 on the terminal's .pid line: 'dead' also when the file is gone. */
  function keeperState(id: string): 'alive' | 'dead' | 'unknown' {
    let text: string | null;
    try {
      text = platform.files.readText(files.termPid(id));
    } catch {
      return 'unknown';
    }
    if (text === null) return 'dead';
    const line = parsePidLine(text);
    if (line === null) return 'unknown';
    let bootId: string | null;
    try {
      bootId = platform.proc.bootId();
    } catch {
      bootId = null;
    }
    return pidLineState(line, platform.proc, bootId);
  }

  /** Whether the terminal's .pid line exists and is 'dead' by design 5.5's rule. */
  function lineIsDead(id: string): boolean {
    let text: string | null;
    try {
      text = platform.files.readText(files.termPid(id));
    } catch {
      return false;
    }
    const line = text === null ? null : parsePidLine(text);
    if (line === null) return false;
    let bootId: string | null;
    try {
      bootId = platform.proc.bootId();
    } catch {
      bootId = null;
    }
    return pidLineState(line, platform.proc, bootId) === 'dead';
  }

  function lose(term: Term): void {
    stopReconnecting(term);
    // A terminal that has its exit is never made lost after it (one exit per terminal).
    if (term.forgotten || isOver(term.info.state) || term.info.exit !== null) return;
    const exit: KeeperExit =
      term.info.program !== null
        ? { code: null, signal: SIGHUP, atNs: String(clock.nowNs()), notStarted: null }
        : { code: null, signal: null, atNs: String(clock.nowNs()), notStarted: LOST_BEFORE_START };
    term.info.exit = exit;
    void term.last.then(() => {
      if (term.forgotten) return;
      term.info.state = 'lost';
      if (term.shell !== null) {
        shellGone(term, exit, true, null);
        return;
      }
      holdLostSlot(term);
      toAllSinks(term, (sink) => {
        sink.exit(exit, true);
      });
      // Attaches that waited for a screen this terminal will never get: the empty snapshot at
      // the known size, then the exit (restarted after the exit went out, so it comes once).
      for (const restart of term.waiting.splice(0)) restart();
      changed(); // after the sinks, as in onExit
      emit('exited', () => events.exited(copy(term), exit, true));
    });
  }

  /**
   * Issue #199 (S2 7.10): a shell's exit, or the loss of its keeper. The registry keeps no ended
   * shell: the sinks get the exit, the keeper its `A` (the link ended, not destroyed, so that the
   * `A` is written), the shell is forgotten — a lost keeper's files with it when its line is dead,
   * as `close` removes a lost terminal's — and `spawnShell`'s listener is told. No event.
   */
  function shellGone(term: Term, exit: KeeperExit, lost: boolean, claim: Claim | null): void {
    const id = term.info.id;
    toAllSinks(term, (sink) => {
      sink.exit(exit, lost);
    });
    for (const restart of term.waiting.splice(0)) restart();
    if (claim !== null) {
      claim.link.send('A');
      if (term.claim === claim) term.claim = null; // so that forget does not destroy it
      void claim.link.end();
    }
    const removeFiles = lost && lineIsDead(id);
    const ended = term.shell?.ended ?? null;
    if (term.shell !== null) term.shell.ended = null;
    // Its keeper removes its files once it has read the A: until then its live line is not a
    // keeper of another terminal that may live (held, `heldIds`). Only after an exit that was
    // read: a lost shell whose line is alive (its socket refused or gone) may still run, and is
    // a keeper that may live unheld.
    if (!lost) endedShells.add(id);
    forget(term);
    if (removeFiles) {
      for (const path of [files.termSock(id), files.termPid(id)]) {
        try {
          platform.files.remove(path);
        } catch (error) {
          log(id, `keeper file not removed (${errorCode(error) ?? 'error'})`);
        }
      }
    }
    if (ended !== null) emit('shell ended', () => ended(exit));
  }

  // -------------------------------------------------------------------------------------------
  // A shell belongs to its session's terminal (issue #199, S2 7.10)

  /**
   * The ids the registry holds, for `keepersThatMayLive`: every key of `terms`, and the shells
   * forgotten at their end whose keeper has not removed its files yet (`endedShells`; one whose
   * line is dead or gone leaves that set here).
   */
  function heldIds(): Set<string> {
    for (const id of endedShells) {
      if (keeperState(id) === 'dead') endedShells.delete(id);
    }
    return new Set([...terms.keys(), ...endedShells]);
  }

  /** For an owner's resolution: the terminal is not over, has no exit, and no hello said exited. */
  function mayRunAsOwner(term: Term): boolean {
    return (
      !isOver(term.info.state) &&
      term.info.exit === null &&
      (term.hello === null || term.hello.exited === null)
    );
  }

  /** Opened last first (then by id, so that the order is decided). */
  const openedLastFirst = (a: Term, b: Term): number =>
    a.info.openedNs !== b.info.openedNs
      ? a.info.openedNs > b.info.openedNs
        ? -1
        : 1
      : a.info.id > b.info.id
        ? -1
        : 1;

  /**
   * S2 7.10: the owner of a shell found after a server restart, tried at each settle until it is
   * resolved, then kept. 1: a listed session terminal whose `meta.shell` names it and whose program
   * may run (the one opened last); 2: else the terminal of its `meta.of`, listed and its program
   * may run; 3: else, while a keeper of terms/ may live that the registry does not hold (every key
   * of `terms` is held), nothing: it could be the terminal that names the shell, and nothing is
   * ended on that doubt (logged once, when nothing is still being found). Once no such keeper may live, a candidate that is listed is
   * the owner (it is over: the end rule ends the shell), and without one the shell is ended. Whether
   * it resolved or ended the shell.
   */
  function resolveOwner(term: Term): boolean {
    const shell = term.shell as Shell;
    const id = term.info.id;
    const sessions = [...terms.values()].filter((one) => one.shell === null && !one.forgotten);
    const naming = sessions.filter((one) => one.metaShell === id).sort(openedLastFirst);
    const opener = sessions.find((one) => one.info.id === shell.metaOf) ?? null;
    const sure =
      naming.find(mayRunAsOwner) ?? (opener !== null && mayRunAsOwner(opener) ? opener : null);
    if (sure !== null) {
      shell.of = sure.info.id;
      return true;
    }
    let doubt: boolean;
    try {
      doubt = keepersThatMayLive(platform, files, heldIds()).length > 0;
    } catch {
      doubt = true; // a read that failed: nothing is known
    }
    if (doubt) {
      // Said once nothing is still being found: at an ordinary restart the shell's hello may
      // come before its terminal's.
      if (!shell.notFoundLogged && finding.size === 0) {
        shell.notFoundLogged = true;
        log(id, SHELL_NOT_FOUND);
      }
      return false;
    }
    const over = naming[0] ?? opener;
    if (over !== undefined && over !== null) {
      shell.of = over.info.id; // over: the end rule ends the shell
      return true;
    }
    endShell(term, SHELL_HUNG_UP); // no terminal of its session is left
    return true;
  }

  /** Whether `term` is a shell that is not forgotten, not being ended and not over. */
  const liveShell = (term: Term): boolean =>
    term.shell !== null && !term.forgotten && !term.shell.ending && !isOver(term.info.state);

  let settling = false;
  let unresolvedWatch: (() => void) | null = null;

  /**
   * S2 7.10, the end rule: resolves the found shells' owners, and ends every shell whose owner is
   * listed and over and not held by a restart, or no longer listed; of two shells of one terminal
   * the one opened last stays. A shell without an owner is only resolved, never ended on that.
   * Runs before the listeners of every `changed()`, after a keeper's finding ends and, while a shell
   * is unresolved, once a second; never once stopped; idempotent, and not re-entered. Whether it
   * resolved or ended something (a caller outside `changed()` announces it).
   */
  function settleShells(): boolean {
    if (stopped || settling) return false;
    settling = true;
    let did = false;
    try {
      for (const term of [...terms.values()]) {
        if (liveShell(term) && (term.shell as Shell).of === null) {
          did = resolveOwner(term) || did;
        }
      }
      const byOwner = new Map<string, Term[]>();
      for (const term of terms.values()) {
        const of = term.shell?.of ?? null;
        if (liveShell(term) && of !== null) byOwner.set(of, [...(byOwner.get(of) ?? []), term]);
      }
      for (const [of, shells] of byOwner) {
        const [last, ...earlier] = shells.sort(openedLastFirst);
        for (const term of earlier) {
          endShell(term, SHELL_SECOND);
          did = true;
        }
        if (last === undefined) continue;
        const owner = terms.get(of);
        const runs =
          owner !== undefined &&
          owner.shell === null &&
          ((!isOver(owner.info.state) && owner.info.exit === null) || owner.hold !== null);
        if (!runs) {
          endShell(last, SHELL_HUNG_UP);
          did = true;
        }
      }
      watchUnresolved();
    } finally {
      settling = false;
    }
    return did;
  }

  /** `settleShells` outside a change: what it resolved or ended is announced. */
  function settleAndAnnounce(): void {
    if (safeSettle()) changed();
  }

  /** While a found shell's owner is unresolved: a settle once a second (ends with `stopAll`). */
  function watchUnresolved(): void {
    const unresolved = (): boolean =>
      [...terms.values()].some((term) => liveShell(term) && term.shell?.of === null);
    if (unresolvedWatch !== null || !unresolved()) return;
    const stop = clock.every(RECONNECT_MS, () => {
      if (stopped || !unresolved()) {
        stop();
        if (unresolvedWatch === stop) unresolvedWatch = null;
        return;
      }
      settleAndAnnounce();
    });
    unresolvedWatch = stop;
  }

  /**
   * S2 7.10: marks the shell ending — it leaves `shells()` at once, takes no G and no input — logs
   * why, and hangs it up (`hangUpShell`, again at its next hello and at its T).
   */
  function endShell(term: Term, why: string): void {
    const shell = term.shell;
    if (shell === null || shell.ending) return;
    shell.ending = true;
    log(term.info.id, why);
    hangUpShell(term);
  }

  /**
   * The ending step: with a program and a usable claim `E`, once; with no program yet `N`, once
   * (when G was on the wire already the keeper starts the program all the same, and its T brings
   * this step again, which sends `E`); without a usable claim nothing, until the shell's next
   * hello. Logged once when no exit came 10 s after the `E`.
   */
  function hangUpShell(term: Term): void {
    const shell = term.shell;
    if (shell === null || !shell.ending || shell.hungUp || term.forgotten) return;
    const claim = usable(term);
    if (claim === null) return;
    if (term.info.program !== null) {
      shell.hungUp = true;
      claim.link.send('E');
      clock.after(SHELL_END_LOG_MS, () => {
        if (!stopped && !term.forgotten) log(term.info.id, 'the shell has not ended');
      });
    } else {
      refuseShell(term, claim);
    }
  }

  /** `N` to a shell's keeper, once. */
  function refuseShell(term: Term, claim: Claim): void {
    const shell = term.shell;
    if (shell === null || shell.refused) return;
    shell.refused = true;
    claim.link.send('N', cutUtf8(SHELL_NOT_STARTED, MAX_REASON));
  }

  // -------------------------------------------------------------------------------------------
  // Spawning (S2 7.1)

  function startError(kind: KeeperStartError['kind'], detail = ''): KeeperStartError {
    const messages: Record<KeeperStartError['kind'], string> = {
      'python-missing': PYTHON_MISSING,
      'path-too-long': `the terminal's socket path would be ${detail} bytes; a unix socket path must be shorter than ${SOCKET_PATH_LIMIT} bytes`,
      'spawn-failed': `the terminal's keeper could not be started${detail === '' ? '' : ` (${detail})`}`,
      stopping: "the server stopped while the terminal's keeper was starting",
      'no-hello': `the terminal's keeper did not answer within ${HELLO_MS / 1000} seconds`,
      unseen: 'a terminal of this window does not answer; a shell cannot be opened until it does',
    };
    return new KeeperStartError(kind, messages[kind]);
  }

  /** The body of `spawn` and `spawnShell`: resolves to the terminal once its hello came. */
  async function spawnKeeper(
    spec: KeeperSpec | ShellSpec,
    ended: ((exit: KeeperExit) => void) | null,
  ): Promise<Term> {
    const pathBytes = Buffer.byteLength(spec.socket);
    if (pathBytes >= SOCKET_PATH_LIMIT) {
      throw startError('path-too-long', String(pathBytes));
    }
    if (stopped) throw startError('spawn-failed', 'the server is stopping');
    if (terms.has(spec.id)) throw startError('spawn-failed', 'the terminal id is taken');
    let own: string;
    try {
      own = files.termSock(spec.id);
    } catch {
      throw startError('spawn-failed', 'not a terminal id');
    }
    // The registry claims terms/<id>.sock: a keeper told to listen elsewhere could never be found.
    if (spec.socket !== own) throw startError('spawn-failed', "not the terminal's socket");
    const size = clampSize(spec.cols, spec.rows) ?? { cols: 120, rows: 40 };
    const sent: KeeperSpec | ShellSpec = { ...spec, ...size };
    const term = newTerm(spec.id, spec.meta, size.cols, size.rows, true);
    if (term.shell !== null) term.shell.ended = ended;
    term.origin = 'spawned';
    terms.set(spec.id, term);
    changed();
    const forget = (): void => {
      if (terms.get(spec.id) === term) {
        term.forgotten = true;
        terms.delete(spec.id);
        // F44: a terminal can be withheld before its keeper started (the server may withhold a
        // terminal's slot in the step that spawns it): no id of a terminal that never came to be
        // stays in the set or in the store.
        if (withheld.delete(spec.id)) saveSlots();
        changed();
      }
    };
    let keeper: Awaited<ReturnType<Platform['processes']['startDetached']>>;
    try {
      keeper = await platform.processes.startDetached('python3', ['-I', deps.keeperFile], {
        cwd: '/',
        env: Object.fromEntries(
          Object.entries(platform.env).filter((e): e is [string, string] => e[1] !== undefined),
        ),
        input: JSON.stringify(sent),
        stderrTo: deps.keepersLog,
      });
    } catch (error) {
      forget();
      const code = errorCode(error);
      if (code === 'ENOENT' && platform.files.stat(dirname(deps.keepersLog))?.kind === 'dir') {
        throw startError('python-missing');
      }
      throw startError('spawn-failed', code ?? (error as Error)?.name ?? 'error');
    }
    let keeperEnded = false;
    void keeper.exited.then(() => {
      keeperEnded = true;
    });

    // The 5 s count on the platform's timer; a claim still waiting for its hello then is dropped.
    let timedOut = false;
    const cancelWait = clock.after(HELLO_MS, () => {
      timedOut = true;
      if (term.hello === null) term.claim?.link.destroy();
    });
    try {
      while (!timedOut && term.hello === null) {
        if (term.forgotten) throw startError('spawn-failed', 'closed');
        if (stopped) {
          // Ruled (task 21, M1): the keeper was started and is not known to have ended; it may
          // live, and a later server finds it. Not 'spawn-failed', which means nothing runs.
          forget();
          throw startError('stopping');
        }
        if (keeperEnded) {
          forget();
          throw startError('spawn-failed', 'the keeper ended at start');
        }
        try {
          await connect(term, HELLO_MS);
        } catch {
          await clock.sleep(SOCKET_POLL_MS); // not listening yet
        }
      }
    } finally {
      cancelWait();
    }
    if (term.hello === null) {
      term.origin = 'late';
      void findLate(term, () => keeperEnded);
      throw startError('no-hello');
    }
    return term;
  }

  async function spawn(spec: KeeperSpec): Promise<TerminalInfo> {
    return copy(await spawnKeeper(spec, null));
  }

  /**
   * Issue #199 (S2 7.10): whether a keeper of terms/ may live that this registry does not hold and
   * that is a shell's or cannot be told: no shell is opened then (it may be that terminal's own).
   * Every key of `terms` is held, shells and session terminals alike, in any state. A read that
   * fails is such a doubt too.
   */
  function shellUnseen(): boolean {
    try {
      return keepersThatMayLive(platform, files, heldIds()).some(
        (keeper) => keeper.kind !== 'session',
      );
    } catch {
      return true;
    }
  }

  async function spawnShell(
    spec: ShellSpec,
    ended?: (exit: KeeperExit) => void,
  ): Promise<ShellInfo> {
    if (!stopped && shellUnseen()) throw startError('unseen');
    const term = await spawnKeeper(spec, ended ?? null);
    return shellCopy(term, term.shell?.of ?? spec.meta.of);
  }

  /** After 'no-hello': goes on claiming the keeper's socket until its hello comes (origin 'late'). */
  async function findLate(term: Term, keeperEnded: () => boolean): Promise<void> {
    while (!stopped && !term.forgotten && term.hello === null) {
      if (keeperEnded()) {
        lose(term);
        return;
      }
      try {
        if (await connect(term, HELLO_MS)) return;
      } catch {
        // not listening yet
      }
      if (term.hello === null) await clock.sleep(RECONNECT_MS);
    }
  }

  // -------------------------------------------------------------------------------------------
  // Rediscovery (S2 7.3)

  /** A terminal known only by its id until its hello comes. */
  const unknownMeta: KeeperSpec['meta'] = {
    sessionId: '',
    kind: 'resume',
    slot: null,
    openedNs: '0',
    build: '',
    label: null,
    dir: '',
  };

  async function rediscover(): Promise<TerminalInfo[]> {
    try {
      for (const id of await removeDeadKeeperFiles(platform, files)) {
        log(id, 'removed the files of a dead keeper');
      }
    } catch (error) {
      deps.log(`terminal registry: dead keeper files not removed (${errorCode(error) ?? 'error'})`);
    }
    // 'unknown' lines too: nothing is removed for them, and connecting to a keeper that ended is
    // refused at once (with an unreadable boot id every line is 'unknown').
    const keepers = listKeeperLines(platform, files).filter(
      (keeper) => keeper.state !== 'dead' && !terms.has(keeper.id),
    );
    const found = await Promise.all(
      keepers.map((keeper) => find(keeper.id, keeper.line?.keeper?.shell === true)),
    );
    // Issue #199: a shell found is held, never a terminal of the answer.
    return found.filter((term): term is Term => term !== null && term.shell === null).map(copy);
  }

  /**
   * Claims a keeper found in terms/; it is listed once its hello came (origin 'found'). `shell`:
   * its `.pid` line says it is a session's shell's keeper (it holds no slot, `giveSlots`).
   */
  async function find(id: string, shell: boolean): Promise<Term | null> {
    if (finding.has(id)) return null;
    finding.add(id);
    if (shell) findingShells.add(id);
    const done = (): void => {
      finding.delete(id);
      findingShells.delete(id);
    };
    const term = newTerm(id, unknownMeta, 1, 1, false);
    try {
      await connect(term, HELLO_MS);
    } catch {
      done();
      settleAndAnnounce(); // issue #199: a doubt about a shell's owner may be gone
      return null; // gone, or refusing: removeDeadKeeperFiles removes it next time
    }
    if (term.hello !== null) {
      done();
      settleAndAnnounce();
      return term;
    }
    // Connected, but no hello within 5 s (a keeper that is stopped or slow): go on trying.
    void (async () => {
      while (!stopped && term.hello === null && keeperState(id) !== 'dead') {
        await clock.sleep(RECONNECT_MS);
        try {
          await connect(term, HELLO_MS);
        } catch (error) {
          const code = errorCode(error);
          if (code === 'ECONNREFUSED' || code === 'ENOENT') break;
        }
      }
      done();
      settleAndAnnounce();
    })();
    return null;
  }

  // -------------------------------------------------------------------------------------------
  // The hub

  function forget(term: Term): void {
    term.forgotten = true;
    stopReconnecting(term);
    term.lostHold?.();
    term.lostHold = null;
    term.claim?.link.destroy();
    term.claim = null;
    term.screen?.dispose();
    term.screen = null;
    term.sinks.clear();
    if (terms.get(term.info.id) === term) {
      terms.delete(term.info.id);
      // F37: its moved slot goes with it, from the store too, so that no later server applies it;
      // F44: its withheld entry too.
      const hadMoved = moved.delete(term.info.id);
      if (withheld.delete(term.info.id) || hadMoved) saveSlots();
      changed();
    }
  }

  /** The claim a frame can be sent on: hello received, connection open. */
  function usable(term: Term): Claim | null {
    const claim = term.claim;
    return claim !== null && claim.hello !== null && claim.link.isOpen() ? claim : null;
  }

  /**
   * Ruled (task 16, wave 3): the sink is registered at the current point of the chain and its
   * first call is `snapshot` for that point; records, exits and notices that arise before the
   * snapshot is made wait for it, in order. A terminal forgotten, or a sink detached, before the
   * snapshot is made gets no call at all.
   */
  function attach(termId: string, sink: StreamSink): { detach(): void } | null {
    const term = terms.get(termId);
    if (term === undefined) return null;
    const exitNow = (): (() => void)[] => {
      const exit = term.info.exit;
      const lost = term.info.state === 'lost';
      return isOver(term.info.state) && exit !== null ? [() => sink.exit(exit, lost)] : [];
    };
    // The state the terminal is in at the attach point follows the snapshot (ruled, amended):
    // an exit, a gap, a newer keeper.
    const gapText = (): string | null => term.gap;
    const shown = (): (() => void)[] => [
      ...exitNow(),
      ...(term.info.state === 'newer-keeper'
        ? [() => sink.notice('newer-keeper', NEWER_TEXT)]
        : []),
      ...((text) => (text !== null ? [() => sink.notice('gap', text)] : []))(gapText()),
    ];
    const entry: Attached = { sink, from: term.count, held: shown() };
    term.sinks.add(entry);
    const deliver = (snap: { cols: number; rows: number; data: string }): void => {
      if (term.forgotten || !term.sinks.has(entry)) return;
      const held = entry.held ?? [];
      entry.held = null;
      callSink(term, () => sink.snapshot(snap.cols, snap.rows, snap.data));
      for (const step of held) {
        if (!term.sinks.has(entry)) return; // detached by one of the calls
        callSink(term, step);
      }
    };
    const restart = (): void => {
      if (term.forgotten || !term.sinks.has(entry)) return;
      entry.from = term.count;
      entry.held = shown(); // what was held belonged to the screen that was replaced
      take();
    };
    const take = (): void => {
      if (stopped) return; // a stopping server has no screens to give
      const screen = term.screen;
      if (
        screen === null &&
        term.hello !== null &&
        term.info.state !== 'newer-keeper' &&
        !isOver(term.info.state)
      ) {
        // A claim is rebuilding the screen (its hello came, S or the first record not yet):
        // wait for it, so that the snapshot is the screen of this point of the stream.
        term.waiting.push(restart);
        return;
      }
      if (screen === null) {
        // No screen yet (a keeper whose hello has not come): an empty one at the known size.
        const empty = { cols: term.info.cols, rows: term.info.rows, data: '' };
        void Promise.resolve().then(() => deliver(empty));
        return;
      }
      // A rejection: the screen was replaced meanwhile (a rebuild); start over from the new one.
      screen.snapshot().then(deliver, restart);
    };
    take();
    return {
      detach() {
        term.sinks.delete(entry);
      },
    };
  }

  /** Issue #199: a session terminal of the list (no shell), known by its id. */
  const listedSession = (id: string): boolean => {
    const term = terms.get(id);
    return term !== undefined && term.shell === null;
  };

  /** A shell as `shells()` gives it, belonging to `of`. */
  const shellCopy = (term: Term, of: string): ShellInfo => ({
    id: term.info.id,
    of,
    state: term.info.state as ShellInfo['state'],
    dir: term.info.dir,
    program: term.info.program === null ? null : { ...term.info.program },
    openedNs: term.info.openedNs,
    cols: term.info.cols,
    rows: term.info.rows,
  });

  const registry: Registry = {
    list: () => [...terms.values()].filter((term) => term.shell === null).map(copy),
    shells: () =>
      [...terms.values()].flatMap((term) =>
        term.shell !== null &&
        !term.shell.ending &&
        term.shell.of !== null &&
        listedSession(term.shell.of) &&
        SHELL_STATES.has(term.info.state)
          ? [shellCopy(term, term.shell.of)]
          : [],
      ),
    spawnShell,
    attach,
    screenRows(termId) {
      const term = terms.get(termId);
      if (term === undefined || term.shell !== null || term.screen === null) {
        return Promise.resolve(null);
      }
      return term.screen.visibleRows();
    },
    input(termId, data) {
      const term = terms.get(termId);
      if (term === undefined) return 'unknown';
      if (isOver(term.info.state) || term.shell?.ending === true) return 'ended';
      if (term.hold !== null) return 'held';
      const claim = usable(term);
      // S2 7.1 step 5: while the keeper does not take what waits, input is refused.
      if (claim === null || claim.link.unwritten() > INPUT_UNWRITTEN) return 'full';
      for (let at = 0; at < data.length; at += INPUT_CHUNK) {
        claim.link.send('I', data.subarray(at, at + INPUT_CHUNK));
      }
      return 'ok';
    },
    resize(termId, cols, rows) {
      const term = terms.get(termId);
      const size = clampSize(cols, rows);
      const claim = term === undefined ? null : usable(term);
      if (term !== undefined && claim !== null && size !== null && !isOver(term.info.state)) {
        term.redrawTo = null; // a page's size, sent, wins over the redraw's way back
        claim.link.send('Z', encodeResize(size.cols, size.rows));
      }
    },
    close(termId) {
      const term = terms.get(termId);
      if (term === undefined || term.shell !== null) return 'unknown'; // only exit ends a shell
      // Issue #166: a terminal a restart holds is the session's until the next one is open.
      if (!isOver(term.info.state) || term.hold !== null) return 'running';
      const removeFiles = term.info.state === 'lost' && lineIsDead(termId);
      forget(term);
      if (removeFiles) {
        // Ruled (review 1): a lost keeper's files go with its terminal when its line is dead —
        // never on 'unknown' or 'alive'; otherwise the next rediscover removes them.
        for (const path of [files.termSock(termId), files.termPid(termId)]) {
          try {
            platform.files.remove(path);
          } catch (error) {
            log(termId, `keeper file not removed (${errorCode(error) ?? 'error'})`);
          }
        }
      }
      return 'ok';
    },
    end(termId) {
      const term = terms.get(termId);
      if (term === undefined || term.shell !== null) return 'unknown'; // the registry's alone
      const claim = usable(term);
      if (claim === null || !endable(term)) return 'cannot';
      log(termId, 'hang-up sent');
      return claim.link.send('E') ? 'ok' : 'cannot';
    },
    setTheme(next) {
      theme = next;
      for (const term of terms.values()) term.screen?.setTheme(next);
    },
    onChange(listener) {
      const own = (): void => {
        listener();
      };
      listeners.add(own);
      return () => {
        listeners.delete(own);
      };
    },
    spawn,
    rediscover,
    start(termId) {
      const term = terms.get(termId);
      if (term?.shell?.ending === true) return; // issue #199: a shell being ended is never started
      const claim = term === undefined ? null : usable(term);
      if (term !== undefined && claim === null) log(termId, 'G without a connection');
      claim?.link.send('G');
    },
    refuse(termId, reason) {
      const term = terms.get(termId);
      const claim = term === undefined ? null : usable(term);
      if (term !== undefined && claim === null) log(termId, 'N without a connection');
      claim?.link.send('N', cutUtf8(reason, MAX_REASON));
    },
    nextSlot() {
      return lowestFree(takenSlots(null));
    },
    nextOpenedNs() {
      const nowNs = clock.nowNs();
      lastOpenedNs = nowNs > lastOpenedNs ? nowNs : lastOpenedNs + 1n;
      return lastOpenedNs;
    },
    holdSlot(termId) {
      const term = terms.get(termId);
      if (stopped || term === undefined || term.hold !== null || term.forgotten) return null;
      if (term.shell !== null) return null; // a shell has no number
      if (isOver(term.info.state) || term.info.exit !== null) return null;
      const hold: Hold = { over: false, taken: false, newId: null };
      term.hold = hold;
      log(termId, 'held for a restart');
      changed();
      return {
        take(newId) {
          if (term.hold !== hold || hold.taken || term.info.exit === null) return null;
          hold.taken = true;
          hold.newId = newId;
          const slot = term.info.slot;
          // The slot passes to the terminal about to be spawned (its spec's meta): it is no longer
          // this one's, and never comes back to it (F43). Announced by that spawn.
          term.info.slot = null;
          term.slotFreed = true;
          // As F43 frees it: its moved entry and (F44) its withheld one go.
          const hadMoved = moved.delete(term.info.id);
          if (withheld.delete(term.info.id) || hadMoved) saveSlots();
          placed.set(newId, term.info.placeNs ?? term.info.openedNs);
          return slot;
        },
        moveShell(newId) {
          if (term.hold !== hold || !hold.taken || hold.newId !== newId) return null;
          const shell = [...terms.values()]
            .filter((one) => liveShell(one) && one.shell?.of === term.info.id)
            .sort(openedLastFirst)[0];
          if (shell === undefined || shell.shell === null) return null;
          // Issue #199: no change is announced: until the spawn lists `newId` a settle would end it.
          shell.shell.of = newId;
          return shell.info.id;
        },
        release() {
          if (term.hold !== hold) return;
          term.hold = null;
          if (hold.newId !== null) placed.delete(hold.newId);
          if (hold.over && !hold.taken) freeSlot(term);
          log(termId, 'no longer held');
          changed();
        },
      };
    },
    giveSlots(candidates, write) {
      if (stopped) return 'stopping';
      // A shell's keeper being found holds no slot (its line says so before any hello, S2 7.10).
      if ([...finding].some((id) => !findingShells.has(id))) return 'finding';
      const taken = takenSlots(null);
      const given = new Map<string, number>();
      for (const id of candidates) {
        const term = terms.get(id);
        if (term === undefined || term.shell !== null || given.has(id) || term.info.slot !== null) {
          continue; // a shell never takes a number
        }
        // Its program is over: its slot was freed (also by a hello that said it exited, before its
        // exit frame), or it has its exit — ended, not started, lost (also one in its 60 s that never
        // had a slot), or an exit that came and waits to be applied (every one of those is stored
        // before its state is set).
        if (term.slotFreed || term.info.exit !== null) continue;
        // F44: a terminal whose slot is withheld (its session is parked) never takes one here.
        if (withheld.has(id)) continue;
        const slot = lowestFree(taken);
        if (slot === null) break;
        taken.add(slot);
        given.set(id, slot);
      }
      if (given.size === 0) return 'ok';
      const next = new Map(moved);
      for (const [id, slot] of given) next.set(id, slot);
      const pruned = prunedSlots(next); // a slot equal to the meta's is left out there
      // F44: the withheld set is written with them as it is (pruned, as every write outside a move
      // does), so that this write keeps withholdSlots' part, also one that failed before.
      const prunedSet = prunedWithheld(withheld);
      write(pruned, prunedSet, given); // a throw gives nothing: nothing is applied
      for (const [id, slot] of given) {
        const term = terms.get(id);
        if (term !== undefined) term.info.slot = slot;
      }
      moved = pruned;
      withheld = prunedSet;
      movedDirty = false;
      movedFailure = null;
      changed();
      return 'ok';
    },
    setSlots(changes, write) {
      if (stopped) return 'stopping';
      const before: (number | null)[] = [];
      const after: (number | null)[] = [];
      for (const [id, slot] of changes) {
        const term = terms.get(id);
        if (term === undefined || term.shell !== null) return 'changed';
        // F43: a terminal whose program is over never gains a slot again (one whose hello said its
        // program exited is still drawn under Open until its exit frame is applied).
        if (term.slotFreed && slot !== null) return 'changed';
        // F44: nor does a terminal whose slot is withheld.
        if (withheld.has(id) && slot !== null) return 'changed';
        // Issue #166: a number a restart holds is no move's to give or take.
        if (term.hold !== null) return 'changed';
        before.push(term.info.slot);
        after.push(slot);
      }
      // F42: a slot given to one terminal is taken from another (none counted as a value).
      const sorted = (slots: (number | null)[]): string =>
        slots
          .map((slot) => slot ?? 0)
          .sort((a, b) => a - b)
          .join(' ');
      if (sorted(before) !== sorted(after)) return 'changed';
      const ending = [...terms].flatMap(([id, term]) => {
        if (term.shell !== null) return [];
        // `has`, not `??`: a null change is no slot, not the terminal's old one.
        const slot = changes.has(id) ? (changes.get(id) ?? null) : term.info.slot;
        return slot === null ? [] : [slot];
      });
      if (new Set(ending).size !== ending.length) return 'changed';
      if (changes.size === 0 && write === undefined) return 'ok';
      const next = new Map(moved);
      for (const [id, slot] of changes) next.set(id, slot);
      const pruned = prunedSlots(next); // entries equal to their meta slot are left out there
      // A throw refuses the move: nothing is applied. A move's own write (`write`) leaves the
      // withheld set alone; `persistSlots` writes it as it is.
      const nextWithheld = write === undefined ? prunedWithheld(withheld) : withheld;
      if (write !== undefined) write(pruned);
      else deps.persistSlots?.(pruned, nextWithheld);
      withheld = nextWithheld;
      for (const [id, slot] of changes) {
        const term = terms.get(id);
        if (term !== undefined) term.info.slot = slot;
      }
      moved = pruned;
      movedDirty = false;
      movedFailure = null;
      changed();
      return 'ok';
    },
    withholdSlots(termIds) {
      if (stopped) return 'stopping';
      const entering: Term[] = [];
      const leaving: Term[] = [];
      for (const [id, term] of terms) {
        if (term.slotFreed || term.shell !== null) continue; // over, or a shell: no slot
        if (termIds.has(id) && !withheld.has(id)) entering.push(term);
        else if (!termIds.has(id) && withheld.has(id)) leaving.push(term);
      }
      if (entering.length === 0 && leaving.length === 0) return 'unchanged';
      const nextMoved = new Map(moved);
      const nextWithheld = new Set(withheld);
      const slots = new Map<string, number | null>();
      const taken = takenSlots(null);
      for (const term of entering) {
        if (term.info.slot !== null) taken.delete(term.info.slot);
        nextMoved.delete(term.info.id);
        nextWithheld.add(term.info.id);
        slots.set(term.info.id, null);
      }
      leaving.sort((a, b) =>
        a.info.openedNs !== b.info.openedNs
          ? a.info.openedNs < b.info.openedNs
            ? -1
            : 1
          : a.info.id < b.info.id
            ? -1
            : 1,
      );
      for (const term of leaving) {
        const slot = lowestFree(taken);
        if (slot !== null) taken.add(slot);
        const id = term.info.id;
        nextWithheld.delete(id);
        slots.set(id, slot);
        // F42's meaning of an entry: a slot that is not the meta's, or none although it has one.
        if (slot === term.metaSlot) nextMoved.delete(id);
        else nextMoved.set(id, slot);
      }
      const prunedMoved = prunedSlots(nextMoved);
      const prunedSet = prunedWithheld(nextWithheld);
      try {
        deps.persistSlots?.(prunedMoved, prunedSet);
      } catch (error) {
        const kind = failureOf(error);
        if (withholdFailure !== kind) {
          withholdFailure = kind;
          deps.log(`terminal registry: the withheld slots were not saved (${kind})`);
        }
        return 'failed';
      }
      withholdFailure = null;
      for (const [id, slot] of slots) {
        const term = terms.get(id);
        if (term !== undefined) term.info.slot = slot;
      }
      moved = prunedMoved;
      withheld = prunedSet;
      movedDirty = false;
      movedFailure = null;
      changed();
      return 'ok';
    },
    flushSlots() {
      if (movedDirty) saveSlots();
    },
    setSession(termId, sessionId, notReported) {
      const term = terms.get(termId);
      if (term === undefined || term.shell !== null) return; // a shell shows no session
      if (term.info.sessionId !== sessionId || term.info.notReported !== notReported) {
        term.info.sessionId = sessionId;
        term.info.notReported = notReported;
        changed();
      }
    },
    async stopAll() {
      stopped = true;
      parkTimer();
      unresolvedWatch?.();
      unresolvedWatch = null;
      await Promise.all(
        [...terms.values()].map(async (term) => {
          stopReconnecting(term);
          term.lostHold?.();
          term.lostHold = null;
          await park(term); // one in progress
          await park(term); // the records since
          const claim = term.claim;
          if (claim !== null) {
            const cancel = clock.after(STOP_WAIT_MS, () => {
              claim.link.destroy();
            });
            claim.link.resume(); // a socket that is not read never sees the keeper's close
            await claim.link.end();
            cancel();
          }
          term.screen?.dispose();
          term.screen = null;
        }),
      );
    },
  };
  return registry;
}
