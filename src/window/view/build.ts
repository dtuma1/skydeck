/**
 * The window's view model (S2 12, stage A): the rows step 1 loads, the window's terminals and one
 * page's view state become that page's `list` message. Pure: it needs nothing but its input.
 *
 * Imports (S2 4.3, plan A8): types of `sessions`, step 1's `isListed`, the window's message and hub
 * types, and `text`. Stage B adds attention (`./attention.ts`, plan B 2.4): each row's, and the
 * page's `needYou`. Stage E adds search (`./search/`, plan E1): the filter's words and chips, the
 * stacks and the switcher's ranking; design 7.4's `matchesFilter` stays for `ls` and the
 * interactive list.
 */
import type { ProcessKey } from '../../claude/live.ts';
import type { Ns } from '../../platform/types.ts';
import { isListed } from '../../sessions/list.ts';
import type { ListRow } from '../../sessions/list.ts';
import type { DerivedSession, Holder } from '../../sessions/types.ts';
import { sanitize } from '../../text/sanitize.ts';
import type { TerminalInfo } from '../hub.ts';
import type {
  AttentionPayload,
  ClosedBlock,
  ClosedStackPayload,
  HiddenBy,
  ListMessage,
  RowPayload,
  SearchChip,
  SectionPayload,
  SelectedPayload,
  SwitcherPayload,
  TerminalPayload,
} from '../protocol.ts';
import { attentionOf, attentionOrder, NO_ATTENTION } from './attention.ts';
import type { AttentionFacts } from './attention.ts';
import {
  isFiltering,
  matchesChips,
  matchesWords,
  searchable,
  searchWords,
} from './search/filter.ts';
import { frozenOrder, NO_HELD_PLACES, openSequence } from './open-sequence.ts';
import type { HeldPlaces, SequenceEntry } from './open-sequence.ts';
import { stackRows } from './search/stacks.ts';
import { switcherPayload } from './search/switcher.ts';
import type { SwitchCandidate } from './search/switcher.ts';
import { MAY_START, parkedTerminals, projectDirs, rowPayload, sectionOf } from './sections.ts';

export interface ViewInput {
  rows: readonly ListRow[];
  terminals: readonly TerminalInfo[];
  /** Holders that belong to no terminal of the window, by session id (from the mapping, task 21). */
  elsewhere: ReadonlyMap<string, { pid: number; tty: string | null }>;
  view: {
    filter: string;
    unfolded: readonly string[];
    showDone: boolean;
    selected: string | null;
    /** Stage E (plan E 2.4), each optional so that every caller of stages A–D compiles unchanged:
     *  absent `chips` is none (E4); absent `closed` closes no block (E6 as ruled 2026-11-16);
     *  `switcher` is the switcher's text while it is shown, null or absent while it is not (E8). */
    chips?: readonly SearchChip[];
    closed?: readonly ClosedBlock[];
    switcher?: string | null;
  };
  /** The resume card of the selected row (task 32's selectedPayload). */
  selected: SelectedPayload | null;
  nowNs: Ns;
  /** What attention is judged on (S2 12.4, plan B 2.4); absent: NO_ATTENTION, no row needs you. */
  attention?: AttentionFacts;
  /** F42 (S2 12.1): Open's kept order, session ids (kv `window_open_order`); absent or empty:
   *  nothing is kept and Open is computed (`compareOpen`). */
  openOrder?: readonly string[];
}

/** Design 7.4: the short id is the first 8 characters of the id. */
const SHORT_ID_LENGTH = 8;

type SectionName = SectionPayload['name'];
const SECTIONS: readonly SectionName[] = ['open', 'parked', 'week', 'earlier'];
/** The sections that fold as a whole, folded unless the view unfolds them (S2 12.1). */
const FOLDS: ReadonlySet<SectionName> = new Set(['week', 'earlier']);

/** One row of the message and what places it. */
interface Entry {
  row: ListRow;
  terminal: TerminalInfo | null;
  payload: RowPayload;
}

/** A row the switcher may list (every row listed with done ones shown, E9) and what it needs. */
interface SwitchEntry {
  entry: Entry;
  /** Under Open (running or starting, not parked). */
  open: boolean;
  /** F44: under Parked. */
  parked: boolean;
  hiddenBy: HiddenBy[];
}

function compareNs(a: Ns, b: Ns): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Slot 1–9 first, by slot; then terminals without a slot by opening time (S2 7.6, 12.1) — for a
 *  terminal a restart opened, the place of the one it replaced (`placeNs`, issue #166). */
function compareTerminals(a: TerminalInfo, b: TerminalInfo): number {
  if (a.slot !== b.slot) {
    if (a.slot === null || b.slot === null) {
      return a.slot === null ? 1 : -1;
    }
    return a.slot - b.slot;
  }
  return (
    compareNs(a.placeNs ?? a.openedNs, b.placeNs ?? b.openedNs) ||
    compareNs(a.openedNs, b.openedNs) ||
    compareText(a.id, b.id)
  );
}

/** Which terminal a session's row gets when several want it: one whose program may still run
 *  first (an ended terminal never hides the one that resumed the session again), then one that
 *  shows the session before one still waiting for it. */
function claimRank(terminal: TerminalInfo): number {
  return (MAY_START.has(terminal.state) ? 0 : 2) + (terminal.sessionId === null ? 1 : 0);
}

/**
 * The terminal each session's row is shown with. A terminal goes to the session it shows (S2 7.5)
 * or, while its program holds none, to the session it was opened for; of several, the first by
 * `claimRank`, then by slot and opening time. A terminal whose session already has one is on no
 * row (the page still has it in `terminals`).
 */
function terminalsBySession(terminals: readonly TerminalInfo[]): Map<string, TerminalInfo> {
  const ordered = [...terminals].sort(
    (a, b) => claimRank(a) - claimRank(b) || compareTerminals(a, b),
  );
  const bySession = new Map<string, TerminalInfo>();
  for (const terminal of ordered) {
    const sessionId = terminal.sessionId ?? terminal.expectedSessionId;
    if (!bySession.has(sessionId)) {
      bySession.set(sessionId, terminal);
    }
  }
  return bySession;
}

/**
 * A8 / A28: the row of a terminal opened for `new` whose session has no row yet: the new session's
 * id, titled with the label or "new session in <dir>", last active when the terminal was opened.
 * It is a list row like the others, so that the filter, the sections and the payload treat it
 * alike; it is listed for as long as its terminal is there.
 */
function newSessionRow(terminal: TerminalInfo): ListRow {
  const id = terminal.expectedSessionId;
  const label = terminal.label === null ? '' : sanitize(terminal.label).trim();
  const dir = sanitize(terminal.dir);
  const session: DerivedSession = {
    id,
    state: 'not-running',
    stateDetail: null,
    sinceNs: terminal.openedNs,
    lastActivityNs: terminal.openedNs,
    firstSeenNs: terminal.openedNs,
    holders: [],
    marks: [],
    continuedFrom: null,
    dir: terminal.dir,
    launch: null,
    transcript: null,
    lastHolding: null,
    lastEventId: null,
    bootId: null,
    doneAtNs: null,
    hidden: false,
    parkedAtNs: null,
    parked: false,
  };
  return {
    id,
    shortId: id.slice(0, SHORT_ID_LENGTH),
    title: label === '' ? `new session in ${dir}` : label,
    titleSource: label === '' ? 'fallback' : 'label',
    label: label === '' ? null : label,
    group: null,
    groupSource: null,
    state: 'not-running',
    stateDetail: null,
    sinceNs: terminal.openedNs,
    lastActivityNs: terminal.openedNs,
    dir,
    marks: [],
    hasNote: false,
    note: null,
    continuedFrom: null,
    done: false,
    parked: false,
    prs: [],
    chip: null,
    ticket: null,
    ticketStatus: null,
    session,
  };
}

/** The earliest process start among a session's holders; null when none is known. */
function startedAt(row: ListRow): number | null {
  let earliest: number | null = null;
  for (const holder of row.session.holders) {
    const start = holder.process.procStart;
    if (start !== null && (earliest === null || start < earliest)) {
      earliest = start;
    }
  }
  return earliest;
}

/**
 * S2 12.1, Open's order: the window's terminals by slot, then those without a slot by opening
 * time, then the sessions running elsewhere by the time their process started (the earliest
 * process start among the holders, unknown last). Nothing in it moves when activity changes.
 */
function compareOpen(a: Entry, b: Entry): number {
  if (a.terminal !== null || b.terminal !== null) {
    if (a.terminal === null || b.terminal === null) {
      return a.terminal === null ? 1 : -1;
    }
    return compareTerminals(a.terminal, b.terminal);
  }
  const aStart = startedAt(a.row);
  const bStart = startedAt(b.row);
  if (aStart !== bStart) {
    if (aStart === null || bStart === null) {
      return aStart === null ? 1 : -1;
    }
    return aStart - bStart;
  }
  return compareText(a.row.id, b.row.id);
}

/** Recent and Earlier: the most recent first, ties by id. */
function compareRecent(a: Entry, b: Entry): number {
  return compareNs(b.row.lastActivityNs, a.row.lastActivityNs) || compareText(a.row.id, b.row.id);
}

/** F44 (S2 12.1), Parked: the most recently parked first, ties by id. */
function compareParked(a: Entry, b: Entry): number {
  return (
    compareNs(b.row.session.parkedAtNs ?? 0n, a.row.session.parkedAtNs ?? 0n) ||
    compareText(a.row.id, b.row.id)
  );
}

/** The rows a list is built over: step 1's, and the row of each `new` terminal whose session has
 *  none yet (A28); and the terminal each session's row is shown with. */
function candidatesOf(input: Pick<ViewInput, 'rows' | 'terminals'>): {
  bySession: Map<string, TerminalInfo>;
  candidates: ListRow[];
} {
  const bySession = terminalsBySession(input.terminals);
  const known = new Set(input.rows.map((row) => row.id));
  const candidates: ListRow[] = [...input.rows];
  for (const [sessionId, terminal] of bySession) {
    if (
      terminal.kind === 'new' &&
      sessionId === terminal.expectedSessionId &&
      !known.has(sessionId)
    ) {
      candidates.push(newSessionRow(terminal));
    }
  }
  return { bySession, candidates };
}

/** A candidate's terminal, payload, whether it runs (running, or starting in a terminal of the
 *  window) and whether it is under Open (it runs and is not parked, F44); null when it is not
 *  listed even with done ones shown. */
function claimOf(
  row: ListRow,
  bySession: ReadonlyMap<string, TerminalInfo>,
  input: Pick<ViewInput, 'elsewhere'>,
  facts: AttentionFacts,
): {
  terminal: TerminalInfo | null;
  ownNew: boolean;
  payload: RowPayload;
  runs: boolean;
  open: boolean;
} | null {
  const claimed = bySession.get(row.id) ?? null;
  // A terminal whose program is gone stays with a session that is not running (the ended bar,
  // S2 7.8), not with one that runs again elsewhere: that row shows the card of 7.9 (S2 12.6).
  // Issue #166: a terminal a restart holds stays with its session until the next one is there.
  const restarting = claimed?.restarting === true;
  const terminal =
    claimed !== null && (MAY_START.has(claimed.state) || row.state === 'not-running' || restarting)
      ? claimed
      : null;
  // A `new` terminal keeps its own session's row while it is there (A28, ruled), also a row step
  // 1 does not list (a session that ended before its first prompt has no transcript); a done one
  // is hidden as any done row that stopped.
  const ownNew =
    terminal !== null && terminal.kind === 'new' && terminal.expectedSessionId === row.id;
  if (!ownNew && !isListed(row, true)) {
    return null;
  }
  const elsewhere = row.state === 'not-running' ? null : (input.elsewhere.get(row.id) ?? null);
  const shown = rowPayload(row, { terminal, elsewhere });
  // Issue #166: while a restart holds its terminal the session counts as running (under Open, with
  // its number; a parked one stays under Parked, with none).
  const runs = shown.starting || row.state !== 'not-running' || restarting;
  // F44: a parked session is under Parked, also while it runs.
  const open = runs && !row.parked;
  // F43 (S2 7.6, 12.1): a row under Recent or Earlier never shows a number, also while its
  // terminal still holds one (a lost keeper's program may still run; a session that ended a
  // moment before its program): a number names a session under Open. F44: nor one under Parked.
  const attention = attentionOf(row, facts);
  const payload: RowPayload = {
    ...shown,
    slot: open ? shown.slot : null,
    attention,
    // F44 (S2 12.4): the one rule of "needs you"; a parked session is quiet, its mark still shows.
    needsYou: attention !== null && !row.parked,
  };
  return { terminal, ownNew, payload, runs, open };
}

function sameProcess(a: ProcessKey, b: ProcessKey): boolean {
  return a.bootId === b.bootId && a.pid === b.pid && a.procStart === b.procStart;
}

/** The holder of `row`'s session in `process`, if any. */
function holderIn(row: ListRow, process: ProcessKey): Holder | undefined {
  return row.session.holders.find((holder) => sameProcess(holder.process, process));
}

/** How a holding ends that hands its place on: the process went on with another session. */
const MOVED_ON = new Set(['clear', 'switch', 'moved-on']);

/**
 * F42 (S2 12.9; the ruling of 2026-11-23, N1): the held places over `today` (the rows under
 * Open, in `compareOpen`'s order). A kept session A not under Open whose last holding ended with
 * `clear`, `switch` or `moved-on` in a process P that is alive holds its place, unless a kept row
 * under Open has a holder in P (P's next session kept its own place); of several such sessions of
 * one P, the one whose holding ended last (equal: the later in the kept order). Its successor is
 * the row under Open not kept yet with a holder in P — the one whose holder in P is newest, then
 * the first in `today` — and takes A's place. Defined by the process alone: a copy made in another
 * process is no successor.
 */
function heldIn(
  rows: readonly ListRow[],
  kept: readonly string[],
  today: readonly Entry[],
): HeldPlaces {
  if (kept.length === 0) return NO_HELD_PLACES;
  const under = new Set(today.map((entry) => entry.row.id));
  const keptSet = new Set(kept);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const keptUnder = today.filter((entry) => keptSet.has(entry.row.id));
  // Per process, the candidate that is held.
  const chosen: { id: string; at: number; process: ProcessKey; endedAtNs: Ns | null }[] = [];
  for (const [at, id] of kept.entries()) {
    if (under.has(id)) continue;
    const holding = byId.get(id)?.session.lastHolding ?? null;
    if (holding === null || !holding.alive || !MOVED_ON.has(holding.endDetail ?? '')) continue;
    const { process } = holding;
    if (keptUnder.some((entry) => holderIn(entry.row, process) !== undefined)) continue;
    const rival = chosen.findIndex((one) => sameProcess(one.process, process));
    const candidate = { id, at, process, endedAtNs: holding.endedAtNs };
    if (rival === -1) {
      chosen.push(candidate);
      continue;
    }
    const other = chosen[rival];
    if (other !== undefined && (other.endedAtNs ?? -1n) <= (holding.endedAtNs ?? -1n)) {
      chosen[rival] = candidate; // ended later, or equal and later in the kept order
    }
  }
  chosen.sort((a, b) => a.at - b.at);
  const takes = new Map<string, string>();
  const taken = new Set<string>();
  for (const one of chosen) {
    let best: { id: string; sinceNs: Ns } | null = null;
    for (const entry of today) {
      const id = entry.row.id;
      if (keptSet.has(id) || taken.has(id)) continue;
      const holder = holderIn(entry.row, one.process);
      if (holder !== undefined && (best === null || holder.sinceNs > best.sinceNs)) {
        best = { id, sinceNs: holder.sinceNs };
      }
    }
    if (best !== null) {
      takes.set(one.id, best.id);
      taken.add(best.id);
    }
  }
  return { held: chosen.map((one) => one.id), takes };
}

/** Each row under Open with its place in Open's order (`openSequence` over the kept order). */
function rankOfOpen(openEntries: readonly Entry[], input: ViewInput): Map<string, number> {
  const today = [...openEntries].sort(compareOpen);
  const kept = input.openOrder ?? [];
  const held = heldIn(input.rows, kept, today);
  const sequence = openSequence(today.map(sequenceEntry), kept, held.takes);
  return new Map(sequence.map((id, at) => [id, at]));
}

function sequenceEntry(entry: Entry): SequenceEntry {
  return { id: entry.row.id, window: entry.terminal !== null, slot: entry.terminal?.slot ?? null };
}

/**
 * F42 (S2 12.9): the held places of `input`'s kept order (`heldIn`): kept sessions not under Open
 * whose process went on with another session, and the successors that take them. Nothing kept:
 * none.
 */
export function heldPlaces(input: Omit<ViewInput, 'view' | 'selected'>): HeldPlaces {
  const kept = input.openOrder ?? [];
  if (kept.length === 0) return NO_HELD_PLACES;
  const { bySession, candidates } = candidatesOf(input);
  const today: Entry[] = [];
  for (const row of candidates) {
    const claim = claimOf(row, bySession, input, NO_ATTENTION);
    if (claim !== null && claim.open) {
      today.push({ row, terminal: claim.terminal, payload: claim.payload });
    }
  }
  return heldIn(input.rows, kept, today.sort(compareOpen));
}

/** A section of `entries` (in the section's order): `count`, `firstNs` and `lastNs` over all of
 *  them, `rows` the drawn ones and `closedStacks` its closed blocks (none of either while folded). */
function sectionPayload(
  name: SectionName,
  entries: readonly Entry[],
  folded: boolean,
  drawn: () => { rows: RowPayload[]; closedStacks: ClosedStackPayload[] },
): SectionPayload {
  let firstNs: Ns | null = null;
  let lastNs: Ns | null = null;
  for (const { row } of entries) {
    if (firstNs === null || row.lastActivityNs < firstNs) {
      firstNs = row.lastActivityNs;
    }
    if (lastNs === null || row.lastActivityNs > lastNs) {
      lastNs = row.lastActivityNs;
    }
  }
  const { rows, closedStacks } = folded ? { rows: [], closedStacks: [] } : drawn();
  const needYouIds = folded
    ? entries.filter(({ payload }) => payload.needsYou === true).map(({ row }) => row.id)
    : [];
  return {
    ...(needYouIds.length > 0 ? { needYouIds } : {}),
    name,
    folded,
    firstNs: firstNs === null ? null : String(firstNs),
    lastNs: lastNs === null ? null : String(lastNs),
    count: entries.length,
    rows,
    closedStacks,
  };
}

/**
 * E6 for one section (ruled 2026-11-16; F9): the rows drawn, each row of an open block with its
 * `stack`, and the section's closed blocks, none of whose rows is drawn; every row of a group is in
 * its block (G2), `closed` is `view.closed` as it comes (absent: every block open); a closed block
 * is drawn open while any of its rows is selected or drawn with a terminal that has not reported a
 * session.
 */
function stacked(
  name: SectionName,
  entries: readonly Entry[],
  closed: readonly ClosedBlock[] | undefined,
  selected: string | null,
): { rows: RowPayload[]; closedStacks: ClosedStackPayload[] } {
  const stackable = entries.map(({ payload, terminal }) => ({
    id: payload.id,
    group: payload.group,
    needsYou: payload.needsYou === true,
    // Ruled 2026-11-16 (review 2): its row's terminal has not reported a session (S2 7.5), so the
    // terminal's slot names no session for the page: the row stays on screen. THE PAGE COPIES THIS
    // RULE (web/list.js, `unreported`: the same terminal's `sessionId` null in `list.terminals`)
    // to forget the closing and refuse ← and a click on the caption there; a change of one is a
    // change of the other.
    unreported: terminal !== null && terminal.sessionId === null,
    payload,
  }));
  const drawn = stackRows(stackable, name, closed, selected);
  return {
    rows: drawn.rows.map(({ entry, stack }) =>
      stack === null ? entry.payload : { ...entry.payload, stack },
    ),
    closedStacks: drawn.closed,
  };
}

/**
 * The `list` message for one page, without each terminal's `ownsSize` (the page's, task 17).
 *
 * - Listed (design 7.2 through `isListed`): done sessions only with `showDone`; a session that is
 *   open — running, or starting in a terminal of the window — whatever its done mark (S2 12.10);
 *   the row of a `new` terminal's own session while the terminal is there, one of its own when
 *   the session has none yet (A28), unless it is done and stopped. F33: an empty copy the list
 *   hides (`isHiddenCopy`) that no terminal of the window shows is listed as a done one, open or not: only
 *   with `showDone` (or a typed search), in no field of `counts` and no switcher item while hidden; it
 *   is not one of `doneHidden` unless it is done. One a terminal of the window shows is listed by
 *   the rules above, whatever else holds.
 * - Sections (S2 12.1, `sectionOf`): Open, Parked (F44: every row parked now, running or not,
 *   whatever its age, the most recently parked first; never folded as a whole), Recent (key
 *   `week`), Earlier; Recent and Earlier each folded unless the view unfolds it or a word is typed (S2 12.8), a
 *   folded one with its count and time span and no rows. A row under Parked has no `slot`, and
 *   neither has its terminal in `terminals` (F44, `parkedTerminals`); Open's order never holds it.
 * - Search (S2 12.8, plan E2–E5, F35): the view's words (`searchWords` of `filter`) and chips
 *   choose the rows of the sections: a row is in them when it matches every word and every chip
 *   (`done`: it is marked done) and, when the list hides it without the filter (done, an empty
 *   copy), when `showDone`, a word or the chip `done` holds. With either set the view is
 *   `filtering`; with a word it is `searching` too: done rows are listed (with their done mark),
 *   `doneHidden` is 0, no section is folded and no stack is formed. Under chips alone the
 *   sections fold and the blocks form as without the filter over the rows that remain, and
 *   `doneHidden` counts the done rows the chips match that are not listed. `counts` are the title
 *   bar's: every row listed without the filter once, by state, the starting ones, those running
 *   in another terminal and (F34) those in Claude Code's background apart, whatever the filter or
 *   the chips list.
 * - Blocks (S2 12.2, plan E6 as ruled 2026-11-16, F9): in every section without a typed search,
 *   `stackRows` over the section's rows with `view.closed` as it comes (absent: every block open); a
 *   section's `count` and time span are all its rows', a closed block's too, its `rows` the drawn
 *   ones (an open block's rows; no row of a closed block, its first neither), its `closedStacks`
 *   its closed blocks' captions ([] during a typed search or while folded).
 * - The switcher (S2 12.8, plan E8, E9): while `view.switcher` is a string, `switcherPayload` over
 *   every row listed with done ones shown (Open's in Open's order, then the others most recent
 *   first), each with what hides it from this page's list; else null. Its `restore` is null here.
 * - `selected` is the resume card given only when it is the card of the view's selected session.
 * - `selectedRow` (S2 12.9, plan E13) is the payload of the row of the view's selected session as
 *   the sections would carry it, its `stack` null, also when they leave it out (a filter, the
 *   chips, done hidden, a folded Recent or Earlier); null when nothing is selected or the session is not
 *   listed even with done ones shown.
 * - Attention (S2 12.4, plan B7): a row's `attention` is `attentionOf` over `input.attention`, and
 *   its `needsYou` (F44) is whether it counts as needing you: `attention` set and not parked (a
 *   parked session is quiet). Every count and order below takes `needsYou`.
 *   `needYou.count` counts the rows listed without the filter that need you, whatever the filter
 *   or the fold, and such a row is in no field of `counts` (the title bar's parts add up);
 *   `needYou.order` holds the ids of the rows of the sections that are not folded that need you —
 *   those the sections carry and those a closed block hides (G5: Ctrl+Shift+J reaches them, and
 *   the block opens for the selection) —, in B6's order (`attentionOrder`); also a done one a
 *   filter lists, which `needYou.count` does not count (E5: the title bar does not move with the
 *   filter).
 */
export function buildListMessage(
  input: ViewInput,
): Omit<ListMessage, 'terminals'> & { terminals: Omit<TerminalPayload, 'ownsSize'>[] } {
  const { view, nowNs } = input;
  const facts = input.attention ?? NO_ATTENTION;
  const { bySession, candidates } = candidatesOf(input);

  const words = searchWords(view.filter);
  const chips = view.chips ?? [];
  const filtering = isFiltering(words, chips);
  // F35: a typed search lists done rows, unfolds every section and forms no block; chips alone
  // narrow the list as it is drawn without them, and the chip `done` lists done rows by itself.
  const searching = words.length > 0;
  const doneChip = chips.includes('done');
  const unfolded = new Set(view.unfolded);
  // Recent and Earlier as the view has them once the filter is cleared; during a typed search
  // nothing is folded.
  const foldedOnce = (name: SectionName): boolean => FOLDS.has(name) && !unfolded.has(name);
  const switching = typeof view.switcher === 'string';

  const counts = {
    working: 0,
    waiting: 0,
    running: 0,
    starting: 0,
    elsewhere: 0,
    background: 0,
    notRunning: 0,
  };
  let needYouCount = 0;
  const shown = new Map<SectionName, Entry[]>(SECTIONS.map((name) => [name, []]));
  const switchable: SwitchEntry[] = [];
  let doneHidden = 0;
  // E13: the selected session's payload, whether the sections show it or not.
  let selectedRow: RowPayload | null = null;
  // F42: every row under Open, whatever the view shows: what Open's order is computed over.
  const openEntries: Entry[] = [];
  for (const row of candidates) {
    const claim = claimOf(row, bySession, input, facts);
    if (claim === null) {
      continue; // not listed even with done ones shown: no row, no count, no switcher item
    }
    const { terminal, ownNew, payload, runs, open } = claim;
    if (row.id === view.selected) {
      selectedRow = payload;
    }
    if (open) {
      openEntries.push({ row, terminal, payload });
    }
    // F33: an empty copy the user did not keep that no terminal of the window shows (the row's
    // `hiddenWhileEmpty`, sections.ts) is listed as a done one is, only with done ones shown, open
    // or not; one a terminal of the window shows is never hidden.
    const hiddenCopy = payload.copyOf?.hiddenWhileEmpty === true;
    // Listed without the filter (stage A's rule with the view's showDone): the counts' rows.
    // F44: what "listed" and the chip Running ask is whether the row runs (a parked row is never
    // done, so it is listed either way).
    const listed =
      isListed(row, (runs && !hiddenCopy) || view.showDone, terminal !== null) ||
      (ownNew && (runs || view.showDone || !row.done));
    // No Searchable is made while no word is set (task 90's review).
    const matches =
      (words.length === 0 || matchesWords(searchable(row), words)) &&
      matchesChips(row, runs, chips);
    const name = sectionOf(row, nowNs, runs);
    const entry: Entry = { row, terminal, payload };
    if (listed) {
      if (payload.needsYou === true) {
        needYouCount += 1;
      } else if (payload.starting) {
        counts.starting += 1;
      } else if (payload.elsewhere?.background === true) {
        counts.background += 1; // F34: in Claude Code's background, not in another terminal
      } else if (payload.elsewhere !== null) {
        counts.elsewhere += 1;
      } else if (row.state === 'not-running') {
        counts.notRunning += 1;
      } else {
        counts[row.state] += 1;
      }
    }
    // A row the view hides without the filter (done, an empty copy) is listed when a word is typed
    // (E5) or, for a done one, under the chip `done` (F35) — never by another chip alone.
    const inSection = matches && (listed || searching || doneChip);
    if (inSection) {
      shown.get(name)?.push(entry);
    } else if (!searching && matches && row.done) {
      // The view hides done ones (an empty copy that is not done is no done one); under chips
      // alone, those the chips match (F35: the footer says how many a `show` would add).
      doneHidden += 1;
    }
    // F33: the switcher lists an empty copy only while the list shows it (`a`, a typed search).
    if (switching && (!hiddenCopy || inSection)) {
      // During a typed search a row the words and chips match is shown, done or in Earlier:
      // nothing hides it. Otherwise each part names what hides it now or once the filter is
      // cleared (a pick clears every chip, `done` too); under chips alone (F35) a done row they
      // match is hidden by `done` unless the chip `done` lists it, and Earlier folds.
      const hiddenBy: HiddenBy[] = [];
      if (!searching || !matches) {
        if (!matches) hiddenBy.push('filter');
        if (!listed && !(matches && doneChip)) hiddenBy.push('done');
        if (name === 'week' && foldedOnce(name)) hiddenBy.push('week-folded');
        if (name === 'earlier' && foldedOnce(name)) hiddenBy.push('folded');
      }
      switchable.push({ entry, open, parked: name === 'parked', hiddenBy });
    }
  }

  const openRank = rankOfOpen(openEntries, input);
  const parkedNow = parkedTerminals(input.rows, input.terminals);
  const byOpenRank = (a: Entry, b: Entry): number =>
    (openRank.get(a.row.id) ?? 0) - (openRank.get(b.row.id) ?? 0);
  const needing: { id: string; attention: AttentionPayload }[] = [];
  const sections = SECTIONS.map((name) => {
    const entries = shown.get(name) ?? [];
    entries.sort(name === 'open' ? byOpenRank : name === 'parked' ? compareParked : compareRecent);
    // Only Recent and Earlier fold as a whole (F44: Parked never does; its blocks close as any).
    const folded = !searching && foldedOnce(name);
    if (!folded) {
      // G5: also a row a closed block hides, so that `needYou` does not move with the blocks.
      for (const { payload } of entries) {
        if (payload.needsYou === true && payload.attention !== null) {
          needing.push({ id: payload.id, attention: payload.attention });
        }
      }
    }
    // S2 12.2: a typed search flattens every block; chips alone keep them (F35).
    const drawn = searching
      ? () => ({ rows: entries.map((entry) => entry.payload), closedStacks: [] })
      : () => stacked(name, entries, view.closed, view.selected);
    return sectionPayload(name, entries, folded, drawn);
  });

  return {
    t: 'list',
    nowNs: String(nowNs),
    counts,
    needYou: { count: needYouCount, order: attentionOrder(needing, facts) },
    sections,
    doneHidden,
    banner: null,
    terminals: input.terminals.map((terminal) => ({
      id: terminal.id,
      // F44 (S2 7.6): a terminal of a parked session shows no number, whatever the registry holds.
      slot: parkedNow.has(terminal.id) ? null : terminal.slot,
      sessionId: terminal.sessionId,
      state: terminal.state,
      notReported: terminal.notReported,
      cols: terminal.cols,
      rows: terminal.rows,
      openedNs: String(terminal.openedNs),
      // Issue #166: only while a restart holds it (the page shows no ended bar for it).
      ...(terminal.restarting === true ? { restarting: true as const } : {}),
    })),
    selected:
      input.selected !== null && input.selected.sessionId === view.selected ? input.selected : null,
    dirs: projectDirs(input.rows),
    filtering,
    searching,
    switcher:
      typeof view.switcher === 'string'
        ? switcher(view.switcher, switchable, facts, byOpenRank)
        : null,
    selectedRow,
  };
}

/**
 * F37, F42 (S2 12.9): Open's rows as a page draws them without filter, every block open — the order
 * a move is computed over and the one the freeze keeps — `buildListMessage` with a neutral view: no
 * filter, no chip, every block open, nothing selected, done ones shown unless `showDone` is false
 * (with them, every row under Open is in it; what showing done ones adds are empty copies the list
 * otherwise hides). Each row of a block carries its `stack`.
 */
export function openRows(
  input: Omit<ViewInput, 'view' | 'selected'>,
  showDone = true,
): RowPayload[] {
  const message = buildListMessage({
    ...input,
    selected: null,
    view: {
      filter: '',
      unfolded: [],
      showDone,
      selected: null,
      chips: [],
      closed: [],
      switcher: null,
    },
  });
  return message.sections.find((section) => section.name === 'open')?.rows ?? [];
}

/**
 * F42 (S2 12.1): the order a freeze keeps now — Open as drawn with done ones shown, with each held
 * place no successor takes put back after the nearest earlier kept id (`frozenOrder` over
 * `openRows(input, true)` and `heldPlaces(input)`). The server's freeze after a refresh and a
 * move's plan (reorder.ts) both take it, so that they agree.
 */
export function keptNow(input: Omit<ViewInput, 'view' | 'selected'>): string[] {
  return frozenOrder(
    input.openOrder ?? [],
    openRows(input, true).map((row) => row.id),
    heldPlaces(input),
  );
}

/**
 * E9's input: every row listed with done ones shown, Open's in Open's order (F42: the kept one,
 * `byOpenRank`), then Parked's most recently parked first (F44, `compareParked`), and then the
 * others most recent first, each once with its payload (the list's, without a stack) and what hides it;
 * `needOrder` is B6's order (`attentionOrder`) over those that need you (`needsYou`: never a
 * parked one).
 */
function switcher(
  query: string,
  switchable: readonly SwitchEntry[],
  facts: AttentionFacts,
  byOpenRank: (a: Entry, b: Entry) => number,
): SwitcherPayload {
  const ordered = [
    ...switchable.filter((one) => one.open).sort((a, b) => byOpenRank(a.entry, b.entry)),
    ...switchable.filter((one) => one.parked).sort((a, b) => compareParked(a.entry, b.entry)),
    ...switchable
      .filter((one) => !one.open && !one.parked)
      .sort((a, b) => compareRecent(a.entry, b.entry)),
  ];
  const needing: { id: string; attention: AttentionPayload }[] = [];
  const candidates: SwitchCandidate[] = ordered.map(({ entry, open, parked, hiddenBy }) => {
    const { attention } = entry.payload;
    const need = entry.payload.needsYou === true && attention !== null;
    if (need) {
      needing.push({ id: entry.payload.id, attention });
    }
    return {
      row: entry.payload,
      searchable: searchable(entry.row),
      open,
      parked,
      need,
      hiddenBy,
    };
  });
  return switcherPayload(query, candidates, attentionOrder(needing, facts));
}
