/**
 * What a page can ask the server to do (S2 8.2.3 `act`): in stage A resume a session, start a new
 * one, close an ended terminal, open a link; from stage D edit a session (S2 12.5): its label,
 * group and note, done and undone, its pull requests; from stage C restore the banner's sessions
 * and dismiss its offer (S2 12.7); since F15 add and remove the new form's favourite flags (S2
 * 12.6); since F18 set or remove the session's ticket (S2 12.5); since F30 end a session's program and
 * mark it done, on the user's word in the page's dialog (`end-session`, end-session.ts; with
 * `mark` `park`, end it and park it, the dialog "Park" of S2 12.15); since F36
 * read the settings screen and change one setting of config.json (`settings`, `setting-set`,
 * `setting-default`, settings.ts: no path, no program, no key outside its table's changeable ones);
 * since F37 move a session of Open one place up or down (`reorder`, reorder.ts; since F42 any row of
 * Open), and since the drag drop one at a place of Open (`reorder-to`, reorder.ts); since F40 answer the offer to carry fields over after `/clear` (`carry-over`,
 * `dismiss-carry-over`, carry-over.ts: the offer computed again, one transaction); since F44 park
 * and un-park a session (`park`, `unpark`: step 1's markParked and markUnparked); since the mark
 * unread mark a session unread or read (`unread`, `read`: attention.ts's `mark`); since issue #166
 * restart a session's program in its terminal, with #188's flags (`restart`, restart.ts: every
 * refusal before the end, then the end as `end-session` makes it without the done mark, then a
 * plain resume); since issue #199 open a shell under a session's terminal (`shell`, shells.ts: the
 * act names only the terminal; the program, its folder and its environment are the server's,
 * S2 15.1); since issue #234 close the bar of a changed startup file (`env-hint-seen`,
 * env-hint.ts), and each act that starts programs with the server's environment — `new`,
 * `resume`, `restart`, `shell`, `restore` — looks at the startup files first, before anything is
 * started (S2 5.2). Every field of an action is the page's — any page that passed the handshake — so each
 * one is checked here again and goes through step 1's own rules: a resume
 * names a session and nothing more (the guard, the lock and the command builder decide the rest,
 * S2 11.1), a new session's directory, label, group and flags are checked as `skydeck new` checks
 * them (design 7.7) — both through `launches.ts`, the one way the window starts a session (plan
 * C1) —, a terminal is closed only once its program has ended (principle 6), a link is opened only
 * when S2 9.6 allows it, and an edit is made by step 1's own functions (design 7.1, 7.3) on a
 * session the store knows. No action carries a program or an argument list (S2 8.3).
 */
import { modelRestartFlags, unknownFlags, withNewChoices } from '../claude/launch.ts';
import { launchReaches } from '../claude/live-mode.ts';
import type { PermissionMode } from '../claude/new-choices.ts';
import { statusProvider } from '../github.ts';
import { RefError, SkydeckError } from '../platform/errors.ts';
import type { Deck } from '../sessions/deck.ts';
import { cleanGroup, cleanLabel } from '../sessions/labels.ts';
import type { ListRow } from '../sessions/list.ts';
import { loadRows } from '../sessions/load.ts';
import {
  attachManualPr,
  detachSessionPr,
  discardKeptNote,
  markDone,
  markParked,
  markUndone,
  markUnparked,
  requireTicket,
  setGroup,
  setLabel,
  setNote,
  setTicket,
} from '../sessions/meta.ts';
import type { Terminal } from '../terminals/types.ts';
import { sanitize } from '../text/sanitize.ts';
import { failureKind } from './auth.ts';
import { isBusy } from './busy.ts';
import type { CarryOver } from './carry-over.ts';
import { createEndings, RESTARTING } from './end-session.ts';
import { splitFlags } from './flags.ts';
import { addFavourite, removeFavourite } from './favourites.ts';
import type { ActionHandler, PageInfo, SlotHold, TerminalHub } from './hub.ts';
import { createLaunches } from './launches.ts';
import type { Launched } from './launches.ts';
import type { PrFetches } from './pr-fetches.ts';
import type { Sends } from './send.ts';
import type { Uploads } from './uploads.ts';
import type { Prompts } from './prompts.ts';
import type { Shells } from './shells.ts';
import type { TicketFetches } from './ticket-fetches.ts';
import { parsePageMessage } from './protocol.ts';
import { createRestarts } from './restart.ts';
import type { RestartOutcome } from './restart.ts';
import type { ActMessage, ResultMessage, SettingsPayload } from './protocol.ts';
import type { Settings } from './settings.ts';
import type { Updates } from './updates.ts';
import type { DropPlace } from './view/slot-moves.ts';
import { linkToOpen } from './windows.ts';

export interface ActionDeps {
  deck: Deck;
  hub: TerminalHub;
  /**
   * The terminal to open a launch of this size with (task 23 passes task 21's windowTerminal). It
   * only BUILDS the object: nothing is spawned and no slot is taken before its `open()` (ruled,
   * review 1 of task 32; tasks 21 and 23 keep it so). The actions build it before the guard and
   * the lock, so that a factory that throws leaves nothing taken; a refused action never opens it.
   * Issue #166: a restart's resume passes its `hold`; that terminal takes the held number.
   */
  terminalFor(size: { cols: number; rows: number }, hold?: SlotHold): Terminal;
  /** Task 19's openLink, bound to the configuration and the interop link. */
  openLink(url: string): Promise<boolean>;
  log: (line: string) => void;
  /** The store was written on the server's own connection: rows again and lists now (D7). */
  changed(): void;
  /** task 36's PrFetches (the server passes one). */
  prs: Pick<PrFetches, 'fetch' | 'refresh'>;
  /** F19's TicketFetches (the server passes one). Absent: a ticket's status is read only by the
   *  tick, and `ticket-refresh` answers that skydeck cannot do that action. */
  tickets?: Pick<TicketFetches, 'fetch'>;
  /** Plan C 2.3: `act restore` (task 73's restorer, wired by task 74), which answers once the run
   *  has begun or with its refusal. Absent: the kind answers "skydeck cannot do that action". */
  restore?(sessionIds: readonly string[]): { ok: true } | { ok: false; error: string };
  /** Plan C 2.3, C9: `act dismiss-restore`. Absent: as `restore`. */
  dismissRestore?(bootId: string): { ok: true } | { ok: false; error: string };
  /** F36: the settings screen (settings.ts, one per server). Absent: its kinds answer "skydeck
   *  cannot do that action". */
  settings?: Settings;
  /** F36: a setting was changed: every page's screen follows (the server's `pages.settings`). */
  settingsChanged?(payload: SettingsPayload): void;
  /** F38: the check for a newer skydeck (updates.ts, one per server). Absent: its kinds answer
   *  "skydeck cannot do that action". */
  updates?: Pick<Updates, 'check' | 'look' | 'apply' | 'seen'>;
  /** Issue #234 (S2 5.2): the bar of a changed startup file — a look at once (never throws), and
   *  the ×. Absent: no look, and `env-hint-seen` is not an action. */
  envHint?: { check(): void; dismiss(): void };
  /** F40 (design 7.1, S2 12.6): the carry over after `/clear` (carry-over.ts, one per server); a
   *  busy store is thrown. Absent: its kinds answer "skydeck cannot do that action". */
  carryOver?: Pick<CarryOver, 'carry' | 'dismiss'>;
  /** F37, F42 (S2 12.9): `act reorder` for the page that sent it (reorder.ts): any row of Open,
   *  its new order and numbers written together; a busy store is thrown. Absent: the kind answers
   *  "skydeck cannot do that action". */
  reorder?(
    page: PageInfo,
    sessionId: string,
    direction: 'up' | 'down',
  ): { ok: true } | { ok: false; error: string };
  /** S2 12.9 (dragging): `act reorder-to` for the page that sent it (reorder.ts's `reorderTo`): a
   *  session of Open dropped at `place`, written as `reorder`; a busy store is thrown. Absent: the
   *  kind answers "skydeck cannot do that action". */
  reorderTo?(page: PageInfo, place: DropPlace): { ok: true } | { ok: false; error: string };
  /** S2 12.4: `act unread` and `act read` on the session's row (attention.ts's `mark`, the lists
   *  pushed when it changed the facts). Absent: the kinds answer "skydeck cannot do that action". */
  mark?(row: ListRow, kind: 'unread' | 'read'): { ok: true } | { ok: false; error: string };
  /** S2 12.4: `act done` clears the session's mark unread at once (attention.ts's `clearUnread`;
   *  every other way of marking done is cleared at the next look); the lists follow the act's own
   *  `changed()`. */
  doneUnread?(sessionId: string): void;
  /** Issue #199 (S2 7.10): `act shell`, a shell under the session terminal the act names
   *  (shells.ts, one per server). Absent: the kind answers "skydeck cannot do that action". */
  shells?: Pick<Shells, 'open'>;
  /** Fork plan unit 3 (S2 12.6): `act send`, a prompt typed into a session's terminal (send.ts,
   *  one per server), and the composer's `mode` and `model` (a restart once Claude is idle).
   *  Absent: the kinds answer "skydeck cannot do that action". */
  sends?: Pick<Sends, 'send' | 'mode' | 'whenIdle'>;
  /** S2 12.6: `act attach`, a part of a file the composer attaches (uploads.ts, one per server).
   *  Absent: the kind answers "skydeck cannot do that action". */
  uploads?: Pick<Uploads, 'part'>;
  /** S2 12.6: a mode act ended, whatever its outcome: the footer is read again for the lists. */
  modeChanged?: (term: string) => void;
  /** Fork plan unit 4 (S2 8.2.10): `act answer`, the page's answer to a held prompt (prompts.ts,
   *  one per server). Absent: the kind answers "skydeck cannot do that action". */
  prompts?: Pick<Prompts, 'answer'>;
}

/** A result without its `t` and `id`, which `act` adds. */
type Answer = Omit<ResultMessage, 't' | 'id'>;

/** Stage D's actions (S2 12.5), and F18's ticket: each names a session the store knows. */
type EditAction = Extract<
  ActMessage,
  {
    kind:
      | 'label'
      | 'group'
      | 'note'
      | 'done'
      | 'undone'
      | 'park'
      | 'unpark'
      | 'unread'
      | 'read'
      | 'pr-refresh'
      | 'pr-add'
      | 'pr-rm'
      | 'ticket'
      | 'ticket-refresh';
  }
>;

const DONE: Answer = { ok: true, lines: [], error: null, sessionId: null };

/** Principle 6: skydeck never ends a program by itself; `close-terminal` takes only an ended one. */
const STILL_RUNS = 'the program still runs; end it inside claude';
const NO_TERMINAL = 'this terminal is no longer there';
const NOT_A_LINK = 'skydeck opens only http and https links of at most 2,048 characters';
/** S2 9.6: openLink could not start the program `window.links` names. */
const LINK_FAILED = {
  default:
    'the link could not be opened: the default browser could not be started (window.links "edge" opens links in Edge)',
  edge: 'the link could not be opened: Edge could not be started',
} as const;
const NOT_AN_ACTION = 'skydeck cannot do that action';
const FOOTER_NOT_REACHED =
  "the terminal shows a permission mode that this session's launch does not reach; look at it first";
const FLAGS_NOT_KNOWN =
  'skydeck does not know the flags this session started with, so a model change can lose some; use Restart > Other flags… and write the flags with --model';

/** S2 12.6: the model restart's flags, or why it refuses (a flag would go without a word). */
function modelFlags(
  launch: readonly string[] | null,
  model: string,
  mode: PermissionMode,
): string[] | { refusal: string } {
  if (launch === null) return { refusal: FLAGS_NOT_KNOWN };
  const unknown = unknownFlags(launch);
  if (unknown.length > 0) {
    return {
      refusal: `this session started with flags skydeck does not know (${unknown.join(' ')}), so a model change would lose them; use Restart > Other flags… and write the flags with --model`,
    };
  }
  if (!launchReaches(launch, mode)) return { refusal: FOOTER_NOT_REACHED };
  return modelRestartFlags(launch, model, mode);
}

/** Issue #234: the acts that start programs with the server's environment (S2 5.2). */
const STARTS_WITH_SERVER_ENV: ReadonlySet<ActMessage['kind']> = new Set([
  'new',
  'resume',
  'restart',
  'shell',
  'restore',
]);
/** Plan D 2.5: the row of a `new` terminal whose session the store does not know yet (A28). */
const NOT_STARTED = 'this session has not started yet; edit it once it runs';
/** S2 12.4: `unread` or `read` on such a row. */
const NOT_STARTED_MARK = 'this session has not started yet; mark it once it runs';
/** S2 12.5: a note's save whose `base` is no longer the stored note. */
const NOTE_CHANGED =
  'the note was changed elsewhere while you edited it; your text is still in the box';
const BUSY = "skydeck's database is busy; try again";
/** F19: `ticket-refresh` for a session whose ticket no provider reads (or that has none). */
const NO_TICKET_STATUS = "no status is read for this session's ticket";

function refusal(message: string): Answer {
  return { ok: false, lines: [message], error: message, sessionId: null };
}

/**
 * A launch (launches.ts) as a result. Refused: its message's lines, as step 1's command line prints
 * them (failureText: one line per line of the message, sanitised — a message can quote what the
 * page sent, a flag as typed), and the same text as one line for `error`. Otherwise its outcome's
 * lines, and the session only when it started (plan A25).
 */
function answerOf(launch: Launched): Answer {
  if (launch.refused) {
    return { ok: false, lines: launch.lines, error: launch.lines.join(' '), sessionId: null };
  }
  const ok = launch.code === 0;
  return { ok, lines: launch.lines, error: null, sessionId: ok ? launch.sessionId : null };
}

/**
 * Issue #166: a restart's outcome as its result. Refused: its words, nothing ended (no `ended`).
 * Given up: its words, `ended` false. Ended and not resumed: why, `ended` true. Ended and resumed:
 * the resume's answer (answerOf) with `ended` true, its lines also the error when it did not start
 * the session.
 */
function restarted(outcome: RestartOutcome): Answer {
  switch (outcome.kind) {
    case 'refused':
      return refusal(outcome.error);
    case 'not-ended':
      return { ...refusal(outcome.error), ended: false };
    case 'not-resumed':
      return { ...refusal(outcome.error), ended: true };
    case 'resumed': {
      const answer = answerOf(outcome.launched);
      const error = answer.ok ? null : (answer.error ?? answer.lines.join(' '));
      return { ...answer, error, ended: true };
    }
  }
}

/**
 * A SkydeckError thrown by an action as its result, as answerOf answers a refusal: one line per
 * line of the message (`act` sanitises each), and the same text as one line for `error`.
 */
function refusedBy(error: SkydeckError): Answer {
  const lines = error.message.replace(/\n$/, '').split('\n');
  return { ok: false, lines, error: lines.join(' '), sessionId: null };
}

/** A restore dep's answer (plan C 2.3): `ok` with no lines and no session (C21), or its error. */
function answered(outcome: { ok: true } | { ok: false; error: string }): Answer {
  return outcome.ok ? DONE : refusal(outcome.error);
}

/** The action's id, to answer with; 0 when it has none (parsePageMessage lets no such action through). */
function idOf(action: unknown): number {
  const id: unknown = (action as { id?: unknown } | null)?.id;
  return Number.isSafeInteger(id) && (id as number) >= 0 ? (id as number) : 0;
}

/**
 * The action checked again where it is acted on (ruled, review 1 of task 32), by the one parser of
 * page messages (S2 8.2.3: its kind, the types and the limits of its fields, well-formed text),
 * so that the rule has one place: the checked copy, or the parser's kind (fixed text) for one
 * that fails.
 */
function checked(
  action: ActMessage,
): { ok: true; action: ActMessage } | { ok: false; kind: string } {
  let text: string | undefined;
  try {
    text = JSON.stringify(action) as string | undefined;
  } catch {
    text = undefined;
  }
  if (text === undefined) return { ok: false, kind: 'act: cannot be read' };
  const parsed = parsePageMessage(text);
  if (!parsed.ok) return parsed;
  return parsed.value.t === 'act'
    ? { ok: true, action: parsed.value }
    : { ok: false, kind: 't: not an action' };
}

/** A label or group left empty, or holding only white space, is none (ruled, review 1 of task 32;
 *  S2 12.6): a form field the user may leave blank, where step 1's cleanLabel would refuse it —
 *  the expression of `skydeck label` and `group`, and setNote's rule for a note that clears. */
function orNone(text: string): string | null {
  return text.trim() === '' ? null : text;
}

/**
 * The ActionHandler of stage A. `resume` → `launches.resume` with the action's size (plan C1: the
 * window's "already open" refusal, `prepareResumeById` — the guard on refreshed rows, the lock —,
 * the session's terminals that are over closed, `launchPrepared` with `terminalFor`) — with issue
 * #188's `flags` (the field's text) split by `splitFlags` first and passed on in place of the
 * recorded flags (a text it cannot split is refused in its words, nothing taken); `new` →
 * `splitFlags` → `launches.newSession` with the form's directory, label and group (a blank one is
 * none, `orNone`) → `prepareNew` → `launchPrepared`. A launch answers its outcome's lines (`ok` when
 * it started, with the session's id); a refusal (the window's, the guard, the lock, RefError,
 * prepareNew's) answers its message. `close-terminal` → `hub.close`; `open-link` → `linkToOpen`,
 * then `openLink`. Stage D's kinds (label, group, note, done, undone, pr-refresh, pr-add, pr-rm)
 * and F18's `ticket` →
 * `edit` on a session the store knows (`requireKnown`); every write calls `changed()` once, a
 * refusal never. A resume is refused while the window has a terminal of the session whose program
 * may still run (ruled, review 2 of task 32), and before it opens its terminal it closes the
 * session's terminals that are over (ended, lost, not started): an ended terminal is dropped when
 * its session runs again (ruled, review of task 13). Stage C's kinds: `restore` →
 * `deps.restore(sessionIds)`, `dismiss-restore` → `deps.dismissRestore(bootId)`, each answering
 * `ok` with no lines or its error; without the dep the kind answers `skydeck cannot do that
 * action`, nothing done. F15's kinds (S2 12.6): `favourite-add` → addFavourite (the refusal's words,
 * or `ok` once the lists were told), `favourite-remove` → removeFavourite (`ok`; the lists told
 * only when it removed one). F30's `end-session` → `endings.end` (end-session.ts): its refusal,
 * or `ok` with `ended` once the program ended or the wait is over. F36's `settings` → the screen's
 * payload; `setting-set` and `setting-default` → `settings.set` / `settings.reset` (settings.ts: the
 * table, config.json's rules, the file written whole), answered with the screen as it is then — a
 * refusal too —; after a change the lists follow (`changed()`, for a key the rows are made with)
 * and every page's screen (`settingsChanged`), a refusal tells nobody.
 *
 * Never rejects (2.5): an action that is not well formed is refused with one log line (the
 * parser's kind), and an unexpected error is answered `ok: false` and logged by kind (failureKind)
 * — never its message, which can quote what the page sent or a path; when it came after a resume's
 * lock was taken and before its terminal was opened, the lock is given back. A terminal whose
 * `open()` rejects is answered as an open that timed out: no command to run by hand, the lock and
 * the label kept. Every text of a result is sanitised.
 */
export function createActions(deps: ActionDeps): ActionHandler {
  const { deck, hub, log } = deps;
  // The window's one way to start a session (plan C1); its log lines get the actions' prefix.
  const launches = createLaunches({
    deck,
    hub,
    terminalFor: (size, hold) => deps.terminalFor(size, hold),
    log: (line) => log(`act ${line}`),
  });
  // F30: the one way the window ends a session's program, on the user's word in the dialog.
  const endings = createEndings({ deck, hub, log, changed: () => deps.changed() });
  // Issue #166: the restart, by those two.
  const restarts = createRestarts({ deck, hub, endings, launches, log });

  /** Issue #166: whether a restart holds a terminal of the session (then an action on it waits for
   *  nobody; it is refused). */
  function restarting(sessionId: string): boolean {
    return hub
      .list()
      .some(
        (term) =>
          term.restarting === true && (term.sessionId ?? term.expectedSessionId) === sessionId,
      );
  }

  /**
   * Plan D9: an edit acts only on a session the store knows, a row of loadRows — the id is whole,
   * so nothing is resolved and no refresh runs first. The row of a `new` terminal whose session
   * the store does not know yet (A28) is refused as not started (2.5); any other id is RefError's,
   * as for `act resume`. Its row is the answer (F44: `park` reads whether it is parked now and
   * its transcript).
   */
  function requireKnown(sessionId: string, notStarted = NOT_STARTED): ListRow {
    const known = loadRows(deck).find((row) => row.id === sessionId);
    if (known !== undefined) return known;
    const waits = hub
      .list()
      .some((terminal) => terminal.kind === 'new' && terminal.expectedSessionId === sessionId);
    if (waits) throw new SkydeckError(notStarted);
    throw new RefError(`no session matches '${sanitize(sessionId)}'`, []);
  }

  /**
   * After a write on the server's own connection: every window's list follows now (D7). The write
   * is committed, so a `changed()` that throws is logged by kind and the answer stays `ok` (ruled
   * on #90, review 2).
   */
  function tell(kind: ActMessage['kind']): void {
    try {
      deps.changed();
    } catch (error) {
      log(`act ${kind}: the lists were not told (${failureKind(error)})`);
    }
  }

  /** F19: a ticket's status read in the background; a failure to ask is logged by kind. */
  function readStatus(kind: ActMessage['kind'], urls: string[]): void {
    try {
      deps.tickets?.fetch(urls);
    } catch (error) {
      log(`act ${kind}: the status was not asked for (${failureKind(error)})`);
    }
  }

  /** The answer to an edit that wrote: `ok` once the lists were told (`tell`). */
  function wrote(kind: ActMessage['kind']): Answer {
    tell(kind);
    return DONE;
  }

  /**
   * S2 12.5, plan D9, D10: in one store transaction the stored note ('' for none) is read; when it
   * is already the text sent (a save sent again after its answer was lost, also one that cleared
   * the note) nothing is written; when it is not `base`, the note changed since the edit began and
   * the save is refused; else setNote. After a write, the note file a failed editor kept goes.
   */
  function saveNote(action: Extract<EditAction, { kind: 'note' }>): Answer {
    const { sessionId, text, base } = action;
    const outcome = deck.store.transaction(() => {
      const stored = deck.store.meta(sessionId)?.note ?? '';
      if (stored === text || (stored === '' && orNone(text) === null)) return 'stored';
      if (stored !== base) return 'changed';
      setNote(deck, sessionId, text);
      return 'saved';
    });
    if (outcome === 'changed') return refusal(NOTE_CHANGED);
    if (outcome === 'stored') return DONE;
    discardKeptNote(deck, sessionId);
    return wrote('note');
  }

  /**
   * Stage D's edits (S2 12.5) through step 1's functions, as the commands make them: `label` and
   * `group` are none when blank, else cleanLabel / cleanGroup (their refusals are the commands'),
   * then setLabel / setGroup; `ticket` (F18) requireTicket with the configuration's `ticketUrl`
   * (its refusals are `skydeck ticket set`'s), then setTicket — empty text removes it; `note`
   * saveNote; `done`, `undone` markDone, markUndone; F44: `park` markParked over the session's row
   * (nothing written, and no `changed()`, when it is parked already: the first time is kept),
   * `unpark` markUnparked; S2 12.4: `unread`, `read` deps.mark over the session's row (a row of a
   * session not started yet refused in its own words); `pr-add`
   * attachManualPr (origin manual, an earlier detach cleared), then the fetch in the background
   * (D8), answered `attached <url>` without waiting for it; `pr-rm` detachSessionPr; `pr-refresh`
   * the explicit refresh in the background, `ok` at once. F19: a ticket set that a provider reads
   * has its status read at once in the background (`tickets.fetch`); `ticket-refresh` reads the
   * status of the session's ticket (the one set, else its group's link) now, `ok` at once, or is
   * refused when no provider reads it.
   */
  function edit(action: EditAction): Answer {
    const { sessionId } = action;
    const mark = action.kind === 'unread' || action.kind === 'read';
    const known = requireKnown(sessionId, mark ? NOT_STARTED_MARK : NOT_STARTED);
    switch (action.kind) {
      case 'label': {
        const text = orNone(action.text);
        setLabel(deck, sessionId, text === null ? null : cleanLabel(text));
        return wrote(action.kind);
      }
      case 'group': {
        const text = orNone(action.text);
        setGroup(deck, sessionId, text === null ? null : cleanGroup(text));
        return wrote(action.kind);
      }
      case 'ticket': {
        const address = requireTicket(action.text, deck.config.ticketUrl);
        setTicket(deck, sessionId, address);
        tell(action.kind);
        if (address !== null && statusProvider(address, deck.config.ticketStatus) !== null) {
          readStatus(action.kind, [address]);
        }
        return DONE;
      }
      case 'ticket-refresh': {
        const url = loadRows(deck).find((row) => row.id === sessionId)?.ticketStatus?.url;
        if (url === undefined) return refusal(NO_TICKET_STATUS);
        if (deps.tickets === undefined) return refusal(NOT_AN_ACTION);
        readStatus(action.kind, [url]);
        return DONE;
      }
      case 'note':
        return saveNote(action);
      case 'done':
        // Issue #166: a restart that fails leaves the session ended; ended and done it would hide.
        if (restarting(sessionId)) return refusal(RESTARTING);
        markDone(deck, sessionId);
        deps.doneUnread?.(sessionId); // S2 12.4: a done session needs nothing
        return wrote(action.kind);
      case 'undone':
        markUndone(deck, sessionId);
        return wrote(action.kind);
      case 'park':
        return markParked(deck, known) ? wrote(action.kind) : DONE;
      case 'unpark':
        markUnparked(deck, sessionId);
        return wrote(action.kind);
      case 'unread':
      case 'read':
        // S2 12.4: attention's, which pushes the lists itself (no store write of step 1's).
        return deps.mark === undefined
          ? refusal(NOT_AN_ACTION)
          : answered(deps.mark(known, action.kind));
      case 'pr-add': {
        const key = attachManualPr(deck, sessionId, action.url);
        tell(action.kind);
        try {
          deps.prs.fetch([key.url]);
        } catch (error) {
          log(`act pr-add: the fetch was not asked for (${failureKind(error)})`);
        }
        return { ok: true, lines: [`attached ${key.url}`], error: null, sessionId: null };
      }
      case 'pr-rm':
        detachSessionPr(deck, sessionId, action.url);
        return wrote(action.kind);
      case 'pr-refresh':
        deps.prs.refresh(sessionId);
        return DONE;
    }
  }

  async function run(page: PageInfo, action: ActMessage): Promise<Answer> {
    // Issue #234 (S2 5.2): an act that starts programs with the server's environment looks at
    // the startup files first, before anything is started (also when the start is then refused),
    // so that the bar is there at the click.
    if (STARTS_WITH_SERVER_ENV.has(action.kind)) deps.envHint?.check();
    switch (action.kind) {
      case 'resume': {
        // #188: `flags` given, the field's text split as `new`'s, in place of the recorded flags.
        let flags: string[] | null = null;
        if (action.flags !== undefined) {
          const split = splitFlags(action.flags);
          if (!split.ok) return refusal(split.error);
          flags = split.flags;
        }
        const size = { cols: action.cols, rows: action.rows };
        return answerOf(await launches.resume(action.sessionId, size, flags));
      }
      case 'new': {
        const flags = splitFlags(action.flags);
        if (!flags.ok) return refusal(flags.error);
        const request = {
          dir: action.dir,
          label: orNone(action.label),
          group: orNone(action.group),
          flags: withNewChoices(flags.flags, {
            mode: action.mode ?? null,
            model: action.model ?? null,
          }),
        };
        return answerOf(
          await launches.newSession(request, { cols: action.cols, rows: action.rows }),
        );
      }
      case 'close-terminal': {
        // Issue #166: the terminal of a restart is the session's until its next terminal is open.
        if (hub.list().some((term) => term.id === action.term && term.restarting === true)) {
          return refusal(RESTARTING);
        }
        const closed = hub.close(action.term);
        if (closed === 'ok') return DONE;
        return refusal(closed === 'running' ? STILL_RUNS : NO_TERMINAL);
      }
      case 'open-link': {
        const link = linkToOpen(action.url);
        if (link === null) return refusal(NOT_A_LINK);
        return (await deps.openLink(link))
          ? DONE
          : refusal(LINK_FAILED[deps.deck.config.window.links]);
      }
      case 'label':
      case 'group':
      case 'note':
      case 'done':
      case 'undone':
      case 'park':
      case 'unpark':
      case 'unread':
      case 'read':
      case 'pr-refresh':
      case 'pr-add':
      case 'pr-rm':
      case 'ticket':
      case 'ticket-refresh':
        return edit(action);
      case 'restore':
        return deps.restore === undefined
          ? refusal(NOT_AN_ACTION)
          : answered(deps.restore(action.sessionIds));
      case 'dismiss-restore':
        return deps.dismissRestore === undefined
          ? refusal(NOT_AN_ACTION)
          : answered(deps.dismissRestore(action.bootId));
      case 'favourite-add': {
        const refused = addFavourite(deck.store, action.text, action.at);
        return refused === null ? wrote(action.kind) : refusal(refused);
      }
      case 'favourite-remove':
        return removeFavourite(deck.store, action.text) ? wrote(action.kind) : DONE;
      case 'end-session': {
        const outcome = await endings.end(action.term, action.sessionId, action.mark ?? 'done');
        return outcome.ok ? { ...DONE, ended: outcome.ended } : refusal(outcome.error);
      }
      case 'restart': {
        // #188: `flags` given, the field's text split as `resume`'s, in place of the recorded ones.
        let flags: string[] | null = null;
        if (action.flags !== undefined) {
          const split = splitFlags(action.flags);
          if (!split.ok) return refusal(split.error);
          flags = split.flags;
        }
        return restarted(await restarts.restart(action.term, action.sessionId, flags));
      }
      case 'send': {
        if (deps.sends === undefined) return refusal(NOT_AN_ACTION);
        const sent = await deps.sends.send(action.term, action.text);
        if (sent.ok) return DONE;
        return sent.kind === 'typed'
          ? { ...refusal(sent.error), typed: true }
          : refusal(sent.error);
      }
      case 'attach': {
        if (deps.uploads === undefined) return refusal(NOT_AN_ACTION);
        const taken = deps.uploads.part(page.windowId, action);
        if (!taken.ok) return refusal(taken.error);
        return taken.path === null ? DONE : { ...DONE, path: taken.path };
      }
      case 'mode': {
        if (deps.sends === undefined) return refusal(NOT_AN_ACTION);
        try {
          const set = await deps.sends.mode(action.term, action.mode);
          return set.ok ? DONE : refusal(set.error);
        } finally {
          deps.modeChanged?.(action.term);
        }
      }
      case 'model': {
        if (deps.sends === undefined) return refusal(NOT_AN_ACTION);
        const { model } = action;
        const ran = await deps.sends.whenIdle(action.term, (idle) =>
          restarts.restart(action.term, idle.sessionId, (launch) =>
            modelFlags(launch, model, idle.mode),
          ),
        );
        return ran.ok ? restarted(ran.value) : refusal(ran.error);
      }
      case 'answer': {
        if (deps.prompts === undefined) return refusal(NOT_AN_ACTION);
        const answered = deps.prompts.answer(action.session, action.prompt, action.decision);
        return answered.ok ? DONE : refusal(answered.error);
      }
      case 'settings':
        return deps.settings === undefined
          ? refusal(NOT_AN_ACTION)
          : { ...DONE, settings: deps.settings.payload() };
      case 'setting-set':
      case 'setting-default':
        return changeSetting(action);
      case 'update-check':
      case 'update-look': {
        // F38: the checker decides everything and never rejects; the answer is its state.
        const updates = deps.updates;
        if (updates === undefined) return refusal(NOT_AN_ACTION);
        const update = await (action.kind === 'update-check' ? updates.check() : updates.look());
        return { ...DONE, update };
      }
      case 'update-apply': {
        // Milestone 2: the checker refuses or starts the updater; either way its state goes back.
        const updates = deps.updates;
        if (updates === undefined) return refusal(NOT_AN_ACTION);
        const applied = await updates.apply(action.to);
        return applied.ok
          ? { ...DONE, update: applied.update }
          : { ...refusal(applied.error), update: applied.update };
      }
      case 'update-seen':
        return deps.updates === undefined
          ? refusal(NOT_AN_ACTION)
          : { ...DONE, update: deps.updates.seen() };
      case 'env-hint-seen':
        // A throw (a busy store) is the act's ordinary refusal; the bar then stays.
        if (deps.envHint === undefined) return refusal(NOT_AN_ACTION);
        deps.envHint.dismiss();
        return DONE;
      case 'reorder':
        // Its slots' change pushes every page's list (the registry's change): no `changed()`.
        return deps.reorder === undefined
          ? refusal(NOT_AN_ACTION)
          : answered(deps.reorder(page, action.sessionId, action.direction));
      case 'reorder-to':
        // As `reorder`: its slots' change pushes every page's list; no `changed()`.
        return deps.reorderTo === undefined
          ? refusal(NOT_AN_ACTION)
          : answered(
              deps.reorderTo(page, {
                sessionId: action.sessionId,
                within: action.within,
                before: action.before,
              }),
            );
      case 'carry-over': {
        // F40: the offer computed again and the copy, in one transaction (carry-over.ts).
        const carryOver = deps.carryOver;
        if (carryOver === undefined) return refusal(NOT_AN_ACTION);
        requireKnown(action.sessionId);
        const { sessionId, rev, fields, done } = action;
        const outcome = carryOver.carry({ sessionId, rev, fields, done });
        return outcome.ok ? wrote(action.kind) : refusal(outcome.error);
      }
      case 'dismiss-carry-over': {
        const carryOver = deps.carryOver;
        if (carryOver === undefined) return refusal(NOT_AN_ACTION);
        requireKnown(action.sessionId);
        const outcome = carryOver.dismiss(action.sessionId);
        if (!outcome.ok) return refusal(outcome.error);
        return outcome.changed ? wrote(action.kind) : DONE;
      }
      case 'shell':
        // Issue #199: the terminal and a first size; the shell's lists follow the registry's change.
        return deps.shells === undefined
          ? refusal(NOT_AN_ACTION)
          : answered(await deps.shells.open(action.term, { cols: action.cols, rows: action.rows }));
    }
  }

  /** F36: one setting changed through settings.ts; after a change every list and screen follows. */
  function changeSetting(
    action: Extract<ActMessage, { kind: 'setting-set' | 'setting-default' }>,
  ): Answer {
    const settings = deps.settings;
    if (settings === undefined) return refusal(NOT_AN_ACTION);
    const outcome =
      action.kind === 'setting-set'
        ? settings.set(action.key, action.value)
        : settings.reset(action.key);
    if (!outcome.ok) return { ...refusal(outcome.error), settings: outcome.payload };
    tell(action.kind);
    try {
      deps.settingsChanged?.(outcome.payload);
    } catch (error) {
      log(`act ${action.kind}: the screens were not told (${failureKind(error)})`);
    }
    return { ...DONE, settings: outcome.payload };
  }

  async function answer(page: PageInfo, given: ActMessage): Promise<Answer> {
    const check = checked(given);
    if (!check.ok) {
      log(`act: refused an action that is not valid (${check.kind})`);
      return refusal(NOT_AN_ACTION);
    }
    const action = check.action;
    try {
      return await run(page, action);
    } catch (error) {
      if (error instanceof SkydeckError) return refusedBy(error);
      const kind = failureKind(error);
      if (isBusy(error)) {
        // Ruled (task 23, review 2): another process keeps the store locked; nothing was done.
        log(`act ${action.kind}: the database is busy (${kind})`);
        return refusal(BUSY);
      }
      log(`act ${action.kind}: failed (${kind})`);
      return refusal(`the action failed unexpectedly (${kind})`);
    }
  }

  return {
    async act(page, given) {
      const { ok, lines, error, sessionId, ended, settings, update, typed, path } = await answer(
        page,
        given,
      );
      // Every text of a result passes the sanitiser step 1 prints with (ruled, review 2 of task
      // 32): whatever a message quotes, no escape sequence or line break reaches the page.
      return {
        t: 'result',
        id: idOf(given),
        ok,
        lines: lines.map(sanitize),
        error: error === null ? null : sanitize(error),
        sessionId,
        ...(ended === undefined ? {} : { ended }),
        // F36: its texts are sanitised by settings.ts; a control's `value` is sent exactly.
        ...(settings === undefined ? {} : { settings }),
        // F38: its texts are sanitised by the checker (src/update/record.ts).
        ...(update === undefined ? {} : { update }),
        ...(typed === undefined ? {} : { typed }),
        ...(path === undefined ? {} : { path }),
      };
    },
  };
}
