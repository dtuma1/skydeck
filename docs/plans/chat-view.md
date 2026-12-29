# Fork plan: the chat view

This plan belongs to the `dtuma1/skydeck` fork only. It ports the chat view, composer and answer
panel of agent-sesh-manager (ASM, `~/projects/agent-sesh-manager`) to the window. Upstream is not
expected to take it: it breaks principle 1 of [design.md](../design.md).

## Goal

A session in the window can show as a chat, read from its transcript, instead of as its terminal.
The header has a Chat / Terminal switch for each session. In the chat, a composer types a prompt
into the session's terminal, and an answer panel answers a permission request or an
AskUserQuestion of the session.

## Principles this plan changes

- **Principle 1** (never re-implement the conversation) is relaxed: the chat is a second view of
  the real `claude` program. The terminal stays, and every prompt still goes through it.
- **Principle 4** (no conversation text stored) stays. The server reads transcript records into
  memory for a watching page and sends them on. It writes no text to the store, the spool, a log
  or a test fixture. Fixtures are synthetic.
- **Principle 3** (the hook never waits) stays for `bin/skydeck-hook`. Answers use a separate
  `http` hook that Claude Code calls directly; it is added only on window launches, through
  `--settings`, never to `~/.claude/settings.json`.

## Data shapes

The chat message model is ASM's wire model (`api/openapi.yaml` `ChatMessage`), unchanged, so its
parser and renderer port line by line:

```ts
type ChatMessage = UserMessage | AgentMessage | SystemMessage | ThinkingMessage | ToolMessage;
// each has { id: string; v: number; ts: number | null; role: ... }
// v is the transcript version at which the message last changed (a tool result bumps its tool).
```

A chat is one transcript file, `(sessionId, agentId | null)`. The server holds, for each watched
chat, `{ epoch, version, offset, messages: Map<id, ChatMessage> }` in memory. The epoch changes
when the file shrinks or is replaced; the page then drops what it has.

## Units

Each unit is one pull request on the fork, stacked in this order, and each ends green on
`npm run check`.

1. **Chat feed (server).** `src/claude/chat.ts`: transcript records to `ChatMessage` (port of ASM
   `server/src/transcripts/chat.ts`), pure and incremental. `src/window/chats.ts`: the watched
   chats and their tails, read on the tick. Protocol: the page watches at most one main chat and
   its open threads; the server answers with a page of messages, then sends changes.
2. **Chat view (page).** The header switch, `web/chat.js` (rows, groups, tool cards, threads),
   Markdown to DOM with no `innerHTML`, and `web/chat.css` on the theme variables. Pure parts:
   `web/chat-text.js` (grouping, tool states, the switch's rule, what `localStorage` keeps) and
   `web/chat-feed.js` (the merge of `chat` messages). Read-only: no composer, no answer panel.
   Differences from agent-sesh-manager's chat: the subagent card is made from the Agent call's own
   `agentId`, summary and result, since the page has no list of subagents; the tool calls toggle is
   a button above the chat, kept in `localStorage`, since the window has no such setting; no
   message-level Copy, no Teams block for pull requests, no chips for links, paths or tickets, no
   image previews (an image is a line with its type and size), no key for the switch.
3. **Composer.** A server act `send { term, text }` that types the text (ESC and other controls
   but LF and tab stripped from it) into the session's terminal as a bracketed paste, and then
   `\r`. It sends only into Claude Code's empty input box, read from the terminal's screen
   (`src/claude/prompt-screen.ts`, a Claude Code format), with the session's live status read at
   that moment not `waiting`: a dialog, a menu, a draft, shell mode or another screen refuses it,
   nothing written. No `\x15` (Ctrl+U clears one line only, and means other things in a menu): a
   draft in the terminal is the user's to send or clear. Enter goes only once the box shows the
   text and a second look finds the same session and program, no `waiting` status and the box
   still there; else nothing more is written and the result is `typed` (the text is in the
   terminal, not sent). A busy session takes it (Claude queues it). Known limit, accepted by the operator to keep queueing: while Claude is busy, a dialog it opens within about one render frame plus the transport to the server's screen model can receive the paste or the Enter; an idle Claude opens a dialog only when work starts without the user (a background task or subagent, a scheduled prompt), and a send at that moment carries the same limit. The page's box keeps its drafts
   and the pending prompt in memory only; the pending prompt is matched by the chat's order, not
   by a clock.
   **Mode and model** (added 23-12-2026, on the owner's request that both change the running
   session): the composer is one box, as agent-sesh-manager's, with the permission mode, the
   model and Send under the field. The mode is read from Claude Code's footer under the box
   (`src/claude/live-mode.ts`) on the tick for the terminals whose chat a page watches, and sent
   in the list's terminals; `act mode` presses Shift+Tab until the footer shows the pick, only
   into the empty box of an idle Claude, only for a mode the cycle reaches for the launch, at
   most 6 presses, a look after each; a stop partway names the mode on now. The model shown is the
   model of Claude's last message in the chat, or the launch's `--model` while that message is
   older than the terminal. `act model` (the owner's ruling of 23-12-2026) restarts the session
   with `--model <alias>` in place of the recorded one and the footer's mode, only while Claude is
   idle, the box is empty and the footer shows a mode that the launch reaches; the same session id
   resumes. Rejected: `/model <alias>`, since
   Claude Code 2.1.357 also saves it as the user's default for new sessions; driving the `/model`
   menu's `s` (this session only), since its rows differ by provider and a wrong key there saves a
   default; the launch's mode flag in the restart, since it would undo a Shift+Tab since the
   launch; reading the model from the screen (its header scrolls away); a mode change with a draft
   or while Claude works (the cycle can pass through bypassPermissions). Known limit: a subagent or
   a background task that runs while the main agent is idle meets each mode a change passes, and
   a model restart ends it.
4. **Answer panel.** A `PermissionRequest` `http` hook on window launches, a token, held requests
   in memory, `prompt` messages to the page and an `answer` act; nothing held outlives the request.
   As built (design-step-2 8.2.10, 11.2, 12.6): each window launch gets one `--settings` that
   names `<stateDir>/permission-hook.json`, or a copy of the user's own `--settings` with the hook
   added (Claude Code takes only the last `--settings`); the recorded launch keeps the user's flag.
   The hook was first an `http` hook with a token; since 23-12-2026 it is a `command` hook,
   `bin/skydeck-permission-hook.mjs`, that reaches the server through `server.sock` (design-step-2
   8.2.10, 15.3), with no token. A request is held only while a page watches
   the session's main chat; it is released with `{}` when the terminal answers it, the last page
   stops watching, the session leaves the window, a newer one comes, it expires or the server
   stops. ExitPlanMode is not shown, nor a question the `answer` act cannot carry in full (more than 16 questions or 64 options, a label over 4096 UTF-8 bytes, a malformed option). The hook's body and replies are read and made in `src/claude/permission-request.ts` (design principle 9). The panel shows every field of the input; when any was cut it
   offers only Deny and Answer in the terminal. Allow always adds every rule Claude offers, and is
   offered only when every one is a kind it describes exactly. Since 29-12-2026 the panel also shows over the terminal, and a request of the main agent is held
   while any page is open (design-step-2 8.2.10, 12.6). A new prompt takes the keyboard to
   the panel, not a button, and its yes buttons wait 500 ms. Known limits: a subagent's request is
   not released by the live status (its dialog shows only after the hook returns), and a copied
   `--settings` does not follow later edits of the user's file (Claude Code reads `--settings` only at start, so a session started before 23-12-2026 keeps the `http` hook until it starts again; design-step-2 15.3). Checked against Claude Code
   2.1.352 to 2.1.355 with real requests.

Images, the slash menu and the Teams box come after unit 4, each as its own pull request.
