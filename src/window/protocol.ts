/**
 * The messages between the page and the server (S2 8.2.2, 8.2.3) and the requests on
 * `server.sock` (S2 8.3): the TypeScript types every side codes against (the page reads them
 * through JSDoc `@import`), strict validators for what arrives from a page or a command, and the
 * binary output frame. Later stages add their messages and `act` kinds here: stage D's are label,
 * group, note, done, undone, pr-refresh, pr-add and pr-rm (plan D 2.2); stage C's are restore and
 * dismiss-restore, the banner, and `POST /resume`, `/new` and `/restore` (plan C 2.2); follow-up
 * F36's are settings, setting-set and setting-default, the server's `settings` and the settings
 * screen's payload (S2 12.13); F38's are update-check and update-look, the server's `update` and
 * its payload (S2 16.5); issue #234's are env-hint-seen and the server's `env-hint` (S2 5.2); the
 * fork's chat feed's are `chat-watch` and the server's `chat` (S2 8.2.9; docs/plans/chat-view.md);
 * the fork's answer panel's are `act answer` and the server's `prompt` (S2 8.2.10).
 *
 * The validators read foreign input: they never throw and return `{ ok: false, kind }` with a fixed
 * kind that never quotes the input (plan A22), so a caller can log the kind. This module imports
 * only `src/claude/session-id.ts`, `src/claude/chat-types.ts` (the agent-id rule, the chat's types)
 * and `src/claude/permission-request.ts` (the answer panel's limits and types), which import only
 * each other, and `src/claude/new-choices.ts` (the new form's modes and models), which imports
 * nothing; it uses nothing the page's type check would not know (no `node:` modules).
 */
import { isAgentId } from '../claude/chat-types.ts';
import type { ChatMessage } from '../claude/chat-types.ts';
import { MODEL_ALIASES, PERMISSION_MODES } from '../claude/new-choices.ts';
import type { ModelAlias, PermissionMode } from '../claude/new-choices.ts';
import { MAX_LABEL_BYTES, MAX_OPTIONS, MAX_QUESTIONS } from '../claude/permission-request.ts';
import type {
  PromptOption,
  PromptQuestion,
  QuestionAnswer,
  RequestView,
} from '../claude/permission-request.ts';
import { isSessionId } from '../claude/session-id.ts';

export type { PromptOption, PromptQuestion, QuestionAnswer };

/** Nanoseconds since the Unix epoch, as a decimal string (messages never carry `bigint`). */
export type NsText = string;
/** The colours a page reports; the server uses one for OSC 10 / 11 only when it is `#rrggbb` (S2 7.2). */
export interface ThemePayload {
  fg: string;
  bg: string;
}
/** The keep-alive's state (S2 6.1, 6.2). */
export interface KeepAlivePayload {
  mode: 'wsl' | 'off';
  state: 'running' | 'starting' | 'failed' | 'off';
  since: NsText | null;
  error: string | null;
}

// ---------------------------------------------------------------------------------------------
// page → server
//
// Limits (the validator refuses more): sizes (`cols`, `rows`) are whole numbers 1–65535; strings
// are measured in UTF-8 bytes — paths and URLs at most 4096, other text 1024, `input.data` 64 KiB,
// a note's `text` and `base` 64 KiB each (plan D5); every string must be well formed (no lone
// surrogate). A restore names 1–1,000 distinct session ids (plan C 2.2). A view's `chips` are
// distinct chips, its `closed` at most MAX_CLOSED distinct entries (a section and a text), its
// `switcher` null or a text (plan E 2.3; `closed`: follow-up F3, ruled 2026-11-16).

/** The page's first message (S2 8.2.2). Any `protocol` number is read; the server closes with 4426
 *  for one it does not speak. `nonce`, `proof`: base64url, checked by the server's authentication. */
export interface HelloMessage {
  t: 'hello';
  protocol: number;
  mode: 'key' | 'launch';
  nonce: string;
  proof: string;
}
/** After the server's proof checked out (S2 8.2.2 step 6). `windowId`: 16 lower-case hex
 *  characters, random per page (plan A21). */
export interface StartMessage {
  t: 'start';
  assetVersion: string;
  windowId: string;
  focused: boolean;
  theme: ThemePayload;
}
/** `n`: a whole number from 0; `pong` answers with the same. */
export interface PingMessage {
  t: 'ping';
  n: number;
}
/** `unfolded`: section names ('week', 'earlier'), each once. `selected`: a session id (lower-case UUID) or
 *  null. Stage E's fields (plan E 2.3) are each optional: absent `chips` is none, absent `closed`
 *  is no block closed (E6 as ruled 2026-11-16: every block open), absent `switcher` is closed. */
export interface ViewMessage {
  t: 'view';
  filter: string;
  unfolded: string[];
  showDone: boolean;
  selected: string | null;
  /** E4: each once. */
  chips?: SearchChip[];
  /** E6 (ruled 2026-11-16): the blocks the user closed, each its section and its group; at most
   *  MAX_CLOSED, each once. */
  closed?: ClosedBlock[];
  /** E8: the switcher's text while it is shown; null while it is not. */
  switcher?: string | null;
}
/** E6 (ruled 2026-11-16): a block the user closed — the rows of `group` in `section` (S2 12.2). */
export interface ClosedBlock {
  section: SectionPayload['name'];
  /** The rows' group as the list sends it (sanitised), a text. */
  group: string;
}
/** E6: the most entries view.closed holds. */
export const MAX_CLOSED = 64;
/** F15: the most favourite flags skydeck keeps (S2 12.6); `favourite-add`'s `at` is below it. */
export const MAX_FAVOURITES = 12;
/** Window focus, selection and the terminal area at the page's font (S2 8.2.3, 8.2.6). `byPage`
 *  (S2 12.4, the mark unread): the selection is the page's own, not the user's — the first row a
 *  page that loads selects by itself, or the selection a page that reconnects reports again; a
 *  fact the page reports, from which the server judges that it is no coming back. Absent: the
 *  user's. */
export interface FocusMessage {
  t: 'focus';
  focused: boolean;
  selected: string | null;
  area: { cols: number; rows: number };
  byPage?: true;
}
/** `term`: a terminal id, 12 lower-case hex characters (plan A21). The size is a proposal (S2 8.2.6). */
export interface AttachMessage {
  t: 'attach';
  term: string;
  cols: number;
  rows: number;
}
export interface DetachMessage {
  t: 'detach';
  term: string;
}
/** Typed text, at most 64 KiB (65,536 bytes) as UTF-8: the page splits a larger paste, in order.
 *  With `binary`, `data` is a byte string from xterm.js's binary channel (mouse reports): every
 *  character U+0000–U+00FF, at most 65,536 of them. */
export interface InputMessage {
  t: 'input';
  term: string;
  data: string;
  binary?: true;
}
export interface ResizeMessage {
  t: 'resize';
  term: string;
  cols: number;
  rows: number;
}
/** An action (S2 8.2.3); the server answers `result` with the same `id` (a whole number from 0).
 *  `new.dir` is a path, `open-link.url` is held to the path limit (S2 9.6 opens up to 2,048
 *  characters); `label`, `group` and `flags` (the text as typed) are text.
 *
 *  Stage D (plan D 2.2): `label` and `group` set the session's label or group (`text`, at most
 *  1,024 bytes; empty clears it); `note` sets its note (`text` as typed) when the stored note is
 *  still `base`, the note the edit started from (each at most 65,536 bytes, D5); `done`, `undone`
 *  and `pr-refresh` name only the session; `pr-add` and `pr-rm` attach or detach the pull request
 *  `url` (the URL limit, 4,096 bytes). `sessionId` is a session id (isSessionId).
 *
 *  Stage C (plan C 2.2): `restore` restores the sessions `sessionIds` names (1–1,000 distinct
 *  session ids) of the banner's offer (S2 12.7); `dismiss-restore` is "Not now" for the earlier
 *  boot `bootId` (a lower-case UUID, the form of /proc/sys/kernel/random/boot_id).
 *
 *  F18 (S2 12.5): `ticket` sets the session's ticket from `text` — a link or a key, as typed; the
 *  server reads it (src/sessions/ticket.ts `readTicket`) —, held to the URL limit (4,096 bytes: a
 *  link of up to 2,048 characters is sent whole); empty text removes it.
 *
 *  F19 (S2 12.5): `ticket-refresh` names only the session: its ticket's status is read now,
 *  whatever its age, in the background (the ticket dialog's ↻).
 *
 *  F15 (S2 12.6): `favourite-add` saves `text` (a text field: at most 1,024 bytes) as one more
 *  favourite of the new form, last, or at place `at` (0 to MAX_FAVOURITES − 1; Undo's put-back of
 *  a removed one) when given; `favourite-remove` removes the favourite whose text is exactly
 *  `text`. What a favourite may be is the server's rule (src/window/favourites.ts).
 *
 *  Fork plan unit 3 (S2 12.6): `send` types the prompt `text` (at most 64 KiB) into the window's
 *  terminal `term`: only into Claude Code's empty input box, the text as a paste, and Enter only
 *  once the box shows it (src/window/send.ts); the text is never stored or logged. `attach` is one
 *  part of a file the prompt will name; the last part's result has its `path`
 *  (src/window/uploads.ts). `mode` presses
 *  Shift+Tab in that terminal until Claude Code's footer shows `mode`, only into the empty box of
 *  an idle Claude; `model` restarts the session `term` holds with `--model <model>` and the mode
 *  its footer shows (as `restart` does, the flags made from the recorded launch), only while
 *  Claude is idle and the box is empty.
 *
 *  F30: `end-session` is the dialog's `End session and mark done` for the session `sessionId`
 *  that the window's terminal `term` holds: the server marks it done and hangs its program up
 *  (src/window/end-session.ts); its `result` comes once the program has ended (`ended` true) or
 *  the wait is over (`ended` false). With `mark` `park` (the dialog "Park"'s `End session and
 *  park`) the session is parked in place of marked done; `done`, or no `mark`, is the default.
 *
 *  Issue #166 (with #188's flags): `restart` is the restart dialog's `Restart` (or its `Other
 *  flags…`'s Start, with `flags`, the field's text as typed, as `resume` sends it) for the session
 *  `sessionId` that the window's terminal `term` holds: the server checks everything first, ends
 *  the program as `end-session` does without marking it done, and resumes the session as a plain
 *  resume does (with `flags`: in place of the recorded flags), in a terminal of the old one's size
 *  that takes its number (src/window/restart.ts). Its `result` has `ended` once the program was
 *  hung up: false when it did not end (nothing resumed), true when it ended (then `ok` says
 *  whether the resume started it).
 *
 *  F36 (S2 12.13): `settings` asks for the settings screen's payload (the result's `settings`);
 *  `setting-set` sets ONE setting `key` (a text) of config.json to `value` — a string of at most
 *  4,096 bytes, a number, true or false (issue #184: `window.copyOnSelect`) or null, never an
 *  object or a list —, `setting-default` removes it from
 *  the file (back to its default). Which keys may be changed, and what a value may be, is the
 *  server's table and config.json's own rules (src/window/settings.ts).
 *
 *  F38 (S2 16.5): `update-check` is Check now (a check for a newer skydeck, with the network,
 *  whatever the setting says; answered when it has ended), `update-look` the dialog's look without
 *  the network. Neither carries a field: the checkout, its remote and the program are the
 *  server's. The result's `update` is the state. Milestone 2: `update-apply` is Update now for
 *  the commit `to` (a full id) the dialog listed — compared with what the server's own look
 *  names, never passed to git by the server —, and `update-seen` dismisses the result of the last
 *  update on every page.
 *
 *  F37 (S2 12.9): `reorder` moves the session's row of Open one place up or down; the server
 *  computes the move over Open as it draws it and gives the slots out again
 *  (src/window/reorder.ts), refusing it while the page's last `view` sets a filter or a chip.
 *  `reorder-to` is a drop (S2 12.9, dragging): the session `sessionId` lands before the session
 *  `before` (null: last), inside Open (`within: 'open'`, its whole group with it when it is in
 *  one) or inside its own group (`within: 'group'`); session ids as the page draws them, never
 *  positions. The same rule hands the numbers out, the same refusals answer.
 *
 *  F40 (design 7.1, S2 12.6): `carry-over` answers the offer of `list.selected.carryOver` for the
 *  new session `sessionId`: `rev` is the offer as drawn, `fields` the ticked fields, `done` the
 *  tick of `mark the old one done`; the server computes the offer again in one transaction and
 *  copies or refuses (src/window/carry-over.ts). `dismiss-carry-over` ends that offer for good.
 *
 *  F44 (S2 12.15): `park` parks the session (`markParked`: nothing written when it is parked
 *  already, the time it was parked kept) and `unpark` ends its parking (`markUnparked`); each names
 *  only the session. Absolute, never a toggle: the page picks the act from its row's `parked`.
 *
 *  S2 12.4: `unread` marks the session unread (the next counter value, the server's clock) and
 *  `read` marks it seen when it has a mark seeing clears (nothing written else); each names only
 *  the session, and the page picks one from its row's `attention` (`read` while its reason is
 *  ended, finished or unread). The server refuses both for a session that asks, one marked done
 *  and the row of a session not started yet, in the words the page shows.
 *
 *  Issue #199 (S2 7.10, 15.1): `shell` opens a shell under the window's session terminal `term`,
 *  with `cols` and `rows` its first size; `ok` also when that terminal has one already (nothing is
 *  started then). It names only the terminal: the program (the account's login shell), its
 *  argument, its folder (the terminal's) and its environment are the server's, and no field of
 *  the act can carry one (src/window/shells.ts). There is no act that hides, shows or ends a
 *  shell: shown and hidden is the page's, the end is the shell's `exit` or its session's.
 *
 *  Issue #234 (S2 5.2): `env-hint-seen` closes the bar of a changed startup file on every page:
 *  the server stores the shown file's time and shows the bar again only for a later change. It
 *  carries no field: what is dismissed is what the server shows (src/window/env-hint.ts). */
export type ActMessage =
  | {
      t: 'act';
      id: number;
      kind: 'resume';
      sessionId: string;
      cols: number;
      rows: number;
      /** Issue #188 ("Other flags…"): the flags field's text as typed, in place of the recorded
       *  flags; absent: a plain resume. */
      flags?: string;
    }
  | {
      t: 'act';
      id: number;
      kind: 'new';
      dir: string;
      label: string;
      group: string;
      flags: string;
      /** S2 12.6: the form's permission mode and model; null or absent: no flag. */
      mode?: PermissionMode | null;
      model?: ModelAlias | null;
      cols: number;
      rows: number;
    }
  | { t: 'act'; id: number; kind: 'close-terminal'; term: string }
  | { t: 'act'; id: number; kind: 'open-link'; url: string }
  | { t: 'act'; id: number; kind: 'label' | 'group'; sessionId: string; text: string }
  | { t: 'act'; id: number; kind: 'note'; sessionId: string; text: string; base: string }
  | {
      t: 'act';
      id: number;
      kind:
        'done' | 'undone' | 'park' | 'unpark' | 'unread' | 'read' | 'pr-refresh' | 'ticket-refresh';
      sessionId: string;
    }
  | { t: 'act'; id: number; kind: 'pr-add' | 'pr-rm'; sessionId: string; url: string }
  | { t: 'act'; id: number; kind: 'ticket'; sessionId: string; text: string }
  | { t: 'act'; id: number; kind: 'restore'; sessionIds: string[] }
  | { t: 'act'; id: number; kind: 'dismiss-restore'; bootId: string }
  | { t: 'act'; id: number; kind: 'favourite-add'; text: string; at?: number }
  | { t: 'act'; id: number; kind: 'favourite-remove'; text: string }
  | {
      t: 'act';
      id: number;
      kind: 'end-session';
      term: string;
      sessionId: string;
      mark?: 'done' | 'park';
    }
  | { t: 'act'; id: number; kind: 'restart'; term: string; sessionId: string; flags?: string }
  | { t: 'act'; id: number; kind: 'send'; term: string; text: string }
  | {
      t: 'act';
      id: number;
      kind: 'attach';
      /** The page's id of the file: 16 hexadecimal digits, the same for each of its parts. */
      file: string;
      name: string;
      size: number;
      /** Where this part starts in the file, in bytes. */
      at: number;
      /** The part's bytes as base64, at most ATTACH_PART of them. */
      data: string;
    }
  | { t: 'act'; id: number; kind: 'mode'; term: string; mode: PermissionMode }
  | { t: 'act'; id: number; kind: 'model'; term: string; model: ModelAlias }
  | {
      t: 'act';
      id: number;
      kind: 'answer';
      session: string;
      prompt: string;
      decision: AnswerDecision;
    }
  | { t: 'act'; id: number; kind: 'settings' }
  | {
      t: 'act';
      id: number;
      kind: 'setting-set';
      key: string;
      value: string | number | boolean | null;
    }
  | { t: 'act'; id: number; kind: 'setting-default'; key: string }
  | { t: 'act'; id: number; kind: 'update-check' | 'update-look' | 'update-seen' }
  | { t: 'act'; id: number; kind: 'env-hint-seen' }
  | { t: 'act'; id: number; kind: 'update-apply'; to: string }
  | { t: 'act'; id: number; kind: 'reorder'; sessionId: string; direction: 'up' | 'down' }
  | {
      t: 'act';
      id: number;
      kind: 'reorder-to';
      sessionId: string;
      within: 'open' | 'group';
      before: string | null;
    }
  | {
      t: 'act';
      id: number;
      kind: 'carry-over';
      sessionId: string;
      rev: string;
      fields: CarryField[];
      done: boolean;
    }
  | { t: 'act'; id: number; kind: 'dismiss-carry-over'; sessionId: string }
  | { t: 'act'; id: number; kind: 'shell'; term: string; cols: number; rows: number };
/** Follow-up F13: the page's colours changed while it is open — Mode or Colour theme was picked in
 *  the settings screen (F39; before it, the title bar's switches) here or in another window of the
 *  profile, or the system's scheme changed while the page follows it. The same colours as
 *  `start.theme`, checked the same way; the server answers OSC 10 and 11 from the latest the page
 *  that had focus last reported (S2 7.2). */
export interface ThemeMessage {
  t: 'theme';
  theme: ThemePayload;
}
/** S2 8.2.10: the page's answer to a held prompt. */
export type AnswerDecision =
  | { kind: 'allow' }
  | { kind: 'allow-always' }
  | { kind: 'deny' }
  | { kind: 'terminal' }
  | { kind: 'answers'; answers: QuestionAnswer[] };
interface PromptBase {
  /** The held request's id: 16 lower-case hex digits. */
  id: string;
  /** The subagent that asks, or null for the main agent. */
  agent: string | null;
  agentType: string | null;
}
/** S2 8.2.10: a held permission request or AskUserQuestion of a session of the window. */
export type PromptPayload = PromptBase & RequestView;
/** One chat of the chat feed (S2 8.2.9): a session's main transcript, or one of its subagents'. */
export interface ChatRefPayload {
  session: string;
  agent: string | null;
}
/** S2 8.2.8: above this many queued bytes (a snap's own not counted) a page gets no output and
 *  no list until its socket has drained. */
export const BEHIND_BYTES = 1024 * 1024;
/** The most chats a page watches: its main chat and seven threads. */
export const MAX_CHATS = 8;
/** S2 8.2.9: the chats the page shows now (this list replaces the last); empty stops the feed. */
export interface ChatWatchMessage {
  t: 'chat-watch';
  chats: ChatRefPayload[];
}
export type PageMessage =
  | HelloMessage
  | StartMessage
  | PingMessage
  | ViewMessage
  | FocusMessage
  | AttachMessage
  | DetachMessage
  | InputMessage
  | ResizeMessage
  | ActMessage
  | ThemeMessage
  | ChatWatchMessage;

// ---------------------------------------------------------------------------------------------
// server → page

export interface ChallengeMessage {
  t: 'challenge';
  protocol: 1;
  nonce: string;
}
/** `key` only in mode `launch` (S2 8.2.2 step 4). */
export interface WelcomeMessage {
  t: 'welcome';
  proof: string;
  key?: string;
  protocol: 1;
  assetVersion: string;
  serverId: string;
  bootId: string;
  version: string;
  keepAlive: KeepAlivePayload;
  nowNs: NsText;
}
export interface PongMessage {
  t: 'pong';
  n: number;
  bootId: string;
  serverId: string;
}
export interface PrPayload {
  url: string;
  repo: string;
  number: number;
  title: string | null;
  level: string;
  error: string | null;
  /** The last successful read (design 7.3), null before one. */
  okAtNs: NsText | null;
}
/** S2 12.3's chip, made by windowChip (plan D 2.3) over a row's attached pull requests. */
export interface ChipPayload {
  /** The open one that most needs the user, in design 7.3's order without merged and closed;
   *  with none open, `merged` when one is merged, else `closed`. */
  level: string;
  /** Attached and not known to be merged or closed: open, draft, never fetched, can't read. */
  open: number;
  merged: number;
}
/** A session running in another terminal (S2 7.9). */
export interface ElsewherePayload {
  pid: number;
  tty: string | null;
  dir: string | null;
  /** Follow-up F34: Claude Code runs the session in its background (the holder's trusted
   *  live-session file says so, design.md 14), not in a terminal of the user's. The server always
   *  sends it; optional for the reader: absent (a scripted row, a server before F34) is false. */
  background?: boolean;
}
/** A list row: the display fields of design 7.4's row and the window's own (S2 8.2.3). */
export interface RowPayload {
  id: string;
  shortId: string;
  title: string;
  titleSource: string;
  group: string | null;
  groupSource: string | null;
  state: 'working' | 'waiting' | 'running' | 'not-running';
  stateDetail: string | null;
  sinceNs: NsText;
  lastActivityNs: NsText;
  dir: string | null;
  marks: string[];
  hasNote: boolean;
  noteHead: string[];
  done: boolean;
  prs: PrPayload[];
  /** S2 12.3's chip (plan D4); null when no pull request is attached. */
  chip: ChipPayload | null;
  terminal: string | null;
  slot: number | null;
  elsewhere: ElsewherePayload | null;
  /** S2 7.5: a terminal of the window whose program holds no session yet. */
  starting: boolean;
  /** S2 12.4: why the row needs you, null when it needs nothing (stage B, plan B 2.3). */
  attention: AttentionPayload | null;
  /** S2 12.2's block the row is drawn in (plan E6; the code calls a block a stack), null in none
   *  (always during a typed search, F35: `searching`). */
  stack: StackPayload | null;
  /** Follow-up F19 (S2 12.2): the status of the session's ticket while one is known (the row's
   *  small chip after the pull requests' chip), null otherwise. Optional for the reader: absent (a
   *  scripted row of the test helpers, a server before F19) is none. */
  ticketStatus?: RowTicketPayload | null;
  /** Follow-up F30: the session can be ended from the window — it runs in the row's terminal of
   *  the window, whose keeper knows how and is connected (`TerminalInfo.endable`). The server
   *  always sends it; optional for the reader: absent (a scripted row, a server before F30) is
   *  false. */
  endable?: boolean;
  /** Follow-up F33: the session this one began as a copy of (design 5.3 "Copies") — its id, and its
   *  title as the list shows it, null when skydeck has no row for it —; null for a session that is
   *  no copy. The server always sends it; optional for the reader: absent (a scripted row, a server
   *  before F33) is none. */
  copyOf?: RowCopyPayload | null;
  /** Follow-up F44 (S2 12.15): the session is parked now (the derived mark: marked and no prompt
   *  of the user's since). The server always sends it; optional for the reader: absent (a scripted
   *  row, a server before F44) is false. */
  parked?: boolean;
  /** F44: when the session was parked, while it is parked; else null. Always sent; optional for
   *  the reader: absent is null. */
  parkedAtNs?: NsText | null;
  /** F44 (S2 12.4): the row counts as needing you — its `attention` is set and it is not parked
   *  (a parked session is quiet: its mark shows, it is not counted, not in `needYou.order`, not
   *  notified). The server says it per row and the page counts and closes on it, deciding nothing
   *  itself. Always sent; optional for the reader: absent is `attention !== null`. */
  needsYou?: boolean;
}
/** Follow-up F33: what a copy's row names of its original, and whether the list hides it. */
export interface RowCopyPayload {
  id: string;
  title: string | null;
  /** The list shows it only with done sessions shown or a typed search (F35: a chip alone does
   *  not): an empty copy the user did not keep that no terminal of the window shows
   *  (`isHiddenCopy`). Absent is true. */
  hiddenWhileEmpty?: boolean;
}
/** Follow-up F19: a row's ticket status — the ticket's short name, the status' text (at most 40
 *  characters, sanitised) and its category (one of the six words), null for none. */
export interface RowTicketPayload {
  name: string;
  status: string;
  category: string | null;
}
export interface SectionPayload {
  /** S2 12.1: Open, Parked (F44), Recent (key `week`), Earlier, in this order. */
  name: 'open' | 'parked' | 'week' | 'earlier';
  folded: boolean;
  firstNs: NsText | null;
  lastNs: NsText | null;
  count: number;
  rows: RowPayload[];
  /** F9: the section's closed blocks, in the section's order; [] while it is folded or the view
   *  has a typed search (F35: `searching`; chips alone keep them), and when it has none. Always
   *  sent. */
  closedStacks: ClosedStackPayload[];
  /** While folded, the ids of its rows that need you; absent is none. */
  needYouIds?: string[];
}
/** `state`: a TerminalState of 2.5 (`reconnecting` shows S2 7.8's bar); `notReported`: S2 7.5's "started, not reported". */
export interface TerminalPayload {
  id: string;
  slot: number | null;
  sessionId: string | null;
  state: string;
  notReported: boolean;
  cols: number;
  rows: number;
  ownsSize: boolean;
  /** When the window opened it: the header's "opened <time>" (S2 12.5, plan D6). */
  openedNs: NsText;
  /** Issue #166: present (true) only while a restart holds it — it ends its program and opens the
   *  session's next terminal: the page shows its screen without the ended bar meanwhile. */
  restarting?: true;
  /** S2 12.6: the permission mode its Claude Code's footer showed last (null: none read yet) and
   *  the modes Shift+Tab reaches, read while a page watches the session's chat. Absent: not read. */
  liveMode?: { mode: PermissionMode | null; modes: PermissionMode[] };
  /** S2 12.6: the alias of the last `--model` of its session's recorded launch, when it is one the
   *  composer offers. Absent: none, or another model. */
  launchModel?: ModelAlias;
}
/** Issue #199 (S2 7.10): a session's shell, the second kind of terminal: never a row, a number or
 *  a session. `of` is the session terminal (`TerminalPayload.id`) it belongs to now; its stream is
 *  attached by its `id` as a terminal's is, and `ownsSize` is this page's as for a terminal. */
export interface ShellPayload {
  id: string;
  of: string;
  /** `starting`, `running` or `reconnecting`. */
  state: string;
  cols: number;
  rows: number;
  ownsSize: boolean;
}
/** For the selected session only: what the resume card shows (S2 12.6), and what the header and
 *  the dialogs of stage D need (plan D6). */
export interface SelectedPayload {
  sessionId: string;
  command: string | null; // printableCommand of the command a resume would run, null when it cannot be printed
  flagsKnown: boolean;
  unknownFlags: string[];
  /** Follow-up F16: the flags of the session's recorded launch that a resume passes on again, with
   *  their values, in the order recorded, each token sanitised (`passedOnFlags`); [] without a
   *  recorded launch. The header shows them, then `unknownFlags`, as the flags it was started
   *  with (S2 12.5). */
  launchFlags: string[];
  /** Issue #188: the flags a plain resume passes on (`passedOnFlags`), each token exactly as
   *  recorded — not sanitised: the page puts them only into the value of the flags field of the
   *  resume card's "Other flags…", from which they come back as `act resume`'s `flags` —, [] without
   *  a recorded launch; null when a token holds what that field cannot hold as it is (a line break,
   *  another control character, a bidirectional control: the favourites' CONTROL). */
  resumeFlags: string[] | null;
  ended: 'exited' | 'unexpectedly' | 'mid-turn' | null;
  expiring: boolean;
  expired: boolean;
  /** The note exactly as stored — not sanitised: the page puts it only into a text box's value
   *  and sends it back as `base` — when it holds at most 65,536 bytes of UTF-8; null when there
   *  is none or it is longer (plan D5). */
  note: string | null;
  /** The stored note is longer than the window edits (plan D5): `note` is null. */
  noteTooLong: boolean;
  /** S2 12.5's ticket address (`ticketAddress`, plan D 2.3), null without one. Task 34 sends
   *  null; task 36 fills it. The group chip's link; F18's `ticket` is another thing. */
  ticketUrl: string | null;
  /** Follow-up F18: the ticket the user set on the session, null for none (S2 12.5). */
  ticket: TicketPayload | null;
  /** Follow-up F18: `ticketUrl` is configured, so a bare key sets a ticket (the ticket dialog's
   *  placeholder names one only then). */
  ticketKeys: boolean;
  /** Follow-up F19 (S2 12.5): the status of the session's ticket — the one the user set, else the
   *  group's link — when a provider takes its address, null otherwise. Optional for the reader:
   *  absent (a scripted list, a server before F19) is none. */
  ticketStatus?: TicketStatusPayload | null;
  /** Follow-up F40 (design 7.1, S2 12.6): the offer to carry fields over after `/clear`, present
   *  exactly when the session has one; absent is none. */
  carryOver?: CarryOverPayload;
}
/** Follow-up F40: the five fields an offer to carry over after `/clear` can list, in its order. */
export type CarryField = 'label' | 'group' | 'ticket' | 'note' | 'prs';
/** Follow-up F40 (S2 8.2.3): what the carry-over bar shows. It carries only what the list and the
 *  header already show: the note's text is not sent. */
export interface CarryOverPayload {
  /** The old session: its id, its title as the list shows it, its ticket's short name or null. */
  from: { id: string; title: string; ticket: string | null };
  /** The offered fields, in the order label, group, ticket, note, prs. `text`: the label, the
   *  group, the ticket's short name; null for note and prs. `ticked`: its starting tick. */
  fields: { name: CarryField; text: string | null; ticked: boolean }[];
  /** How many pull requests `prs` would attach; 0 when it is not offered. */
  prs: number;
  /** The fields the old session has that the new one already has: named, not offered. */
  kept: CarryField[];
  /** `mark the old one done`: its starting tick; null when it is not offered. */
  done: { ticked: boolean } | null;
  /** What the offer was computed from (16 lower-case hex digits); `carry-over` sends it back. */
  rev: string;
}
/** Follow-up F19: what the header's chip and the ticket dialog show of a ticket's status. */
export interface TicketStatusPayload {
  /** The ticket's address and its short name (ticketText). */
  url: string;
  name: string;
  /** The ticket is the one the user set; false: the group's link (its chip is shown only once a
   *  status is known or was tried). */
  stored: boolean;
  /** The last status read and its category; null before a read succeeded. */
  status: string | null;
  category: string | null;
  /** The last read that succeeded, and the last attempt; null for none. */
  okAtNs: NsText | null;
  triedAtNs: NsText | null;
  /** The last attempt's failure in words, null after a success. */
  error: string | null;
}
/** Follow-up F18: a session's ticket — its address as stored, and the short name its chip shows
 *  (`ticketText`, K2: sanitised text). */
export interface TicketPayload {
  url: string;
  text: string;
}
/** The view model (S2 12), sent whole when it changed, at most once a second. */
export interface ListMessage {
  t: 'list';
  nowNs: NsText;
  counts: {
    working: number;
    waiting: number;
    running: number;
    starting: number;
    elsewhere: number;
    /** Follow-up F34: the sessions Claude Code runs in its background (`elsewhere.background`),
     *  each counted here and not in `elsewhere`. The server always sends it; optional for the
     *  reader: absent (a server before F34) is none. */
    background?: number;
    notRunning: number;
  };
  /** Plan B7: `count`, the listed rows that need you, whatever the filter or the fold (the title
   *  bar's count and the window title's `(n)`; such a row is in no field of `counts`); `order`, the
   *  ids of the rows this page shows that need you, in Ctrl+Shift+J's order (B6). */
  needYou: { count: number; order: string[] };
  sections: SectionPayload[];
  doneHidden: number;
  /** S2 12.7, the view model's (plan C9): null while nothing is offered and no restore runs. */
  banner: BannerPayload | null;
  terminals: TerminalPayload[];
  /** Issue #199 (S2 7.10): the sessions' shells. The server always sends it; optional for the
   *  reader: absent (a scripted list of the test helpers, a server before #199) is none. */
  shells?: ShellPayload[];
  selected: SelectedPayload | null;
  /** Known project directories, most recent first (S2 12.6, the new form). */
  dirs: string[];
  /** F15: the new form's favourite flags (S2 12.6), each as typed, trimmed, in the order they were
   *  added; at most MAX_FAVOURITES. Optional for the reader: absent (a scripted list of the test
   *  helpers, a server before F15) is none. */
  favourites?: string[];
  // Stage E (plan E 2.3): optional for the reader — a list without them (a scripted list of the
  // test helpers, a server before stage E) counts as false and null.
  /** E5: the view's words or chips are set (the page draws its empty line). */
  filtering?: boolean;
  /** F35: a word of the view's filter is set (a typed search): the rows are flat, every section
   *  unfolded, no block formed and no done session hidden, so the page folds nothing and shows
   *  no footer of done sessions. Chips alone filter without it. Optional for the reader: absent
   *  (a server before F35) is `filtering`. */
  searching?: boolean;
  /** E8, E9: while view.switcher is a string; else null. */
  switcher?: SwitcherPayload | null;
  /** Issue #184 (S2 9.5): `window.copyOnSelect` as the running server uses it — a selection the
   *  user ends with the mouse in the shown terminal is written to the clipboard. The server always
   *  sends it, so a page has it from its first list and follows a change at its next; optional
   *  for the reader: absent (a scripted list of the test helpers) is false — the page holds no
   *  default of its own. */
  copyOnSelect?: boolean;
  /** S2 12.6: `window.newDir` as the running server uses it, the directory the new form always
   *  starts with; null or absent: none set. */
  newDir?: string | null;
  /** S2 12.6: `window.newMode` and `window.newModel` as the running server uses them, what the new
   *  form's two choices start with; null or absent: Claude Code's own. */
  newMode?: PermissionMode | null;
  newModel?: ModelAlias | null;
  /** S2 12.12: the versioned path of the favicon of `window.icon` as the running server uses it,
   *  which the page's icon link names; absent (a scripted list of the test helpers): the page
   *  keeps its link as it is. */
  favicon?: string;
  /** E13: the row of the session view.selected names, as the sections would carry it (its
   *  `stack` null), also when they leave it out; null when the view selects none or a session
   *  the view model does not list even with done ones shown. The page uses it only when its id
   *  is the page's selection. */
  selectedRow?: RowPayload | null;
}

// Stage E (plan E 2.2, 2.3): search's message types, made by `src/window/view/search/`.

/** E4: the chips that narrow the list (S2 12.8); F35's `done` lists only the sessions marked
 *  done. Show done is `view.showDone`, no chip. */
export type SearchChip = 'running' | 'open-pr' | 'note' | 'done';
/** RowPayload.stack (E6; since F9 an OPEN block only, a closed one has no row in `rows`): the
 *  block of one group in one section (S2 12.2) the row is drawn in, as a card. */
export interface StackPayload {
  /** The group the block is of (the rows' group, as sanitised). */
  group: string;
  /** Its rows, the first included: at least 2. */
  size: number;
  /** `head`: the block's first row in the section's order (the card's caption is drawn above it);
   *  `member`: one of the rows after it. Every row of a card is drawn alike (F9). */
  role: 'head' | 'member';
  /** The first row's session id. */
  head: string;
}
/** SectionPayload.closedStacks (F9): a CLOSED block — `view.closed` names its section and group,
 *  and none of its rows is selected or drawn with a terminal of the window that has not reported a
 *  session (S2 12.2). It is drawn as its caption alone: none of its rows is in the section's
 *  `rows`, its first neither. */
export interface ClosedStackPayload {
  /** The group the block is of (the rows' group, as sanitised). */
  group: string;
  /** Its rows: at least 2. */
  size: number;
  /** G5: how many of its rows need you (12.4) — every one of them is hidden. */
  needYou: number;
  /** The session id of its first row in the section's order: → and Enter on the caption open the
   *  block and select it. */
  head: string;
  /** Its place: the caption is drawn right before `rows[at]` of its section, `rows.length` after
   *  the last row. Captions at one place come in the array's order. */
  at: number;
}
/** F44: `parked` between `open` and `not-running`; a parked row is never `need`. */
export type SwitchRank = 'need' | 'open' | 'parked' | 'not-running' | 'done';
/** E10: what the page changes so that its list shows the row, in this order of meaning:
 *  `filter` — its words or chips do not match the row; `done` — the row is done and not open and
 *  the view shows no done sessions once the filter is cleared, or (F35) while chips alone match it
 *  but `done` is not one of them; `folded` — the row is in Earlier and Earlier is folded once the
 *  filter is cleared (F35: under chips alone too); `week-folded` — the same for Recent. [] when
 *  the list shows the row. */
export type HiddenBy = 'filter' | 'done' | 'folded' | 'week-folded';
export interface SwitchItem {
  rank: SwitchRank;
  row: RowPayload;
  /** foundIn(row.title, words). */
  found: [number, number][];
  hiddenBy: HiddenBy[];
}
/** E12: stage C's offer, listed in the switcher. */
export interface RestoreOffer {
  /** The preselected entries: at least 1. */
  count: number;
  /** The banner's `lastActivityNs`. */
  lastActivityNs: NsText | null;
  /** The preselected entries' ids, in the banner's order. */
  sessionIds: string[];
}
export interface SwitcherPayload {
  /** The text it answers (view.switcher), as the page sent it; E10's picks compare it. */
  query: string;
  /** E12 (ruled): the text is in command form — its first character is `>` — so `items` is []
   *  and `more` 0; the page says so from this field and never tests the text itself. */
  command: boolean;
  items: SwitchItem[];
  /** How many matching sessions were left out after MAX_ITEMS. */
  more: number;
  /** E12: switcherPayload gives null; the server's listFor sets it (task 98). */
  restore: RestoreOffer | null;
  /** F36: the command `> settings` is offered (the text in command form names a start of it).
   *  Absent, as from a server before F36, is false. */
  settings?: boolean;
  /** F41: the command `> tour` is offered (the same rule over `tour`). Absent, as from a server
   *  before F41, is false. */
  tour?: boolean;
  /** The new form is offered: by the command `> new` (the same rule over `new`), or by a text
   *  without `>` that is a start of `new session` of at least three characters, the sessions it
   *  matches listed under it. Absent, as from a server before it, is false. */
  new?: boolean;
}
/** One session the banner offers (design 7.8's entry). */
export interface BannerEntryPayload {
  sessionId: string;
  shortId: string;
  title: string;
  /** null: no exit recorded. */
  endedAtNs: NsText | null;
  wasWorking: boolean;
  preselected: boolean;
}
/** S2 12.7, made by bannerPayload (plan C 2.3). */
export interface BannerPayload {
  /** The latest earlier boot (design 7.8) whose sessions are offered: what `dismiss-restore`
   *  names. null only while a restore runs and nothing is offered. */
  bootId: string | null;
  /** That boot's last event: "last activity" (S2 11.1). null with `bootId`. */
  lastActivityNs: NsText | null;
  /** The default set, in list order; [] while a restore runs and nothing is left to offer. */
  entries: BannerEntryPayload[];
  /** The view model's decision (plan C9): false after "Not now" for this boot; the page shows
   *  nothing. */
  shown: boolean;
  /** A restore runs in the server, from any page or command: nothing more can be started. */
  running: boolean;
}
/** S2 12.4's four reasons, in their order (`unread`: the user's mark). */
export type AttentionReason = 'asks' | 'ended' | 'finished' | 'unread';
/** S2 12.4: why a row needs you. `detail`: for `asks` the live file's waitingFor, sanitised,
 *  trimmed and cut to 120 UTF-16 units with `…` (plan B13; null without one, or when it is blank
 *  once sanitised); else null. `sinceNs`: asks — the file's statusUpdatedAt, else updatedAt;
 *  ended — window_end_ns; finished — turn_ended_ns; unread — unread_ns; null when not known. Display only (S2 10.2):
 *  the order is decided by the counter. */
export interface AttentionPayload {
  reason: AttentionReason;
  detail: string | null;
  sinceNs: NsText | null;
}
/** `ch`: the channel number of this terminal's output frames for this page (S2 8.2.4). */
export interface SnapMessage {
  t: 'snap';
  term: string;
  ch: number;
  cols: number;
  rows: number;
  data: string;
}
/** The terminal's size changed, in stream order; `owner`: this page owns the size (S2 8.2.6). */
export interface SizeMessage {
  t: 'size';
  term: string;
  cols: number;
  rows: number;
  owner: boolean;
}
export interface ExitMessage {
  t: 'exit';
  term: string;
  code: number | null;
  signal: number | null;
  atNs: NsText;
  lost: boolean;
  notStarted: string | null;
}
/** `sessionId`: the session a successful resume or new started (plan A25), else null. */
export interface ResultMessage {
  t: 'result';
  id: number;
  ok: boolean;
  lines: string[];
  error: string | null;
  sessionId: string | null;
  /** F30, `end-session` only: with `ok` (the session was marked done, or with `mark` `park`
   *  parked, its program hung up),
   *  whether the program ended within the wait. Absent for every other kind and a refusal.
   *  Issue #166, `restart`: once its program was hung up, whether it ended (false: the restart
   *  was given up, nothing resumed; true: `ok` says whether the resume started it); absent for a
   *  refusal, when nothing was ended. */
  ended?: boolean;
  /** F36, `settings`, `setting-set` and `setting-default` only, also with a refusal: the settings
   *  screen as the file and the running server are now. Absent for every other kind. */
  settings?: SettingsPayload;
  /** F38, the four update kinds only (`update-check`, `update-look`, `update-apply`,
   *  `update-seen`), also with a refusal of `update-apply`: the state. Absent for every other kind. */
  update?: UpdatePayload;
  /** Fork plan unit 3, `send` only, with a refusal: true when the text is in the terminal but
   *  Enter was not written (S2 8.2.3's `typed`). Absent for every other kind and refusal. */
  typed?: true;
  /** `attach` only, for a file's last part: where the server saved the file. */
  path?: string;
}
/** F36 (S2 12.13): a JSON value, as config.json holds one. */
export type SettingValue =
  string | number | boolean | null | SettingValue[] | { [key: string]: SettingValue };
/** F36: when a change of a setting takes effect. `now`: the running server uses it from its next
 *  use; `restart`: the server reads it at its start only; `commands`: only the commands read it,
 *  at each run; `install`: only `skydeck install` reads it. */
export type SettingApplies = 'now' | 'restart' | 'commands' | 'install';
/** F36: one setting of the screen, in the server's table's order (src/window/settings.ts). */
export interface SettingPayload {
  /** Its name as in the file: `prRefreshMinutes`, `window.links`. */
  key: string;
  /** The heading it is listed under (the guide's order). */
  group: string;
  /** Its meaning in one plain line. */
  meaning: string;
  /** `change`: changed in the window; `show`: shown, changed in the file only. */
  kind: 'change' | 'show';
  /** For a shown one, what it names: a program, a folder or the port; null for a changeable one. */
  names: 'program' | 'folder' | 'port' | null;
  /** The control that fits its type (`switch`: true or false, issue #184); `choices` for
   *  `choice`, else []. */
  control: 'number' | 'text' | 'choice' | 'switch';
  choices: string[];
  /** A text whose empty field means null (`ticketUrl`, `wezterm.domain`). */
  nullable: boolean;
  applies: SettingApplies;
  /** The default, and its text as the screen shows it (JSON, sanitised). */
  default: SettingValue;
  defaultText: string;
  /** Whether the file sets it (false while the file cannot be read). */
  inFile: boolean;
  /** The file's value, else its default; the running server's while the file cannot be read. Sent
   *  exactly, for a control's value only; `valueText` is the text to show (JSON, sanitised). */
  value: SettingValue;
  valueText: string;
  /** The running server uses another value than the file holds (a hand edit, or a key read only
   *  at the server's start that was just changed): `applies after the window restarts`. Never for
   *  a key the server does not read. `runningText`: the value it uses (JSON, sanitised), else null. */
  pending: boolean;
  runningText: string | null;
}
/** F36: the settings screen. */
export interface SettingsPayload {
  /** config.json's path (sanitised). */
  path: string;
  /** Where the copy kept before a server's first change goes (sanitised). */
  backup: string;
  /** Whether the file exists. */
  exists: boolean;
  /** Why the window changes nothing in the file until it is mended by hand (doctor's line for a
   *  file that cannot be parsed, or a path that is not a regular file), sanitised; else null. */
  problem: string | null;
  settings: SettingPayload[];
}
/** A piece of a note's text (S2 16.5 "What an update brings"): as written, or a code run. */
export interface TextRun {
  text: string;
  code: boolean;
}
/** A note of what is new, as the dialog draws it: its title and its paragraphs, in runs. */
export interface NotePayload {
  title: TextRun[];
  paragraphs: TextRun[][];
}
/**
 * F38 (S2 16.5): what the last look for a newer skydeck says. `summary`: the look's line for
 * `cannot`; `skydeck is up to date (<branch> at <version>, <id>, as <upstream>)` or `nothing new on
 * …` for `current`; `<n> new commits on <upstream>` for `available`, with `from` and `to` HEAD's
 * and the new commit's full ids, `versions` theirs, `upstream` its short name, `notes` the notes of what is new it brings
 * (newest first, at most 20) and `moreNotes` how many more, `others` the subjects of the newest
 * commits that add none (at most 20) and `otherCount` how many there are, `upgradesDatabase`
 * whether it changes the database's upgrade steps, and `blocked` why it cannot be applied as it
 * is. Every text sanitised and clipped.
 */
export type UpdateCheckPayload =
  | { state: 'cannot'; summary: string }
  | { state: 'current'; summary: string }
  | {
      state: 'available';
      summary: string;
      from: string;
      to: string;
      /** The versions it goes between, `0.9.16 → 0.9.19`; null: neither is known. */
      versions: string | null;
      upstream: string;
      notes: NotePayload[];
      moreNotes: number;
      others: string[];
      otherCount: number;
      upgradesDatabase: boolean;
      blocked: string | null;
    };
/** F38: the window's check for a newer skydeck, as every page is told it. */
export interface UpdatePayload {
  /** A check runs. */
  checking: boolean;
  /** What the last look says; null: none yet (this server sends no stored one before its own). */
  check: UpdateCheckPayload | null;
  /** When the last check ended, whatever its result; null: none yet. */
  checkedAtNs: NsText | null;
  /** When the last fetch that worked ended. */
  fetchedAtNs: NsText | null;
  /** The last check failed (its fetch, a git call, the check itself): when, and why (sanitised,
   *  clipped); null once a check ended without a failure. */
  failure: { atNs: NsText; line: string } | null;
  /** Milestone 2: an update started from a window runs — to which commit (its full id), since
   *  when, and its name for the running form (its version, else its short id); null: none. */
  applying: { to: string; sinceNs: NsText; name: string } | null;
  /** The version of the server's checkout (`0.9.16`, or `0.9.16+2` past its tag), for the settings
   *  screen: read at the server's first tick, then each look's; null until then, and without one. */
  version: string | null;
  /** The update's log, `<stateDir>/update.log`: where a page that loses its server sends the user. */
  log: string;
  /** How the last update from the window ended (`updated to <version>`, or why not), until a page
   *  dismisses it (`update-seen`); null: nothing to say. */
  result: { ok: boolean; text: string } | null;
}
/**
 * Issue #234 (S2 5.2): the bar that says a startup file of the login shell was modified after the
 * server's environment was taken: that file, `~/…` under the home and sanitised, and when the
 * environment was taken (envOrigin.atNs).
 */
export interface EnvHintPayload {
  file: string;
  takenAtNs: NsText;
}
/** F38: the check's state, to a page right after its `start` and to every page on each change. */
export interface UpdateMessage {
  t: 'update';
  update: UpdatePayload;
}
/** Issue #234 (S2 5.2): the bar of a changed startup file, to a page right after its `start`
 *  (after `update`, null included) and to every page on each change; null: no bar. */
export interface EnvHintMessage {
  t: 'env-hint';
  hint: EnvHintPayload | null;
}
/** F36: a setting was changed in some window: every page's screen follows. */
export interface SettingsMessage {
  t: 'settings';
  settings: SettingsPayload;
}
/** `term`: the terminal a `gap`, `newer-keeper` or `input-full` notice concerns; null for the
 *  keep-alive, tick and restore notices. `restore-progress` (plan C6): `text` is one report line of
 *  a restore, whoever asked for it, sanitised. */
export interface NoticeMessage {
  t: 'notice';
  kind:
    | 'keepalive-lost'
    | 'keepalive-back'
    | 'gap'
    | 'newer-keeper'
    | 'input-full'
    | 'tick-failed'
    | 'restore-progress';
  term: string | null;
  text: string;
}
export interface ByeMessage {
  t: 'bye';
  reason: string;
}
/** S2 13, plan B8: a session started to need you while no window had focus; sent to one page.
 *  `title`: the row's title (sanitised); `detail` as the row's attention's; the page writes the
 *  words of the notification. */
export interface NotifyMessage {
  t: 'notify';
  sessionId: string;
  title: string;
  reason: AttentionReason;
  detail: string | null;
}
/**
 * S2 8.2.9: messages of the chat `session`/`agent`. `reset`: drop every message of the chat first
 * (a first page, a new `epoch`, or a page that was behind); else these are the messages that
 * changed, each to replace the one with its `id` or to follow the last. `version` is the latest
 * `v` the server has.
 */
export interface ChatFeedMessage {
  t: 'chat';
  session: string;
  agent: string | null;
  epoch: number;
  version: number;
  reset: boolean;
  messages: ChatMessage[];
}
/** S2 8.2.10: the prompt a session of the window holds now, or null when it holds none. */
export interface PromptMessage {
  t: 'prompt';
  session: string;
  prompt: PromptPayload | null;
}
export type ServerMessage =
  | ChallengeMessage
  | WelcomeMessage
  | PongMessage
  | ListMessage
  | SnapMessage
  | SizeMessage
  | ExitMessage
  | ResultMessage
  | NoticeMessage
  | ByeMessage
  | NotifyMessage
  | SettingsMessage
  | UpdateMessage
  | EnvHintMessage
  | ChatFeedMessage
  | PromptMessage;

/** Output frames (S2 8.2.3): byte 1, the channel as 4-byte big-endian, the record's bytes.
 *  RangeError for a channel that is not a whole number 0–2³²−1. */
export function encodeOutputFrame(channel: number, bytes: Uint8Array): Uint8Array {
  if (!Number.isInteger(channel) || channel < 0 || channel > 0xffff_ffff) {
    throw new RangeError('a channel is a 32-bit unsigned whole number');
  }
  const frame = new Uint8Array(5 + bytes.length);
  frame[0] = 1;
  new DataView(frame.buffer).setUint32(1, channel);
  frame.set(bytes, 5);
  return frame;
}

// ---------------------------------------------------------------------------------------------
// The page messages' validator

/** A field's check: null when the value is good, else the kind (`<where>: <problem>`). */
type Check = (value: unknown, where: string) => string | null;
type Fields = Record<string, unknown>;

const TEXT_LIMIT = 1024;
const PATH_LIMIT = 4096;
const DATA_LIMIT = 64 * 1024;
/** The largest file the composer attaches. */
export const MAX_ATTACHMENT = 30 * 1024 * 1024;
/** The most bytes of a file in one `attach`; as base64 they stay under the message limit. */
export const ATTACH_PART = 512 * 1024;
/** A note's `text` and `base` (plan D5): its largest `act`, every character escaped by JSON (six
 *  bytes), stays under the WebSocket's message limit of 1 MiB. */
const NOTE_LIMIT = 64 * 1024;
const SIZE_MAX = 0xffff;
/** At most this many session ids in a restore, and flags in a new session (plan C 2.2, C3). */
const LIST_LIMIT = 1000;
const TERMINAL_ID = /^[0-9a-f]{12}$/;
const WINDOW_ID = /^[0-9a-f]{16}$/;
/** The form of /proc/sys/kernel/random/boot_id (plan C 2.2). */
const BOOT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SECTIONS: ReadonlySet<string> = new Set(['open', 'week', 'earlier']);

function isObject(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** UTF-8 length of a well-formed string. */
function utf8Length(text: string): number {
  let length = 0;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit < 0x80) length += 1;
    else if (unit < 0x800) length += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff) {
      length += 4; // a surrogate pair: the low half follows
      i++;
    } else length += 3;
  }
  return length;
}

const ANY: Check = () => null;

function text(limit: number): Check {
  return (value, where) => {
    if (typeof value !== 'string') return `${where}: wrong type`;
    if (!value.isWellFormed()) return `${where}: wrong value`;
    return utf8Length(value) > limit ? `${where}: too long` : null;
  };
}
const TEXT = text(TEXT_LIMIT);
const PATH = text(PATH_LIMIT);
const NOTE = text(NOTE_LIMIT);
/** A prompt of the chat's composer (`send.text`): as large as `input.data`. */
const PROMPT = text(DATA_LIMIT);

/** A byte string (S2 8.2.3 `binary`): each character U+0000–U+00FF. */
function bytes(limit: number): Check {
  return (value, where) => {
    if (typeof value !== 'string') return `${where}: wrong type`;
    if (value.length > limit) return `${where}: too long`;
    for (let i = 0; i < value.length; i++) {
      if (value.charCodeAt(i) > 0xff) return `${where}: wrong value`;
    }
    return null;
  };
}

function matching(pattern: RegExp): Check {
  return (value, where) => {
    if (typeof value !== 'string') return `${where}: wrong type`;
    return pattern.test(value) ? null : `${where}: wrong value`;
  };
}
/** F38: a full commit id, as git names a commit: 40 lower-case hex digits, or 64 (SHA-256). */
const COMMIT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const SESSION: Check = (value, where) => {
  if (typeof value !== 'string') return `${where}: wrong type`;
  return isSessionId(value) ? null : `${where}: wrong value`;
};
const TERM = matching(TERMINAL_ID);
const WINDOW = matching(WINDOW_ID);
const BOOT = matching(BOOT_ID);

/** Text that becomes part of a launch holds no NUL (plan C3: `dir` and each flag). */
function noNul(check: Check): Check {
  return (value, where) =>
    check(value, where) ?? ((value as string).includes('\0') ? `${where}: wrong value` : null);
}
/** A well-formed string of any length: the body's 64 KiB bounds it. */
const WELL_FORMED: Check = (value, where) => {
  if (typeof value !== 'string') return `${where}: wrong type`;
  return value.isWellFormed() ? null : `${where}: wrong value`;
};

/** An array of 1 (`nonEmpty`) or 0 up to `max` items, each passing `item`; `distinct`: no item
 *  twice. */
function list(item: Check, nonEmpty: boolean, distinct: boolean, max = LIST_LIMIT): Check {
  return (value, where) => {
    if (!Array.isArray(value)) return `${where}: wrong type`;
    if (value.length > max) return `${where}: too long`;
    if (nonEmpty && value.length === 0) return `${where}: wrong value`;
    const seen = new Set<unknown>();
    for (const one of value as unknown[]) {
      const problem = item(one, where);
      if (problem !== null) return problem;
      if (distinct) {
        if (seen.has(one)) return `${where}: wrong value`;
        seen.add(one);
      }
    }
    return null;
  };
}
const SESSION_IDS = list(SESSION, true, true);

function oneOf(...values: string[]): Check {
  return (value, where) => {
    if (typeof value !== 'string') return `${where}: wrong type`;
    return values.includes(value) ? null : `${where}: wrong value`;
  };
}

function wholeNumber(min: number, max: number): Check {
  return (value, where) => {
    if (typeof value !== 'number') return `${where}: wrong type`;
    return Number.isSafeInteger(value) && value >= min && value <= max
      ? null
      : `${where}: wrong value`;
  };
}
const SIZE = wholeNumber(1, SIZE_MAX);
const COUNT = wholeNumber(0, Number.MAX_SAFE_INTEGER);

const BOOLEAN: Check = (value, where) =>
  typeof value === 'boolean' ? null : `${where}: wrong type`;
/** S2 8.2.10: a held prompt's id. */
const PROMPT_ID = matching(/^[0-9a-f]{16}$/);
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const PART: Check = (value, where) => {
  if (typeof value !== 'string') return `${where}: wrong type`;
  if (value.length > Math.ceil(ATTACH_PART / 3) * 4) return `${where}: too long`;
  return value.length % 4 === 0 && BASE64.test(value) ? null : `${where}: wrong value`;
};
const STRING: Check = (value, where) => (typeof value === 'string' ? null : `${where}: wrong type`);
const TRUE: Check = (value, where) => {
  if (typeof value !== 'boolean') return `${where}: wrong type`;
  return value ? null : `${where}: wrong value`;
};

function nullable(check: Check): Check {
  return (value, where) => (value === null ? null : check(value, where));
}

/** An object with exactly these fields (those in `optional` may be absent). */
function object(fields: Record<string, Check>, optional: readonly string[] = []): Check {
  return (value, where) => {
    if (!isObject(value)) return `${where}: wrong type`;
    for (const name of Object.keys(value)) {
      if (!Object.hasOwn(fields, name)) return `${where}: unknown field`;
    }
    for (const [name, check] of Object.entries(fields)) {
      if (!Object.hasOwn(value, name)) {
        if (optional.includes(name)) continue;
        return `${where}.${name}: missing`;
      }
      const problem = check(value[name], `${where}.${name}`);
      if (problem !== null) return problem;
    }
    return null;
  };
}

const AGENT: Check = (value, where) => {
  if (typeof value !== 'string') return `${where}: wrong type`;
  return isAgentId(value) ? null : `${where}: wrong value`;
};
const CHAT_REF = object({ session: SESSION, agent: nullable(AGENT) });
const CHAT_REFS_LIST = list(CHAT_REF, false, false, MAX_CHATS);
const CHAT_REFS: Check = (value, where) => {
  const problem = CHAT_REFS_LIST(value, where);
  if (problem !== null) return problem;
  const keys = new Set((value as Fields[]).map((ref) => `${ref['session']}/${ref['agent'] ?? ''}`));
  return keys.size === (value as unknown[]).length ? null : `${where}: wrong value`;
};

const UNFOLDED: Check = (value, where) => {
  if (!Array.isArray(value)) return `${where}: wrong type`;
  const seen = new Set<string>();
  for (const name of value) {
    if (typeof name !== 'string') return `${where}: wrong type`;
    if (!SECTIONS.has(name) || seen.has(name)) return `${where}: wrong value`;
    seen.add(name);
  }
  return null;
};

/** E4's chips. A record over the type, so that the compiler holds that it names every chip and no
 *  other; `SEARCH_CHIPS` of the view model is the same list (a case of the protocol's tests ties
 *  them: this module imports nothing of the view model). */
const CHIPS: Readonly<Record<SearchChip, true>> = {
  running: true,
  'open-pr': true,
  note: true,
  done: true,
};

const CHIP: Check = (value, where) => {
  if (typeof value !== 'string') return `${where}: wrong type`;
  return Object.hasOwn(CHIPS, value) ? null : `${where}: wrong value`;
};
const VIEW_CHIPS = list(CHIP, false, true, Object.keys(CHIPS).length);
const CLOSED_ENTRY = object({
  section: oneOf('open', 'parked', 'week', 'earlier'),
  group: TEXT,
});
/** E6 (ruled 2026-11-16): at most MAX_CLOSED entries, each exactly a section and a text, each
 *  section and group once. */
const CLOSED: Check = (value, where) => {
  if (!Array.isArray(value)) return `${where}: wrong type`;
  if (value.length > MAX_CLOSED) return `${where}: too long`;
  const seen = new Map<string, Set<string>>();
  for (const one of value as unknown[]) {
    const problem = CLOSED_ENTRY(one, where);
    if (problem !== null) return problem;
    const { section, group } = one as ClosedBlock;
    const groups = seen.get(section) ?? new Set<string>();
    if (groups.has(group)) return `${where}: wrong value`;
    groups.add(group);
    seen.set(section, groups);
  }
  return null;
};

/** F36: a setting's value — a string held to the path limit (a ticket link of 2,048 characters is
 *  sent whole), a finite number (JSON reads `1e999` as Infinity, which JSON would write as null),
 *  true or false (issue #184: `window.copyOnSelect`; which key takes which type is config.json's
 *  rule, at the server), or null; never an object or a list (no setting the window changes is
 *  one: a whole configuration is never sent). */
const SETTING_VALUE: Check = (value, where) => {
  if (value === null || typeof value === 'boolean') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? null : `${where}: wrong value`;
  return typeof value === 'string' ? PATH(value, where) : `${where}: wrong type`;
};

/** S2 8.2.10: the most UTF-8 bytes of a page's own answer and of its note. With 4 questions of 4
 *  labels, every character escaped by JSON (six bytes), the largest `answer` is about 768 KiB, under
 *  the WebSocket's message limit of 1 MiB. */
export const ANSWER_TEXT_BYTES = 8 * 1024;
const ANSWER_TEXT = text(ANSWER_TEXT_BYTES);
const QUESTION_ANSWER = object({
  labels: list(text(MAX_LABEL_BYTES), false, true, MAX_OPTIONS),
  other: nullable(ANSWER_TEXT),
  note: nullable(ANSWER_TEXT),
});
const PLAIN_DECISION = object({ kind: ANY });
const ANSWERS_DECISION = object({
  kind: ANY,
  answers: list(QUESTION_ANSWER, true, false, MAX_QUESTIONS),
});
const DECISION: Check = (value, where) => {
  if (!isObject(value)) return `${where}: wrong type`;
  switch (value['kind']) {
    case 'allow':
    case 'allow-always':
    case 'deny':
    case 'terminal':
      return PLAIN_DECISION(value, where);
    case 'answers':
      return ANSWERS_DECISION(value, where);
    default:
      return `${where}.kind: wrong value`;
  }
};

const AREA = object({ cols: SIZE, rows: SIZE });
/** A page's colours (`start.theme`, and follow-up F13's `theme`): exactly fg and bg, each a text. */
const THEME = object({ fg: TEXT, bg: TEXT });

/** `t` and `kind` were read before a message's own check runs. */
const ACTS: Readonly<Record<string, Check>> = {
  // Issue #188: an optional `flags`, the text as typed, as `new` sends its flags.
  resume: object(
    { t: ANY, id: COUNT, kind: ANY, sessionId: SESSION, cols: SIZE, rows: SIZE, flags: TEXT },
    ['flags'],
  ),
  new: object(
    {
      t: ANY,
      id: COUNT,
      kind: ANY,
      dir: PATH,
      label: TEXT,
      group: TEXT,
      flags: TEXT,
      mode: nullable(oneOf(...PERMISSION_MODES)),
      model: nullable(oneOf(...MODEL_ALIASES)),
      cols: SIZE,
      rows: SIZE,
    },
    ['mode', 'model'],
  ),
  'close-terminal': object({ t: ANY, id: COUNT, kind: ANY, term: TERM }),
  'open-link': object({ t: ANY, id: COUNT, kind: ANY, url: PATH }),
  // Stage D (plan D 2.2).
  label: object({ t: ANY, id: COUNT, kind: ANY, sessionId: SESSION, text: TEXT }),
  group: object({ t: ANY, id: COUNT, kind: ANY, sessionId: SESSION, text: TEXT }),
  note: object({ t: ANY, id: COUNT, kind: ANY, sessionId: SESSION, text: NOTE, base: NOTE }),
  done: object({ t: ANY, id: COUNT, kind: ANY, sessionId: SESSION }),
  undone: object({ t: ANY, id: COUNT, kind: ANY, sessionId: SESSION }),
  // Follow-up F44: the session alone, as done and undone.
  park: object({ t: ANY, id: COUNT, kind: ANY, sessionId: SESSION }),
  unpark: object({ t: ANY, id: COUNT, kind: ANY, sessionId: SESSION }),
  // S2 12.4: the mark unread, set and cleared by the user; the session alone, as park.
  unread: object({ t: ANY, id: COUNT, kind: ANY, sessionId: SESSION }),
  read: object({ t: ANY, id: COUNT, kind: ANY, sessionId: SESSION }),
  'pr-refresh': object({ t: ANY, id: COUNT, kind: ANY, sessionId: SESSION }),
  'pr-add': object({ t: ANY, id: COUNT, kind: ANY, sessionId: SESSION, url: PATH }),
  'pr-rm': object({ t: ANY, id: COUNT, kind: ANY, sessionId: SESSION, url: PATH }),
  // F18 (S2 12.5): a link or a key, held to the URL limit.
  ticket: object({ t: ANY, id: COUNT, kind: ANY, sessionId: SESSION, text: PATH }),
  // F19 (S2 12.5): the ticket dialog's ↻.
  'ticket-refresh': object({ t: ANY, id: COUNT, kind: ANY, sessionId: SESSION }),
  // Stage C (plan C 2.2).
  restore: object({ t: ANY, id: COUNT, kind: ANY, sessionIds: SESSION_IDS }),
  'dismiss-restore': object({ t: ANY, id: COUNT, kind: ANY, bootId: BOOT }),
  // F15 (S2 12.6): the new form's favourites.
  'favourite-add': object(
    { t: ANY, id: COUNT, kind: ANY, text: TEXT, at: wholeNumber(0, MAX_FAVOURITES - 1) },
    ['at'],
  ),
  'favourite-remove': object({ t: ANY, id: COUNT, kind: ANY, text: TEXT }),
  // F30: the dialog's `End session and mark done`; with `mark` `park`, `End session and park`.
  'end-session': object(
    { t: ANY, id: COUNT, kind: ANY, term: TERM, sessionId: SESSION, mark: oneOf('done', 'park') },
    ['mark'],
  ),
  // Issue #166: the restart dialog's `Restart`; #188: an optional `flags`, as `resume`'s.
  restart: object({ t: ANY, id: COUNT, kind: ANY, term: TERM, sessionId: SESSION, flags: TEXT }, [
    'flags',
  ]),
  send: object({ t: ANY, id: COUNT, kind: ANY, term: TERM, text: PROMPT }),
  attach: object({
    t: ANY,
    id: COUNT,
    kind: ANY,
    file: PROMPT_ID,
    name: TEXT,
    size: COUNT,
    at: COUNT,
    data: PART,
  }),
  mode: object({ t: ANY, id: COUNT, kind: ANY, term: TERM, mode: oneOf(...PERMISSION_MODES) }),
  model: object({ t: ANY, id: COUNT, kind: ANY, term: TERM, model: oneOf(...MODEL_ALIASES) }),
  // The fork's answer panel (S2 8.2.10): a held prompt of a session, and the page's decision.
  answer: object({
    t: ANY,
    id: COUNT,
    kind: ANY,
    session: SESSION,
    prompt: PROMPT_ID,
    decision: DECISION,
  }),
  // F36 (S2 12.13): the settings screen. The key is a text; the table decides which it may be.
  settings: object({ t: ANY, id: COUNT, kind: ANY }),
  'setting-set': object({ t: ANY, id: COUNT, kind: ANY, key: TEXT, value: SETTING_VALUE }),
  'setting-default': object({ t: ANY, id: COUNT, kind: ANY, key: TEXT }),
  // F38 (S2 16.5): Check now and the dialog's look; no field: what is looked at is the server's.
  'update-check': object({ t: ANY, id: COUNT, kind: ANY }),
  'update-look': object({ t: ANY, id: COUNT, kind: ANY }),
  // Milestone 2: Update now names the commit the dialog listed (a full id, only compared).
  'update-apply': object({ t: ANY, id: COUNT, kind: ANY, to: matching(COMMIT_ID) }),
  'update-seen': object({ t: ANY, id: COUNT, kind: ANY }),
  // Issue #234 (S2 5.2): the bar of a changed startup file closed; no field: what is dismissed
  // is what the server shows.
  'env-hint-seen': object({ t: ANY, id: COUNT, kind: ANY }),
  // F37 (S2 12.9): a session of Open one place up or down.
  reorder: object({
    t: ANY,
    id: COUNT,
    kind: ANY,
    sessionId: SESSION,
    direction: oneOf('up', 'down'),
  }),
  // S2 12.9 (dragging): a session of Open dropped before another one, or last.
  'reorder-to': object({
    t: ANY,
    id: COUNT,
    kind: ANY,
    sessionId: SESSION,
    within: oneOf('open', 'group'),
    before: nullable(SESSION),
  }),
  // F40 (design 7.1, S2 12.6): the carry-over bar's two buttons; the server computes the offer again.
  'carry-over': object({
    t: ANY,
    id: COUNT,
    kind: ANY,
    sessionId: SESSION,
    rev: matching(/^[0-9a-f]{16}$/),
    fields: list(oneOf('label', 'group', 'ticket', 'note', 'prs'), false, true, 5),
    done: BOOLEAN,
  }),
  'dismiss-carry-over': object({ t: ANY, id: COUNT, kind: ANY, sessionId: SESSION }),
  // Issue #199 (S2 15.1): a terminal and a first size, nothing else: what runs is the server's.
  shell: object({ t: ANY, id: COUNT, kind: ANY, term: TERM, cols: SIZE, rows: SIZE }),
};

const INPUT_SHAPE = object({ t: ANY, term: TERM, data: STRING, binary: TRUE }, ['binary']);
const TEXT_DATA = text(DATA_LIMIT);
const BYTE_DATA = bytes(DATA_LIMIT);

const MESSAGES: Readonly<Record<string, Check>> = {
  hello: object({
    t: ANY,
    protocol: COUNT,
    mode: oneOf('key', 'launch'),
    nonce: TEXT,
    proof: TEXT,
  }),
  start: object({
    t: ANY,
    assetVersion: TEXT,
    windowId: WINDOW,
    focused: BOOLEAN,
    theme: THEME,
  }),
  ping: object({ t: ANY, n: COUNT }),
  view: object(
    {
      t: ANY,
      filter: TEXT,
      unfolded: UNFOLDED,
      showDone: BOOLEAN,
      selected: nullable(SESSION),
      // Stage E (plan E 2.3), each optional: a page before stage E sends none of them.
      chips: VIEW_CHIPS,
      closed: CLOSED,
      switcher: nullable(TEXT),
    },
    ['chips', 'closed', 'switcher'],
  ),
  focus: object(
    { t: ANY, focused: BOOLEAN, selected: nullable(SESSION), area: AREA, byPage: TRUE },
    ['byPage'],
  ),
  attach: object({ t: ANY, term: TERM, cols: SIZE, rows: SIZE }),
  detach: object({ t: ANY, term: TERM }),
  input: (value, where) => {
    const problem = INPUT_SHAPE(value, where);
    if (problem !== null) return problem;
    const fields = value as Fields;
    return (fields['binary'] === true ? BYTE_DATA : TEXT_DATA)(fields['data'], `${where}.data`);
  },
  resize: object({ t: ANY, term: TERM, cols: SIZE, rows: SIZE }),
  act: (value, where) => {
    const fields = value as Fields;
    if (!Object.hasOwn(fields, 'kind')) return `${where}.kind: missing`;
    const kind = fields['kind'];
    if (typeof kind !== 'string') return `${where}.kind: wrong type`;
    const check = Object.hasOwn(ACTS, kind) ? ACTS[kind] : undefined;
    if (check === undefined) return `${where}.kind: unknown`;
    return check(value, `${where}.${kind}`);
  },
  // Follow-up F13.
  theme: object({ t: ANY, theme: THEME }),
  'chat-watch': object({ t: ANY, chats: CHAT_REFS }),
};

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

/** Strict: a type, kind or field it does not know, a wrong type, a string over its limit (paths
 *  and URLs 4096, text fields 1024, `input.data` and a note's `text` and `base` 64 KiB) is
 *  { ok: false, kind }. Never throws. */
export function parsePageMessage(
  text: string,
): { ok: true; value: PageMessage } | { ok: false; kind: string } {
  const json = parseJson(text);
  if (!json.ok) return { ok: false, kind: 'not JSON' };
  const value = json.value;
  if (!isObject(value)) return { ok: false, kind: 'not an object' };
  if (!Object.hasOwn(value, 't')) return { ok: false, kind: 't: missing' };
  const t = value['t'];
  if (typeof t !== 'string') return { ok: false, kind: 't: wrong type' };
  const check = Object.hasOwn(MESSAGES, t) ? MESSAGES[t] : undefined;
  if (check === undefined) return { ok: false, kind: 't: unknown' };
  const problem = check(value, t);
  // Every field was checked and no other exists: the parsed object is the message.
  return problem === null
    ? { ok: true, value: value as unknown as PageMessage }
    : { ok: false, kind: problem };
}

// ---------------------------------------------------------------------------------------------
// server.sock (S2 8.3): stage A's routes, and stage C's below

/** `checkout`: the checkout the server runs from (plan A26; S2 5.1 compares it). */
export interface PingAnswer {
  serverId: string;
  bootId: string;
  build: string;
  protocol: 1;
  pid: number;
  port: number;
  checkout: string;
}
export interface StatusAnswer {
  /** Ruled (follow-up "server-findable"): true while the server's start is not done — the same
   *  flag that answers a page's upgrade with 503 (S2 8.2.1); it answers, and has written
   *  server.json, before then. Optional for the reader: a server of an older build sends none, and
   *  that means false. */
  starting?: boolean;
  pages: number;
  terminals: {
    id: string;
    slot: number | null;
    state: string;
    sessionId: string | null;
    pid: number | null;
  }[];
  keepAlive: KeepAlivePayload;
  python: { found: boolean; version: string | null };
  build: string;
  checkout: string;
  startedAtNs: NsText;
  envOrigin: { dir: string; atNs: NsText };
  /** Plan C20: the milliseconds left while the server expects a window back; absent (a server of
   *  an older build) and null mean that it expects none. */
  windowExpectedMs?: number | null;
  /** Issue #234 (S2 5.2): a fresh look at the startup files of the login shell — the one modified
   *  most recently after the environment was taken and not after now (`~/…`, sanitised) and when —,
   *  whatever `window.envHint` and the bar's × say; null: none is. Absent: a server of an older
   *  build, which does not look. */
  envChanged?: { file: string; changedAtNs: NsText } | null;
}
/** Issue #235 (S2 8.3): the names of the server's copy that are compared, each with the keyed
 *  hash of its value, in name order; `path`: the keyed hashes of PATH's distinct entries, in
 *  hash order, null when the copy has no PATH. PATH is never in `variables`. No value. Pairs, not
 *  an object keyed by name: a variable may be named `__proto__`. */
export interface EnvDigestAnswer {
  variables: [name: string, hash: string][];
  path: string[] | null;
}
export interface TokenAnswer {
  id: string;
  token: string;
  expiresAtNs: NsText;
}
export type TokenState = 'waiting' | 'used' | 'reused' | 'expired' | 'dropped';

// server.sock, stage C (plan C 2.2): the requests that start sessions in the window. No field is a
// program, an argument list or a path that is run (S2 8.3).

/** `POST /new` (plan C3): `label` and `group` null when the option was not given; `flags` the
 *  words after `--`, as given (no splitting). */
export interface NewRequest {
  dir: string;
  label: string | null;
  group: string | null;
  flags: string[];
}
/** `POST /resume` (plan C3): a session id; issue #188: `flags`, the words after `--` as given (no
 *  splitting), as `/new`'s, only when the command was given `--` (absent: a plain resume). */
export interface ResumeRequest {
  route: 'resume';
  sessionId: string;
  flags?: string[];
}
/** `POST /restore` (plan C3): 1–1,000 distinct session ids; `all` as `restore --all`. */
export interface RestoreRequest {
  sessionIds: string[];
  all: boolean;
}
export type ControlRequest =
  | { route: 'ping' }
  | { route: 'status' }
  | { route: 'shutdown' }
  | { route: 'token'; seconds: 30 | 600 }
  | { route: 'token-state'; id: string }
  | { route: 'token-drop'; id: string }
  | ResumeRequest
  | ({ route: 'new' } & NewRequest)
  | ({ route: 'restore' } & RestoreRequest)
  | { route: 'env-digest'; key: string };
/** POST /resume and POST /new (plan C2): the exit code and the lines the command prints on stderr,
 *  each as printed (`skydeck: …`); `sessionId`: the session it started, null when none. */
export interface LaunchAnswer {
  code: number;
  lines: string[];
  sessionId: string | null;
}
export interface RestoreOutcomeLine {
  code: 0 | 1 | 5;
  started: number;
  timedOut: number;
  failed: number;
  notStarted: number;
}
/** POST /restore (plan C5): one JSON object per line, the outcome last. */
export type RestoreStreamLine = { line: string } | { outcome: RestoreOutcomeLine };

type ControlResult = { ok: true; value: ControlRequest } | { ok: false; kind: string };

/** A token's id: 32 lower-case hex characters. */
const TOKEN_ID = /^[0-9a-f]{32}$/;
const TOKEN_STATE_PATH = /^\/token\/([0-9a-f]{32})$/;
/**
 * Issue #235: `POST /env-digest`'s key, exactly 32 bytes as canonical base64url without padding
 * (one text per value, as every 32-byte value of 8.2): 43 characters, the last with its two spare
 * bits zero.
 */
const ENV_KEY = matching(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);

const SECONDS: Check = (value, where) => {
  if (typeof value !== 'number') return `${where}: wrong type`;
  return value === 30 || value === 600 ? null : `${where}: wrong value`;
};

/** A request that carries no body: exactly the empty string. */
function noBody(request: ControlRequest): (body: string) => ControlResult {
  return (body) =>
    body === '' ? { ok: true, value: request } : { ok: false, kind: 'body: not empty' };
}

/** A JSON object body with exactly `fields` (those in `optional` may be absent); `make` builds the
 *  request from it. */
function jsonBody(
  fields: Record<string, Check>,
  make: (body: Fields) => ControlRequest,
  optional: readonly string[] = [],
): (body: string) => ControlResult {
  const check = object(fields, optional);
  return (body) => {
    const json = parseJson(body);
    if (!json.ok) return { ok: false, kind: 'body: not JSON' };
    if (!isObject(json.value)) return { ok: false, kind: 'body: not an object' };
    const problem = check(json.value, 'body');
    return problem === null ? { ok: true, value: make(json.value) } : { ok: false, kind: problem };
  };
}

const SHUTDOWN_JSON = jsonBody({}, () => ({ route: 'shutdown' }));

/** `claude` flags as words (`/new`'s, and issue #188's `/resume`'s): at most LIST_LIMIT, each well
 *  formed without NUL. */
const FLAG_WORDS = list(noNul(WELL_FORMED), false, false);
/** `POST /new`'s fields (plan C3): the directory a path without NUL, the label and the group text
 *  or null, at most LIST_LIMIT flags, each well formed without NUL. */
const NEW_FIELDS: Record<string, Check> = {
  dir: noNul(PATH),
  label: nullable(TEXT),
  group: nullable(TEXT),
  flags: FLAG_WORDS,
};

const ROUTES: Readonly<Record<string, Readonly<Record<string, (body: string) => ControlResult>>>> =
  {
    '/ping': { GET: noBody({ route: 'ping' }) },
    '/status': { GET: noBody({ route: 'status' }) },
    '/shutdown': {
      POST: (body) =>
        body === '' ? { ok: true, value: { route: 'shutdown' } } : SHUTDOWN_JSON(body),
    },
    '/token': {
      POST: jsonBody({ seconds: SECONDS }, (body) => ({
        route: 'token',
        seconds: body['seconds'] as 30 | 600,
      })),
    },
    '/token/drop': {
      POST: jsonBody({ id: matching(TOKEN_ID) }, (body) => ({
        route: 'token-drop',
        id: body['id'] as string,
      })),
    },
    // Stage C (plan C3).
    // Issue #188: an optional `flags`, checked as `/new`'s.
    '/resume': {
      POST: jsonBody(
        { sessionId: SESSION, flags: FLAG_WORDS },
        (body) => ({
          route: 'resume',
          sessionId: body['sessionId'] as string,
          ...(Object.hasOwn(body, 'flags') ? { flags: body['flags'] as string[] } : {}),
        }),
        ['flags'],
      ),
    },
    '/new': {
      POST: jsonBody(NEW_FIELDS, (body) => ({
        route: 'new',
        dir: body['dir'] as string,
        label: body['label'] as string | null,
        group: body['group'] as string | null,
        flags: body['flags'] as string[],
      })),
    },
    '/restore': {
      POST: jsonBody({ sessionIds: SESSION_IDS, all: BOOLEAN }, (body) => ({
        route: 'restore',
        sessionIds: body['sessionIds'] as string[],
        all: body['all'] as boolean,
      })),
    },
    // Issue #235: the names of the server's copy and the keyed hashes of their values.
    '/env-digest': {
      POST: jsonBody({ key: ENV_KEY }, (body) => ({
        route: 'env-digest',
        key: body['key'] as string,
      })),
    },
  };

/**
 * Method, path and JSON body to a request; an unknown field or route is { ok: false, kind }.
 * A kind that starts with `route` means that no route matches the method and path; one that
 * starts with `body` means a bad body (stage C's bodies with plan C3's limits). A request without a
 * body (`GET`, and `POST /shutdown`, which also takes `{}`) has the empty body. Never throws.
 */
export function parseControlRequest(
  method: string,
  path: string,
  body: string,
): { ok: true; value: ControlRequest } | { ok: false; kind: string } {
  const tokenState = TOKEN_STATE_PATH.exec(path);
  const methods =
    tokenState !== null
      ? { GET: noBody({ route: 'token-state', id: tokenState[1] as string }) }
      : Object.hasOwn(ROUTES, path)
        ? ROUTES[path]
        : undefined;
  if (methods === undefined) return { ok: false, kind: 'route: unknown' };
  const handler = Object.hasOwn(methods, method) ? methods[method] : undefined;
  if (handler === undefined) return { ok: false, kind: 'route: method' };
  return handler(body);
}
