# skydeck — design of step 2: the window

Status: agreed design for step 2, to be built in the stages of section 19. Section 12 (what the
window shows) was approved on a mockup. This document is the
source of truth for step 2, next to [design.md](design.md), which stays the source of truth for
everything step 1 built; when the code and either document disagree, one of them has a bug.
"Design 7.6" means section 7.6 of design.md; a bare section number means a section of this
document.

Every fact this design relies on carries its status in section 21: **verified** (on a WSL
machine, with a stand-in program, never the real `claude`; or by hand on a Windows
PC, which says so), **documentation** (with the page), **inferred**, or **UNVERIFIED** (a person
must check it by hand; section 18).

## 1. Purpose

Step 1 is in use with many sessions, several of them running. Resume
works; but the overview is poor, the list is hard to move around in, and switching between
sessions is slow, because every running session still lives in a terminal tab of its own.

Step 2 adds **the window**: the session list on the left, the real terminal of the selected
session on the right, on top of step 1's data and rules. Sessions are opened, resumed and
started in the window, and keep running when the window, or skydeck's own server, is closed or
restarted.

The decisions that shape it:

1. The window is an **Edge app window** (`msedge.exe --app=<url>`, with a profile folder of its
   own) showing a page that skydeck serves from inside WSL. Step 2 builds no native Windows
   program (a native host stays a later option, section 20).
2. The page talks to **one Node.js server process** inside WSL: web server, WebSocket, the screen
   state of every terminal, and the store.
3. Each terminal is owned by a **keeper**: a small python3 process that holds the pty and the
   program. Restarting or updating the server never ends a session.
4. Nothing new is hooked: the end of a turn comes from Claude Code's live-session file (10.3).

## 2. Principles: what step 2 changes

Design 2 still holds, with these amendments. Each is a change to design 2 made by this document.

- **Principle 1 (the real Claude Code)** is unchanged: the terminal on the right is the real
  `claude` in a real pty, rendered by xterm.js.
- **Principle 3 (a broken skydeck never disturbs a session)** gets one honest exception: a session
  started in the window lives in a pty that its keeper owns, and when a keeper dies its program
  gets SIGHUP and ends (verified with a stand-in, section 21). The keeper is therefore kept
  minimal: python3 standard library only, no interpretation of what the program writes, a
  connection that misbehaves is closed but never ends the keeper, and a running keeper is never
  replaced by a newer one (7.7). The server, the page and Edge can all fail without touching a
  session.
- **Principle 4 (no conversation content)** is extended: the screens of the terminals are
  conversation content, and so is what the user types. They exist only in memory — in the
  server's terminal models, in each keeper's parked snapshot and tail, in the page — and are never
  written to a file, the store or a log by skydeck. A session's shell (issue #199, 7.10) is a
  terminal in this: its screen and what is typed into it are in memory only, and nothing of a
  shell — not its folder, its program's path or its commands — is stored or logged; logs name it
  by its id. The fork's chat composer (12.6) is a text typed into a terminal too: the text of a
  prompt lives only in the page's memory (its box, its drafts, its pending prompt) and, for the
  moment of a send, in the server's, and is never written to a file, the store, a log,
  `localStorage` or a fixture. A file attached to it is the exception (design 2): saved for
  Claude Code to read, and removed after seven days (8.2.3 `attach`). Logs name terminals by id and record an error
  caused by a peer's data by its kind only, never by its message (5.2), because an error message
  can quote the data (Node.js's `JSON.parse` error quotes its input).
  **Crash dumps** are the one way memory can reach a file: on WSL a crashing process's core dump is
  piped to WSL's crash collector, which keeps the last ten in a Windows folder (`%Temp%\wsl-crashes`;
  documentation, section 21). A dump of the server would hold every screen, the secret and the
  server's environment; a keeper's, its snapshot, tail and the program's environment. Prevention,
  the cheapest that can be justified: a keeper makes itself non-dumpable (`prctl(PR_SET_DUMPABLE,
  0)` through `ctypes`), which the kernel checks before any dump, piped or not, and which `exec`
  resets, so the program it starts is unaffected. Node.js has no `prctl`, so the server is
  protected another way: a core limit of 0 does **not** stop a piped dump — in the kernel's pipe
  path only a soft limit of exactly 1 byte aborts the dump (`fs/coredump.c`, read for Linux 6.6) —
  and `sh`'s `ulimit -c` counts in blocks and cannot say 1 byte. So the launcher starts `serve`
  through a short program passed with `/usr/bin/python3 -I -S -c` (no file; python3 is already
  required for the window). It is the distribution's python3 and never one found on `PATH`: a
  version manager's shim there (pyenv, asdf) changes `PATH` and sets its own variables before it
  starts the real python3, and those would reach every program in the window. The program sets the soft core limit to 1 byte, keeps the hard limit, puts
  the soft limit it found into `SKYDECK_CORE_SOFT` (its number of bytes in decimal, or
  `unlimited`), and `exec`s Node.js. Node.js starts as it would without python3 in between: the
  program gives back the caller's `LC_CTYPE` (python3 sets it in its own environment under a C
  locale) and sets the two signals python3 ignores by itself (SIGPIPE, SIGXFSZ) back to what the
  caller had (an ignored signal stays ignored across `exec`), since the server's environment
  becomes every program's (7.4). Nothing in the program may keep Node.js from starting: every
  step but the `exec` is optional, and a closed stderr, a pipe nobody reads or a log over the
  file size limit stops none of them (the two signals are handed back only right before the
  `exec`). Keepers inherit the limit; each keeper's
  child sets the soft limit back to that value before it `exec`s the program, so `claude` keeps
  the user's own limit (7.1). When the program cannot set the limit (the hard limit is 0, or
  `setrlimit` fails), it still starts Node.js, without `SKYDECK_CORE_SOFT`, and writes one line
  saying so to `server.log` (to stderr when that file cannot be written). Without
  `/usr/bin/python3` (missing, or not executable) the launcher starts `serve` directly and writes
  one line saying that the server's dumps are not prevented to `server.log` (to stderr when that
  file cannot be written); a python3 elsewhere on `PATH` may still run the keepers, so the
  server can open terminals all the same. That a limit of 1 aborts the dump on WSL's
  kernel 6.18 (not read) is **UNVERIFIED** (check W24).
- **Principle 6 (nothing is destroyed or moved automatically; skydeck never stops a process by
  itself)** is made precise: skydeck never stops a `claude` process or a keeper by itself
  (stopping a keeper would end its session). It may stop its own server and its own keep-alive
  process (6.1). The window has no "kill" action. It ends a session's program only when the user
  asks for it, each time, in the dialog "Mark done" of a session running in a terminal of the
  window (follow-up F30, 12.10), or in its dialog "Restart" (issue #166, 12.10), which ends the
  program the same way and then resumes the same session: its keeper sends that program SIGHUP
  and then SIGCONT, what the kernel sends when a terminal's window is closed, and nothing else —
  never SIGTERM or SIGKILL, and never to a session in another terminal. Every other session ends when the user ends it inside
  `claude`. One process the window ends without being asked each time: a session's shell (issue
  #199, 7.10). The user opened it under a session's terminal in the window, and it is ended when
  that session's program ends, whoever ended it (End session, `/exit`, a crash): an ended session
  holds nothing running. Its keeper sends the shell the same SIGHUP and SIGCONT, and nothing else. Nothing moves from one session to another but on the user's word in the window: from
  follow-up F40 the bar of 12.6 copies the fields the user ticks from the session `/clear` started
  out of to the new one, each time it is answered, and the old session keeps all of them (design
  7.1).
- **Principle 8 (local only)**: the server listens on the loopback interface only (15). Its one
  network use is the check for a newer skydeck: `git fetch` of skydeck's own checkout when it
  starts and then every hour, or every 15 minutes or every day, as the setting
  `window.updateCheck` says, which also turns it off; nothing is applied without a click (16.5; the
  owner's decisions of 2026-11-21, issue #163, and of 2026-11-24 for how often). The other network uses
  are design.md's: `gh`, the ticket-status programs and `skydeck update`'s `git fetch`.
- **Windows programs.** Step 2 is the first time skydeck starts Windows programs by itself, through
  WSL interop. It starts exactly three, and only these: `msedge.exe` (the window, 5.3, and the
  links the window opens when `window.links` is `"edge"`, 9.6), `rundll32.exe` (the links the
  window opens, handed to the Windows default browser, 9.6) and `wsl.exe` (the keep-alive, 6.1).
  Never `cmd.exe`, `powershell.exe`, `explorer.exe` or a shell; arguments are passed as an argument
  list. Every such start goes through one function
  (`startWindowsProgram`), which refuses an argument that is empty, holds a `"` or a control
  character, or ends with a backslash: the program receives one command line and splits it
  itself, and each of these can change how it does. A **control character**, here and wherever
  this document escapes or refuses one, is U+0000–U+001F, U+007F (DEL) or U+0080–U+009F (C1). skydeck **writes nothing on the Windows side**:
  Edge writes into the profile folder it is given (5.4). A Start-menu shortcut is only proposed
  (20), and needs the user's agreement.
- **"No runtime dependencies" (design 10) is amended, not dropped.** Step 2 adds:
  - `python3` 3.9 or newer from the distribution (Ubuntu ships it), standard library only, for the
    keeper;
  - vendored JavaScript: xterm.js 6.0.0 and its addons, MIT-licensed, committed under `vendor/`
    with their licence files and a manifest of hashes (16.6). They are served to the page and
    loaded by the server from the checkout.

  Nothing is fetched by npm (or anything else) at install time. Step 1's commands load none of
  these files and keep working without python3; only the window needs them, and `doctor` says
  what is missing (16.3).
- **Principle 9 (Claude Code formats in `src/claude/`)** covers the new facts too: which
  environment variables Claude Code sets for the programs it starts (7.4) and what a busy-to-idle
  change of the live-session file means (10.3); in the fork, how Claude Code's screen shows its
  input box, a dialog and a menu (`src/claude/prompt-screen.ts`, 12.6's composer).

## 3. Words used in this document

Design 3's words keep their meaning. New:

| Word | Meaning |
|---|---|
| window | An Edge app window showing skydeck's page. There can be several; each is one **page**. |
| page | skydeck's web page, loaded from the server, in a window or in any browser tab. |
| server | The one Node.js process (`skydeck serve`) that serves the page and owns the screen side of every terminal. |
| terminal | One pty with one program in it, started for the window. Identified by a **terminal id** (12 lowercase hex characters, random). A terminal is not a session: the session its program holds can change (`/clear`). |
| keeper | The python3 process that owns one terminal's pty and program (7.1). |
| shell (a session's) | Issue #199: the second kind of terminal (7.10). The account's login shell, opened under a session's terminal of the window, in its folder, and held by a keeper as that terminal is. It belongs to the session's terminal: no row, no slot, no session of its own, and it ends with that session's program. Where this document says "terminal" alone it means a session's terminal; 7.10 says what of it holds for a shell. |
| screen side | The server's model of a terminal's screen: a headless xterm.js fed every byte the program writes (7.2). |
| snapshot | The screen side serialised: viewport, scrollback, cursor and modes, as escape sequences that rebuild it. |
| park | The server hands a snapshot to the keeper, which keeps the latest one. |
| parked (a session) | Follow-up F44: a session the user set aside with the mark Parked (design 7.1). It has nothing to do with a park of a terminal's screen above: the registry and the keeper never use the word for a session. |
| tail | What the keeper has received since the parked snapshot: output chunks and resizes, in order. |
| record | One element of the stream a keeper produces: an output chunk or a resize. Records are numbered from 1. |
| attach | A page asks for a terminal's stream: it gets a snapshot, then every later record. |
| slot | A number 1–9 that a terminal keeps from the moment it is opened until it ends, and moved by 12.9's keys (7.6, follow-up F37): after a move the numbers in use are handed out again from the top of Open among the window's terminals, so a terminal can gain one and another lose its own (follow-up F42). |
| Open's order | The order of the rows under Open (12.1): computed until the first move by hand, then the server's, kept per session (`window_open_order`, 10.2), so that a row keeps the place it was first drawn at (follow-up F42). |
| secret, launch token | The long-lived key page and server prove to each other, and the one-use key that lets a new window obtain it (8.2.2, 15.2). |
| size owner | The page whose size a terminal has (8.2.6). |
| needs you | A session the user should look at (12.4): it asks something, a turn finished and was not seen, its window terminal ended unexpectedly, or the user marked it unread. |
| seen | The user has looked at a session in a window (12.4). |
| runtime directory | `<runtimeDir>`, section 4.2. |
| pty | A pseudo-terminal: the pair of devices a terminal program runs on. The program reads its keys from it and writes its screen to it; whoever holds the other end (the "master") is its terminal. |
| terminal query | A sequence a program writes to ask its terminal something, and the answer it expects: DA1 and DA2 (what terminal are you), DSR and CPR (where is the cursor), DECRQM (is this mode on), DECRQSS (what is this setting), XTVERSION (your name and version), OSC 10 and 11 (your foreground and background colour). CUP is the sequence that moves the cursor. |

## 4. Process model and places

### 4.1 Processes

| Process | Started by | Lives | Code |
|---|---|---|---|
| `skydeck` commands | the user | as in step 1 | `src/cli/` |
| the server, `skydeck serve` | `skydeck window` only (5.2), detached in a session of its own | until `skydeck window --stop` or `--restart`, `uninstall`, a crash, or WSL stopping | `src/window/` |
| a keeper, one per terminal | the server, detached in a session of its own | until its program has ended and the end was read (7.8) | `bin/skydeck-keeper` (python3) |
| the program (`claude`) | its keeper, as the pty's child | until it exits | — |
| the keep-alive: `wsl.exe` on Windows and the `sh` it runs in WSL | the server, through interop | while the server or any keeper lives (6.1) | `bin/skydeck-keepalive` (sh) |
| Edge (`msedge.exe`) | `skydeck window`, through interop | until the user closes the window; outlives WSL | — |
| a link's opener: `rundll32.exe`, or Edge with `window.links` `"edge"` (9.6) | the server, through interop, when the page asks to open a link | not waited for | — |

A server restart leaves keepers, programs and the keep-alive running. A keeper never depends on
the server: it keeps its program, its pty and its stream while no server is connected.

### 4.2 Places

The places of design 9.1 stay. Step 2 adds:

| Place | Holds |
|---|---|
| `<runtimeDir>` | The server chooses it by the first rule that applies: `$SKYDECK_HOME/run` when `SKYDECK_HOME` counts (design 9.1: non-empty and absolute) — always, whatever `XDG_RUNTIME_DIR` says, so that a test or a trial installation never reaches the real server or the real keepers; else `$XDG_RUNTIME_DIR/skydeck-<store id>` when `XDG_RUNTIME_DIR` counts by the same rule, is a directory owned by the user and not readable by others, and systemd keeps it while the user has no login session (lingering: `/var/lib/systemd/linger/<user>` exists; without it, systemd removes the directory when the last terminal closes, and with it every keeper socket); else `<stateDir>/run-<store id>`. `<store id>` is the first 8 hex digits of the sha256 of the store's path, so two installations never share a runtime directory. The server records the directory it uses in the store (`kv` `window_runtime_dir`, 10.2) when it takes its lock, and leaves the record while any keeper lives. **A starting server follows the record first**: when it names a directory that exists and holds a keeper alive by its `.pid` line, the server uses that directory, whatever its own environment would give, so that it finds the keepers a server started with another environment left there; a record whose directory is missing or holds nothing alive is ignored, and the server chooses by the rule and replaces the record. **Commands follow the record**, not their own environment — a command run without `XDG_RUNTIME_DIR` (from cron, `wsl.exe --exec`, `sudo -u`) still finds the server and the keepers — and resolve the rule themselves only when there is no record. `uninstall --purge` looks in the recorded directory and in every directory the rule can give (16.2). The keep-alive script is given the directory as an argument (6.1). Created with mode 700. Holds `server.json`, `server.sock`, `server.pid`, `keeper-<build>.py`, `interop`, `keepalive.pid`, `keepalive.interop` and `terms/`. `XDG_RUNTIME_DIR` is emptied when WSL stops; the others are not, so the server treats anything there from another boot as stale (6.3, 7.8). A test asserts that with `SKYDECK_HOME` set nothing is created or opened outside it (17.3). |
| `<runtimeDir>/server.json` | The running server: `pid`, `procStart`, `bootId`, `port`, `serverId` (random per start), `build` (16.5), `checkout` (its `appRoot`), `startedAt`, and where its environment came from (5.2). Mode 600. Written after the server listens, removed when it stops. |
| `<runtimeDir>/server.sock` | The server's unix socket for the command line (8.3), mode 600. |
| `<runtimeDir>/server.pid`, `keepalive.pid`, `terms/<terminal id>.pid` | One line each, `<pid> <process start> <boot id>`, for the server, the keep-alive script and each keeper: the keep-alive script reads them (it cannot read JSON), and every reader judges them by design 5.5's liveness rule (boot id, pid and process start), never by the pid alone. A reader that cannot tell — the boot id cannot be read, or reading `/proc` fails — counts the line as unknown, not dead: nothing is ever removed, ended or given up on an unknown line; only a dead one allows removing a socket or a `.pid` file. A keeper's line has two more fields, its keeper version and `started` (0 or 1), so that `doctor` and `uninstall` need not connect to it (16.2, 16.3); from keeper version 4 the line of a session's shell's keeper (7.10) has a sixth, the word `shell` (`<pid> <process start> <boot id> 4 1 shell`), and a session terminal's keeps five. A skydeck before shells reads three or five fields and nothing else, so to it a shell's keeper holds no line (7.7). The keep-alive script reads the first three fields of any form and ignores the rest, so a shell's keeper keeps WSL running too (6.1); its own comment still speaks of "a keeper's two extra fields", as the script is not edited for shells. Written through a temporary name and a rename; removed by their owner when it ends, and by the server together with a keeper's socket when it finds that keeper dead. |
| `<runtimeDir>/keeper-<build>.py` | The keeper's code as the server read it at start (16.5): what new keepers run. Written by the server at start through a temporary name and a rename, mode 600. A running keeper has read its code when it started, so the server removes the files of other builds at start. |
| `<runtimeDir>/keepalive.interop` | The keep-alive's `$WSL_INTEROP` (6.4). |
| `<runtimeDir>/terms/<terminal id>.sock` | A keeper's unix socket, mode 600, in a directory of mode 700. |
| `<runtimeDir>/interop` | A symbolic link to a live WSL interop socket (6.4). |
| `<stateDir>/server.log`, `<stateDir>/keepers.log` | The server's and the keepers' own diagnostics, one line each, never conversation content, typed text or the secret (2); at 1 MiB a file is copied to `.1` and emptied in place (one older file is kept): not renamed, because the server's own stdout and stderr and each keeper's stderr hold these files open and go on writing into them. A line written between the copy and the emptying can be lost. |
| `<stateDir>/update.log` | Follow-up F38: the log of an update started from the window (16.5, "Update now"): the server's line at the start, then the standard output and error of `skydeck update --from-window` and of the `skydeck window` it runs, appended (mode 600). Rotated as `server.log` is (`.1`, through `.update.log.1.tmp`), by the server's line at each start. What the page names when the server does not come back (6.3). |
| `<stateDir>/theme` | Issue #205: the window's light or dark, for a program that cannot ask a terminal (a status line, a script): `light\n` or `dark\n`, one word and a newline, nothing else (7.2). Looked at with each report of the page's colours and written when it does not hold their word (two servers sharing the state folder: the latest report wins), whole, through `.theme.<random>.tmp` beside it (mode 600) and a rename; a symbolic link there is replaced by the regular file, never followed; never removed by a stop; `uninstall --purge` removes it with the folder (16.2). |
| the store | Migration 2 (10.2) and the `kv` entries of 10.2. |
| `<stateDir>/permission-hook.json` | The fork's answer panel: the settings a window launch names with `--settings` (11.2): one `PermissionRequest` hook of type `command`, `<node> <checkout>/bin/skydeck-permission-hook.mjs <runtimeDir>/server.sock` (`<node>` is the Node.js of the server, each word quoted for `sh`), timeout 600 seconds. It holds no secret. Mode 600, written after `server.sock` listens, through a temporary file and a rename (a symbolic link there is replaced, never followed), and not written again while it holds the same text. |
| `<stateDir>/attachments/<id>/<name>` | The fork's composer: a file the user attached, 0600, removed after 7 days (12.6). |
| `<stateDir>/hook-settings/<terminal id>.json`, `.flag` | The fork's answer panel: for a launch that has a `--settings` of the user's own, that settings with the hook's group added (`.json`), and the user's own value as given (`.flag`), both mode 600, each written through a temporary file and a rename; the folder is made mode 700, set back to 700 when wider, and refused (the launch then has no hook) when it is not a directory (11.2). Removed after a refresh when no terminal of that id is left and the spool holds no event (5.3) any more, so that a start not ingested yet still finds the user's value. |
| the Edge profile folder | A Windows folder (5.4). Edge creates and writes it; skydeck never writes or removes it. |

A unix socket path must be shorter than 108 bytes. With a fallback under `<stateDir>` or
`$SKYDECK_HOME` and a long home directory it can be longer. The longest is a keeper's,
`<runtimeDir>/terms/<terminal id>.sock`; when it would not fit, the server refuses to start
(`serve` exits 12, 5.2), says why, and `doctor` reports it. It does not start without terminals:
a server that can list sessions but open none is of no use, and one rule is easier to explain.

### 4.3 Code layout

Added to design 11:

| Module | Job | May import |
|---|---|---|
| `bin/skydeck-keeper` | The keeper (7.1), python3. | — |
| `bin/skydeck-permission-hook.mjs` | The fork's answer panel (8.2.10): the `command` PermissionRequest hook. Node.js, its own modules only; it imports nothing of skydeck's. | — |
| `bin/skydeck-keepalive` | The keep-alive's inner script (6.1): `sh` builtins, `sleep`, `mv` and `rm` only (`rm` for its own `keepalive.pid` and temporary file). | — |
| `src/claude/terminal.ts` | What Claude Code sets in its children's environment (7.4); the meaning of a live-file status change for a turn end (10.3). | platform |
| `src/window/` | The server: HTTP and WebSocket (8.2), authentication (15), keeper connections (8.1), screen sides (7.2), the view model of the page (12), the server's tick (10.1), Edge and the keep-alive (5, 6), and the `window` terminal (11.2), which only the server uses; from follow-up F19 the reads of a ticket's status (`ticket-fetches.ts`); from follow-up F36 the settings screen's table of every key of `config.json` and the change of one of them (`settings.ts`, 12.13); from follow-up F38 the check for a newer skydeck (`updates.ts`, 16.5). | platform, text, store, claude, sessions, terminals, github, ticket-status (F19), update (F38) |
| `src/window/carry-over.ts` | Follow-up F40 (design 7.1, 12.6): the offer to carry fields over after `/clear` — the lookups it is computed with from the store (the `clear` link and the mark of the first start, the pull requests attached by hand, the resume lock), its `rev`, the two acts in one transaction each, the kv entries and their removal. | platform, store, sessions, `view/carry-over.ts`, `protocol.ts`'s types, and `auth.ts`'s `failureKind` |
| `src/window/updates.ts` | Follow-up F38 (16.5): the server's check for a newer skydeck — when it runs, the state every page is told, the stored outcome; it decides everything the page shows of it. Milestone 2: Update now — its refusals, the start of `skydeck update --from-window` (through python3 for the core limit), the run entry, the result. | platform, sessions (the deck), update, text, `log.ts`'s `serverLog`, and `auth.ts`'s `failureKind` |
| `src/window/env-hint.ts` | Issue #234 (5.2): the hint that a startup file of the login shell was modified after the server's environment was taken — the startup files of each shell, the newest change by `stat` alone (it is handed nothing else of the file system and no runner: it reads no content, watches nothing and runs nothing), the path as shown, the bar's state (the minute on the clock that cannot step, the setting, the dismissal in `kv`) and `doctor`'s fresh look. | platform (`isNsText` and types), text, store (types), `auth.ts`'s `failureKind`, and `protocol.ts`'s types |
| `src/update/` | Follow-up F38: the look for a newer skydeck, one copy for three callers — `skydeck update`, the window's server and `doctor` (the server may not import `src/cli/`): `git.ts` (how skydeck runs git on its own checkout, and the window's fetch that never asks; moved from `src/cli/update-git.ts`), `look.ts` (the look in the command's order and in the window's tolerant one, the notes and the other changes an update brings, and `--check`'s lines), `news.ts` (a note of what is new: its name, its parse, its limits, its code runs), `record.ts` (the stored outcome, `kv window_update_check`, and the run entry of an update from the window, `kv window_update_run`). | platform, text, store (types), and `protocol.ts`'s types |
| `src/window/env-compare.ts` | Issue #235 (5.2): what is compared between a shell's environment and the window's server's copy — THE skip list (what skydeck itself removes or sets, 7.4, and what differs in every terminal for no reason; a test ties it to `env.ts` both ways), the environment as a server would copy it without the skipped names (`comparableEnvironment`), the keyed hashes of the route `POST /env-digest` (8.3), and the one comparison, which gives names only. Pure; used by the server and by the commands alike. | `env.ts`, `src/claude/terminal.ts`'s `CLAUDE_CHILD_VARIABLES`, `node:crypto`'s HMAC, and `protocol.ts`'s types |
| `src/cli/env-diff.ts` | Issue #235 (5.2, 16.3): what the commands share when they name the variables the server's copy lacks or has with another value: the asking command's fresh random key (from `Platform.randomBytes`, in memory only) and the words of the line, every name sanitised in it. | platform (types), text |
| `src/cli/fresh-shell.ts` | Issue #235 (5.2, 15.5, 16.3): the fresh login shell `doctor` starts inside the window — which shells (bash, zsh, fish by base name), the argument list and the command text with its two random markers, the small base environment, the one run through `Platform.runner` (a session of its own, stdin `/dev/null`, stderr dropped, the group killed at the limit), and the parse of what stands between the markers. Imported by `src/cli/window-checks.ts` only. | platform (types) |
| `src/window/shells.ts` | Issue #199 (7.10): opening a session's shell — the refusals and their words, the program (`shellProgram`: the account's login shell or `/bin/sh`), the spec, the wait for its start. The end of a shell is the registry's (`terminals.ts`). | platform, `env.ts`, `frames.ts`, `hub.ts`'s types, `terminals.ts`, `end-session.ts`'s words |
| `src/window/protocol.ts` | The messages of 8.2 and 8.3 as TypeScript types, with JSDoc the page's type check reads: the definition of every message's fields. | `src/claude/session-id.ts`, `src/claude/chat-types.ts` and `src/claude/permission-request.ts` (the session-id rule, the chat message model, the answer panel's limits and types; they import only each other), and `src/claude/new-choices.ts` (the new form's modes and models; it imports nothing), only |
| `src/window/chats.ts` | The fork's chat feed (8.2.9, docs/plans/chat-view.md): the chats the pages watch, in memory only, read on the tick, and what each page was sent of each. | `src/claude/chat.ts`, store (its `transcripts` table, types), platform (`Files`), and `auth.ts`'s `failureKind` |
| `src/claude/live-mode.ts` | The fork's composer (12.6): the permission mode Claude Code's footer under the input box names (`⏵⏵ auto mode on`, `⏸ plan mode on`, …), the bytes of Shift+Tab, the name of each mode as the footer says it, and the modes its cycle reaches for a launch. Pure; Claude Code 2.1.357's footers, from real screens, trimmed to the rows around the box and anonymised (`test/fixtures/claude/screens/2.1.357-mode-*.ans`). | `src/claude/launch.ts`, `src/claude/new-choices.ts`'s types, `src/claude/prompt-screen.ts`'s `ScreenRow` |
| `src/claude/prompt-screen.ts` | The fork's composer (12.6): what the bottom of Claude Code's screen shows, read from a terminal's visible rows: its input box (prompt or shell mode, its text, empty under the dim placeholder), a menu (with the box and the highlighted entry of a popup over it), a dialog, or unknown. Pure; the layout of Claude Code 2.1.352, from real screens (`test/fixtures/claude/screens/`, synthetic). | — |
| `src/claude/permission-request.ts` | The fork's answer panel (8.2.10): Claude Code's `PermissionRequest` hook body parsed into a request (session, agent, what a page is shown of it: a permission's tool, input, fields and the rules Allow always keeps, or a question's options), and the replies Claude Code takes (allow, allow always, deny, the answers of an AskUserQuestion, `{}`). Pure; the fields of Claude Code 2.1.355. | `src/claude/session-id.ts`, `src/claude/chat-types.ts` |
| `src/window/prompts.ts` | The fork's answer panel (8.2.10): the held requests, in memory only — when a request is held, released and why, and which of the page's answers it takes; it sees only `src/claude/permission-request.ts`'s parsed requests and replies. | platform (`Clock`), `src/claude/permission-request.ts`, `src/claude/hook-settings.ts` (the hook's timeout), `protocol.ts`'s types |
| `src/window/permission-hook.ts` | The fork's answer panel (8.2.10): the route `POST /hook/permission` on `server.sock`, the hook's command, the settings file, and a launch's `--settings` (11.2). | `prompts.ts`, `src/claude/permission-request.ts`, `src/claude/hook-settings.ts`, `src/claude/launch.ts`, `src/text/shell.ts`, platform (`Files`) |
| `src/claude/hook-settings.ts` | The fork's answer panel (11.2): the `command` PermissionRequest group (its timeout) and the settings text of that one group, a `--settings` value read as JSON text or as a file, and settings with one more `PermissionRequest` group. Pure but for the read. | platform (`Files`) |
| `src/window/send.ts` | The fork's chat composer's `send` (8.2.3, 12.6): the cleaned text, the looks at the terminal's owner, its session's live status and its screen before the paste and before Enter, the bytes written, the refusals and the `typed` outcome and their words, one send at a time for a terminal; the text exists only in memory. Also the composer's `mode` (the cycle check, the Shift+Tabs, a look after each, the bound on them) and the look before its `model` restart (`whenIdle`: an idle Claude, an empty box, the footer's mode), in the same order of one terminal. | `src/claude/prompt-screen.ts`, `src/claude/live-mode.ts`, `src/claude/new-choices.ts`'s types, `hub.ts`'s types, `end-session.ts`'s `RESTARTING`, platform (`Clock`) |
| `src/window/uploads.ts` | The fork's composer (12.6): the files it attaches, taken in parts (8.2.3 `attach`), saved under `<stateDir>/attachments/` and removed after 7 days. |
| `src/window/live-modes.ts` | The fork's composer (12.6): the permission mode of each running terminal of the window whose session's main chat a page watches, read from its footer on the tick and after each `mode` act, for the list's `terminals`; a read without a mode keeps the last one. | `src/claude/live-mode.ts`, `hub.ts`'s and `protocol.ts`'s types |
| `src/window/frames.ts` | The keeper frames of 8.1: the byte layout the server and the keeper share, and parsers for the keeper's payloads. | `src/claude/session-id.ts` only |
| `src/window/view/` | The page's view model as pure functions: sections, rows, the window's pull-request chip (12.3), attention, and through `search/` the blocks (the code's stacks), the switcher's ranking and the filter (12); from follow-up F37 the move of a session of Open by hand and the slots it gives out (`slot-moves.ts`, 12.9, 7.6); from follow-up F42 Open's order once a move made it the server's, the freeze and the places held after `/clear` (`open-sequence.ts`, 12.1); from follow-up F40 the parts of the offer to carry fields over after `/clear` (`carry-over.ts`, design 7.1: it imports no value). | sessions (types, and the pure `isListed` of `src/sessions/list.ts`), text, and design 7.3's order of the pull-request states, `CHIP_ORDER` of `src/github.ts`, so that the order has one place (stage D, plan D4); design 7.4's `matchesFilter` stays for `ls` and the interactive list, and the window's filter is 12.8's (stage E, plan E1) |
| `src/window/view/search/` | The rules of search as pure functions (stage E, plan E1): the filter's words and chips (12.8), the blocks (12.2; the code calls them stacks), the switcher's ranking (12.8); `build.ts` calls them. No pattern is ever built from a search text. | values: its own files and `text`'s `sanitize` only; types: sessions, `protocol.ts`, `hub.ts`, `view/sections.ts` |
| `web/` | The page: `index.html`, plain JavaScript modules with JSDoc types (checked by `tsc`), CSS, and two classic scripts, `web/theme-early.js`, that puts the stored choices of the theme's Mode and colour themes on the page before its first paint (12.1; follow-up F13), and `web/list-width-early.js`, that puts the list's stored width there (12.1; issue #192). No bundler, no build step: the files are served as they are. | `vendor/xterm/` |
| `web/keys.js` | The key table (12.9) and the terminal key mapping (9.1), as pure functions. | — |
| `web/chat.js`, `web/chat-text.js`, `web/chat-feed.js`, `web/markdown.js`, `web/markdown-view.js` | The fork's chat view (12.6, docs/plans/chat-view.md): the panel and its rows (`chat.js`), its words, grouping, tool states, the switch's rule and what is kept in `localStorage` (`chat-text.js`, pure), the merge of the server's `chat` messages by epoch, version and id (`chat-feed.js`, pure), and a message's Markdown as blocks (`markdown.js`, pure) and as DOM made with `createElement` and `textContent` only (`markdown-view.js`). The page draws what the server sends and decides nothing of the conversation. | `chat.js`: the other four; `chat-text.js`: `pane.js`'s types; `chat-feed.js`: types only |
| `web/composer.js`, `web/composer-text.js` | The fork's composer (12.6): the box under the chat (`composer.js`), and its rules as pure functions (`composer-text.js`): the mode (on, or off with its reason) for a pane, the send key, the text as sent, the drafts of the sessions in memory, the line a send's result gives, and which sends the transcript still lacks (by the chat's version at the send, and the session's busy state). | `composer.js`: `composer-text.js`; `composer-text.js`: `pane.js`'s types |
| `web/composer-files.js`, `web/upload.js` | The fork's composer (12.6): the files of a paste or a drop and their chips (`composer-files.js`), and a file sent in parts by `act attach` (`upload.js`). |
| `web/answer.js`, `web/answer-text.js` | The fork's answer panel (12.6): the panel over the composer or the terminal (`answer.js`), and its words, the draft of the answers and the decision it sends as pure functions (`answer-text.js`). The page draws the server's `prompt` and sends one act; it decides nothing. | `answer.js`: `answer-text.js` |
| `web/carry-over.js`, `web/carry-over-text.js` | Follow-up F40 (12.6, 12.9): the bar that offers to carry fields over after `/clear`, and its words as pure functions. The page draws the server's offer and sends one act; it decides nothing. | `web/carry-over.js`: `web/carry-over-text.js` only |
| `web/update.js`, `web/update-text.js` | Follow-up F38 (12.1, 12.13, 16.5): the dialog of `Update available`, and its words and the lines of the settings screen's group Updates as pure functions. They put the server's texts into sentences and decide nothing. | `web/format.js` |
| `web/env-hint-text.js` | Issue #234 (5.2, 12.1): the words of the bar of a changed startup file, as parts (the file and the command as code), with the time as `dateTime` writes it. It puts the server's texts into a sentence and decides nothing. | `web/banner-text.js` |
| `vendor/xterm/` | The vendored xterm.js files (16.6). | — |

Nothing in `web/` decides a rule that the server also needs: the page renders what the server
sends and maps keys. Everything that orders, groups, filters or judges attention is in
`src/window/view/` and tested without a browser. One page module copies two rules of the server
to draw what the user types (follow-up F15, 12.6): `web/favourite-text.js` splits the new form's
flags as `src/window/flags.ts` does and judges which texts may be saved as a favourite as
`src/window/favourites.ts` does (but the flags design 7.7 refuses, the server's alone); the
server decides (it checks every action again), and a test holds the copies to the server's
words and refusals. The fork's `web/new-choices.js` copies a third: `withNewChoices`'s rule of
which typed flag sets the permission mode or the model, to draw the new form's notes and warning;
the server decides, and `test/web/new-choices.test.ts` holds the copy to it.

`src/platform/` gains what the server needs from the outside world, so that tests pass fakes:
starting a detached process in a session of its own with a given environment and signalling a
process (`Platform.processes`); an HTTP server on TCP or on a unix socket, connecting to a unix
socket and one JSON request over it (`Platform.net`); a one-shot timer (`Clock.after`); random
bytes (`Platform.randomBytes`); from follow-up F38, a run that a timeout or an abort ends with
SIGTERM first and SIGKILL only after a grace (`RunOptions.killGraceMs`, answered at the child's
exit, not when its pipes close); this process's pid, uid and user name; from issue #199 the
account's login shell (`Platform.loginShell`: `os.userInfo().shell` from the account database, an
absolute path, or null when it cannot be read; 7.10); a file's permission bits and
owner (`FileInfo.mode`, `uid`); the target of a process's file descriptor and whether a TCP port
has a listener (`Proc.fdTarget`, `Proc.tcpListening`, read from `/proc/net/tcp` and `tcp6`);
from issue #235 two options of a run, for the fresh login shell of `doctor` (15.5, 16.3):
`RunOptions.discardStderr`, the child's stderr at `/dev/null` (a startup file that traces prints
values there, and no byte of it should reach skydeck), and `RunOptions.killGroup`, with
`newSession` only, the SIGKILL of a limit or an abort sent to the child's whole process group
while the child has not ended (what a startup file started and waits on ends with the shell).
"Not ended" is "Node has not seen its exit yet": a child that exits and a limit that fires within
one busy stretch of the event loop can still have that SIGKILL reach a job the child left in its
group (accepted: the group is still the child's, its number not yet reaped). A
process's parent pid is read from `/proc/<pid>/stat` (`Proc.stat`) by a pure helper of
`src/claude/`. Design 11's rule stands, widened: nothing outside `src/platform/` starts a
program, signals another process, opens a socket, reads `/proc` or the process's environment, or
draws randomness. A long-lived child with pipes is not built in stage A, where nothing needs one
(the keeper, `serve`, Edge and `wsl.exe` are all detached); the stage that needs it adds it.

### 4.4 Changes to step 1's code

Every change step 2 makes to code that step 1 built, and the stage (19) that brings it. Nothing
else of step 1 changes; a command not named here behaves exactly as in step 1. The order of a
restore changes with follow-up F37 (the last row), and follows Open's order since follow-up F42: the
command's restore follows it too.

| Where | Change | Stage |
|---|---|---|
| `bin/skydeck` (launcher) | For `serve`: Node.js is started through a short program passed with `/usr/bin/python3 -I -S -c` (never a python3 from `PATH`) that sets the soft core limit to 1 byte and records the old one (2); without `/usr/bin/python3`, directly. For every command: `SKYDECK_LAUNCHER_CACHE` passed to Node.js beside a `NODE_COMPILE_CACHE` the launcher chose itself, so the server can drop the launcher's cache variable from the programs' environment and keep one the user set (5.2, 7.4); the program of the `--here` handoff gets no marker. Tests in `test/bin/` for both. | A |
| `src/platform/` | New interfaces: detached processes with a given environment, signals, TCP and unix sockets, a one-shot timer, random bytes, a process's parent pid (4.3). `paths.ts`: the runtime directory (4.2). `config.ts`: the `window` keys (16.4) in A; the value `"window"` of `terminal` in C. | A, C |
| `src/store/` | An option of the connection, used by the server's connection only: before every write transaction and every single-statement write it checks the schema version and refuses a write into a newer store (10.1). Commands' connections do not check: a command that migrates is the newer one. Migration 2 (10.2). | A (the guard), B (migration 2) |
| `src/terminals/types.ts` | `LaunchSpec` gains `sessionId`, `kind`, the lock value, the start deadline and the label; the `Terminal` names gain `window` (11.1, 11.2). | A |
| `src/sessions/` | `launchPrepared` moves here from `src/cli/launching.ts` and takes the terminal as a parameter; `prepareNew` takes the directory (11.1). In C, a renewal of a resume lock keeps the mark of its take in the last six digits of the lock's time, which are then not time (a lock's time is read to the millisecond); `sameTake` and `releaseLockOfTake` tell a renewal from a take-over (design 7.6; 7.3, 7.8). | A, C |
| `src/sessions/restore.ts` | Restore planning moves here from the `restore` command, and returns the earlier boot and its last event time (11.1). `runRestore` takes optional hooks, which only the server passes: a refusal before the guard, a session that can no longer start, a stop signal, and a stop after a batch in which no session started (11.1, 11.3); each report line names the session it ends and how. The command passes none, and its restore is unchanged but for F37's order (the last row; F42: Open's order). | C |
| `src/cli/commands/` | New: `window` and `serve` (5). `doctor`: the lines of 16.3. `install`: the python3 `info` line (16.1). `uninstall`: stops the server, names the profile folder, `--purge` refuses while keepers live (16.2). | A |
| `src/cli/commands/` | `resume` and `new`: `--window`; `restore` with `"terminal": "window"` (11.4). `show`: `(in the skydeck window)` (11.4). | C |
| the interactive list (`src/cli/tui/`) | `R` with `"terminal": "window"` sends `POST /resume` (11.4) and shows the answer's lines the way it shows a tab launch's lines today. Nothing else in the list changes. | C |
| `src/store/`, `src/sessions/`, `src/cli/` | Follow-up F18, a session's ticket (design 7.1, 12.5): migration 3 (10.2) adds `session_meta.ticket_url`; `readTicket`, `ticketText` and `setTicket`; a list row carries the ticket, which the expiry rule (design 7.2) and the filter (design 7.4) count; the new command `skydeck ticket set` / `clear`; `show` prints the ticket as `ticket:` and in `--json`; `t` in the interactive list. | F18 |
| `src/ticket-status.ts`, `src/github.ts`, `src/platform/config.ts`, `src/store/`, `src/sessions/list.ts`, `src/window/ticket-fetches.ts`, `tick.ts`, `actions.ts`, `protocol.ts`, `src/cli/`, `web/` | Follow-up F19, a ticket's status (design 7.3, 12.2, 12.3, 12.5): the provider of an address (a `ticketStatus` rule, else a GitHub issue: `statusProvider` in `src/github.ts`, beside the issues' key and batch), the configured program and its answer, the due rule and the fetch in `src/ticket-status.ts`; the keys `ticketStatus` and `ticketRefreshMinutes` (16.4); migration 4 (10.2) adds the table `ticket_status`; a list row and `list.selected` carry the status (8.2.3) and the filter finds its text (12.8); the server reads it in the background, one read at a time (10.1; the actions `ticket` and `ticket-refresh`); `skydeck ticket refresh` reads and prints it and `show` prints it (`ticket set` reads nothing, as F18); the page draws the header's chip, the row's small chip and the dialog's line and ↻ (12.2, 12.5). | F19 |
| `src/sessions/restore.ts`, `src/sessions/restore-order.ts` | Follow-up F37 (design 7.8): `restorePlan` puts its entries in the order of the slots their sessions last had in the window in their boot (`inRememberedOrder`), the others after in list order; the slots are read from the kv key `window_restore_order` (10.2), which the window's server writes. Follow-up F42: the record holds the order the sessions had under Open in their boot (numbered or not, in the window or not), an F37 record is read by slot; `restorable` is `planRestore`'s candidate rule, which the window's memory also uses. The command's restore (also `--dry-run`, and `POST /restore`) follows that order: it decides the batches, which sessions start before a memory stop, and which one is handed off `--here`. | F37 |
| `src/sessions/meta.ts`, `src/store/types.ts` | Follow-up F40 (design 7.1): `carryFields`, the copy of the ticked fields to the new session that the window's carry over makes inside its transaction; three `kv` keys (10.2). Nothing else of step 1 changes, and no command asks or copies. | F40 |
| `package.json`, `.prettierignore`, `tsconfig.json` | Development dependencies: `playwright`, `ws`, and the `@xterm/*` packages of 16.6 (exact versions); scripts `vendor`, `test:page`, `check` (17.5); `vendor/` added to `.prettierignore`, so that the vendored files are kept byte for byte; `web/tsconfig.json` beside the root one. | A |
| `.github/workflows/ci.yml` | 17.5: `shellcheck` by name, the jobs `lint`, `unit (i/n)` and `page (i/n)` side by side with Node's `--test-shard`, the page suite on the newest leg only, on a runner pin of its own, the time limits. | A |

## 5. Starting the window

### 5.1 `skydeck window`

```
skydeck window [--print-url] [--new-window] [--restart] [--stop] [--new-secret]
```

Run inside WSL, in a terminal of the user's own. It refuses (exit 1) when `CLAUDECODE` is set, with
every option (`--stop` included) —
`the window's server is not started from inside a Claude Code session: every session in the window
would inherit that session's environment; run skydeck window in a terminal of your own` — because
the server's environment becomes every program's (5.2, 7.4). Without options it:

1. makes sure the server runs (5.2). When `server.sock` answers `GET /ping` (8.3) within 5
   seconds with the current boot id, this checkout and the current build (16.5), that server is
   used. One of this checkout with another build is stopped as `--restart` stops it, and a new one
   is started (sessions keep running, 16.5), with one line that says what that means: `restarting
   the window's server for the new build; new sessions in the window get the environment of this
   shell (<directory>)` (5.2). `--restart` prints the same line. One of **another checkout** is not replaced:
   `the window's server runs from <checkout>; run skydeck window there, or skydeck window --restart
   here to replace it` (exit 1). One whose process is alive (`server.json`, design 5.5's rule) but
   that does not answer within 5 seconds is reported: `the window's server (pid <n>) does not
   answer; skydeck window --restart stops it` (exit 1). A socket that refuses, or a request that
   fails, is tried again every 100 ms within those 5 seconds — a server in its orderly stop (5.5)
   no longer accepts connections but still lives for a moment, and one that is starting listens a
   moment after it writes `server.json` — and a server that is gone meanwhile counts as none. A
   server that is **starting** holds the `window_server` lock (5.2) before it writes `server.json`:
   while `server.json` is missing or names a dead process, a holder of the lock alive by design
   5.5's rule is that server, and its `server.json` is waited for within the same 5 seconds, then
   it is pinged in what is left of them; one that has not recorded itself by then — or has, but
   gives no answer in what is left — is reported,
   `the window's server (pid <n>) is starting and did not finish within 5 s; run skydeck window
   again, or skydeck window --restart to replace it` (exit 1), never as "not running". A holder
   that cannot be judged stops the command with the error of a `server.json` that cannot be
   judged (`cannot tell whether the window's server (pid <n>) still runs: …`); nothing is signalled
   or taken over on it. Otherwise a new one is started, and the command goes on only once
   that server can be found by the next command, its `server.json` written (5.2; ruled by the plan
   owner, stage A's plan task 25 and the follow-up "server-findable"). A server it started that
   another command stops during its start (`--stop`, `uninstall`) gives, at once, `the window's
   server stopped before this command could use it; run skydeck window again (its log:
   <stateDir>/server.log)` (exit 1; 5.2; ruled by the plan owner, follow-up "server-findable",
   review 2).
   When it **found its own server running** (this checkout, this build; not one it started, not
   with `--restart`, `--stop` or `--new-secret`) in a terminal of the user's own (`SKYDECK_WINDOW`
   not set, 7.4), it compares this terminal's environment with the server's copy as `doctor` does
   (issue #235, 5.2 "What doctor compares"): one `POST /env-digest` (8.3) with a wait of its own of
   1 second, not the client's 5. When the terminal has variables the copy lacks or has with another
   value, it prints `doctor`'s terminal line on standard error after `skydeck: ` (`this terminal
   has <n> variables the window's server lacks or has with another value: <names>; …`), before
   the alarm line and the result line, and only when the server and the list of names are not
   the ones it said last (`kv window_env_diff_said`, 10.2). No difference, a server before the
   route, a request that fails, a store that is busy: nothing is said. The line never changes the
   result, the exit code or standard output, and the command starts no program for it. Inside the
   window (the marker set) it compares nothing; under `CLAUDECODE` it has refused above.
2. when no page is connected to the server, asks it for a launch token (`POST /token`, 8.3),
   starts Edge with it (5.3), and waits up to 30 seconds — a cold Edge on a managed PC can take
   several (W1 records the real time) — for the token to be used by a page (`GET /token/<id>`).
   Once it is used, the command waits 2 seconds more for a second use (`reused`), so that a window
   that lost its token to another program is not reported as a success. When the wait ends —
   used, the alarm, or the 30 seconds gone — it gives the token up (`POST /token/drop`), so no
   unused token is left on Edge's command line. A command interrupted meanwhile (Ctrl+C) gives
   nothing up: its token lives out its 30 seconds (a known limit; ruled by the plan owner, stage
   A's plan task 25). On the alarm for its own token it says so, names
   `--new-secret` (8.2.2), and exits 1. An alarm set earlier (`window_alarm`) does not stop it: it
   goes on as usual and prints one more line, `skydeck's key may be known to another program since
   <time>; run skydeck window --new-secret`. Only one command starts Edge at a time: it
   holds the `kv` entry `window_launching` (taken in one transaction, stale after 45 seconds, longer than its wait) while
   it starts Edge and waits; a second `skydeck window` meanwhile waits for that one's page instead
   of starting another window. The entry names its holder — a mark of its own, the time, and the
   command's pid, process start and boot id — and holds nothing once that command is dead by
   design 5.5's rule, so that a command interrupted while it waited (Ctrl+C) does not make the next
   one wait for a page that never comes; a holder that cannot be judged counts as alive, and holds
   the 45 seconds. A command gives up only the value it wrote itself (ruled by the plan owner,
   stage A's plan task 25).
3. prints one line: `skydeck window: http://127.0.0.1:<port>/ (server pid <n>)` — never a key or a
   token — and exits 0. When Edge was started but no page connected in time it says so, names
   `--print-url`, and exits 1.

Standard output carries only the command's one result line (this one, `a window is already open`,
the address of `--print-url`, the line of `--stop`); every other line — the restart line, the
earlier alarm, a failure — is printed on standard error with the `skydeck: ` prefix of every
diagnostic line of skydeck (ruled by the plan owner, stage A's plan task 25).

After a restart (`--restart`, or a server of another build replaced in step 1) the windows of the
old server come back only once the new server's start is done (8.2.1 answers 503 until then; the
pages retry, 6.3), so step 2's "no page is connected", looked at right after the start, would open a
second window at every update. So before it stops a server the command reads that server's `pages`
(`GET /status`); when the server answered with more than 0 and the run is not `--new-secret` (the
old windows are refused then), `--new-window` or `--print-url`, it waits up to 7 seconds — the
page's longest retry interval is 5 (6.3) — for a page on the new server before it asks for a token.
The new server answers, and has written `server.json`, before its start is done (5.2), so the 7
seconds count from the end of its start: first the command waits while its `GET /status` says
`starting`, at most until the start wait (10 seconds, begun when it started that server) is over —
a server still starting then is not waited for any longer, and a new window's page waits out the
503 with its token (8.2.2) — and only then for the page (ruled by the plan owner, follow-up
"server-findable").
A page that comes back in that time is "a page is already connected" (below): the same line and
exit code, no token, no Edge. An old server that did not answer, or whose answer has no page count
that can be read, counts as none: no wait (ruled by the plan owner, stage A's plan task 25).

`skydeck update` (16.5) restarts the server for an update in another order: it reads the old
server's `pages` and stops it first, then fast-forwards the checkout, and only then runs the new
checkout's `skydeck window`, which finds no server, starts one and waits for the window through the
pages mark (below), so that no code of the new commit opens the database while the old server runs.

After a WSL restart, a crash of the server or `--stop`, no old server is there to tell its pages,
but the old window may still be open, and its page connects a few seconds after the new server's
start is done (6.3). So the server keeps the `kv` entry `window_pages_open` while pages are
connected (10.2), and a server that finds it at its start **expects a window back**: from the end
of its start until a page connects or 7 seconds have passed — counted on the server's monotonic
reading (`Clock.monotonicNs`), a clock that cannot step, so that a step of the wall clock neither
stretches nor shortens them (ruled by the plan owner, plan task 74) —, and says so in `GET /status`
(`windowExpectedMs`, 8.3). The wait is the server's fact, not each command's guess: unless
`--new-window`, `--print-url` or `--new-secret` (its old windows are refused, so none comes back),
step 2 first reads `GET /status`, and while the server is starting with `windowExpectedMs` set, or
`windowExpectedMs` is above 0, and no page is connected, it prints `skydeck: waiting up to 7 s
for the open window to come back; --new-window opens one now` on standard error once and looks again every 100
ms — every command that would open a window, a second `skydeck window` meanwhile too, so they wait
for one deadline. It waits at most the start wait (10 seconds) and 7 seconds more of its own, from
its first look, whatever the server says: a mark that is stale never leaves the user without a
window. A page that comes back is "a page is already connected" (below); otherwise it goes on as
step 2 says. After a restart this wait follows the one above. The cost: after a PC restart or
shutdown with the window left open the entry may still be there (WSL can end before the server's
next refresh sees the page go), and the first `skydeck window` then waits 7 seconds for a window
that cannot come; the entry a server that died left is removed by the next server's first refresh
without a page (plan C20). Three named limits (ruled by the plan owner, plan C20, task 81's review
2): a server replaced within its own expectation (`--restart`, a crash, another `wsl --shutdown`
within those 7 seconds) has removed the entry at its first refresh, so the next server expects
nothing and the command opens a second window — no worse than before; the 7 seconds rest on a page
that tries again at least every 5 seconds, but Chromium wakes a window hidden for more than 5
minutes only once a minute (6.3), so such a window can come back after the command has opened a
new one; and the waits add up when a start hangs: 10 and 17 seconds on a cold start, 10, 7 and 17
seconds after a restart with a page. At an orderly stop the server writes the entry once more as
its pages are; when it dies the entry stays as its last refresh left it. A fourth named limit
(ruled by the plan owner, plan task 74): the entry follows the server's refresh, one every 2
seconds, not the page's connect, so a server that dies within about 2 seconds of its first page's
connect has not written it, and the next server expects no window.

When a page is already connected it starts nothing on Windows and says
`skydeck window: a window is already open`; `--new-window` opens another one anyway (several
windows are supported, 8.2.7). A command cannot bring an existing window to the front: Edge's
hand-off to its running instance opens a new window instead, which is what `--new-window` does.

Options:

- `--print-url`: make sure the server runs, then print an address with a launch token that is
  valid once and for 10 minutes (`http://127.0.0.1:<port>/#t=<token>`, 8.2.2), for any browser,
  and start nothing on Windows. This token is not given up when the command ends: it is meant to be
  pasted later. It is never on a command line. In a normal browser tab the page works with fewer keys: the browser
  keeps Ctrl+W, Ctrl+T, Ctrl+N, Ctrl+Tab and their Shift forms (section 21), so the page shows a
  hint naming Ctrl+Shift+O for "previous session" and the "+ New" button.
- `--restart`: stop the running server and start a new one; also a server of another checkout or
  one that does not answer. Stopping: a server that answers `GET /ping` is sent `POST /shutdown`
  (5.5) and waited for until its process is gone (at most 10 seconds); a server that gives no ping
  answer within the ping wait (5 seconds; a refused ping or a request that fails is tried again
  every 100 ms, as step 1 does — a server listens a moment after it writes `server.json` (5.2) and
  one in its orderly stop no longer accepts; a ping that times out is not tried again; a server
  gone meanwhile is stopped; ruled by the plan owner, follow-up "server-findable") is sent no
  request and gets SIGTERM at once (it would not answer the request
  either, and SIGTERM is the same orderly stop, 5.5); one that does not end in time gets SIGTERM
  too. Either one, still running 5 seconds after SIGTERM, gets SIGKILL — each signal only once its pid, process start
  and boot id from `server.json` are confirmed alive at that moment, so no other process is ever
  signalled. A server that is starting (step 1) is stopped the same way once it has recorded
  itself within the 5 seconds — it gets the request, and makes its stop as soon as its start is
  done (5.5); one that has not recorded itself by then, or that step 1 has just reported as
  starting, gets SIGTERM at once and SIGKILL 5 seconds later, each only once the pid, process
  start and boot id its `window_server` lock names are confirmed alive at that moment (ruled by
  the plan owner, follow-up "server-findable"). A `server.json` whose process cannot be judged (5.5's "unknown") stops the command
  with that error: nothing is signalled or given up on it. The server is skydeck's own process
  (2); keepers and their programs are never signalled and keep running.
- `--stop`: stop the server the same way and start nothing. Sessions in the window keep running in
  their keepers; windows say that the server is gone (6.3).
- `--new-secret`: stop the server (which forgets every token), replace the secret (15.2), clear the
  alarm (8.2.2), start a server and a window. Windows opened before cannot connect any more and say
  so; their stored key is replaced when the new window's token is used in the same profile. The
  secret is never replaced while a server of this installation lives: the replace, in one store
  transaction, first reads the `window_server` lock, and while it names a holder alive by design
  5.5's rule — a server another command started after the stop, whose tokens would outlive the
  key — or one that cannot be judged, nothing changes, neither the secret nor the alarm: `skydeck's
  key was not replaced: a window server (pid <n>) started meanwhile; run skydeck window
  --new-secret again` (or, for one that cannot be judged, `…: cannot tell whether the window's
  server (pid <n>) still runs: …`), exit 1 (ruled by the plan owner, follow-up "server-findable").

`--stop` combines with no other option, and `--print-url` not with `--new-window`: either is a
usage error (ruled by the plan owner, stage A's plan task 25).

Exit codes as design 7.5: 0, 1 (failure), 2 (usage).

### 5.2 Starting the server; one server only

Only `skydeck window` starts a server (the commands of 11.4 use a running one). It starts
`bin/skydeck serve` through the launcher (so the Node.js binary is chosen as for every command,
design 10), detached in a new session (it gets no SIGHUP when the terminal it was started from
closes), with stdin `/dev/null`, stdout and stderr appended to `<stateDir>/server.log`, and working
directory `/`. Whoever starts `serve` — `skydeck window`, or a person typing `skydeck serve
--foreground` — the same two rules hold, because they live in `serve` and in the launcher, not in
`skydeck window`: the launcher starts Node.js for `serve` with a soft core limit of 1 byte (2), and
`serve` refuses, as `skydeck window` does (5.1), when `CLAUDECODE` is set. Tests that start a
server remove `CLAUDECODE` (and the other names of 7.4) from its environment first, since the
tests may themselves run under Claude Code.

**How `skydeck window` learns what happened.** It keeps the handle of the `serve` process it
started and waits, at most 10 seconds, for the first of: `server.sock` answering `GET /ping` with
the current boot id, this checkout and the current build, as 5.1 compares them (two checkouts at
the same commit have the same build) — started; or the process exiting, whose code says why, and which
it turns into one fixed line:

| `serve` exits | `skydeck window` says (exit 1) |
|---|---|
| 0 | nothing: a server of this checkout holds the lock — another `skydeck window` started it at the same moment — and that one is used (it is waited for within the same 10 seconds). When neither `server.json` nor the lock names a process that is alive or cannot be judged — the server it started was stopped during its start by another command (`--stop`, `uninstall`), or ended — it does not wait: `the window's server stopped before this command could use it; run skydeck window again (its log: <stateDir>/server.log)` — it does not say who stopped it — (ruled by the plan owner, follow-up "server-findable", review 2) |
| 10 | `port <n> on 127.0.0.1 is used by another program; set window.port in <config path>` |
| 11 | `a window server already runs (pid <n>, from <checkout>)` (from `server.json`, or — while that server is starting and has written none yet — from its `window_server` lock; ruled by the plan owner, follow-up "server-findable"): a server of another checkout |
| 12 | `the runtime directory <dir> cannot be used: <reason>; see skydeck doctor` (mode, owner, or a socket path of 108 bytes or more) |
| 13 | `the window's server is not started from inside a Claude Code session` |
| anything else, or no answer in 10 seconds | `the window's server did not start (exit <n> / no answer in 10 s); see <stateDir>/server.log`; after a timeout the process is left running, and the next `skydeck window` finds it or reports it as not answering (5.1) |

A ping counts only once `server.json` names the server that answered it — the same pid, server id
and boot id, its process alive by design 5.5's rule — within the same 10 seconds: every other
command (`--stop`, `--restart`, `--new-secret`, `doctor`, `uninstall`) finds a server by
`server.json`, so a command that returned earlier would leave a server that the next command cannot
see. One that answers but has not recorded itself in that time gives `the window's server (pid <n>)
answers, but did not record itself in <server.json> within 10 s; see <stateDir>/server.log` (exit 1)
and is left running (ruled by the plan owner, stage A's plan task 25) — said only of a server
that still answers (it is asked once more). Of one that answered and is gone meanwhile the line is
that of exit 0 above (`… stopped before this command could use it …`); of one that lives but
answers no more, `the window's server (pid <n>) does not answer; skydeck window --restart stops
it` (follow-up "server-findable", review 2). Since a server writes
`server.json` before `server.sock` answers (below), a server of this build has always recorded
itself by the time it answers; the check stays for any server that does not (ruled by the plan
owner, follow-up "server-findable").

These codes are `serve`'s own; they never reach a user through another command. A store that
another process keeps write-locked for longer than the server's 250 ms (14) fails the start at
once — `the window's server cannot start: skydeck's database is busy (another skydeck holds it);
try again`, exit 1 (the table's last row), nothing left behind — rather than a server that would
freeze (ruled, plan task 23).

**Its environment** is that of the `skydeck window` command that started it, without
`SKYDECK_HANDOFF` and without the compile-cache variable the launcher sets for Node.js alone. When
the launcher chooses the cache itself (the caller has no `NODE_COMPILE_CACHE`, or an empty one),
it passes `SKYDECK_LAUNCHER_CACHE` with the same value beside it; a `NODE_COMPILE_CACHE` the
caller set is passed unchanged with no marker of its own, and a marker the caller has is left as
it is — that is how the `window` command's own cache and marker reach the `serve` it starts. The
server removes `NODE_COMPILE_CACHE` when it equals the launcher's marker, and that marker itself, so
a cache the user set stays. It also removes `SKYDECK_WINDOW` (issue #236, 7.4): a server started
from a shell of the window does not take the window's marker for the user's own, nor hand it on.
The programs of the terminals inherit it (7.4), so it matters which shell started the server: one
with a project's `direnv`, virtual environment or `AWS_PROFILE` gives them to every session.
`server.json`, `GET /status` and `doctor` say where it came from (`environment of skydeck window
run in <directory> at <time>`), and a change reaches new terminals only after `skydeck window
--restart`. `serve` itself runs in `/`, so `skydeck window` passes its own working directory in
`SKYDECK_ENV_ORIGIN`; `serve` takes the variable out of its environment (no program or shell of a
session gets it, 7.4) and records that directory, with its own start time (or the time an update
carried, below), as where its environment came from. A `serve` started by hand, without the
variable, records its own working directory. A server started by an update from the window (16.5,
"Update now") has the stopped server's environment: the updater is started with it and with the
directory it came from as its working directory, and the `skydeck window` it runs passes that
directory on, so the new server names the same directory; the updater is also given
`SKYDECK_ENV_AT`, the time that environment was taken (16.5), which `serve` takes out as it takes
`SKYDECK_ENV_ORIGIN` and records as `envOrigin.atNs` in place of its own start, so the new server
also names the time the copy was taken. It takes the variable only when it is decimal nanoseconds as
`server.json` holds a time and not later than its own start; any other value is ignored and not
printed. `skydeck window`, `skydeck window --restart`, a server replaced for a new build and a
`skydeck update` typed in a terminal start the server with the typing shell's environment, which has
no such variable: a fresh copy, and the server's start is its time.

**The hint that a startup file changed** (issue #234). A shell startup file changed after the
copy was taken is in a new terminal but not in the window's sessions. While `window.envHint` is
`"on"` (16.4, the default) the server shows a bar on every page (12.1) when a startup file of the
account's login shell (`platform.loginShell`, by its base name, exact names only) was modified
after `envOrigin.atNs` and not after now: bash, `~/.bashrc`, `~/.bash_profile`, `~/.bash_login`,
`~/.profile`; zsh, `.zshenv`, `.zprofile`, `.zshrc`, `.zlogin` in the home or, with a `ZDOTDIR`
in the server's environment that is set, absolute and not the home, those four in it and also
`~/.zshenv` (where `ZDOTDIR` is usually set), five paths; fish, `config.fish` in
`$XDG_CONFIG_HOME/fish` (set and absolute) or `~/.config/fish`; any other shell, and none known,
`~/.profile`. A missing file is skipped, a link is seen through its target (`stat`). The check
reads file dates only (`src/window/env-hint.ts` is handed `stat` alone and no runner): no file's
content is read, nothing is watched, no shell is run. The bar names the file modified most
recently (`~/…`), the time the copy was taken, that new sessions here do not have the change yet,
and what to do: open a new terminal, run `skydeck window --restart` there, then restart the
sessions that need it. **When it looks**: at the server's first tick, then once a minute, counted
on the clock that cannot step (10.1); and at once at the page's acts that start programs with the
server's environment — `new`, `resume`, `restart`, `shell`, `restore` (8.2.3) —, before anything
is started, also when the start is then refused; not at the command line's starts in the window
(`POST /new`, `/resume`, `/restore`), which wait for the minute. A change of `window.envHint`
looks at once: `off` takes a shown bar away and the bar's look stops (no `stat` at all), `on`
looks again. **The ×** (`env-hint-seen`) hides the bar on every page and stores the shown file's
modification time (`kv window_env_hint_dismissed`, 10.2); the bar shows again only for a file
modified later. So it stays hidden across "Update now" and any server that starts with the same
old environment (the same `SKYDECK_ENV_AT`), and a server with a fresh copy (`skydeck window
--restart` in a terminal) has a copy newer than the files: no bar, with no click. `doctor` says
the same in one line after its environment line (16.3), whatever the setting and the ×, from a
fresh look of the server's (`GET /status`'s `envChanged`, 8.3): only the server knows its own
`ZDOTDIR` and `XDG_CONFIG_HOME`. **The limits**
(named, not built):

- files a startup file reads in, anything under `/etc`, `direnv`, variables exported by hand are
  not looked at; any edit raises the bar, also one that changes no variable; a deleted startup
  file is not noticed; a startup file replaced by one with an older date raises nothing;
- `skydeck window --restart` typed in a terminal opened before the change copies the old
  environment and makes the copy look new; a shell under a session in the window (7.10) is such a
  terminal, since it has the server's copy;
- a file dated later than now (a restored backup, a wrong clock) is skipped until its date has
  passed, by the bar and by `doctor` alike — otherwise it would bring the bar back after every
  restart, and one × would store its far date and hide every real change until then; so a wall
  clock that steps back to before a shown file's date takes the bar away for one look (nothing is
  stored), and it is back within the minute;
- bash: all four files are looked at, though a bash login shell reads only the first of
  `.bash_profile`, `.bash_login`, `.profile` that exists, so an edit of one it does not read raises
  the bar too;
- zsh started by another login shell: an account whose login shell is bash and whose bash startup
  file starts zsh has its zsh files not looked at (the list follows the account's login shell);
- a `ZDOTDIR` that is set but not exported never reaches the server's environment, so the files in
  it are not looked at (the home's are);
- a file written in the first few milliseconds after the copy can look older (the kernel stamps a
  file with a clock that can lag the precise one);
- the first update INTO this version cannot carry the copy's time (the old server sets no
  `SKYDECK_ENV_AT`): that server records its own start, as before.

**What doctor compares** (issue #235). The bar above sees a startup file's date, not what the copy
lacks: a startup file that stopped halfway in the terminal that started the server, a variable
exported by hand, or a restart typed in a stale terminal leave a copy without variables that no
date shows. `skydeck doctor`, run in a terminal of the user's own (no `SKYDECK_WINDOW`, 7.4),
names them: it compares its own environment with the server's copy and prints one `info` line
after the environment line (16.3) with the names the terminal has and the copy lacks, and the
names both have with different values; a name only the copy has is not reported. `PATH` is
compared entry by entry, order and repeats ignored, and reported as the one name `PATH` when the
terminal has an entry the copy lacks. Neither side looks at the names skydeck itself removes or
sets (5.2, 7.4: the launcher's, the terminal's and Claude Code's variables, `TERM`, `COLORTERM`,
`PWD`, `FORCE_HYPERLINK`, `WSL_INTEROP`, the marker) nor at the ones that differ in every
terminal for no reason (`SHLVL`, `OLDPWD`, `_`, `WINDOWID`, `COLUMNS`, `LINES`, a prompt's or a
history tool's session key, `SSH_CONNECTION`, `SSH_CLIENT`, and a terminal program's own
families `GNOME_TERMINAL_`, `ALACRITTY_`, `KITTY_`, `GHOSTTY_`): one list,
`src/window/env-compare.ts`, tied to `src/window/env.ts` by a test; `SSH_AUTH_SOCK` and
`SSH_AGENT_PID` are compared on purpose (a dead agent socket in the copy is what sessions trip
on). A tool that exports a fresh value in every shell and is not in the list shows as "another
value" on every run until its name is added. No value travels: the command sends a
fresh random key (`POST /env-digest`, 8.3), the server answers each compared name of its copy
with an HMAC-SHA-256 under that key of the name and its value (for `PATH` of each distinct
entry), the command hashes its own side the same way and compares hashes; neither side prints,
stores or logs a value or a hash, and an answer is useless to whoever has not the key. In a
command of Claude Code (`CLAUDECODE` set, no marker) nothing is compared, since Claude Code
gives its commands variables of its own that no restart would bring: one line says so. With no
server, a hung one, one of another checkout or build, one still starting, or one that does not
know the route, nothing is compared and no line is added.

Inside the window (`SKYDECK_WINDOW` set, 7.4, whatever `CLAUDECODE` is: a session's Claude Code
sets it again for its commands) the command's own environment IS the copy, so the side compared is
a **fresh login shell** that `doctor` starts once, only after the server answered the route
(15.5, 16.3; `src/cli/fresh-shell.ts`): `Platform.loginShell`, only bash, zsh or fish by its base
name, as `<shell> -i -l -c '<command>'`, from a small base environment (`HOME`, `USER`,
`LOGNAME`, `SHELL`, `TERM=xterm-256color`, a fixed `PATH` of the six system directories from
`/usr/local/sbin` to `/bin`, and `LANG`, `LC_*` and an absolute `XDG_RUNTIME_DIR` of the
command's own), never the copy; stdin `/dev/null`, stderr dropped, a session of its own, a limit
of 10 seconds at which its whole process group is killed. The command prints, through `/bin/sh` and
`/usr/bin/env` by absolute path, the environment NUL-separated between two random markers; only
what stands between them is read (a startup file may print lines of its own), and only from a
shell that ended by itself, in time, with exit 0. A variable whose value is still the base's, and
the base `PATH`'s entries, do not count as the shell's: what is compared is what the startup files
set or changed. The line then starts `a fresh shell has …` and names the way to apply as `open a
new terminal and run skydeck window --restart`. A shell that is not bash, zsh or fish (or none
known) is not started, one that does not finish, fails or prints no markers gives one line that
says so; none is compared. The limits:

- it only speaks when a command is run (`doctor`, or `skydeck window` in a terminal, 5.1):
  nothing compares in the background, on a timer or in the server;
- a variable set on purpose in one terminal (a virtual environment, `direnv`) shows as one the
  copy lacks;
- the fresh shell starts from the small base, so what a terminal program gives its shells (and
  what a startup file takes from them) is not seen there;
- a startup file that stops at a prompt reads the end of input and goes on, or the shell does not
  finish in time: the names, or the line that it did not finish;
- a startup file that hands over to another shell (`exec zsh` at the end of a bash profile) ends
  without printing: the line says "printed no environment" and names that case;
- where `/bin/sh` is dash, a variable whose name is not an identifier (an exported bash function,
  a name with a dot) is not handed on, so it is not seen in the fresh shell: a missed difference,
  never a false one;
- a variable a startup file builds from what the terminal already gave it
  (`X="${X:-default}:more"`, as some do for `XDG_DATA_DIRS` or `MANPATH`) comes out otherwise in
  the fresh shell, which starts from the base without the terminal's value: `doctor` inside the
  window names it on every run, and a restart does not change that;
- a window shell (7.10) opened before the marker existed has none: it is a login shell that read
  the startup files over the copy, so `doctor` there compares as in a terminal and names what they
  add; a Claude Code session of the window started before the marker existed gets the "from
  inside Claude Code" line.

**One server per installation.** The lock is the `kv` entry `window_server`
(`<pid>:<process start>:<boot id>:<checkout>`), taken in one store transaction when the server it
names is not alive by design 5.5's rule; so a second server of the same installation — another
port, `serve --foreground`, another checkout — does not start (`a window server already runs (pid
<n>, from <checkout>)` on stderr; exit 0 when the running one is of the same checkout, 11
otherwise), and only one server ever talks to the keepers of one runtime directory, which belongs
to one store (4.2). Holding the lock, it takes its runtime directory (the record first, 4.2) and records it, binds the port, removes
a `server.sock` that refuses connections (left by a dead server) — one that a process answers on
fails the start before anything is recorded — writes `server.json` and `server.pid`, listens on
`server.sock`, and removes the lock when it stops. A port held by anything else makes
it release the lock and exit 10; a start that fails after `server.json` was written removes it and
`server.pid` before it gives the lock back.

**A server that is starting can be found** from the moment it can answer (ruled by the plan owner,
follow-up "server-findable"). It writes `server.json` before `server.sock` answers — everything the
file holds is known once the port is bound — so a server that answers is always findable by its
`server.json`; the rest of its start (the python3 check, the keepers found, the interop link, the
first tick) follows, and pages are answered 503 until it is done (8.2.1). Before `server.json` is
written only the lock names it, so every command — `skydeck window` with any option, `doctor`,
`uninstall` — that finds no live process in `server.json` reads the lock: a holder alive by design
5.5's rule is a server that is starting, and is waited for within the command's ping wait (5.1);
one that cannot be judged is never taken for "no server" (the command stops with its error); a
holder that is dead, of another boot, or a value skydeck does not write is no server. No command
says that no server runs while a live server of this installation holds the lock.

The port (configuration `window.port`, default 47613) is fixed because what a page keeps is kept
per origin, and the origin includes the port: the notification permission (13) and the
IndexedDB where the page keeps its key (8.2.2). A changing port would ask for notification
permission again and lose every window's key. (Edge's taskbar identity of an app window is made of
the address's host and path and the profile folder, without the port; section 21.)

**Its log.** The server writes `server.log` itself, one line per event. An error caused by a
peer's data — a frame, a message, a request body that does not parse or does not fit — is logged
by its kind and where it came from (`page <window id>: malformed message`), never by its message,
because a message can quote the data: Node.js's `JSON.parse` error quotes its input, which could be
a proof, a typed prompt or a pasted text. An uncaught error is logged by its name and its stack
frames without the message, and ends the server (exit 1). A message can span several lines and
hold a line that looks like a frame (a pasted stack trace), so the stack's header —
`<name>: <message>` with as many lines as the message has, Node.js's `<name> [<code>]: <message>`,
or the name alone for an empty message — is removed exactly and only the lines after it that are
frames (`    at …`) are kept; a stack that does not begin with that header gives no frames at all
(ruled, plan task 23). The headless terminals of the
screen sides (7.2) log nothing: xterm.js's own log is turned off, because its messages quote the
program's output (a parsing error names the character and the parameters; section 21). What
reaches the log through stdout and stderr is only what Node.js itself writes there (its warnings).

`skydeck serve [--foreground]` is a command of its own, listed in `skydeck --help` as "the window's
server (started by skydeck window)". `--foreground` runs it in the terminal, logging to stderr, for
debugging; it takes the same lock.

### 5.3 Starting Edge

The program is configuration `window.edge`, default
`/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`. It is run directly (never
through a shell), detached, with stdio ignored and working directory `/mnt/c` (a Windows
directory, so no "UNC path" warning), and the arguments:

```
--app=http://127.0.0.1:<port>/#t=<launch token>
--user-data-dir=<profile folder>
--no-first-run
--no-default-browser-check
```

`msedge.exe` hands off to an Edge that already runs on the same profile folder and exits at once
(section 21), so its exit says nothing about the window; whether a page connected is what
`skydeck window` waits for. It always passes the same port and profile folder.

When the program does not exist, `skydeck window` says `Edge was not found at <path>; set
window.edge in <config path>, or open the window in any browser with skydeck window --print-url`
and exits 1. The server keeps running. A profile folder that would change how Edge splits its
command line (2: a `"`, a control character, a backslash at the end — `C:\Users\Me Name\x\`) is
not passed: `the Edge profile folder <folder> cannot be passed to Edge (a '"', a control
character or a backslash at the end); set window.profileDir in <config path>`, exit 1, where
`<folder>` is shown as the JSON string it is in `config.json`, which is what the user edits
(backslashes doubled; `"`, DEL and every control character, C1 included, escaped, so none
reaches the terminal: `"C:\\Users\\Me Name\\x\\"`). One that
cannot be derived (5.4) gives the derivation's error followed by ` in <config path>`; another
failure to start Edge, `Edge could not be started from <path> (<reason>); open the window in any
browser with skydeck window --print-url`.

### 5.4 The profile folder

Edge gets a profile folder of its own, so that the user's extensions do not run on the page (15.1)
and the window has its own taskbar identity. It is a Windows folder: one under WSL's file system
would be slow and would vanish with WSL, while the window must outlive WSL to say what happened
(6.3).

Configuration `window.profileDir` (an absolute Windows path such as
`C:\Users\me\AppData\Local\skydeck\edge-profile`) names it. When it is `null` (the default),
skydeck derives it without starting a Windows program: of the folders
`/mnt/c/Users/<name>/AppData/Local/Microsoft/Edge` that exist and can be read, exactly one must be
found, and the profile folder is `C:\Users\<name>\AppData\Local\skydeck\edge-profile` (a path
under `/mnt/<letter>/` maps to `<LETTER>:\`). None or several is an error that names
`window.profileDir`. skydeck never creates, writes or removes this folder: Edge creates it.
`uninstall` names it (16.2).

### 5.5 Stopping the server

On `POST /shutdown` (8.3), SIGTERM or SIGINT the server, in this order: stops its tick; closes
`server.sock` (no command reaches a server that is stopping; the file goes with it); sends every
page `bye` with the reason and then closes the port — after `bye` an upgrade with the right `Host`
is answered 503 (8.2.1); parks a snapshot in every keeper (7.3) and closes its keeper connections
(the keepers and their programs keep running); settles the terminals that ended since the last tick
(7.8); removes `server.json` and `server.pid`; releases the `window_server` lock (5.2); and exits 0.
A server whose start failed after it wrote `server.json` removes it and `server.pid` too before it
releases the lock (ruled by the plan owner, follow-up "server-findable").
The pages go before the park so that no page can type between the park and the close (ruled, plan
task 23). A stop asked for before the server can stop is made as soon as it can, and one asked during
its first tick starts the orderly stop at once; a second one during a stop is the same stop. It does not stop the keep-alive, which ends by itself
(6.1). The three are the same stop, so a command that stops a server (5.1 `--restart`) sends
SIGTERM instead of the request to one that does not answer `GET /ping`. A server that crashes
leaves `server.json` and its lock behind: whoever reads them checks the pid, process start and
boot id they name by design 5.5's rule before believing them. A server that is still starting is
stopped like one that runs (5.1 `--restart`): the request or SIGTERM it gets during its start is
made as soon as its start is done; one that has not written `server.json` yet is found, and
signalled, by the identity its lock names.

## 6. WSL lifetime

A WSL distribution stops `instanceIdleTimeout` (default 15 s) after its last Windows client
exits — `wsl.exe` sessions and programs that use the WSL API. Linux background processes do not
count, systemd included (section 21). When it stops, every process in it ends: the server, every
keeper, every `claude`. The window, an Edge process, stays.

### 6.1 The keep-alive

With configuration `window.keepAlive` `"wsl"` (the default), the server keeps one Windows client
of the distribution alive while the window has anything to keep:

- It starts `/mnt/c/Windows/System32/wsl.exe -d <$WSL_DISTRO_NAME> -u <user> --exec /bin/sh
  <checkout>/bin/skydeck-keepalive <runtimeDir>` through interop, detached, with stdio ignored,
  in `/mnt/c` as Edge (5.3) (`-u`: the distribution's default user need not be the user skydeck
  runs as). The keep-alive is `starting` until the script's line appears, with no time limit, so
  that no second `wsl.exe` is ever started beside a slow one; it is `starting` too before the
  server's first check. The script first
  writes its own line to `keepalive.pid` (pid, process start, boot id, 4.2) and its `$WSL_INTEROP`
  to `keepalive.interop` (6.4), each through a temporary name and a rename.
- The script loops: every 10 seconds it checks whether `server.pid` or any `terms/*.pid` names a
  process that is alive by design 5.5's rule — the boot id from `/proc/sys/kernel/random/boot_id`,
  the process start as field 22 of `/proc/<pid>/stat` after its last `)`, both read with `sh`
  builtins. A line it cannot judge (the boot id cannot be read; the stat cannot be read or holds
  no process start) counts as alive (4.2); it exits only when every line is known dead or gone,
  and `wsl.exe` with it. So it outlives a server restart (a new
  server finds `keepalive.pid` alive by the same rule and starts no second one, unless its
  Windows side is gone, below), and it holds WSL
  while terminals run even after `skydeck window --stop`. A stale file from an earlier boot or of a
  reused pid counts as dead.
- When the keep-alive ends while the server runs, the server starts it again after 5 s, 30 s, then
  every 5 minutes, and tells every page (`notice keepalive-lost`). A keep-alive that ran for 5
  minutes starts the schedule over at 5 s, so that one that dies right after each start is not
  restarted every 5 seconds for ever. It has ended when its `keepalive.pid` line is dead, or when
  its `wsl.exe` is gone while its script lives on — the script inside WSL can outlive a `wsl.exe`
  ended on the Windows side, and then nothing holds WSL. A `wsl.exe` this server started is gone
  when it has ended. A keep-alive this server did not start (one an earlier server started) is
  also judged by its `keepalive.interop`: when that file names an absolute path and a unix
  connection to it is refused or the path is not there (the socket of that `wsl.exe` session),
  its `wsl.exe` is gone; anything else — no file, one that cannot be read, another error, no
  answer within 2 seconds — is no judgement, and it counts as running. A socket that accepted is
  asked again after 3 seconds (each connection sends nothing; one a second would be 86,400 a day),
  one that gave any other answer at the next tick. The 3 seconds come from WSL's 15 (6): 3 s until
  the socket is asked again, up to 1 s to the tick that asks, the first 5 s retry and up to 1 s to
  the tick that starts give a new `wsl.exe` just under 10 s after the old one ended, with room left
  for its own start; a longer wait lets WSL stop first. Such a script is an orphan: its line no
  longer counts as a running keep-alive (the next one writes its own), and the server sends it one
  SIGTERM (it exits at once and removes its `keepalive.pid`) — skydeck ending its own helper (2,
  principle 6) — only when all of these hold: its line is alive by design 5.5's rule (its identity
  known, never on an unknown line); its command line (`/proc/<pid>/cmdline`) has an argument whose
  last path component is `skydeck-keepalive` and an argument that is this runtime directory, so
  the signal can never reach a keeper, `claude` or anything else, whatever `keepalive.pid` says;
  and the server knows its `wsl.exe` is gone — it saw the line while that `wsl.exe` ran, or the
  socket says refused. A line first seen at the tick that sees a started `wsl.exe` end is only
  inferred to be that `wsl.exe`'s script (another server's keep-alive can be the one seen): it no
  longer counts, but it is signalled only when its socket says refused. Then the schedule starts a
  new keep-alive. The limits that remain: a keep-alive this server did not start whose
  `keepalive.interop` gives no judgement counts as running, even when its `wsl.exe` is gone; an
  orphan whose line is unknown, or whose command line does not match, gets no SIGTERM (its line
  no longer counts, and a new keep-alive is started beside it). That the socket of a `wsl.exe`
  session goes when that `wsl.exe` ends on the Windows side, and that the Linux side of a
  `wsl.exe` ends only with it: the maintainer's check W14 is the check for both.

That a `wsl.exe` started from inside WSL counts as a Windows client is what the keep-alive rests
on; the maintainer's check W14 is the check for it (section 21). The design does not depend on it:

- the documented alternative is the user's own setting: `instanceIdleTimeout=-1` under `[general]`
  in `%USERPROFILE%\.wslconfig` (or "keep WSL running" in the WSL Settings app, which writes it).
  It takes effect at the next WSL restart by itself; `wsl --shutdown` restarts WSL at once but
  ends EVERY session and terminal in WSL, so it is run only when nothing is running that the user
  wants to keep — no skydeck output names `wsl --shutdown` without saying so (ruled by the plan
  owner, task 24). `[wsl2] vmIdleTimeout=-1` is not needed for this: the VM idles only after its
  last distribution has stopped. skydeck never writes that file (2);
- `doctor` reports which protection is in effect (16.3);
- the page notices when WSL has stopped anyway (6.3), and restore brings the sessions back (12.7).

`"off"` starts no keep-alive.

### 6.2 What the server watches

The server checks the keep-alive's pid every tick (10.1). `GET /status` (8.3) carries
`keepAlive: { mode, state: running|starting|failed|off, since, error }`, and so does the page's
`welcome` (8.2.2), so a window can show "WSL is not kept running" in its title bar.

### 6.3 The page notices that the server is gone

The page sends `ping` over the WebSocket every second (8.2.3). With no `pong` for 3 seconds, or a
closed WebSocket, it shows a bar across the window. The 3 seconds count only from a ping the page
really sent — no `pong` with that ping's `n` within 3 seconds — and are judged only at a check of
the page's that comes on time: one that comes late, because the page's timers were held (a hidden,
minimised or covered window, which Chromium wakes once a minute after 5 minutes; a frozen page; a
debugger), judges nothing, sends a ping, and the 3 seconds count from that ping. A closed socket
shows the bar at once (ruled, plan task 26's review 2):

> skydeck's server is not answering (since 14:02:11). Sessions in the window keep running unless
> WSL has stopped. To get back, open a WSL terminal and run: `skydeck window`

While the page was told that an update from the window runs (`update` with `applying`, 16.5
"Update now"), the bar reads instead (follow-up F38):

> skydeck is being updated (since 14:02:11): the server restarts by itself and this window comes
> back; sessions keep running. If it is not back within two minutes, the update's log says why:
> `<stateDir>/update.log` — read it first; then, in a WSL terminal: `skydeck window`

The log comes first and the command second: after a merge that was cut off the command starts
nothing on purpose and its line says to set the checkout right first, so a bar that named `skydeck
window` first would start a server on those files. No timer of the page decides anything (the two
minutes are words). The dialog's running form and the page's lock are lifted at that moment, at a
fatal end and at every welcome: a page without a server is never inert.

The page tries to open the WebSocket again every second for 10 seconds, then every 5 seconds. A page
cannot tell a dead server from a stopped WSL while neither answers (both refuse the connection). An
answer counts only once the server has proven itself (8.2.2); then the page compares:

- **same boot id, same server id**: the connection had dropped (sleep, 6.5); it reconnects and
  re-attaches.
- **same boot id, new server id**: "skydeck's server restarted; your sessions kept running". It
  reconnects, re-attaches (every terminal gets a fresh snapshot), and reloads itself first when the
  server's asset version differs from its own (8.2.2).
- **new boot id**: "WSL has restarted since <time>: the sessions that were running have ended."
  The `welcome` carries no boot time, so `<time>` is the moment the page lost the old server, the
  time of the bar above; "restarted at" would state a time nobody knows (ruled, plan task 26). The
  terminal pane shows each ended terminal's last screen no longer (the server that held it is
  gone), the list shows the sessions `not-running` with their marks, and the restore banner offers
  them (12.7; before stage C: "run skydeck restore", or resume them one by one).

The page itself never starts WSL or a program; it says what to type. It stops trying altogether,
in either mode, once something answered that could not prove itself (8.2.2 step 5): trying again
every second would hand that program a `hello` each time; the warning stays until the page is
reloaded or closed (ruled, plan task 26). A 503 at the upgrade (the server starts or stops, 8.2.1),
a close 1013 at the `hello` (its database is busy, 8.2.2) and a close right after the challenge (a
waiting connection dropped for a newcomer, 8.2.1) are lost connections like any other: the page
tries again and never says that something else answers on the port. The two sentences of a
reconnect above ("restarted", "WSL has restarted since") stay in their notice until the user
dismisses it (ruled, plan task 26).

### 6.4 A stable interop socket for sessions

Claude Code on WSL pastes an image on Ctrl+V and Alt+V by reading the Windows clipboard through a
Windows program (section 21), which needs a working `WSL_INTEROP`. A process inherits the
`WSL_INTEROP` of the terminal it was started from, and that socket dies with that terminal's
`wsl.exe`. A keeper outlives the terminal that started the server, so its program would lose
interop.

Every terminal's program therefore gets `WSL_INTEROP=<runtimeDir>/interop`, a symbolic link the
server points, when it starts a terminal and every 30 seconds, at the first of these that accepts
a connection: `/run/WSL/1_interop`; the keep-alive's own `$WSL_INTEROP` (from `keepalive.interop`;
it lives as long as the keep-alive); the server's own `$WSL_INTEROP`. The link points at the socket
the candidate leads to, symbolic links resolved, so that it never points at another link or at
itself (the server's own `$WSL_INTEROP` is the link when the server was started from a terminal of
the window); when none accepts, the link is removed. The server uses the same link for the Windows
programs it starts. That the link works for the interop client, and survives the closing of the
first terminal, is **UNVERIFIED** (check W7). Without `WSL_INTEROP` (interop disabled) nothing is
linked and the window's Windows-side features (Edge, links, keep-alive, image paste) do not work;
`doctor` says so.

### 6.5 Sleep

When the PC sleeps, WSL is suspended with it and its clock jumps on wake. Keepers and programs are
unaffected. The page's timers stop while asleep; on wake its WebSocket either still works or is
closed, and 6.3 handles both. The server's timers use intervals, not deadlines, so a jump costs
one late tick. A resume lock taken just before sleep may be stale on wake (design 7.6 counts age by
the wall clock): the guard still refuses while the session's holder lives. WSL can hang after
hibernation (WSL issue #8696, section 21): then nothing in WSL answers and 6.3's bar stays.

## 7. Terminals

A terminal of the window is one of two kinds. A **session's terminal** runs `claude` for a session
(7.1–7.9). From issue #199 a **session's shell** runs the account's login shell under a session's
terminal, in its folder (7.10): it is held by a keeper of its own, with the same frames, screen
side, parking, reconnecting and rediscovery, but it is never a row, a slot or a session's
terminal, and it ends with its session's program. Where this section says "terminal" alone it
means a session's terminal; 7.10 says what holds for a shell.

### 7.1 The keeper

`bin/skydeck-keeper` is one python3 file, standard library only (`pty`, `os`, `sys`, `select`,
`socket`, `struct`, `json`, `fcntl`, `termios`, `signal`, `ctypes`, `resource`, `collections`,
`time`; `sys` for the exception hook that keeps an error's message out of `keepers.log`, `ctypes`
for `prctl`, `resource` for the program's core limit, `collections` for the tail), about 870 lines
(version 4, issue #199, added the shell's meta, the spec's `file` and the pid line's sixth field;
before it about 810)
(about 700 without comments and blank lines; the first estimate counted the prototype's loop, and
the rules below — claim, start deadline, pid line, queues and caps, linger — and the checks of every
input it reads add the rest),
for python3 3.9 or newer (the newest thing it uses, `os.waitstatus_to_exitcode`, came with 3.9;
tested on 3.12 only, section 21). The server starts it as `python3 -I
<runtimeDir>/keeper-<build>.py` — the code it read at its own start (16.5), and isolated mode, so
that `PYTHONPATH`, the user's site packages and the script's own folder cannot put other modules
before the standard library — detached in a new session, working directory `/`, stdout
`/dev/null`, stderr appended to `<stateDir>/keepers.log` (the keeper writes only its own errors
there, one line each, never output or input; 2), and writes its **spec** to its stdin as one JSON
object, then closes stdin:

```json
{ "protocol": 1, "id": "<terminal id>", "socket": "<runtimeDir>/terms/<id>.sock",
  "cols": 120, "rows": 40, "cwd": "<directory>", "argv": ["claude", "--resume", "<id>"],
  "env": { "...": "the complete environment of the program (7.4)" },
  "startBy": "<ns>", "lock": "<the resume lock's value, or null for new>",
  "coreSoft": "<the soft core limit to give the program, from SKYDECK_CORE_SOFT, or null>",
  "meta": { "sessionId": "<uuid>", "kind": "resume|new", "slot": 3, "openedNs": "<ns>",
            "build": "<server build>" } }
```

Keeper version 4 (issue #199, 7.10) knows a second form of the spec, a **session's shell's**: its
`meta` is `{ "kind": "shell", "of": "<the session terminal's id>", "openedNs", "build", "dir" }`
(no `sessionId`, `slot` or `label`), its `lock` is null, its `startBy` is the clock plus 55 s as a
new session's, and it alone carries **`file`**, the absolute path of the program to run with
`argv`: the keeper `exec`s `file` with `argv` as given, so that `argv[0]` can be `-<name>`, the way
a login shell is told that it is one. A shell's spec without `file` (or with one that is no
absolute path, or holds a NUL), a session's spec with `file`, a shell's spec with a lock, and a
shell's meta with a key outside its form (exactly its five keys) are each a bad spec. A session terminal's `meta` may carry **`shell`**, the id of a shell (12
lowercase hex): written only into the meta of the terminal a restart opens while the terminal it
replaces has a shell (11.2, 7.10). The hello echoes the fields of the meta's form. A shell's
keeper writes its `.pid` line with the sixth field `shell` (4.2). Nothing else of the keeper
changes: no frame, no timer, no signal.

`openedNs` is the terminal's **opening stamp**: when the server opened it, the server's clock — but
never a stamp that is not later than every opening stamp the server knows, those it gave and those
of the terminals it found again (7.3, from their `hello`). The clock gives one value to several
opens: it counts whole milliseconds, so two opens within one millisecond read the same value, and
it never goes back, so while the wall clock is behind its last value it gives that value again.
Then the next stamp is the highest known one plus 1 ns. So no two terminals of one server share an
opening stamp, and the stamps rise in the order the terminals were opened, also across a restart
of the server (issue #213); every order "by opening time" (7.6, 12.1) is the opening order. A kept
terminal whose stamp is ahead of the new server's clock pulls the stamps of the terminals opened
after it ahead too, by 1 ns each, until the clock passes it. A keeper whose hello comes late (7.3)
is known from its hello on. A session's shell takes its stamp by the same rule (7.10), and a found
shell's is known from its hello, as a terminal's.

`startBy` is the **start deadline**, no later than the resume lock holds: for a resume, the time
the lock was taken plus `LOCK_TTL_NS` minus `LOCK_START_TOLERANCE_NS` (55 s, design 7.6); for a
new session, the clock when `prepareNew` ran plus the same 55 s (it stores no row when there is
neither a label nor a group). Past it, the
guard's decision that allowed this launch is no longer protected by the lock: another skydeck may
have resumed the session since, and starting it then could run one session twice (principle 7).

The keeper:

1. makes itself non-dumpable (2) before it reads the spec — when `prctl` fails it writes
   `keeper -: dumpable` and goes on, dumpable, under the 1-byte soft core limit it inherits from
   `serve` (ruled, plan task 9) — creates its socket (mode 600; the directory is 700) and writes
   its `<id>.pid` line (4.2) with `started` 0. It does **not** start the program. A connection alone never starts it either: only the start message `G` of a
   screen side does (8.1), and only while the clock (`time.time_ns()`) is before `startBy`. Then it
   forks the program with `pty.fork()` at the current size, sends `T` with the program's pid and
   process start (8.1), and rewrites its `<id>.pid` line with
   `started` 1; the child changes to `cwd`, replaces its environment with `env` (in which `PWD` is
   `cwd`, 7.4), sets the soft core limit to `coreSoft` when that is not null (2), and `exec`s
   `argv`. The server that spawned the keeper sends `G`
   right after the first `hello` (one that finds it later checks first, 7.3); the start waits for a
   screen side because a TUI's first output is terminal queries that only a connected screen side
   can answer. When `chdir` or `exec` fails, the child writes one line naming the reason to the pty and
   exits 127.
2. never starts after `startBy`: a `G` that comes later, or a deadline that passes with no `G`,
   ends the terminal as **not started**: the keeper sends (now, or to the next screen side that
   claims it) `X` with `notStarted` and the reason, starts nothing, and ends as 7.8 says. A `N` from
   the server (it refused the start, 7.3) does the same. `hello` always says whether the program
   was started.
3. is connected to only by the server — nothing else ever connects to a keeper: `doctor` and
   `uninstall` read the `.pid` lines and `/proc`, or ask the server (16.2, 16.3). A connection is
   passive until its first frame, which must be `C` (**claim**, 8.1): it makes the connection the
   screen side, replacing an earlier one (a restarted server must not wait for a half-dead
   connection to time out). It accepts only a peer with its own user id (`SO_PEERCRED`).
4. reads the pty and keeps every chunk as a record in the tail; never interprets it, but for one
   rule: a record never ends inside a UTF-8 character. The first bytes (at most three) of a
   character the program has not finished writing wait for the next read and go in front of it;
   a resize record that comes meanwhile waits too, so it never stands between the two halves.
   Bytes that cannot begin a valid character are never held, and held bytes are sent as they are
   when the next read shows they do not go on as one, or when the program has ended: nothing is
   dropped or reordered. A snapshot is text, so a record boundary inside a character could not be
   reproduced by one (ruled, plan task 9).
5. applies input and resizes from the screen side (8.1). The pty's master is non-blocking: input
   goes into a queue that is written whenever the pty can take it, while the keeper goes on reading
   the program's output, so a large paste into a busy program never stops the keeper. The queue
   holds at most 4 MiB: an input frame that does not fit waits, unread, in the connection, and
   while it waits the keeper stops reading from the server's connection (a frame larger than the
   whole queue could never fit and closes the connection; the server sends at most 64 KiB), and
   the server, which then cannot write to the keeper, refuses further input for that terminal with
   `notice input-full` ("the program is not reading its input") rather than queue without end.
   Parks and resizes travel on the same connection and wait as well; the server makes no park
   while it cannot write to the keeper, so the tail may reach its cap and set gap (step 6, 7.3).
6. keeps at most 8 MiB of tail, counting 64 bytes for each record besides its own, so that many tiny
   records cannot outgrow it. When the tail would grow beyond that (no server parked for a long
   time while the program wrote a lot), it drops the oldest records and sets **gap**: the snapshot
   it holds no longer leads to the current screen (7.3).
7. sends to the server without blocking: when more than 8 MiB is queued for a connection, it closes
   that connection (the server reconnects and gets snapshot and tail) and keeps reading the pty.
   The program is never paused because a reader is slow.
8. ends as 7.8 says.

Memory: about 12 MB plus the snapshot and the tail (verified with the prototype, section 21).

### 7.2 The screen side

For each terminal the server keeps one `@xterm/headless` 6.0.0 terminal with
`@xterm/addon-serialize` 0.14.0 and `@xterm/addon-unicode-graphemes` 0.4.0 (the same width addon
as the page, 9.4), with 5,000 lines of scrollback. Every record from the keeper is applied to it in
stream order — output written, resizes applied — through one chain per terminal, and only after a
record has been applied is it forwarded to the pages (8.2.4), so a snapshot taken at any point in
the chain plus the records after it is exactly the stream.

It is the **only responder to terminal queries**: what the headless terminal answers (DA1, DA2,
DECRQM, CPR, DSR, DECRQSS) is sent to the keeper as input; the page never answers (9.3). It answers
OSC 10 and OSC 11 (foreground and background colour) itself, from the colours of the theme the last
focused page reports (the headless terminal has no colours); a reported colour is used only when it
is exactly `#rrggbb`, else — and until a page has sent its theme — xterm.js's default colour is
(foreground `#ffffff`, background `#000000`). A page reports its colours in `start` (8.2.2) and,
from follow-up F13, again in `theme` (8.2.3) whenever they change while it is open: a pick of Mode
or Colour theme in the settings screen's Appearance (12.1, 12.13), the same choice made in another
window of the profile, or the system's scheme while the page follows it. The server keeps each
page's latest for that page's next `focus`, and answers from it at once while that page is the one
that had focus last, also when its window has lost the focus since (the system's scheme is changed
in Windows' settings, outside the window). So a program that asks after a change is told the colours
its terminal has then; before F13 the answer stayed the `start`'s until the page was loaded again,
also after a change of the system's scheme. It does not answer XTVERSION in the first version (9.3).
It never answers while it replays (7.3). The answers to a record's queries go to the keeper once
that record has been applied.

**The theme file** (issue #205). A status line or a script runs without a terminal, so it cannot
ask for the background; the server writes the word for the colours it answers OSC 11 from into
`<stateDir>/theme` (4.2), for any program to read: `light\n` or `dark\n`, nothing else. The word
is taken only from a background that is exactly `#rrggbb` (the condition above): dark when its
perceived brightness `(299 R + 587 G + 114 B) / 1000` is below 128, else light. With each report
of such colours — a page's first after the start, a pick of Mode or Colour theme, the system's
scheme while the page follows it, the focus moving to a page with other colours — the server looks
at the file and writes it when it does not hold exactly that word and a newline: never for the
word it holds, so a start with the same word writes nothing, and nothing is read or written before
a page reports. It remembers nothing between reports, so a hand edit or a removal is put right by
the next report, and two servers that share the state folder (two stores) each write the word of
their own window that had focus last: the latest report wins. No timer, no polling. Only a
regular file is read (`lstat` first): anything else at the path has no word, so a symbolic link
or a named pipe there (whose read would never return) is replaced by the regular file, never
followed, and a folder makes the write fail. The write is whole: a temporary file beside it, mode
600, then a rename over it, so a reader never sees it empty or half written. Until a page has reported usable colours, after the
last window closes and after the server stops the file stays as it is: it holds the last known
word. A write that fails (a read-only folder, a full disk) disturbs nothing: no page is told, no
terminal touched; one line goes to `server.log` for a run of failures (`theme: <path> was not
written (<kind>)`), and the next report tries again (principle 3). The guide promises
the file's place and its two words, nothing else. The page and the protocol are unchanged: the
word comes from what the page already reports.

The serialise addon does not restore everything (section 21). The server adds what it misses at
the end of every snapshot, from state it tracks with parser hooks that follow xterm.js 6.0.0's own
handling of DECSET and DECRST, DECSCUSR, RIS and DECSTR: cursor visibility (mode 25), the mouse
encoding (SGR, mode 1006; SGR pixels, mode 1016), the cursor style (DECSCUSR) and the cursor's
blinking (mode 12, which xterm.js keeps as an option apart from DECSCUSR); and, read through
xterm.js's API, synchronized output (mode 2026) and new-line mode (mode 20); then the cursor
position. The addon puts the cursor one column too far left when the last row is full, so the
position is set with CUP — except when the cursor stands past the last column (a character was
just printed there and the next one wraps), which CUP cannot reach: then the last character of
that row is printed again with its own attributes, which leaves the cursor past it. Last comes the
pen (the attributes the next character gets), read from the headless terminal's own state — the
same internal the serialise addon reads for its pen, so a test pins it to the vendored version.
The addon turned bold off and dim off both with SGR 22, which turns off both, so a rebuilt cell
lost its bold after a dim one; its vendored bundle is patched (16.6). Two more of its defects are
corrected on its output, exactly, since no cell holds ESC: it serialises the alternate screen as
if the pen were the default, so SGR 0 goes before the alternate screen; and above a blank row
followed by a wrapped one it writes cursor moves of 0 columns, which move one and left a stray
`-`, so those moves are dropped.
A link (OSC 8) is not carried across a snapshot, whether it was closed or is still open: what was
written before the snapshot is not clickable after it (plain URLs still are, 9.6), and the rest of
a link still open at the snapshot comes out as plain text. xterm.js reports a cell or pen that
carries a link as underlined, so the pen takes only a real underline (SGR 4): a link's underline
never goes on after the program closes the link.

Known limits: a snapshot does not restore the scroll region (DECSTBM), the saved cursor (DECSC,
and so where leaving the alternate screen puts the cursor), the character sets (`ESC ( 0`) or tab
stops set by the program (HTS, TBC); xterm.js's API does not show them, and Claude Code's normal screen is not known to use them
(check W26). Nor are these rebuilt exactly, by the serialise addon:

- an alternate-screen line marked wrapped comes back unwrapped (its cells are equal, and the
  alternate screen never reflows);
- with autowrap off (DECAWM), a wide character overwritten at the right margin leaves a cell pair
  that is serialised one column too wide (Claude Code keeps autowrap on);
- a colour set as `38;5;n` with n below 16 comes back in its 16-colour form (it renders the same);
- the underline's style and colour (SGR 4:3, 58) are not kept, by the addon nor by the pen the
  screen side adds: an underlined cell, and what the program prints next, come back with a plain
  underline in the text's colour;
- the cells of a link come back with a plain underline, not the link's dashed one;
- rows erased with a background colour below the last row that has content (`CSI 48;5;n m CSI J`)
  come back with the default background: the addon writes rows only up to the last one with
  content or the cursor's row, whichever is lower;
- an erased cell left in inverse video by overwriting half of a wide character comes back without
  it: the addon steps over it with a cursor move.

A record can end inside an escape sequence or inside a UTF-8 character, and a snapshot taken
there would cut it: the next record's continuation would reach a screen rebuilt from the snapshot
as text. The keeper never ends a record inside a UTF-8 character (7.1; stage A's plan, task 9),
and the screen side follows the stream far enough to keep the escape sequence it stands inside
and appends it to every snapshot, last, so that the next record completes it (the snapshot's
seam; closed by task 33 of stage A's plan). A record that ends inside a grapheme cluster (between
an emoji and its skin tone, inside a ZWJ sequence, before a combining mark or VS16) is a known
limit: after a rebuild the rest of the cluster gets a cell of its own, until the program redraws
that row. xterm.js joins a character to the cluster before it through a state its parser keeps
across writes, and every CSI resets that state, so a snapshot (which ends with CUP and SGR) always
leaves it at its start; the keeper cuts records only between UTF-8 characters.

### 7.3 Attaching, parking, rebuilding

- **Attach.** On connecting to a keeper the server claims it (`C`) and receives `hello`, the
  parked snapshot if there is one, the tail, and the exit if the program has ended (8.1). It builds the screen side from the
  snapshot and applies the tail, answering no query while doing so (those were answered when they
  were new), and is then live. Measured with the prototype: about 40 ms for a parked screen and a
  short tail; parsing runs at about 10 MB/s.
- **A keeper that has not started its program.** The server that spawned it sends `G` at once:
  it has just run the guard and taken the lock (11.2). A server that **finds** such a keeper —
  after a restart, in `<runtimeDir>/terms/` — has not: before `G` it runs the guard again on
  freshly refreshed rows (`prepareResumeById`'s refresh and `checkResumable`, design 7.6) and
  checks that the session's resume lock in the store is still of the take of the spec's `lock` —
  that value, or a renewal of it (restore renews its locks while it waits) — and not one another
  skydeck has taken over (design 7.6's mark of a take: same event id, same mark, and never two
  different values a take wrote); for a new session, that no live process holds the session id.
  When all holds and the deadline has not passed, it sends `G`; otherwise `N` with the reason, which
  the window shows on the terminal ("not started: <reason>"; for the lock, "its resume lock was
  taken over"). So a restored keeper whose hello comes late, or after a reconnect, is started. A
  renewal an older skydeck wrote carries no mark and is refused as taken over, the cautious side
  (stage C's plan, C19, task 80; it replaces stage A's exact comparison, ruled in its task 21).
- **Park.** (A screen's park, not a session's: a parked session, design 7.1, is a mark of the user's
  that this section never meets.) The server parks a snapshot when the tail has grown past 1 MiB,
  when 30 seconds have passed with output since the last park, and for every terminal when it stops
  (5.5). A park names the last record it covers; the keeper drops those from the tail. Serialising
  5,000 lines takes about 75 ms (measured: 10,000 lines in 145–166 ms), so parking is rare by
  design. The keeper's first size is in no frame (a hello carries the current size), so the server
  that spawns a keeper parks its empty screen at record 0 right after the first `hello`: every later
  claim gets that size in `S`, and a rebuild without any other park starts at the right width (stage
  A's plan, task 16).
- **Reading.** The server reads a keeper no faster than its screen side applies the records: while
  more than 4 MiB of records wait for the screen side it stops reading that keeper's socket, and
  reads again below 1 MiB. The keeper then does what 7.1 step 7 designs for a slow reader: it
  closes the connection at its send cap and goes on reading the pty; the server reconnects and
  takes the rest from the tail (gap and redraw if the tail overflowed meanwhile). The memory of a
  terminal stays bounded, and the program is never paused (stage A's plan, task 16, review 2).
  Reconnections to one keeper are at most one a second, except after a claim that fell behind (the
  server had stopped reading it, and did not end it itself for a frame it refuses): that one is
  claimed again at once. A claim whose tail stops coming (no frame for 10 s while the server reads) counts as a
  lost connection. A gap found after such a cycle is shown as "part of this terminal's output was
  skipped: it came faster than skydeck could show it". Known limit: input written in the short
  moment between the keeper closing a claim and the server noticing it is lost, and `full` is
  answered while the next claim is being made; in a flood faster than the screen side, a key press
  may have to be repeated.
- **A claim that rebuilds.** A hello whose tail does not follow the screen the server holds (a
  first claim, or records lost for that screen) drops that screen at once; a page that attaches
  before the snapshot or the first record has made the new one waits for it, and gets the empty
  screen and the exit if the keeper is lost first. A hello whose tail does follow it (a reconnect)
  goes on with that screen and skips the records it has.
- **Gap.** A keeper that reports gap (7.1, step 6) has lost records. The server rebuilds from what
  is left, shows "part of this terminal's output was lost while skydeck's server was not running"
  on the terminal, and makes the program redraw by changing the pty's width by one column and back,
  with a pause of at least 50 ms between the two (two quick SIGWINCH collapse into one, and a
  program that reads its size when it handles the signal sees no change; measured with the
  stand-in, plan task 3). When the connection breaks inside that pause, the way back is sent on the
  next connection once its claim has settled; a page's resize that reaches the keeper meanwhile
  replaces it. The scrollback above the redraw may be wrong.

A server restart therefore shows every screen exactly as it was (verified with the prototype for
every viewport cell, colour, attribute, 119 lines of scrollback, wrap flags and modes after two
resizes, and after SIGKILL of the screen side with unparked records, section 21), within the
known limits of 7.2.

### 7.4 The environment of a terminal's program

The server's environment (5.2), with:

- removed: the variables that say which terminal or multiplexer a process runs in
  (`TERM_PROGRAM`, `TERM_PROGRAM_VERSION`, `WT_SESSION`, `WT_PROFILE_ID`, every `WEZTERM_*`,
  `TMUX`, `TMUX_PANE`, `STY`, `VTE_VERSION`, `KITTY_WINDOW_ID`, `ITERM_SESSION_ID`, `KONSOLE_*`,
  every `VSCODE_*`), and those that describe the terminal the server was started from rather than
  the new one: `GPG_TTY` and `SSH_TTY` (a pinentry would draw on that tty), and
  `CLAUDE_CODE_SSE_PORT` and `ENABLE_IDE_INTEGRATION` (an editor's Claude Code extension; every
  session would reach that editor), and `GIT_ASKPASS` when `VSCODE_GIT_ASKPASS_MAIN` is set beside
  it (it is then the editor's askpass script, which runs the `VSCODE_*` names removed here and
  would answer git with empty credentials; a `GIT_ASKPASS` the user set stays). `WEZTERM_`,
  `KONSOLE_` and `VSCODE_` are the only prefix rules: those programs set a family of variables
  whose names change between versions (an editor's integrated terminal sets many `VSCODE_*`,
  pointing at that editor's sockets); every other name is exact. Also removed:
  `SKYDECK_HANDOFF`, `SKYDECK_LAUNCHER_CACHE` and the launcher's `NODE_COMPILE_CACHE` (5.2),
  `SKYDECK_CORE_SOFT` (2; its value goes into the keeper's spec instead), `SKYDECK_ENV_ORIGIN`
  and `SKYDECK_ENV_AT` (5.2: where and when the server's environment was taken). The other
  `SKYDECK_*` variables pass: `SKYDECK_HOME` and `SKYDECK_NODE` are the user's settings, and the
  hook needs them; `SKYDECK_WINDOW` is set, below, over whatever the server's environment held;
- removed, as a second line of defence behind 5.1's refusal to start a server inside a Claude Code
  session: the variables Claude Code sets for the programs it runs, so that no program in the
  window looks like another session's child or carries its messaging token. The list lives in
  `src/claude/terminal.ts` and is **to be confirmed** (check W23): known today
  `CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_CODE_SESSION_ID`, `CLAUDE_PID` (design 14, in a hook's
  environment) and `CLAUDECODE` (in the environment of a Claude Code session's command, seen on one
  machine on 2026-11-13); seen in the
  environment of a Claude Code session's command, origin not yet known, `CLAUDE_CODE_CHILD_SESSION`,
  `CLAUDE_CODE_EXECPATH`, `CLAUDE_CODE_MESSAGING_SOCKET`, `CLAUDE_CODE_MESSAGING_TOKEN`,
  `CLAUDE_CODE_SESSION_ATTENDED`, `CLAUDE_EFFORT`. Names only, never a prefix: `CLAUDE_CODE_USE_BEDROCK`
  or `CLAUDE_CONFIG_DIR` are the user's own and pass;
- set: `TERM=xterm-256color`, `COLORTERM=truecolor`, `PWD` = the program's directory,
  `FORCE_HYPERLINK=1` while `window.webAddresses` is `"links"` (16.4, the default) unless the
  server's environment has one (the user's choice, `0` too, wins), and
  `WSL_INTEROP=<runtimeDir>/interop` while that link points at a live socket (6.4; otherwise
  `WSL_INTEROP` is left as it is), and from issue #236 `SKYDECK_WINDOW` (below). The window's
  terminal follows OSC 8 links (9.6), but Claude Code
  cannot tell from the environment: in a terminal it does not know it prints a URL as plain text,
  in the colour of the text around it, and a Markdown link as `text (url)`. `FORCE_HYPERLINK` is
  the switch it reads: with it, a URL is drawn in blue as an OSC 8 link, and a Markdown link shows
  its text alone, its target in the link. A snapshot drops OSC 8 links (7.2), so after a reattach
  such a link's target is gone; a bare URL stays clickable as plain text (9.6).

  `window.webAddresses` `"text"` leaves `FORCE_HYPERLINK` as the server's environment has it, set
  or not: Claude Code prints as before. It is also the way out for the commands Claude Code runs,
  which inherit the variable: Node programs that write links through supports-hyperlinks or
  terminal-link follow it even into a pipe, so a link of theirs reaches the reader as an OSC 8
  sequence around its text, the address not in the visible text, where it was `text (<url>)`
  (checked 2026-11-25; `ls`, `git`, `gh`, `npm`, `rg`, `prettier` and `tsc` write no OSC 8 into a
  pipe with it). The value is read when the window terminal starts a program (11.2), so a change
  in the settings applies to the next session started; a running one keeps the environment it was
  started with.

  `SKYDECK_WINDOW` (issue #236) is `1` while `window.sessionHint` is `"on"` (16.4, the default),
  else `quiet`, read when the window terminal starts a program (a running one keeps the value it
  got), over whatever the server's environment held. Set and not empty, it says that the window
  started the program; at `1` the hook gives a session that starts there one constant line of
  context (design.md 5.1), at `quiet` it says nothing. A program a session runs inherits it, and so
  does a session started from the session's shell: its environment is the copy all the same. Its
  name and values are `WINDOW_MARKER`, `WINDOW_MARKER_SPEAKING` and `WINDOW_MARKER_QUIET` of
  `src/window/env.ts` (with `startedByWindow`); `bin/skydeck-hook` holds the same text.

`TERM_PROGRAM=vscode` is never set: Claude Code would take the terminal for an editor's (section
21). The program runs directly (`exec`), as in step 1; no shell is started around it.

**A session's shell** (issue #199, 7.10) gets what a terminal's program gets, by the same cleaning
(`shellEnvironment` and `programEnvironment` of `src/window/env.ts` share it), and nothing that is
set for Claude Code alone: for any server environment, the only names in a shell's environment
that the server's lacks are `TERM`, `COLORTERM`, `PWD` (the shell's folder), `WSL_INTEROP` and
`SKYDECK_WINDOW` (by `window.sessionHint` as it is when the shell opens, as for a program).
So a shell gets no `FORCE_HYPERLINK` from skydeck, whatever `window.webAddresses` says: the
commands typed there write links as they would in any terminal. `SHELL` and every other variable
are the server's.

### 7.5 A terminal and its session

A terminal is opened for a session (resume) or for a new session id (`new`), and the server keeps
both in memory: the **expected session**. Which session it shows is decided again at every tick:

- the terminal's program is the process the keeper reported in `T` or `hello` (8.1): pid and
  process start, on the current boot. A terminal whose keeper has not reported a start has no
  program yet. A terminal whose keeper sent `exit` has none any more (the keeper reaped it, 7.8).
  A **lost** keeper's program (7.8) stays its terminal's while it may still run — its stat line
  names that pid and start, or cannot be read (design 5.5: what cannot be read is not taken for
  gone) — and for less than 60 seconds after the loss (the exit's time, on the server's wall
  clock: a clock that stepped back keeps it longer, one that stepped forward, as after a sleep of
  the host, ends it early):
  the server knows the loss at once, while the program, given SIGHUP, runs its end for a moment,
  so its session is not "running in another terminal" (7.9) meanwhile and the lost terminal is not
  dropped for it (7.8; stage B's plan, task 57). The same one rule holds back the settling of the
  lost exit and refuses a start of the session through the window while it holds (7.8; stage C's
  plan, task 82). The pid alone never counts: it may be another process's by then. Known limits:
  a program that has not ended 60 seconds after the loss counts as running in another terminal, as
  7.9 shows it, and the lost terminal is dropped, so its later end is not marked in the window;
  one that has not reported its session start by then is not seen at all any more, so a start of
  its session is no longer refused, and closing the lost terminal or restarting the server ends
  that refusal too (7.8); a wrapper `claudeCommand` that ends at the SIGHUP before its `claude`
  child leaves that child outside every terminal, so the lost terminal is dropped while the child
  runs its end;
- a holder of a session (design 6.1) **belongs to** a terminal when the holder's pid is the
  terminal's program or a descendant of it (parent pids read from `/proc/<pid>/stat`, at most 8
  steps up, each judged alive by design 5.5's rule). The descendant rule covers a `claudeCommand`
  that is a wrapper. A step whose `/proc` file cannot be read (design 5.5's "unknown") decides
  nothing: that holder's session is neither given to a terminal by it nor listed as running in
  another terminal (7.9), and while any holder is unknown no terminal newly becomes "started, not
  reported"; the server keeps the previous tick's answer for that session and acts on nothing that
  rests on it (stage A's plan, task 21, ruled);
- a terminal shows the session one of its holders holds. After `/clear` or an in-session `/resume`
  that is the new session; the old one becomes `not-running` (with no mark, design 6.3), and the
  terminal moves to the new session's row with its slot; from follow-up F40 a page that showed
  that terminal keeps showing it, its selection going to the new session (12.9);
- a terminal whose program has no holder yet is **starting** (12.7 shows it on the expected
  session's row; a new session has no row yet, so the server shows the terminal as a row of its
  own, titled with the label or "new session in <directory>"). After `restoreStartTimeoutSeconds`
  without a holder it is shown as "started, not reported" and stays where it is.
  The row of a terminal opened for `new` has the new session's id (known from `prepareNew`), so
  that the page can select it, and is marked starting; the keeper's `meta` carries the label and
  the directory, so the row survives a server restart. When the session reports a start, the
  terminal moves to that session's ordinary row. A program that ends before its session reported a
  start leaves the row in place, no longer starting, with the ended terminal (7.8) until the
  terminal is closed.

A holder that descends from a session's shell's keeper (7.10) belongs to no terminal of the
window: the walk above starts at the programs of the listed terminals, and a shell is never one
of them. So a `claude` started by hand inside a shell runs outside the window's terminals (7.9),
and the shell never becomes a session's terminal.

### 7.6 Slots

A terminal gets the lowest slot 1–9 that no open terminal has, when it is opened, and keeps it
until it ends; the tenth and later terminals get none when they open, and wait for one (issue
#189, below). The slot it was opened with is part of the keeper's spec and `hello` (its meta),
which never changes (7.7).

Follow-up F43: a slot belongs only to a terminal whose program may run. It is free as soon as the
program is known to be over: when the keeper's `exit` is applied (ended, or not started), at a
`hello` that says the program exited (a server started while such a keeper still waits for its
acknowledgement, 7.8), and for a lost keeper (7.8) once its program may no longer run by 7.5's rule
— the program its keeper reported gone, or 60 seconds after the loss; the server looks once a
second, and until then the lost terminal keeps its slot: its row shows no number (under Open
without its terminal while its session still counts as running, else under Recent), but
Ctrl+Shift+N still reaches it (12.9). A keeper that only stops answering (`reconnecting`) keeps
its slot and comes back with it. The ended terminal stays listed, with its
last screen, without a slot, and never takes one again (not at a later `hello`, not after a
restart); the freed slot goes to a terminal that waits for one (issue #189, below), else the next
new or resumed terminal takes it by the lowest-free rule, and the other terminals keep theirs. A
row under Recent or Earlier never shows a number (12.1), so
Ctrl+Shift+N never goes to an ended terminal (12.9).

Follow-up F37: the user moves a session of Open up or down (12.9), and the slots of Open's
terminals are given out again so that the numbers read in ascending order top to bottom. Follow-up
F42: any row of Open moves, and the numbers follow Open's order among the window's terminals: the
slots Open's terminals of the window hold, sorted, go to the first of those terminals' rows in the
new drawn order, and every later one has none — the same set (a gap stays a gap), handed out among
Open's own terminals only (an ended terminal has none since F43), so a terminal without a
slot can gain one (the tenth moved above the ninth takes 9) and the one it passed loses its own. A
session that does not run in the window never has a slot, wherever it sits. A drop (12.9, dragging)
hands the numbers out by the same rule. The server computes the move
(`src/window/view/slot-moves.ts`) and gives the registry the new slots in one synchronous step, so
no terminal opens between the reading of the slots and their change. Without a move nothing is
renumbered: a slot freed by a terminal that ends stays free while no terminal waits for one (issue
#189, below), and a new or resumed terminal still takes the lowest free slot.

Issue #189 (2026-11-24): no slot stays free while a terminal of the window whose program may run has
none. The first terminal on a row of Open that has no slot, in Open's order as the server draws it
(done ones shown, every block open, 12.1), takes the lowest free slot, the next one the next, until
none is free or none waits; a terminal that has a slot keeps it, and no slot is taken from one. The
server gives them (`src/window/freed-numbers.ts`, the registry's `giveSlots`) at every change of the
registry — so at each moment a slot becomes free: an exit applied, a `hello` that says the program
exited, a lost terminal's program that may no longer run, the close of a lost terminal that still
held one — and after every refresh that worked, so that the gaps a start finds are filled at its
first refresh. It gives none while a session terminal's keeper of terms/ is still being found
(7.3): that keeper's slot is known only at its `hello`, so a slot that looks free may be its own;
once every such keeper has answered or was given up, the true gaps are filled. A session's shell's
keeper being found holds nothing back (issue #199, 7.10): its `.pid` line says what it is before
any hello (4.2), and a shell has no slot. The server's log says once `freed numbers: none given
while a keeper is still being found` while that holds a free slot back (a limit: a session
terminal's keeper that is never given up and never answers holds it back for as long as it is being
found). Never to a
terminal whose program ended, never started or was lost, whose exit came and waits to be applied, or
whose `hello` said it exited (F43). Free is `nextSlot`'s rule, so a slot held for another terminal
(moved to a keeper being found, or held otherwise) is never given, and none is taken away from a
terminal whose keeper only stopped answering. Follow-up F44 meets it: a terminal whose slot the
server withholds (its session is parked, its row under Parked) never waits, whatever its state, and
is given none; a slot a parking frees is handed out like any freed slot, once the parked sessions
have left Open's kept order (the server gives it right after it set the parked numbers, never in the
middle); an un-parked terminal takes the lowest free slot by F44's rule (which need not be its old
one), or waits while all nine are held. A give writes the withheld set as the registry holds it with the slots, so
that neither write undoes the other's part. A terminal on no row of Open waits until it has one: the
second terminal of the window that shows a session the first one has the row of (a `/resume` inside
it), and a running terminal whose row is under Recent (its session ended a moment before its
program). Where its row goes: while Open's order is kept (12.1), a row drawn in no block goes to its
slot's place, exactly as a new terminal with that slot is placed, and a row drawn in a group's block
of two or more rows keeps its place and only takes the slot, so the block's slots can read out of
order until the next move (12.2); every other row keeps its place, and at a hand-out the rows nobody
touched never change their order among themselves. Without a kept order nothing is stored and a
hand-out never starts one: Open is computed by slot as before, so the row goes to its slot's place
and a block follows its first row's slot, as for a new terminal (12.2). A given slot is kept in
`window_slots` as a moved one, with Open's new kept order when one is kept, in one store transaction
with the withheld set (F44), all or none, before it is applied; every window shows it, and it
survives a page reload and a server restart. A write that fails gives nothing, is logged once by
kind and is tried again at the next change or refresh; meanwhile the slot is free, and a new or
resumed terminal may take it. Nothing is said: the number and the row's place are the whole effect.
With more than nine terminals an ended session's slot is taken at once by a waiting terminal, so a
later resume of that session takes another free slot, or none.

A moved slot is kept in the store's kv key `window_slots` (10.2): a JSON object from terminal id to
slot, holding every live terminal whose slot is not its meta's; null (F42) is a slot a move took
away from a terminal whose meta has one, and only a move writes a null (a terminal that found all
nine held at its `hello` gets no entry, so it takes its meta's slot back at a later `hello` when
that one is free). The server reads it at start and applies it at every `hello` of that terminal (a
reconnect, a restart while the keeper runs), over the meta's slot, a null too. At a `hello` whose
slot — the moved one, else the meta's — another listed terminal holds, or that is kept for a keeper
still being found, the terminal takes the lowest free slot (none only while all nine are held),
logged, and that is kept as moved; so no two terminals ever share a slot, also when `window_slots`
is lost or stale (which one keeps a doubled meta slot then depends on the order of the hellos).
`nextSlot` leaves out the slots moved to keepers still being found (a slot, not a null), so that a
keeper slow to answer after a restart keeps its place; a terminal's own moved slot is no conflict
for it.

The map is written (whole, pruned to the terminals listed or being found) before a move is
applied — a store that cannot be written refuses the move, nothing changed —, when a moved
terminal's slot is freed at the end of its program (F43: its entry goes, so no later server
applies it, and its close has nothing left to write; no null is written for it, since the `hello`
of its keeper says its program exited), at the close of a moved terminal, at a `hello` that
changed an entry, and before a free slot is given to a terminal that waits (issue #189: with Open's
kept order, in one transaction, when one is kept). A write outside a move that fails is logged once by kind and tried again after
the next refresh; a close answers ok whatever the write does. Once the server is stopping nothing is
written to `window_slots` and no `hello` changes a slot. An entry of a keeper never found again
(another boot) goes at the next write.

A move writes the map and Open's new order (`window_open_order`, 12.1) in one store transaction,
both or neither. `setSlots` checks the change before it writes: every terminal listed, the values
before and after the same (none counted as a value), and no two terminals ending with one slot.

Follow-up F44: a terminal whose slot the server withholds holds none (its session is parked, 12.15;
the registry knows no session, and never uses the word for one). The registry keeps a set of such
terminals beside the moved slots, and one operation, `withholdSlots(ids)`, which names the whole
set each time: the listed terminals withheld are from then on exactly those named (an id not
listed, and a terminal whose program is over, are ignored). One that enters gives its slot up at
once — no slot, its moved entry gone —, so its number is the lowest free one: the first terminal
that waits takes it (issue #189, given after this operation, above), else the next terminal
(`nextSlot` is unchanged). One that leaves takes the lowest free slot — every listed terminal's slot
and the slots moved to keepers still being found count as held, less those of the terminals
entering in the same call —, none while all nine are held; several take theirs by opening time,
then id. Its moved entry is that slot when it is not its meta's, null when it gets none and its meta
has one (F42's meaning: a later `hello` keeps it without one), else none. Withholding only ever
takes a number away and its end only ever gives one: a terminal is still opened with the lowest free
slot in its keeper's meta, so a withheld state that is missing, late or lost (a write that failed, a
lost entry, a restart) leaves the terminal its number by the rules above. A lost stored set can
change another terminal's number, though: when a parked session's terminal and the one that took its
freed number meet at their `hello`s with the same meta slot, the later of the two takes the lowest
free slot (as for any doubled meta slot, logged), and that stays, also after the parked one gives
its own up at the first refresh. The operation is
synchronous and reads and changes the slots in one step, as a move does. It writes the moved slots
and the set (`window_slots_withheld`, 10.2) in one store transaction before it applies anything: a
write that throws changes nothing, is logged once by kind while it repeats, and the next call tries
again. At a `hello` a withheld terminal takes no slot, whatever its moved entry or its meta say, and
nothing is written, so a reconnect and a restart keep it without one. `setSlots` refuses a slot for
a withheld terminal (`changed`, as for an ended one): withheld means no slot. An entry goes, and the
set is written, at the end of the terminal's program, at its close, and when a terminal withheld
before its keeper's `hello` is forgotten because its keeper could not start; an id of a keeper still
being found stays, and one of a keeper never found again goes at the next write. Once the server is
stopping the operation changes and writes nothing (`stopping`). A terminal withheld before its
`hello` whose spawn ends because the server is stopping leaves the set but not the store (nothing
is written once stopping): its keeper may live, a later server finds it withheld, and that
server's first refresh gives it the lowest free slot (none while all nine are held) when its
session is no longer parked.

Who calls it, and when (F44). Whether a session is parked now is derived from the store and the
transcripts, and the mark can be written by another process (`skydeck park`), so no act owns the
numbers: the server makes the registry agree with the derived state every time its rows or its
terminals change, by one call that names the whole truth — every terminal whose session (the one
the mapping gave it, else the one it was opened for; twins too) has a parked row —
(`src/window/parked-slots.ts`). It runs after every refresh that worked (first, after the mapping
set each terminal's session), after every reload of the rows an act or a fetch asks for (10.1),
and in the step that spawns a terminal (11.2). It does nothing until the first refresh that worked
has run (the keepers are found by then: before it a stored set would be pruned against an empty
registry), nothing once the stop began, and never throws. So an act (`park`, `unpark`, `done` of a
parked session, the toast's Undo) writes the mark and the numbers in one synchronous section of
the server's one thread, before its lists go out, and no terminal opens between them; a prompt
that ends a parking, or a parking written by the command, reaches the numbers at the next refresh
that reads it (about 2 s). The mark and the numbers are two writes, on purpose (the mark is also
written by processes that have no registry): in the gap of a numbers' write that failed the row is
under Parked and its terminal still holds its number, which the list shows nowhere (12.1), so the
next terminal takes a higher one, and the next refresh tries again; un-parked with the write
failing, the row is under Open without a number until then, and a move that would give that
terminal a number is refused (`the list changed meanwhile; try again`). A terminal opened for a
parked session (a resume from its row, `skydeck resume --window`) is born as any terminal, with the
lowest free slot in its keeper's meta, and gives it up in the same synchronous step as the spawn:
the registry lists it before its first await, and the call follows at once; no page is sent the
number, and when the withholding cannot be written, or the session is un-parked first, the
terminal simply keeps it. A terminal that takes a slot back in such a call (it leaves the withheld
ones) has its session dropped from Open's kept order in the same step, as a parked session's is:
a refresh while its write failed may have kept its row at the place of a row without a number, and
back under Open it is placed by its number (12.1). A parking the server has not seen yet (the command's, less than a refresh
ago) leaves the terminal its number until that refresh; a terminal whose session changed since the
last mapping (`/clear` in it) is judged by its old session until the next refresh, and then, no
longer a parked session's, takes the lowest free slot.

Issue #166: a restart (12.10) holds its terminal's slot from before the hang-up until the
session's next terminal is open (`holdSlot`, `src/window/terminals.ts`). While held the terminal is
`restarting` (8.2.3's `terminals`), and its slot stays on it after its program's exit — the one
exception to F43's rule above, for the moment between that exit and the next terminal's spawn —, so
`nextSlot`, a `hello`'s lowest-free rule, issue #189's hand-out and every rule that reads which
slots are taken see it taken; no move gives it or takes it (`setSlots` refuses one that touches a
held terminal), and `close-terminal` refuses the terminal. Input to a held terminal is refused
(the registry's `input` answers `held`, nothing written): a key from a page, such as a Shift+Tab,
never reaches the program the restart ends, so it cannot change the mode that a model restart
read from the footer before the hang-up. The resume of the restart opens its
terminal with that slot in its meta, taken from the held terminal in the same synchronous step as
the spawn (a transfer: at no moment is the slot free, and the held terminal never gets it back),
with its moved entry, if any, removed as F43 removes it. A held terminal without a slot (the
tenth) waits for one as any other does until its program ends, and a slot #189 gives it meanwhile
passes on so; without one, the next terminal is opened with none and waits. A restart that is
given up or whose resume opens no terminal lets the hold go: a slot nobody took is freed then as
F43 frees it (and goes to a terminal that waits, #189), and the terminal is an ordinary ended one
(7.8). The hold is in memory only: a server that stops meanwhile frees the slot as for any
program that ended (the next server's `hello` says it exited). A parked session's terminal holds
no slot (F44, above), so a restart of it holds none and its next terminal is opened with none (and
is withheld as its session's at its spawn); a session parked while a restart holds its terminal
loses the held number at that `withholdSlots`, as any terminal does, and the next terminal then
gets none. Un-parked after the restart while all nine are held and no move keeps Open's order
(12.1), its terminal waits at the old one's place, which the restart kept: before a waiting
terminal opened after the old one, so it takes the next freed slot first.

A limit: an older skydeck's server reads only the meta slots, so after a move its window can show
two terminals with one slot until one of them closes. An F37 server reads a null entry as none and
gives that terminal its meta slot at its `hello`; its own `hello` rule still keeps any two terminals
apart. A switch back to a version before F42 and forward again: the older server orders Open by
slot, its moves change only `window_slots`, and it leaves `window_open_order` alone; back on F42,
while a session that was under Open then still runs, that old kept order wins over the moves made
meanwhile, and the numbers need not ascend, until the next move or until a refresh sees Open empty.

A session's shell (7.10) has no slot and is no candidate of #189's hand-out, of F44's withholding
or of a move: each of those rules reads the listed terminals, and a shell is never listed. A
shell's keeper that is still being found holds no number back either (above): its `.pid` line,
read before its finding begins, says that it is a shell's. No
shell is opened while a shell's keeper (or a `.pid` file of no form this build reads) may live
that the server does not hold (7.10): it could be that terminal's own shell.

### 7.7 Keeper versions

The keeper file states its version and the protocol version it speaks (`hello`, 8.1). A running
keeper is never replaced: a new keeper version applies to terminals opened after the server that
starts them was updated. Version 2 added the hello's `tailFrom`; version 3 (follow-up F30) the
hang-up `E`, within protocol 1. The server sends `E` only to a keeper whose hello says version 3 or
later: a keeper of version 2 would close the connection on a type it does not know, so its terminal
is served as before and its session cannot be ended from the window (12.10). The server speaks every
keeper protocol version that has shipped (they are small); it refuses to attach a keeper with a
newer protocol than it knows and shows "this terminal was started by a newer skydeck; run skydeck
window --restart" on it. Its program keeps running.

Version 4 (issue #199) holds a session's shell (7.1, 7.10), within protocol 1: no frame is new or
changed. "A keeper's meta never changes" still holds: the tie of a shell to the terminal a restart
opens is written into that terminal's meta when it is spawned (`shell`), never into a running
keeper's. An update and a switch back are tested both ways (17.2, 17.3):

- **This build and the keepers of the build before** (versions 2 and 3): their spec, hello, `.pid`
  line and frames are unchanged and still parse (`shell` is optional), and nothing is sent to them
  that they do not know. A terminal a version 3 keeper holds is found again after the update,
  takes input, shows output, and is endable and ends (the keeper file as released before this
  change is kept as a test fixture).
- **The build before and a version 4 keeper of a session's terminal** (a switch back while
  sessions run): its parser reads the meta's seven fields by name and ignores `shell`, its only
  version rules are the protocol (still 1) and `E` from version 3, so it lists the terminal,
  attaches it and can end it (tested with that build's frames codec, kept as a fixture).
- **The build before and a shell's keeper**: its `.pid` reader takes three or five fields and
  nothing else, so a six-field line is no line to it: it never claims that keeper, lists nothing
  for it and blocks nothing (#189's hand-out goes on), and its session terminals work as before;
  its start-up probe of dead keepers connects once and removes nothing of a live one. The shell
  keeps running unseen and that server never ends it. Named limits of a switch back: a session's
  end leaves its shell running until the shell's program ends or WSL stops; that build's `doctor`
  does not count it and its `uninstall --purge` does not refuse for it; a server left with only
  shells in its runtime directory reads no keeper there and may take another directory by its
  rule (4.2), and this build then follows that record and never finds them; a restart (`r`) by
  that build writes no `shell`, so back on this build that session's shell names a terminal that
  is gone and is ended although its session runs; and the keep-alive script of every build counts
  a shell's keeper (4.2), so WSL is kept running for it also where nothing shows it. Back on this
  build the shell is found again.

### 7.8 When the program ends

The keeper reads the pty until it closes, reaps the program, and sends `exit` with the exit code or
signal. It then ends when the server has acknowledged the exit (8.1), or when no server has been
connected for 10 minutes since the program ended; it removes its socket and pid file. A terminal
that was not started (7.1, step 2) ends the same way, after its `X` with `notStarted`: nothing was
started, and the server gives back the resume's lock and a new session's label and group as below
(ruled by the plan owner, stage A's plan task 21: the window shows no command to run by hand for it,
11.2, so nothing waits for the lock to expire).

The server, on `exit`:

- keeps the terminal's last screen in memory and shows it in the terminal pane dimmed, under a bar
  `claude exited (status <n>) at <time> · Resume · Close` (12.6; from issue #188 with `Other
  flags…` between them), until the user closes it,
  resumes the session, or the server restarts; its slot is free at once (follow-up F43, 7.6), the
  terminal stays without one. When its session runs again the ended terminal is
  dropped — forgotten as `close-terminal` forgets it, its keeper allowed to end
  (ruled by the plan owner, review of plan task 13): a resume from the window closes the
  session's terminals whose program is over (ended, lost, not started) once the guard and the
  lock have let it through and before it opens the new one (a refused resume leaves them), and
  the tick closes an ended terminal whose session is seen running anywhere else. A terminal whose
  program may still run is never dropped this way — for a lost terminal, for 60 seconds after the
  loss (7.5). Issue #166: a terminal a restart holds (12.10) is the exception while held: it keeps
  its slot (7.6), its row stays under Open with its number, the page shows its screen without
  the bar, neither Close nor the tick closes it, and the restart's own resume leaves it open; the
  restart closes it once the session's next terminal is there, and when there is none (the resume
  was refused, no terminal could be made) it is let go as an ordinary ended terminal, with its bar;
- when the program ended **before its session reported a start** (`resumeStarted`, design 7.6,
  never became true for this launch — `exec` failed, `claude` was not found, it exited at once)
  and the session's lock is still of the take this launch made (the lock it took, or a renewal of
  it by restore: design 7.6's mark), releases that lock, and for a new
  session removes the label and group it stored (design 7.6, 7.7): nothing runs, and the bar's
  Resume must not be refused for a minute. This differs **on purpose** from `settleFailedLaunch`,
  which releases only when no command could be printed (a printed command may yet be run by hand):
  the window prints nothing for the user to run (11.2), and the bar offers Resume itself. It is done
  for every exit, also of a terminal whose program was never started (an `X` with `notStarted`, a
  keeper lost before `T`); a new session's label and group are removed only while they are as
  `prepareNew` stored them (principle 6). A lock another skydeck took over is left alone (stage C's
  plan, C19, task 80; 7.3 has the other half). Known limit (design 7.6): a take-over at a
  millisecond congruent to the take's (mod 999,999, about one in a million) by a restore that then
  renews it reads as a renewal of this launch's take; if this terminal ends while that restore
  waits, the restore's lock is given back and its next renewal finds it gone;
- for a **lost** keeper's exit (below) keeps the last screen under its bar as for any other, but
  holds back the point above — the lock given back, a new session's label and group removed —
  while its program may still run by 7.5's rule (the program its keeper reported, alive by
  design 5.5 or not readable, less than 60 seconds after the loss): the server made that exit up,
  nobody reaped the program, and a `claude` before its `SessionStart` holds nothing the guard
  could see. The lock stays and a new session
  keeps its label and group (the program may yet report its start; ruled by the plan owner, stage
  C's plan, task 82, for both kinds), and the window refuses every start of the session — the
  page's Resume, `POST /resume`, restore's own check (11.1) — with the guard's words,
  `<short> is running (pid <p>)`, `<p>` being that program (with a wrapper `claudeCommand` the
  guard names its `claude` instead, once that has reported its start). Once that program is gone,
  or 60 seconds after the loss, the exit is settled as above. Known limits: a program that still
  runs 60 seconds after the loss and never reported a start is no longer seen — its lock is given
  back and a start of its session starts a second one; a keeper lost when its launch is older than
  the lock's 60 seconds has no lock left to keep — the window still refuses for 60 seconds after
  the loss, but `skydeck resume` starts a second program, since its guard sees no holder and no
  lock; and closing a lost terminal (and a restart of the server) ends the window's refusal; the
  lock alone then refuses, until 60 seconds after the launch (ruled on the review of stage C's
  task 82). A server that stops while it holds such an exit back settles nothing more for it: the
  lock expires by itself, and a new session's label and group stay if its program never reports a
  start.

A keeper whose connection ends without `exit` is **lost** only when its process is dead by design
5.5's rule (its `.pid` line) or its socket refuses connections: then its program got SIGHUP
(section 21), and the bar says `the terminal's keeper ended unexpectedly; claude ended with it`. A
keeper that is alive but slow to answer is reconnected to, with the bar `reconnecting to this
terminal`, never declared lost. `keepers.log` holds the keeper's own last error, if it wrote one.

Socket files whose connect is refused, and their `.pid` lines (a keeper that died, files from
another boot under a runtime directory that survives one), are removed by the server when it
starts, and when the user closes a lost terminal whose line is dead; they are skydeck's own
transient files.

**A session's shell** (7.10) ends the same way, by its own program's end (`exit` typed, the
shell killed) or its keeper's loss, and the server keeps no ended shell: it acknowledges the exit
(the keeper ends), forgets the shell, and removes a lost shell keeper's files when its line is
dead. A shell also ends **with its session's program**: when that program's end is applied — End
session and End session and park, `/exit`, a crash, a lost keeper, closing the terminal, a
restart that is given up — the server hangs the shell up as 7.10's end rule says. That is the one
process the window ends without being asked each time (design 2, principle 6).

### 7.9 Sessions running outside the window

A session whose holder belongs to no terminal of the window runs in another terminal. The window
lists it with the mark "running in another terminal" and, when selected, shows a card with the
holder's pid, its terminal device (from `/proc/<pid>/fd/0`, when readable) and the project
directory. It cannot be shown or typed into: the pty belongs to the other terminal, and taking it
over would need `ptrace` or stealing input (section 21). It is never taken over. The resume guard
(design 7.6) is unchanged, so the window's Resume refuses it while it runs, with the guard's own
message. Once it has ended it is a session like any other and can be resumed into the window.

**A session moved to the background from a window terminal** (follow-up F11). Claude Code's agent
view can take a session out of its terminal: "In a session running in the foreground, one you
started in the terminal rather than attached to from agent view, pressing `←` on an empty prompt
backgrounds it and opens agent view with that row selected", and "In a fresh session with no
messages yet, `/bg` asks you to send a message first, while `←` works right away"
(code.claude.com/docs/en/agent-view, read 2026-11-17). The conversation then goes on in a
background session with a new id, whose program runs under a `claude bg-pty-host` process
re-parented to init, outside the terminal's process tree; the terminal's program shows agent view,
and what the user types there then goes to a background session (observed on Claude Code 2.1.311,
design.md 14). By the rule above the window lists the background session apart, as a session
whose holder belongs to no terminal of the window (since follow-up F34 in the words below) — once
it has a message when it is a copy (follow-up F33, design.md 5.3 "Copies": an empty copy shows only
with done sessions, 12.1) —, with its turns "finished · not seen" (seen is kept for the session the
terminal shows, 12.4), while the terminal's row keeps its own session, which never took that
prompt. skydeck does not follow such a session into the terminal: the fields that would tie the two
(`parkedJobId` in the live-session file of the terminal's program, `kind` `bg` and `jobId` in the
background session's) are not documented, and following them would change the mapping of 7.5. The
key is pressed by accident because ← also closes a group in the list (12.9). So `skydeck install`
offers to turn the shortcut off and `skydeck doctor` reports it (design.md 8). The switch is
`leftArrowOpensAgents`, "default `true`", a global config key that lives in `~/.claude.json`
("Claude Code ignores this key in settings.json"; with `CLAUDE_CONFIG_DIR` set, the file lives
under that directory); `false`: "Claude Code turns the shortcut off; in a session you attached to
from agent view, `←` on an empty prompt still detaches"; its `/config` label is "← opens agents",
and `/config` writes these keys "and you can also edit them by hand". skydeck cannot set it for the
window's terminals alone: `--settings` sets no global config key. The file is "Read at session
start", so the change holds for sessions started after it; whether a running session re-reads a
hand edit, or writes an older copy back when it saves the file, is not documented. Agent view
itself (`claude agents`, `/bg`) stays.

**A session in Claude Code's background** (follow-up F34). Such a session — sent there with `/bg`
or ←, started with `claude --bg`, or made by `/fork` — is run by Claude Code's own background
service, "without a terminal attached"; agent view (`claude agents`) lists it, opens it (Enter)
and stops it (Ctrl+X). It has no terminal of the user's, so "another terminal" is not true of it.
When the live-session file of the holder the mapping names (7.5: the first holder outside every
terminal) is trusted (design.md 5.5) and has `kind` `bg` (design.md 14), the row says so
(`elsewhere.background`, 8.2.3) and the window uses these words instead of the ones above:

- the row's second line and the header's state: `running in Claude Code's background`;
- the card: the title `Running in Claude Code's background`, the holder's pid and the directory
  (no terminal device: the program has none of the user's), and `Claude Code runs this session
  itself, without a terminal. skydeck cannot show it here. To see it or end it, run claude agents
  in a terminal. Once it has ended it can be resumed in the window.`;
- the title bar's count (12.1), `d`'s toast (12.10) and `show`'s holder line (design.md 7.5).

Any other `kind`, none, a file that cannot be read or is not trusted, or a server before F34 (no
field): the words of a session in another terminal, unchanged. The title bar counts such a session
under its own word, `in the background` (12.1). skydeck ends no such session and never tells
the user to kill one: Claude Code's supervisor restarts a background session whose process "Exited
unexpectedly", so skydeck leaves ending it to agent view (or `claude stop`). The field is read while
the process runs and nothing of it is stored.

**A `claude` started by hand inside a session's shell** (issue #199, 7.10) is a session running
outside the window's terminals: its holder descends from the shell's keeper, which is no listed
terminal (7.5), so the window shows it as running in another terminal, never as the shell's
session or its owner terminal's, and `show` marks no holder under a shell's keeper as in the
window (11.4).

### 7.10 A session's shell

Issue #199. Now and then Claude Code asks the user to run something themselves: open a tunnel,
log in somewhere, run a few commands. A **session's shell** is a shell under a session's terminal
of the window, in the session's folder, so that the instruction can be read above while typing
below. This section is the server's and the keeper's part; the page's (the act that opens a shell,
the panel, the key) comes with the window's protocol and page (8.2, 12).

**What it is.** A second kind of terminal: its own keeper process (7.1, version 4), its own
terminal id, socket and `.pid` file in `terms/`, the same frames, screen side, parking,
reconnecting and rediscovery. It lives in the same registry (`src/window/terminals.ts`) as the
session terminals, but `list()` never returns it: `shells()` does, each shell with the session
terminal it belongs to (`of`), its state (`starting`, `running`, `reconnecting`), its folder, its
program and its size. Every reader of the server's terminals as session terminals goes through
`list()` — the rows and Open's order, numbers 1 to 9 and the withheld ones, the mapping and the
start timeout, attention, parked, End session, the "already open" refusal, restore, `doctor`'s
count of the server's terminals — so a shell is in none of them by construction, and the type
checker holds the rest: a shell's hello has another type (`ShellHello`) than a session
terminal's, and the events of a hello, a start and an exit (7.3, 7.8) are never emitted for a
shell. At most one shell per session's terminal. Nothing about a shell is stored (no table, no
`kv` key); its screen and what is typed into it are in memory only (2).

By id the registry serves a shell where a stream is meant and refuses it where a session terminal
is meant:

| Registry member | For a shell's id |
|---|---|
| `list`, `rediscover`'s answer | never in it |
| `attach`, `input`, `resize`, `setTheme`, parking, reconnecting, `stopAll` | as for any terminal (`input` answers `ended` once the shell is being ended) |
| `close` | `unknown` (so `close-terminal` answers that the terminal is no longer there) |
| `end` | `unknown` (only the registry hangs a shell up) |
| `holdSlot` | null |
| `setSession` | ignored |
| `start`, `refuse` | sent (`start` sends no `G` to a shell that is being ended) |
| `nextOpenedNs` | a shell's opening stamp comes from it (7.1), and a found shell's is known from its hello |
| the slots (`nextSlot`, `giveSlots`, `withholdSlots`, `setSlots`) | a shell has no slot and is skipped; `setSlots` naming one answers `changed` |
| `onChange` listeners | called |

**Opening** (`src/window/shells.ts`, `open(terminal, size)`). After the interop link is pointed
again (6.4), everything up to the spawn runs without an await, so two opens at once meet at the
registry's list. In order:

1. the server is stopping: `the window's server is stopping`;
2. the terminal is no listed session terminal: `this session has no terminal in the window: open
   the session first`;
3. the terminal is `restarting`: `skydeck is restarting this session`; its program is over
   (`ended`, `lost`, `not-started`, or an exit that came): `this session has ended: resume it
   first`; it is held by a newer keeper: `this terminal was started by a newer skydeck; run skydeck
   window --restart`; it shows no session yet or has no program (starting, or started and not
   reported): `this session has not started yet: open a shell once it runs`;
4. it has a shell already: done, nothing started (a second press never opens a second one);
5. its folder (the launch's working directory, the terminal's `dir`) is no directory: `the
   session's folder is not there any more`;
6. the spec (7.1): a new terminal id, the program — the account's login shell
   (`Platform.loginShell`, read from the account database by `src/platform/` only) when an
   executable file is there, else `/bin/sh`; `argv` `-<name>` (`-zsh`, `-bash`, `-sh`), the
   leading `-` that `login` itself uses, rather than a `-l` that a shell might not know —, the
   terminal's folder, the environment of 7.4, `lock` null, `startBy` the clock plus 55 s, the
   opening stamp, and the meta `{ kind: "shell", of, openedNs, build, dir }`. The registry
   refuses the spawn, before anything is started, while a keeper of `terms/` may live that it
   does not hold and whose line is a shell's or cannot be told (below): `a terminal of this window
   does not answer; a shell cannot be opened until it does` (it may be that terminal's own shell).
   A session's keeper that never answers refuses nothing. Then `G`, and the wait for the program:
   `the shell did not start` when it is gone before its `T`, `the shell did not start within 5
   seconds` after 5 s (it may still start before its deadline, and then shows in the lists);
7. after `T`, a wait of 400 ms: `T` comes before the `exec` (7.1), so a shell that cannot be run
   (127) or that ends at once (an account whose shell is `nologin`, a profile that exits) is the
   answer `the shell ended at once (status <n>)` (or `(signal <n>)`), not a panel that flashes.

No request of a page carries a program, an argument, a folder or an environment for a shell: the
page names the session's terminal, and the server chooses the rest (15.1, 15.5).

**The owner.** A shell's owner is a session terminal's id, kept in memory, and it is always sure:
unknown while it is not. A shell the server opened has the terminal it was opened under; a
restart moves it (below). For a shell **found** after a server restart the owner is resolved
once, and an owner once resolved is kept, whatever becomes of that terminal (the end rule then
decides). Until then each settle (below) tries, in this order — a candidate's program "may run"
when the terminal is not over, has no exit, and its latest hello does not say exited:

1. a listed session terminal whose meta's `shell` names the shell and whose program may run (the
   one opened last, if several);
2. else the terminal of the shell's meta `of`, listed, its program may run;
3. else the owner is in doubt while a keeper of `terms/` may live that the registry does not hold
   (`keepersThatMayLive`, `src/window/runtime.ts`: every `.pid` file whose id the registry does not
   hold and whose line is not dead by design 5.5 — a session's, a shell's, or one that cannot be
   read or holds no line this build reads; held are all the registry's terminals, shells too, in
   any state, and a shell that ended, from the exit the server read until its keeper's files are
   gone (it removes them once it has read the acknowledgement), so a shell's own keeper and another
   session's shell are never a doubt — but a shell lost with its keeper's line alive is not held:
   that keeper may still run it; a keeper
   still being found, and one whose finding gave up after a connect error that was no refusal, are
   not held). **Nothing is ended on that doubt** (4.2: nothing is ended on unknown): the shell stays
   resolved to nothing, listed nowhere and running, the server logs once `terminal <id>: its
   session's terminal is not found; the shell is left running` (once nothing is still being
   found), and looks again once a second and at every change. Once no keeper may live unheld, a
   listed candidate is the owner (it is over, so the end rule ends the shell), and with none the
   shell has no terminal left and is ended.

Two shells resolved to one terminal: the one opened last is the terminal's, the other is ended and
logged. This build never makes two (the opening refuses while a shell's keeper may live unheld);
the rule is a safeguard.

**A restart of the session** (`r`, 12.10, 11.2) holds the terminal and hangs its program up; right
after the resume's spawn takes the held number (`take`), in the same synchronous step, the held
terminal's shell is moved to the new terminal (`moveShell`, which announces nothing: a settle
before the spawn lists the new terminal would end the shell), and its id goes into the new
terminal's meta as `shell`. So the tie lives in the keepers' metas, and a server restart after any
number of session restarts (and after `/clear`, which changes the session, not the terminal)
finds it. The same shell process, with its screen, goes on under the new terminal.

**The end rule** (`settleShells`). It runs before the listeners of every change of the registry,
after a keeper's finding ends and, while a shell's owner is unresolved, once a second; never once
the server stops. For each shell with an owner that is not being ended: nothing while the owner is
a listed session terminal whose program may run (not over, no exit), or one a restart holds; the
shell is **ended** when the owner is listed and over and not held, or no longer listed (closed, or
a spawn that failed). That covers each way a session's program ends: End session and End session
and park (`E`, then its exit), `/exit`, a crash, a lost keeper (`lost` is over), closing the
terminal (its program was over already), a restart that is given up or whose resume opens no
terminal, and a server that starts and finds the session's keeper exited or its line dead.

**Ending a shell.** It is marked ending and leaves `shells()` at once, so every page's panel closes
with the next list. Then it is hung up, by one step that runs at the marking, at every hello of the
shell and at its `T`: with a program and a connection, `E` (SIGHUP and SIGCONT, 7.1), once; with no
program yet, `N`, once — when `G` was on the wire already the keeper starts the program all the
same (it ignores an `N` once started), its `T` comes, and the step sends `E`; with no connection,
at the next hello. The server logs `terminal <id>: its session's terminal is over; the shell is
hung up`, and once more `terminal <id>: the shell has not ended` when no exit came 10 s after the
`E`, and goes on waiting.

**What ended means for what runs in it.** `E` is what the kernel sends a session's leader when its
terminal goes: bash, zsh and dash end on it, bash and zsh pass it to their jobs, and the kernel
hangs up the foreground job when the leader ends. A job started with `nohup`, `setsid` or
`disown`, and a shell that ignores SIGHUP, go on, as after closing any terminal's window: a named
limit. The server never escalates: the keeper has no other signal.

**A shell's own exit** (`exit` typed, the shell killed, its keeper lost): its exit goes to the
pages attached to it, the keeper is acknowledged, the shell is forgotten (a lost keeper's files
with it when its line is dead), and the opening's wait is told. A found shell whose hello says its
program was never started, and whose start nobody waits for any more, is refused (`N`) and
forgotten at its exit: from the refusal on it is out of `shells()` and takes no input (and no
`G`), so that an open of its terminal meanwhile opens a shell of its own; one whose hello says
exited is forgotten after its exit.

**Limits.** While a shell's keeper (or a `.pid` file of no readable form) may live and is not held
— it never says hello, its finding gave up, its file cannot be read — no shell can be opened in the
window, for any session, for as long as that lasts; a session's keeper in that state refuses
nothing. Any keeper that may live unheld keeps a found shell whose owner is in doubt hidden and
running for as long: nothing ends it, and each server start looks again. After WSL stops a shell is
gone and is not restored. A switch back to a build before shells leaves them running and unseen
(7.7).

## 8. Protocols

### 8.1 Server and keeper

A stream of frames over the keeper's unix socket. A frame is one ASCII type byte, the payload
length as a 4-byte big-endian unsigned integer, and the payload; a payload is at most 16 MiB. A
frame the keeper cannot parse, or a type it does not know, closes that connection (never the
keeper). Protocol version 1:

| Type | Direction | Payload |
|---|---|---|
| `C` claim | server → keeper | Empty. The connection becomes the screen side (7.1, step 3). The first frame of every connection. |
| `H` hello | keeper → server | JSON: `protocol` (1), `keeper` (keeper version), `id`, `started` (whether the program was started), `startBy`, `lock`, `pid` and `procStart` (the program's, field 22 of its `/proc/<pid>/stat`; null before the start), `cols`, `rows`, `seq` (records so far), `snapSeq` (the last record the parked snapshot covers; 0 both for none and for the empty screen parked at record 0, 7.3 — see `S`), `tailFrom` (the number of the tail's first record: `snapSeq` + 1, or later when records were dropped, `seq` + 1 for an empty tail), `gap`, `meta` (the spec's, in one of its two forms, 7.1: a session terminal's seven fields, with `shell` when its spec has one, or from keeper version 4 a session's shell's five, `kind` `shell`; the server tells them apart by `kind`, and a shell's hello has `lock` null), `exited` (null or as `X`). The answer to `C`. |
| `G` start | server → keeper | Empty. Starts the program, only before `startBy` and only once (7.1, steps 1 and 2). |
| `T` started | keeper → server | JSON `{ pid, procStart, atNs }`: the program was forked. Sent once, to the screen side, right after the fork and before the program's first output (when
`exec` then fails, `X` with code 127 follows); a server that claims the keeper later finds the same in `hello`. It is what `open()` waits for (11.2) and what ties the terminal to the holder the program becomes (7.5). |
| `N` do not start | server → keeper | UTF-8 reason, at most 1,024 bytes (a longer one closes the connection, as any frame the keeper cannot parse). The program is never started (7.1, step 2). |
| `S` snapshot | keeper → server | 8-byte record number, 2-byte cols, 2-byte rows, the parked snapshot (UTF-8). Right after `H`, only when one is parked. With `snapSeq` above 0 it always comes. With `snapSeq` 0 it comes only when the empty screen was parked at record 0 (7.3), and the server tells by the frame after `H`: `S` (the first size), or the tail's first record (never parked; the screen starts at the hello's size). When the tail is empty as well (`tailFrom` is `seq` + 1) the server makes the empty screen at the hello's size at once and ignores an `S` that follows: it can only be that empty screen, at an older size. |
| `D` output | keeper → server | One record: bytes as read from the pty, except that a record never ends inside a UTF-8 character: the first bytes of a character the program has not finished writing go with the next record (7.1 step 4). After `H` (and `S`) come the tail's records, then live ones. |
| `R` resize | keeper → server | One record: JSON `{cols, rows}`, the size the pty was set to. |
| `X` exit | keeper → server | JSON `{code, signal, atNs, notStarted}`: after the last `D`. `notStarted` is null, or the reason the program was never started (the deadline passed, or `N`). |
| `I` input | server → keeper | Bytes written to the pty. Dropped after the program has ended. |
| `Z` resize | server → keeper | `"<cols> <rows>"`: sets the pty size, appends an `R` record and sends it back, so the resize takes its place in the stream. |
| `P` park | server → keeper | 8-byte record number, 2-byte cols, 2-byte rows, snapshot. The keeper keeps it and drops the tail's records up to that number. |
| `A` acknowledge | server → keeper | The server has the exit; the keeper may end (7.8). |
| `E` hang up | server → keeper | Empty (a payload is never read). Keeper version 3 (follow-up F30): the keeper sends SIGHUP and then SIGCONT to the program it started — to its pid, which `pty.fork` made the leader of a session of its own whose controlling terminal is the pty, as the kernel signals that leader when a terminal's other end is closed (SIGCONT: a stopped program goes on, and gets its SIGHUP) — while it has not reaped it, and nothing else: it reads the output, reaps the program and sends `X` as for any end. Before the start, after the end, and to a program that ignores SIGHUP, nothing more happens. Each `E` is one hang-up; the server sends one per request (12.10). |

A connection whose first frame is not `C` is closed. The server closes a connection whose keeper
sends what the codec refuses, a first frame that is not `H`, a `hello` of another terminal, a
missing or wrong `S`, a frame no keeper sends, or a size above 1,000 columns or 500 rows in `H`,
`S` or `R` (a keeper is only ever given sizes within that, 8.2.6); it logs the kind once while the
same problem repeats. Records are numbered from 1 in the order the
keeper produced them. The server's position after an
attach is `seq`: the snapshot covers records up to `snapSeq` and the tail, records `tailFrom` to
`seq`, brings it to `seq`; after a gap the records between are lost, and the numbers still tell
the server where the tail ends and which record a park names.

### 8.2 Page and server

#### 8.2.1 HTTP

The server listens on `127.0.0.1:<port>` only. Every request must have the `Host` header exactly
`127.0.0.1:<port>` (15.1), else 421; for port 80 also `127.0.0.1`, which is what a browser sends
for its default port (and the upgrade's `Origin` is then `http://127.0.0.1`).

| Request | Answer |
|---|---|
| `GET /` | `web/index.html`, with the asset version put into its asset URLs by the server when it reads the file at start (there is no build step). No secret needed: the page holds no secret of its own. |
| `GET /assets/<asset version>/web/<path>`, `GET /assets/<asset version>/vendor/xterm/<path>` | A file of `web/` or `vendor/xterm/`; the layout mirrors the checkout, so `web/`'s modules import `../vendor/xterm/…` by relative URLs. Only files of a fixed list are served (no path is taken from the request beyond that list): every file of `web/` but `web/tsconfig.json` and `web/index.html` (served as `/` only), and the vendored `.mjs` and `.css` files of `vendor/MANIFEST.json`. `Cache-Control: max-age=31536000, immutable` under the versioned path. |
| `GET /manifest.webmanifest`, `GET /favicon.ico` | The page's manifest and icon (12.12): `web/manifest.webmanifest` with the asset version put into its icons' URLs as into `index.html`'s, `application/manifest+json`; and `web/icons/favicon.ico`'s bytes, `image/x-icon` (the same file is also served under the versioned path, which is the one `index.html` names). From the fork's Ember icon (22-12-2026) these two and `GET /` name the folder of `window.icon` as the running server uses it, read at each request: `web/icons/` or `web/icons/ember/`. |
| `GET /ws` with `Upgrade: websocket` | 8.2.2. |
| `OPTIONS` | 403. |
| any other method but `GET` (`HEAD` included) | 405 with `Allow: GET`. |
| any other `GET` | 404. |

A query string is ignored and never used: `/?x` is `/`. Every path outside `/assets/` (`/`, the
manifest and the icon) and every refusal (404, 405, 421, 403) carry
`Cache-Control: no-store`, so that a page reloading after a server restart always gets the new
asset version.

The server reads every file it serves into memory when it starts, and its build (16.5) is the hash
of exactly those bytes: it serves what it hashed, never a file a `git pull` changed under it. It
does not start when a vendored file differs from the manifest (also one that changed between its
reads), or when `bin/skydeck-keeper` is missing or not UTF-8.

Every answer carries `Content-Security-Policy: default-src 'none'; script-src 'self';
style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; manifest-src 'self';
connect-src 'self' ws://127.0.0.1:<port>; base-uri 'none'; form-action 'none'; frame-ancestors
'none'`,
`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and
no CORS header ever. `OPTIONS` is answered 403, any other method but `GET` 405. Nothing on the
TCP port acts on anything: the static files are not secret, and every action goes through the
WebSocket after the proof (8.2.2). The fork's permission hook is not on this port: it uses
`server.sock` (8.2.10).

**Node.js's own answers.** A few requests never reach a handler of skydeck's: Node.js's HTTP server
answers them itself, with no body and without the headers above, and closes the connection
(measured on Node.js 24.19): 400 for an HTTP/1.1 request without `Host` (from its request parser),
and, through its default `clientError` handling, 400 for an unknown method, a request line it
cannot parse, `Content-Length` together with `Transfer-Encoding` or an HTTP/2 preface, and 431 for
headers above 16 KiB; `CONNECT` is closed without an answer. They only refuse, so the headers would
protect nothing there (ruled, plan task 17); server tests pin them, so that a Node.js release that
changes them is noticed. Every request with `Connection: Upgrade` and an `Upgrade` header goes to
the upgrade handler whatever its path, method or `Host`; that handler applies this section's checks
itself (421, 403, 405, 404) and its refusals carry the headers above and `no-store`. While the
server starts — until it has found its keepers (7.3) and run its first tick (10.1) — and after
`bye` (5.5), an upgrade with the right `Host` is answered 503 (ruled, plan tasks 17 and 23): no page
acts on a server that does not know its terminals yet, and a page tries again on a 503 as on any
lost connection. If that first tick's refresh failed (a busy database, 14), the first list comes
with the next tick; what matters is the terminals, which are all known by then. When 64
connections are waiting for their `hello` (8.2.2) and another upgrade passes the checks above, the
server drops the one that has waited longest and accepts the newcomer: a local process that holds
idle connections which prove nothing can neither use up the server's descriptors nor lock a new or
reconnecting window out, since a real page's `hello` takes milliseconds; a connection that has
proven itself is never dropped for this (ruled, plan task 17).

**Why `'unsafe-inline'` for styles, and only for styles.** xterm.js 6.0.0's DOM renderer creates
`<style>` elements at run time and writes the colour palette, cursor and selection rules into them
(verified: under `style-src 'self'` a red cell renders black; section 21). Inline styles cannot run
code; `script-src` stays `'self'` with no exception, and a page test checks a cell's computed
colour so that nobody loosens `script-src` to make colours work (17.4).

The WebSocket is the server's own RFC 6455 code on `node:http` (the prototype is about 100 lines
and passed every frame test, section 21): text and binary frames, fragmentation, ping and pong,
close codes; invalid UTF-8 closes with 1007, an unmasked client frame with 1002; a message over
1 MiB from a page closes with 1009. The page never sends one: it splits input (a large paste) into
`input` messages of at most 64 KiB, in order. While the socket to a page is backed up, only the
latest ping's pong is kept and sent when it drains (RFC 6455 5.5.3), so that a peer that pings
and never reads cannot grow the queue. The answers of the WebSocket endpoint itself (its 101 and
its 400 for a request that is not a valid upgrade) are not pages: they carry
`Content-Security-Policy: default-src 'none'; base-uri 'none'; form-action 'none';
frame-ancestors 'none'` with the same other headers as every answer, and no CORS header. Once a
connection closes, whichever side began it, the server destroys its socket if the peer has not
closed its side a few seconds later: a peer that neither reads nor closes cannot hold a
connection. What a peer makes the server keep grows only with what it sent, however it splits
its frames into reads and its messages into fragments.

#### 8.2.2 Handshake, proof and versions

Two keys exist. The **secret** (15.2) is long-lived and stays in WSL and in the page. A **launch
token** is made for one window: 32 random bytes, valid once and for 30 seconds (10 minutes for
`--print-url`). The server mints it when a command asks over `server.sock` (`POST /token`, 8.3) and
keeps it in memory only — never in the store or a file; a server restart forgets every token. Only
a launch token is ever put on a command line or into an address (5.1, 5.3). The command that asked
for it gives it up (`POST /token/drop`) when its wait ends (5.1), whether or not a page used it, so
a token never outlives the moment it was made for. Neither key crosses a connection in
either direction: each side proves that it knows the key, and the page trusts a server only after
the server's proof.

1. The upgrade request must carry `Origin` exactly `http://127.0.0.1:<port>` (and the `Host` of
   8.2.1), else 403.
2. The server's first message, at once: `{ "t": "challenge", "protocol": 1, "nonce": "<sN>" }`,
   `sN` 32 random bytes in base64url, new for every connection.
3. The page's first message, within 5 seconds (else the server closes with 4001):
   `{ "t": "hello", "protocol": 1, "mode": "key|launch", "nonce": "<cN>", "proof": "<pP>" }`,
   where `cN` is 32 random bytes of the page's, `K` is the secret (`key`) or the launch token
   (`launch`) — a page that was given a token always uses mode `launch`, even when it holds a
   stored key, and replaces that key with the one it receives —, and `pP = HMAC-SHA256(K, "skydeck page 1\n" + mode + "\n" + sN + "\n" + cN + "\n" +
   origin)` (Web Crypto, available in a secure context). A `protocol` the server does not speak
   closes with 4426. Each side accepts the other's nonce only as exactly 32 bytes in base64url (43
   characters), in the canonical form an encoder writes (the two bits the last character has to
   spare are zero), so that one nonce has one text; anything else closes the connection (4001 from
   the server).
4. The server checks `pP` in constant time, against the secret or against each launch token it
   holds. A token that matches is marked **used** at once, in memory (the server is one process,
   so two pages racing with one token cannot both get it), and is remembered as used for the
   server's whole life (a few bytes each), so that a second use is always recognised. A proof made with a token that is already used closes with **4004** and
   raises the **alarm** (below). No match at all closes with 4003 and nothing else. Otherwise it
   answers:

   ```json
   { "t": "welcome", "proof": "<pS>", "key": "<only in mode launch>", "protocol": 1,
     "assetVersion": "<build>", "serverId": "<random>", "bootId": "<id>",
     "version": "<package version>", "keepAlive": { ... }, "nowNs": "<ns>" }
   ```

   with `pS = HMAC-SHA256(K, "skydeck server 1\n" + mode + "\n" + sN + "\n" + cN + "\n" +
   origin)`. In mode `launch`, `key` is the secret encrypted with AES-256-GCM under a key derived
   from the token and both nonces (HKDF-SHA256, salt `sN + cN`, info `skydeck key 1`), with a random
   IV: only a holder of the token can read it, and the token is now used up. The labels differ, so
   neither proof can be replayed as the other, and fresh nonces on both sides make an old proof
   worthless.
5. The page checks `pS`. Until it has, it sends nothing else, shows nothing the server sent, and
   does not reload itself on the server's word. A wrong `pS` makes it close the connection and say
   `something answers on port <n> that is not skydeck's server; nothing was sent to it`, and it
   opens no further connection until it is reloaded, in either mode (6.3; ruled, plan task 26) —
   but for a reload key's own, which reloads only after a proof (15.3).
   Once `pS` checks out, in mode `launch` it keeps the secret from `key` (below); later
   connections use mode `key`.
6. Only then the page sends `{ "t": "start", "assetVersion": "<the version it was loaded with>",
   "windowId": "<random per page>", "focused": true, "theme": { "fg": "…", "bg": "…" } }`, and the
   connection is open for 8.2.3's messages. `theme` is the terminal's foreground and background
   as the page draws them at that moment (the system's scheme, or the one Settings' Mode forces,
   12.1); a later change is sent as 8.2.3's `theme` (follow-up F13). A page whose `assetVersion` is not the server's
   reloads itself (it was loaded from an older server), without sending `start`. It does so once
   per version of the server's (it remembers that version for the tab): a page that still differs
   after that reload is not served by that server at all — most likely something else answers the
   page's loads (15.3) — and reloading again would loop for ever, so it sends nothing more and says
   `this window's page is not the one skydeck's server serves, and reloading did not change that;
   close every skydeck window, delete the window's profile folder and run skydeck window
   --new-secret` (ruled, plan task 26). A page that cannot remember a reload (its session storage
   is not available) does not reload on its own: it sends nothing more and says `this window's page
   is not the one skydeck's server serves, and it cannot tell whether it reloaded already; press
   Ctrl+Shift+R to reload it, or close it and run skydeck window` (ruled, plan task 26's review 1;
   Ctrl+Shift+R is the page's reload in both zones, 12.9). Nor does a page whose key IndexedDB did
   not take (it lives only in the page's memory, and a reload would lose it): it says `this window's
   page is not the one skydeck's server serves, and its key could not be stored, so it cannot reload
   itself; run skydeck window again`.

**Reading the secret.** The server reads the secret from the store at every `hello`, so
`--new-secret` takes effect at once (ruled, plan task 17). While another process holds the store's
write lock, the server's connection waits at most 250 ms (14); a `hello` whose secret cannot be
read then is closed with 1013 (try again later) — never taken for a wrong proof, no 4003 and no
alarm — and the page tries again (ruled, plan task 23).

**Encodings.** Keys (the secret, a launch token) are 32 raw bytes, written as base64url without
padding wherever they are stored or printed; HMAC and HKDF take the raw bytes. Nonces, proofs and
`key` are base64url without padding in the messages. The HMAC input is the UTF-8 of the text
shown, with `sN` and `cN` in their base64url form and `\n` a single line feed. The HKDF salt is the
UTF-8 of `sN` and `cN` (base64url) concatenated, the info is the UTF-8 of `skydeck key 1`, the
output 32 bytes. `key` is the 12-byte IV, then the ciphertext, then the 16-byte tag — what Web
Crypto's `unwrapKey` with AES-GCM takes after the IV is split off. One vector, computed with
Node.js's `crypto`, is pinned by a server test (17.3) and by a page test that runs the same inputs
through Web Crypto (17.4); the same flow — HKDF, `unwrapKey` into a non-extractable HMAC key, a
proof equal to Node.js's — was run in headless Chromium in review (section 21):

| Input | Value |
|---|---|
| secret | bytes `0x00`…`0x1f`: `AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8` |
| launch token | bytes `0x20`…`0x3f`: `ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8` |
| `sN`, `cN` | bytes `0x40`…`0x5f` and `0x60`…`0x7f`: `QEFCQ0RFRkdISUpLTE1OT1BRUlNUVVZXWFlaW1xdXl8`, `YGFiY2RlZmdoaWprbG1ub3BxcnN0dXZ3eHl6e3x9fn8` |
| origin, IV | `http://127.0.0.1:47613`; bytes `0x80`…`0x8b` |
| `pP`, `pS` in mode `key` | `I2kfIbEbNedSunJ5O-iFTu1xMaucB1TaOXfPgule6rE`, `PCSrj1ouBWLrjthlVwJEhf7wtjQVvd99qg30B5MzN9k` |
| `pP`, `pS` in mode `launch` | `Cr2pbVrX3H03jJHuH4XHBB-cqsOPpzQCkE0JpYYrpm4`, `JM1U0NnH9f1h_LMtP3J9aBD6GWG7dyJX0cRhjXBHCUw` |
| `key` | `gIGCg4SFhoeIiYqL8-uwKEfl-QQONxqvTE8BdkWwIYHdwQkWN6_IJiXkHtLOZknj-CrYjV5peDDAyWDo` |

**The alarm.** A second proof for a used token means that somebody else had the token, and so,
probably, now has the secret (15.2). The server then records the time in `kv` `window_alarm` —
once: the time of the first such proof stays until `--new-secret` clears it, and a token presented
again and again is recorded at its first reuse only, so a loop of proofs costs no store write; the
verdict (4004) stands even when the record cannot be written, which the server logs. The
page that got 4004 says `this window's launch address was used by another program, which may now
have skydeck's key; run skydeck window --new-secret`; a `skydeck window` still waiting for that
token (it asks the server, `GET /token/<id>`, 8.3) says the same and exits 1; and `doctor` reports
a `problem` until `--new-secret` clears the alarm (16.3).

A close with 4003 means that the page's key is not valid any more (after `--new-secret`), or that
its launch token was used already or has expired; the page says `this window's key is not valid;
run skydeck window again`.

**Where the page keeps its key.** At load, before it opens any connection, the page reads the
address's fragment (`#t=<launch token>`), keeps the token in memory, and removes it from the
address with `history.replaceState` (the address becomes `/`). After the first `welcome` it turns
`key` into a Web Crypto HMAC key with `unwrapKey` (AES-GCM, under the key derived from the token),
marked **not extractable**, stores that key object in the origin's IndexedDB, and forgets the token.
A page presents its token **once**: whatever happens after its one `hello` with that token — a
close, a timeout, a wrong server proof — it never sends a proof with that token again, and, unless
it received a key, says `run skydeck window again` instead of retrying (a second presentation by
the page itself would raise a false alarm); it does not fall back to a stored key either. Two ends
are no presentation (ruled, plan task 26): a connection that ended before the page sent its `hello`
(a 503 at the upgrade, a refused connection, a close before the challenge), and a close 1013 after
it — the server reads the secret before it looks at any token ("Reading the secret" above), so the
token still waits and no alarm can follow. After either the page tries again with the token, on
6.3's schedule; an expired or dropped token then answers 4003, which ends it.
A key that IndexedDB does not take lives in the page's memory only: the window works and says
`this window's key could not be stored: the window works until it is reloaded or closed, and its
reload keys do not reload it; run skydeck window again for a window that keeps its key`, and its
reload keys do nothing (review 2 of plan task 26).
The secret's bytes never reach the page's code: the page can make proofs with the key but cannot
read it, and neither can any other page at that origin. A reload, and a window opened later in the
same profile, find the key there. A page that has neither a token nor a stored key says `this
window has no key; run skydeck window (or skydeck window --print-url for a browser tab)`.

Page and server come from one checkout, so "same asset version" means "same protocol"; the
protocol number exists for the reload decision and for tests. Follow-up F9 (2026-11-17) followed
this rule: it changed the list message (8.2.3: a row's `stack` lost two fields, a section gained
`closedStacks`) and took no step of the protocol number; a page of the old build meets another
asset version and reloads itself (`test-page/shell.test.ts`, "a server with another asset version
→ the page reloads itself, once").

#### 8.2.3 Messages

JSON text frames, each with a type `t`. The fields of every message are defined once, as the
TypeScript types of `src/window/protocol.ts` (4.3), and pinned by the protocol tests (17.3); the
tables below name them. Times are nanoseconds as decimal strings. Every string the
server sends that comes from a transcript, a live-session file, GitHub, the user or the store has
passed the sanitiser (design 7.4), except a note's text (multi-line, sanitised line by line by the
page's renderer, which writes it as text, never as markup) and, from stage D, `selected.note`: the
note exactly as stored, so that an edit starts from it and its save names it as `base` (12.5); the
page puts it only into a text box's value, never into markup. From follow-up F15 `favourites` too:
each as stored, so that a chip puts it into the flags field and a removal names it (12.6); the page
sanitises it for show and writes it only as text or into the field's value. From follow-up F36 a
setting's `value` too (12.13): as the file holds it, so that a field holds what the file holds;
the page puts it only into a control's value, and shows the sanitised `valueText`. The fork's `chat`
messages (8.2.9) are the other exception: a transcript's text as it is, so that Markdown and code
arrive intact, which the page writes only as text nodes, never as markup. The fork's `prompt` too
(8.2.10): what Claude asks, as the hook gave it, which the page also writes only as text nodes and
into controls' values.

Page → server (after `hello` and `start`, 8.2.2):

| `t` | Fields | Effect |
|---|---|---|
| `ping` | `n` | `pong` with the same `n`, `bootId`, `serverId`. |
| `view` | `filter`, `unfolded`, `showDone`, `selected` (null while the page's selection is a closed block's caption, 12.2: from follow-up F9 no session is selected then); from stage E, each optional (a page before stage E sends none): `chips` (12.8's Running, Open PR, Has note and, from follow-up F35, Done as `running`, `open-pr`, `note`, `done`, each once — a page before F35 sends no `done`: not set; Show done is `showDone`, no chip), `closed` (the blocks the user closed, 12.2: at most 64 entries, each exactly a `section` — `open`, `week` or `earlier`, from follow-up F44 also `parked` — and a `group`, a text, each section and group once; absent: no block closed. It replaced stage E's `opened` on 2026-11-16, follow-up F3: a view that still names `opened` is refused as any view with a field it does not know, and the server closes the page's connection, 1008 `message refused: view: unknown field`; the page and the server are one build, 8.2.2), `switcher` (the quick switcher's text while it is shown, else null; each change of it is a `view`) | The page's view state; the server answers with `list` at once and keeps sending `list` when it changes (12). |
| `focus` | `focused`, `selected` (null then too), `area` (`cols`, `rows`: what the terminal area holds at the page's font), optional `byPage` (`true`) | Window focus, selection and terminal area, for seen (12.4), notifications (13), the size owner and the first size of a terminal the command line or a restore opens (8.2.6). Sent on every change and after `start`. `byPage` (the mark unread, 12.4): the selection is the page's own, not the user's — the first row it selects by itself at its first list, or the selection it reports again once (re)connected; absent, the user's. |
| `attach` | `term`, `cols`, `rows` | Start a terminal stream (8.2.4). The page's size is a proposal (8.2.6). |
| `detach` | `term` | Stop it. |
| `input` | `term`, `data` | Typed text (UTF-8) for the terminal; `binary: true` when `data` is a byte string from xterm.js's binary channel (mouse reports). Makes this page the size owner. |
| `resize` | `term`, `cols`, `rows` | The page's fitted size (8.2.6). |
| `theme` | `theme` (`fg`, `bg`: each a text, checked exactly as `start.theme`, 8.2.2) | From follow-up F13: the page's colours changed while it is open — a pick of Mode or Colour theme in the settings screen's Appearance (from follow-up F39; before it the title bar's two switches), the same choice made in another window of the profile, or the system's scheme while the page follows it (12.1). The server keeps them for the page's next `focus`, and answers OSC 10 and 11 from them at once while the page is the one that had focus last (7.2); from issue #205 their word goes to the theme file then (7.2). |
| `chat-watch` | `chats` (0 to 8 distinct `{ session, agent }`: a session id, and `null` for its main transcript or the id of one of its subagents) | The fork's chat feed (8.2.9): the chats the page shows now. The list replaces the last; empty stops the feed. Answered with `chat` messages, never with a `result`. |
| `act` | `id`, `kind`, and the fields of the next table | An action (11, 12). The server answers `result` with the same `id`. |

| `act` kind | Fields | Effect |
|---|---|---|
| `resume` | `sessionId`, `cols`, `rows`, and optional `flags` (the resume card's `Other flags…` field's text as typed, issue #188) | 11.3; the size is the new terminal's first size (8.2.6). With `flags` the server splits it by 12.6's rule, as `new`'s, and resumes with those flags in place of the recorded ones, checked as design 7.6 "Other flags" says (`new`'s refusals, and the flags only a new session takes); a refusal is the result's error, nothing started, no lock taken. Without it, the resume is the plain one. |
| `new` | `dir`, `label`, `group`, `flags` (the text as typed), `cols`, `rows`, and optional `mode` and `model` (the form's two choices: null, or one value of 12.6's fixed lists) | 11.3; the server splits `flags` by 12.6's rule, puts `--permission-mode <mode>` and `--model <model>` in front of them unless the flags hold a flag of the same kind (12.6), and checks them as `skydeck new` does (design 7.7). A `mode` or `model` not in its list refuses the whole message. |
| `restore` | `sessionIds` (1 to 1,000 distinct session ids) | 12.7, 11.3. The result comes at once: `ok` with no lines and no `sessionId` once the run has begun (a restore selects nothing, 12.7; its lines come as `notice restore-progress`), else the refusal as the result's error — `a restore is already running; wait until it has finished`, after the server's stop has begun `the window's server is stopping`, or the line of a run that cannot begin (plan C6). |
| `label`, `group` | `sessionId`, `text` (empty clears) | 12.5. |
| `note` | `sessionId`, `text`, `base` (the note the edit started from) | 12.5. |
| `done`, `undone` | `sessionId` | 12.5, 12.10. |
| `park`, `unpark` | `sessionId` | Follow-up F44, 12.15: `park` parks the session (design 7.1: the time it is parked, its done mark cleared, in one write; a session parked already is not written and keeps its first time, answered `ok` all the same), `unpark` ends its parking. Absolute, never a toggle: the page picks the act from its row's `parked`, as it picks `done` or `undone`. Refused as `done` is: a session the store does not know, a `new` terminal's session not started yet, a busy store. Every page's `list` follows a write; before it goes out, a terminal of the window running the session gives its number up (`park`) or takes the lowest free one (`unpark`), 7.6. |
| `unread`, `read` | `sessionId` | 12.4, the mark unread: `unread` marks the session unread (the next counter value, the server's clock: 10.2) and makes no page's hold of it a coming back (Seen's `unmark`); `read` writes a seen when the session has a mark seeing clears (ended, finished, unread), and nothing else. Absolute, never a toggle: the page picks the act from its row's `attention` (`read` while its reason is ended, finished or unread; `unread` otherwise), as it picks `park` or `unpark`. Refused with the words the page shows in its toast: a session that asks (`it asks something: it needs you until it is answered`), one marked done (`it is marked done: a done session needs nothing`), a `new` terminal's session not started yet (`this session has not started yet; mark it once it runs`); a session the store does not know as `done` is. A busy store keeps the write for the next look (14) and answers `ok`. Every page's `list` follows the write. |
| `pr-add`, `pr-rm` | `sessionId`, `url` | 12.5. |
| `pr-refresh` | `sessionId` | An explicit refresh of that session's pull requests (design 7.3). |
| `ticket` | `sessionId`, `text` (a link or a key as typed; empty removes the ticket) | 12.5 (follow-up F18): the server reads `text` by design 7.1's rule (`readTicket`) and stores the address, replacing the ticket before; a refusal's words are the result's error, nothing stored. `text` is held to the URL limit, so that a link of 2,048 characters is sent whole. Every page's `list` follows. |
| `ticket-refresh` | `sessionId` | 12.5 (follow-up F19): reads the status of the session's ticket — the one set, else the group's link — now, whatever its age, in the background, answered `ok` at once; every page's `list` follows when the result is saved. Refused with `no status is read for this session's ticket` when no provider takes its address, or the session has none. `ticket` also asks for the read when a provider takes the new address. |
| `close-terminal` | `term` | Forgets an ended or not-started terminal's last screen (7.8). Refused for a terminal whose program runs (principle 6). |
| `end-session` | `term`, `sessionId`, and optional `mark` (`done`, the default, or `park`) | Follow-up F30, 12.10: the dialog's `End session and mark done`; with `mark` `park`, the dialog "Park"'s `End session and park` (12.15), which is this act with two differences: a session parked already is refused (`it was parked meanwhile`) in place of one marked done (one marked done is not refused: parking ends its done mark), and the session is parked (as `park`, its number freed) in place of marked done; the rest below is the same. Refused, nothing done, unless the window's terminal `term` shows the session, its program runs and its keeper can be ended now (version 3, connected), the store knows the session, it is not marked done, it runs and a holder of it belongs to that terminal (7.5); and while a request for the same terminal waits (`skydeck is ending this session already`: no second signal). Then the session is marked done (as `done`), every page's list follows, and the keeper is sent `E`. The result comes when the program has ended — `ok` with `ended` true; the server records the end (12.10) and closes the terminal as `close-terminal` does — or 10 seconds later, `ok` with `ended` false: the session stays marked done and running, and the server goes on following that terminal until its program exits, then records the end and closes it the same way (it stops when the terminal is lost or forgotten). Once that result came, a new request for the terminal (the session undone and asked again) is taken as the first was. |
| `restart` | `term`, `sessionId`, and optional `flags` (the text of the dialog's `Other flags…` field as typed, as `resume` takes it) | Issue #166, with part 2 of #188; 12.10: the dialog's `Restart` (or Start of its `Other flags…`). Every refusal comes first, nothing ended: `flags` split by 12.6's rule and checked as `resume`'s (design 7.6 "Other flags", in its words); `end-session`'s refusals, in its words, except that a session marked done is refused with `it is marked done: mark it undone first` (ended and done, its terminal would be hidden); `it also runs outside this terminal, so it cannot be resumed` when a holder of the session belongs to no terminal or to another; what the resume would refuse once the program is gone, as far as it is known now (design 7.6's guard without the running check: the boot id, the transcript, the directory, in its words) and a lock another skydeck holds (`<short> is being resumed; try again in a minute`). Then the terminal's slot is held (7.6), the keeper is sent `E` exactly as for `end-session`, with its 10-second wait, and nothing is marked done. Not ended within the wait (or the keeper lost, the terminal gone, the hang-up not sent): `ok` false, `ended` false, `error` why (`it has not ended within 10 seconds; if it ends later, resume it from its bar`): the restart is given up, its program's later end is recorded as `end-session`'s is (12.10) when it comes within 60 seconds of the hang-up (after that the server follows the terminal no more, and an end is an ordinary one), and nothing is resumed, then or later. Ended: the end recorded as `end-session` records it, then the session is resumed as a plain `resume` resumes it — the guard on refreshed rows, the lock, the directory, the recorded flags, or with `flags` those in their place — in a terminal of the old one's size that takes its slot; `ended` true, and `ok`, `lines` and `sessionId` as `resume`'s result, `error` its lines as one when it did not start the session. The old terminal is closed once the session has another terminal; with none (the resume refused, no terminal made) it stays as an ordinary ended terminal (7.8). While a restart holds a terminal of a session, a second `restart`, an `end-session` of that terminal, a `resume` (also `POST /resume` and restore's check), a `done` of the session and a `close-terminal` of that terminal are refused: `skydeck is restarting this session`. |
| `open-link` | `url` | 9.6. |
| `dismiss-restore` | `bootId` (the earlier boot the banner offers, a lower-case UUID: the form of `/proc/sys/kernel/random/boot_id`) | 12.7. |
| `favourite-add` | `text` (the flags field's whole text), and optional `at` (a whole number from 0 to 11: Undo's old place) | 12.6 (follow-up F15): the text, trimmed, becomes a favourite — last, or at place `at` (past the end: last) — unless 12.6's rule refuses it; the refusal's words are the result's error, nothing saved. Every page's `list` follows. |
| `favourite-remove` | `text` (a favourite's text as `list.favourites` carries it) | 12.6: the favourite with exactly that text goes; `ok` also when there is none (sent twice, or from two windows), and then nothing is written. |
| `settings` | — | Follow-up F36, 12.13: the result's `settings` is the settings screen as the file and the running server are now. |
| `setting-set` | `key` (a text: a setting's name as in the file, `window.links`), `value` (a string of at most 4,096 bytes, a number, `true` or `false` — issue #184's `window.copyOnSelect`; which key takes which is the file's rule —, or null) | Follow-up F36, 12.13: sets that one key of `config.json`. Refused, nothing changed, with the words as the result's error: a key that is not one of the server's table (`skydeck has no setting "<key>"`) or a shown-only one (`<key> names a program: it is changed in the file only (<file>)`; `names a folder`, `is the window's port`); a value `config.json`'s own rules refuse, in their words without the file's path (`"prRefreshMinutes" must be a positive integer`); a file that cannot be parsed or a path that is not a regular file (its problem, as `doctor` names it, then `; mend the file by hand first: nothing was changed`); a copy or a write that fails. The result carries `settings`, a refusal's too. After a change every page gets `settings`, and its `list` (the rows are loaded again at once). |
| `setting-default` | `key` | Follow-up F36, 12.13: removes that one key from the file, back to its default; refused as `setting-set`. |
| `reorder` | `sessionId`, `direction` (`up` or `down`) | Follow-up F37, F42, 12.9: moves the session's row of Open one place — any row of Open, numbered or not, in the window or not —, as the server draws Open for that page without filter, every block open (with done ones shown when its last `view` shows them; the rows it does not draw keep their place), and hands the slots out again from the top (7.6). Refused, nothing changed, while the page's last `view` sets words or a chip (`clear the filter first: sessions move only while no filter or chip is set`), for a session not under Open (`only a session under Open moves`), at the top (`already at the top of Open`) and for the last row downward (`already at the bottom of Open`), when the terminals changed between the reading and the change (`the list changed meanwhile; try again`), when two terminals of the window show a session of Open — the one moved, or one its row would pass — and Open drawn again with the new order and slots would not read as moved with its numbers ascending, or a row would go to another terminal (`a session here is shown by two terminals; close one of them first`: that session's row would go to its other terminal and its slot), while the server stops (`the window's server is stopping`), and with a store that cannot be written (the busy line). Else Open's new order and the new slots are kept together (`window_open_order`, `window_slots`, 10.2), every page's list follows, and the answer is `ok`. |
| `reorder-to` | `sessionId`, `within` (`open` or `group`), `before` (a session id, or null) | 12.9 (dragging): a drop. The session lands before the session `before` (null: last) — `within: 'open'`: its unit (its whole block when it is in one, so a caption's first row, or any row of a block dropped outside its own card, carries the block) goes before the unit whose first row is `before`; `within: 'group'`: the row alone moves among its own block's rows, the block staying where it was. Session ids as the page draws Open, never positions; computed over Open as the server draws it for that page, as `reorder`, and the slots handed out again by the same rule (7.6). Refused with `reorder`'s lines: the filter line, `the list changed meanwhile; try again` (also for a place Open does not have: the session not in Open, `before` not the first row of a unit or not a row of the same block, `group` for a row in no block), the two-terminals line, `the window's server is stopping`, the busy line. A drop where the thing already is answers `ok` and writes nothing. Else as `reorder`: Open's order and slots kept together, every page's list follows, `ok`. |
| `update-check` | — | Follow-up F38, 16.5: Check now — a check for a newer skydeck with the network (`git fetch` of the server's own checkout), whatever `window.updateCheck` says; one that runs is joined. Answered when it has ended; the result's `update` is the state. |
| `update-look` | — | Follow-up F38, 16.5: the dialog's look, without the network; while a check runs it starts nothing and answers the state as it is. The result's `update` is the state. Neither kind carries a field: the checkout, its remote and the program are the server's. |
| `update-apply` | `to` (a full commit id: 40 or 64 lower-case hexadecimal digits) | Follow-up F38, 16.5 "Update now": the dialog's second click. The server makes a look of its own without the network and starts `skydeck update --from-window <to>` only when that look names `to`, not blocked; `to` is compared, never passed to git by the server. Refused while the server stops, an update runs, a check runs or a restore runs (16.5's words); the result's `update` is the state, also with a refusal. |
| `update-seen` | — | Follow-up F38, 16.5: the result bar's ×: the result of the last update from the window is dismissed on every page. The result's `update` is the state. |
| `env-hint-seen` | — | Issue #234, 5.2: the × of the bar of a changed startup file: the server stores the modification time of the file it shows (`kv window_env_hint_dismissed`, 10.2) and every page gets `env-hint` null; the bar shows again only for a file modified later. It names nothing — no path, no time: what is dismissed is what the server shows. With nothing shown it changes nothing and answers `ok`; a busy store is the busy refusal, and the bar stays. |
| `carry-over` | `sessionId` (the new session), `rev` (16 lower-case hexadecimal digits: the offer as drawn, `list.selected.carryOver.rev`), `fields` (0 to 5 distinct names of `label`, `group`, `ticket`, `note`, `prs`: the ticked ones), `done` (a boolean: `mark the old one done` ticked) | Follow-up F40, 12.6, design 7.1: in one transaction the server computes the offer again from the store and copies the ticked fields from the old session to the new one and, with `done`, marks the old one done; every page's `list` follows. Refused, nothing written, with the words as the result's error: a session the store does not know; `this offer was answered or dismissed already`; `there is nothing to carry over to this session any more` (no `clear` link from after the first start with F40, or nothing left to carry); `the sessions changed since this offer was drawn; look at it again` (`rev` is not the offer's now, or a name or `done` that the offer does not offer); `nothing is ticked: tick what to carry over, or close the offer with ×`; `cleanLabel`'s and `cleanGroup`'s refusals; a busy store. |
| `dismiss-carry-over` | `sessionId` | Follow-up F40, 12.6: the bar's ×: the offer of that session ends for good, nothing copied; `ok` also when it was answered already (sent twice, or from two windows), and then nothing is written. Refused, nothing written, with `there is no offer to dismiss for this session` for a session without a `clear` link from after the first start with F40. |
| `shell` | `term` (a terminal id), `cols`, `rows` (the shell's first size) | Issue #199, 7.10: opens a shell under the window's session terminal `term` (`src/window/shells.ts`, 7.10's opening rules): the account's login shell, in that terminal's folder, with the environment of 7.4; answered `ok` once its program runs (or when the terminal has a shell already: nothing is started), else the refusal's words. The act names only the terminal: the program, its argument, its folder and its environment are the server's, and no field of it can carry one (15.1). No act hides, shows or ends a shell: shown and hidden is each page's (12.6), the end is the shell's `exit` or its session's (7.10). |
| `send` | `term` (a terminal id), `text` (the prompt: at most 64 KiB of UTF-8, as `input.data`) | The fork's chat composer (12.6, docs/plans/chat-view.md unit 3), `src/window/send.ts`: types a prompt into the window's terminal `term`, only into Claude Code's empty input box, and presses Enter only once the box shows it and nothing changed. The server reads the text as the composer does: CRLF and CR become LF, every control character but LF and tab (so every ESC) is dropped, the ends are trimmed. **Before it writes** it looks at the terminal (state `running`, no restart holds it), at its session's live-session file read at that moment (not the tick's copy, which can be a second old: 10.3) and at the terminal's screen as the screen side holds it (7.2), read by `src/claude/prompt-screen.ts`. Refused, nothing written, with the words as the result's error: `there is nothing to send` (empty once cleaned); `this terminal is no longer there`; `this session does not run in this terminal now` (its state is not `running`: starting, ended, lost, reconnecting…); `skydeck is restarting this session`; `Claude's state cannot be read now; try again in a moment` (the session has no trusted live file); `Claude waits for an answer; answer it in the terminal first` (its live status is `waiting`); `the terminal shows a question or a dialog; answer it there first` (`dialog`: a permission, trust, plan or AskUserQuestion screen, also one the live status does not show yet); `the terminal shows a menu or a search; close it there first` (`menu`: `/model`, `/resume`, Esc Esc's rewind list, Ctrl+R's history search, a popup over the box); `the terminal does not show Claude's prompt; look at it first` (`screen`: no input box at its bottom); `the terminal's prompt is in shell mode (!); leave it there first` (`shell`); `the terminal has a draft; send it or clear it there` (`draft`: the box holds text; the server never clears it, since Ctrl+U clears one line only and means other things in a menu); `the terminal does not take input now` (`closed`: its input is full or it ended). **Then** it writes the text as one bracketed paste (`ESC[200~` … `ESC[201~`) through the registry's input path, and nothing else: no Ctrl+U. It reads the screen every 50 ms, up to 2 seconds, until the box shows the text (white space aside; a shell command `!x` as shell mode with `x`; a long paste as Claude Code's `[Pasted text #n …]` line) or the box is gone. **Just before Enter** it looks again: the same session and the same program in the terminal, a live file not `waiting`, and the box showing the text with nothing over it but the popup of the very slash command it is (Enter runs that command). Only then it writes `\r`. When this second look fails nothing more is written, and the result's error is `the text is in the terminal but was not sent: <why>; check the terminal`, `<why>` one of `Claude opened a question or a dialog`, `the terminal shows a menu`, `the terminal no longer shows Claude's prompt`, `Claude waits for an answer`, `the session in the terminal changed` (another session id, another process, a restart, or no live file of the session any more), `the session stopped running in the terminal`, `the text did not show in the prompt in time`; the result has `typed` (the `result` below). Sends to one terminal go one after the other. A busy session takes it (its box is there; Claude queues the prompt). `ok` means Enter was written, not that Claude took the prompt. The text is never stored or logged; a log line names the terminal and the reason only. Known limit: while Claude is busy, a dialog it opens within about one render frame (16 to 32 ms) plus the transport to the server's screen model (pty, keeper, headless xterm.js) can receive the paste or the Enter, since Claude switches its input to the dialog before the frame is drawn. The operator accepted this to keep queueing. An idle Claude opens a dialog only when work starts without the user (a background task or subagent, a scheduled prompt); a send at that moment carries the same limit. |
| `attach` | `file` (16 lower-case hexadecimal digits, the page's id of the file), `name` (a text), `size` (the whole file's bytes), `at` (where the part starts), `data` (base64, at most 512 KiB of the file, so that the message stays under 1 MiB) | The fork's composer (12.6), `src/window/uploads.ts`: one part of a file, in order; an empty file is one part. The parts are held in memory, apart for each page; the last one saves the file as `<stateDir>/attachments/<16 hexadecimal digits>/<name>` (folder 0700, file 0600, the name in ASCII letters, digits, `.`, `_` and `-`) and its result has `path`. Refused, with the parts so far dropped: a file over 30 MB, a fifth file on its way at once, a part out of order. Parts that do not go on for 60 seconds are dropped, also after their page has gone. The server removes folders older than 7 days, looking once an hour. Never logged: the name, the path and the bytes. |
| `mode` | `term`, `mode` (one of the new form's modes, 12.6: `manual`, `acceptEdits`, `plan`, `auto`, `dontAsk`, `bypassPermissions`) | The fork's composer (12.6), `src/window/send.ts`: presses Shift+Tab (`ESC[Z`) in the window's terminal `term` until Claude Code's footer under the box shows `mode` (`src/claude/live-mode.ts`). Before the first press it makes `send`'s looks and refuses with `send`'s words, nothing written; and more: the box must be empty (a draft refuses: a mode change never needs the user's text, and the draft is theirs), and the live status must be `idle`, else `Claude is working; change the mode once it is idle` (the cycle can pass through bypassPermissions or auto on its way, which must not meet a running tool); a footer that names no mode refuses with `the terminal does not show Claude's permission mode; look at it first`. The mode on already is `ok` with nothing written. A mode that the cycle does not reach for the session's recorded launch and the mode on now (the menu's rows, `cycleModes`) refuses with `Shift+Tab does not reach that mode in this session; nothing was pressed`. After each press it reads the screen every 50 ms, up to 2 seconds, until the footer names another mode, then looks again as before the first. It stops, nothing more written, when that look fails (`send`'s words for a dialog — the first switch to bypassPermissions can ask —, a menu, a draft, another screen, a closed terminal; `the terminal changed while the mode was set; look at the terminal` for another session or program, a busy Claude or no mode in the footer), when the mode did not move (`the mode did not change in time; look at the terminal`), or when it came round to the mode it started from (`Shift+Tab does not reach that mode in this session; the mode is as it was`: this Claude Code leaves the mode out of its cycle). It presses at most 6 times (once round the longest cycle, and out of dontAsk); after the sixth without the mode it refuses with `Shift+Tab did not reach that mode in this session`. A stop that leaves on a mode other than the one it started from adds `; now the mode is <the footer's name>` (`bypass permissions`, `auto`, …), the mode of the last footer the look read: a stop partway can leave bypassPermissions or auto on. A log line names the terminal and the reason of a stop. Known limits: `idle` is the main agent's status; a subagent or a background task that runs while the main agent is idle runs on under each mode the cycle passes. A press that Claude Code takes after the 2-second wait can move the mode after the refusal `the mode did not change in time; look at the terminal`, which then names the mode as it was. |
| `model` | `term`, `model` (one of the new form's aliases: `fable`, `opus`, `sonnet`, `haiku`, `opusplan`) | The fork's composer (12.6, the owner's ruling of 23-12-2026): a `restart` (7.6, 12.10) of the session the terminal `term` holds, with `--model <model>`, never `/model` (Claude Code 2.1.357 keeps a `/model` as the user's default for new sessions, in its user settings). First, in the terminal's order of `send` and `mode` (`src/window/send.ts`'s `whenIdle`), `send`'s looks, words and refusals, nothing written; and more: the box must be empty (`the terminal has a draft; send it or clear it there`); the live status `idle`, else `Claude is working; change the model once it is idle` for `busy` and `Claude's state is not known now; change the model once it is idle` for any other status; and the footer must name a mode, else `the terminal does not show Claude's permission mode; look at it first` (the `mode` act's words; the shortcuts panel, for example, hides the mode). Then `restart`'s checks and steps as for its `flags`, which are made from the recorded launch. Without a recorded launch it refuses with `skydeck does not know the flags this session started with, so a model change can lose some; use Restart > Other flags… and write the flags with --model`, and with a recorded flag that is in no table (`unknownFlags`: a flag of a later Claude Code, which can limit the tools) with `this session started with flags skydeck does not know (<their names>), so a model change would lose them; use Restart > Other flags… and write the flags with --model`; nothing is ended: the Restart dialog warns of the same flags, the composer has no place for a warning, so it refuses. The footer's mode must be one that the launch reaches (`launchReaches`, `src/claude/live-mode.ts`: a mode of its cycle, or dontAsk when the launch started in it), else `the terminal shows a permission mode that this session's launch does not reach; look at it first`, and nothing is ended: a misread footer never becomes a `--permission-mode bypassPermissions` flag. The flags (`modelRestartFlags`, `src/claude/launch.ts`) are the flags a plain resume passes on, without any `--model`, `--permission-mode` and `--dangerously-skip-permissions`, then `--model <model>` and `--permission-mode <the footer's mode>`, and `--allow-dangerously-skip-permissions` when the launch allows bypassPermissions (`launchAllowsBypass`: the flags as the parser reads them, so a flag's words as the value of another flag do not count, and of several `--permission-mode` only the last, as Claude Code takes it). The footer's mode, not the launch's: it is the mode the user sees, also after a Shift+Tab or a `mode` act since the launch, and the launch's would put the session back in the mode it started with. The same session id resumes, so the conversation goes on. Its result is `restart`'s. |
| `answer` | `session`, `prompt` (the held request's id: 16 lower-case hexadecimal digits), `decision`: `{ kind: 'allow' }`, `{ kind: 'allow-always' }`, `{ kind: 'deny' }`, `{ kind: 'terminal' }` (leave it to Claude Code's own dialog: the request is answered `{}`), or `{ kind: 'answers', answers }` with one `{ labels, other, note }` per question in order, at most 4 (`labels`: the chosen options' labels, at most 4; `other`: the user's own answer, or empty; `note`: a note, or empty; each at most 8,192 bytes of UTF-8, so that the largest answer, every character escaped by JSON, stays near 768 KiB, under the message limit of 1 MiB) | The fork's answer panel (12.6, 8.2.10), `src/window/prompts.ts`: answers what Claude asks. Refused, nothing sent to Claude: `Claude no longer asks this; look at the terminal` (no such request held for that session: answered, released, or answered in the terminal); `this request offers no rule to allow always` (`allow-always` while Claude offers no rule, or one of a kind the panel does not describe exactly); `this request is too long to show in full; answer it in the terminal` (`allow` or `allow-always` for a request of which something was cut); `this request holds characters that can hide what it runs; answer it in the terminal` (`allow` or `allow-always` for a request with `hidden`, nothing cut); `this prompt is a question: answer it` (`allow` or `allow-always` for a question); `this prompt is not a question` (`answers` for a permission); `the answer does not fit the questions; look at them again` (another count, an unknown label, more than one label for a question of one choice, or nothing chosen). |

An unknown kind or field is refused, and so is a string over its limit (in UTF-8 bytes: paths and
URLs 4,096 — a `ticket`'s `text` too —, `input.data` 64 KiB, a note's `text` and `base` 64 KiB
each, other text 1,024; the action of 9.6 then opens a URL only up to 2,048 characters), a size that is not a whole number
from 1 to 65,535, a session id that does not pass the session-id rule (a lower-case UUID, 4.3) —
in a `restore` each of its ids, which must also be distinct, at least one and at most 1,000 — or
a `dismiss-restore` boot id that is not a lower-case UUID (stage C, plan C 2.2), or a
`favourite-add` whose `at` is not a whole number from 0 to 11 (follow-up F15), or a
`carry-over` whose `rev` is not 16 lower-case hexadecimal digits or whose `fields` holds a name
twice, more than five or one that is not a field's (follow-up F40), or a `setting-set`
whose `value` is an object or a list (never a whole configuration; from issue #184 `true` and
`false` are values, for `window.copyOnSelect`) or a text over the URL limit, or whose `key` is not a
text of at most 1,024 bytes (follow-up F36). A note may be any
length (design 7.1), so 1,024 bytes would refuse most notes;
at 65,536 bytes each the largest note `act`, every character escaped by JSON (six bytes for one),
stays under the 1 MiB a page's message may hold (8.2.1). A stored note longer than that is not
sent (`selected.note` null, `noteTooLong`) and the window does not edit it: it says `this note is
longer than the window edits; use skydeck note <short id>`; the page refuses a longer text before
sending it, since the server would close the connection for the message (stage D, plan D5). No action carries a program or an argument list to run (8.3), and none a path (a setting's `key`
is a name of the server's table, follow-up F36; issue #199's `shell` names a terminal only, and
the server chooses the shell, its folder and its environment, 15.1):
`resume` names a session, and `new`'s directory, label, group and `claude` flags are the only
fields that become part of a launch, checked as `skydeck new` checks them — and, from issue #188,
`resume`'s `flags`, checked as `skydeck resume <ref> -- <flags>` checks them (design 7.6 "Other
flags"): `new`'s checks and the flags only a new session takes. The actions check every
action again where they act on it, with the same parser — its kind, the types and limits of its
fields, well-formed text — and refuse one that does not pass ("skydeck cannot do that action", one
log line with the parser's kind; ruled by the plan owner, review of plan task 32). A refusal's
message is sanitised line by line, as the command line prints it: it can quote what the page sent.

Server → page:

| `t` | Fields |
|---|---|
| `challenge`, `welcome` | 8.2.2. |
| `pong` | `n`, `bootId`, `serverId`. |
| `list` | The view model (12), sent whole (about 50 KB for 100 sessions; from stage D up to 64 KiB more for the selected session's note, which JSON may escape to six times as many bytes, within 8.2.8's rule) when it changed, at most once a second: `counts` (`working`, `waiting`, `running`, `starting`, `elsewhere`, `notRunning` and, from follow-up F34, `background`: the sessions in Claude Code's background, 7.9, each counted there and not in `elsewhere`; absent, as from a server before F34, is none); `needYou` (`count`: the listed rows that need you, 12.4 — from follow-up F44 those whose `needsYou` is true, never a parked one —, whatever the filter or the fold, each counted in none of `counts`; `order`: the ids of the rows this page shows that need you — from follow-up F3 also those a closed block hides (12.2; since follow-up F9 its first session too, which the card no longer draws), so that `needYou` is the same whether a block is open or closed —, in Ctrl+Shift+J's order; stage B, 12.1); `sections` (`open`, from follow-up F44 `parked`, `week`, `earlier`, in that order, each with `folded` — false for `parked` always: only Earlier and, in the fork, Recent fold as a whole —, in the fork `needYouIds` while folded (the ids of its rows that need you; absent is none), its time span, its `rows` and, from follow-up F9, `closedStacks`: its closed blocks in the section's order — a closed block has no row in `rows`, its first neither —, `[]` while the section is folded or the view has a typed search (from follow-up F35; until then also under chips alone) and when it has none — always sent (ruled on review 1 of F9: no reader falls back for a list without it) —, each with `group`, `size` — its rows —, `needYou` — how many of its rows need you (12.4; from F44 by their `needsYou`), all of them hidden —, `head`, the session id of its first row in the section's order, which → and Enter on its caption open and select, and `at`, its place: the caption is drawn right before `rows[at]` of the section, and after its last row when `at` is `rows.length`, captions at one place coming in the array's order); `doneHidden` (the done sessions the view hides — under chips alone, from follow-up F35, those the chips match —, 0 during a typed search); `banner` (12.7, the view model's, stage C: null while nothing is offered and no restore runs; else `bootId`, the latest earlier boot whose sessions are offered — what `dismiss-restore` names — and `lastActivityNs`, that boot's last event, both null only while a restore runs and nothing is offered; `entries`, design 7.8's default set in its order (from follow-up F37 the order of the slots the sessions last had in the window, from follow-up F42 the order they last had under Open, then list order), each with `sessionId`, `shortId`, `title`, `endedAtNs` (null: no exit recorded), `wasWorking` and `preselected`; `shown`, false once the user said "Not now" for that boot, when the page shows no banner; `running`, true while a restore runs in the server, whoever asked for it); `terminals` (`id`, `slot`, `sessionId`, `state`, `notReported` (7.5's "started, not reported"), `cols`, `rows`, whether this page owns the size, and from stage D `openedNs`, when the window opened it: the header's "opened <time>", 12.5; from issue #166 `restarting`, true while a restart holds it — 7.6, 12.10 — and absent otherwise; in the fork `liveMode`, while a page watches the main chat of the session it runs, `{ mode, modes }`: the permission mode its footer named last — null while none was read — and the modes Shift+Tab reaches, in the cycle's order: `manual`, `acceptEdits`, `plan`, `bypassPermissions` only for a launch with `--dangerously-skip-permissions`, `--allow-dangerously-skip-permissions` or a last `--permission-mode bypassPermissions` or while it is on, `auto`, and `dontAsk` first only while it is on, since the cycle leaves it for good (12.6; Claude Code 2.1.357); absent otherwise); in the fork `launchModel`, the alias of the last `--model` of its session's recorded launch when it is one of the new form's aliases (absent otherwise); from issue #199 `shells`, the sessions' shells (7.10): each its `id`, `of` (the session terminal it belongs to now), `state` (`starting`, `running`, `reconnecting`), `cols`, `rows` and whether this page owns the size, never a row, a number or an entry of `terminals` (optional for the reader: absent is none); `selected`: for the session the page's `view` names, what the resume card shows (12.6: the exact command, the flags that will not be passed on, how it ended, expiring or expired), from follow-up F16 `launchFlags`, the recorded flags a resume passes on again with their values, in the order recorded, each sanitised (`[]` without a recorded launch; the header's "started with", 12.5), from issue #188 `resumeFlags`, the same flags each exactly as recorded — not sanitised: the page puts them only into the value of the resume card's `Other flags…` field (12.6), as it puts `note` only into a text box — or null when one holds what that field cannot hold as it is (a line break, another control character, a bidirectional control: the favourites' rule; `[]` without a recorded launch), and, from stage D, what the header and its dialogs need (12.5: `note`, the note exactly as stored while it holds at most 65,536 bytes of UTF-8, else null, with `noteTooLong` when it is longer; `ticketUrl`, the ticket address of the group, or null; from follow-up F18 `ticket`, the ticket set on the session — `url`, its address as stored, and `text`, its short name, sanitised — or null, and `ticketKeys`, true while `ticketUrl` is configured, so that a bare key sets a ticket; from follow-up F19 `ticketStatus`, null while no provider takes the address of the session's ticket — the one set, else its group's link (12.5) —, else `{ url, name, stored, status, category, okAtNs, triedAtNs, error }`: that address, the ticket's short name, whether it is the one set (false for the group's link), the last status read and its category (null until a read succeeded, and for no category), the time of the last read that succeeded and of the last attempt (nanosecond text, null when none) and the last attempt's failure in words (null after a success); absent, as in a list of a server before F19, is none), or null; `dirs`: the known project directories, most recent first (12.6's new form); from follow-up F15 `favourites`: the new form's favourite flags, each as stored, in their order (12.6, 10.2; at most 12 of at most 200 characters, none holding a control character: about 2.4 KB, at most about 9.4 KiB when every character takes four bytes; absent, as in a list of a server before F15, is none); issue #184 `copyOnSelect`: `window.copyOnSelect` as the running server uses it (9.5; always sent, so a page has it from its first list and follows a change in Settings at its next; absent, as in a scripted list of the tests, is false: the page holds no default); from the fork's Ember icon `favicon`: the versioned path of the favicon.ico of `window.icon` as the running server uses it, which the page's icon link takes (12.12; absent, as in a scripted list of the tests, leaves the link as it is); from stage E, `filtering` (the view's words or chips are set, 12.8: the page draws its empty line), from follow-up F35 `searching` (a word is set, a typed search: the rows are flat, every section unfolded, no block formed and no done session hidden, so the page folds nothing and shows no footer of done sessions — what `filtering` meant for the page before F35; absent, as from a server before F35, is `filtering`), `switcher` (while `view.switcher` is a string, else null, 12.8: `query`, the text it answers as the page sent it; `command`, true when that text's first character is `>`, a command that lists no session; `items`, at most 50, each with its `rank` — `need`, `open`, from follow-up F44 `parked` (a session under Parked, never `need`), `not-running` or `done` —, its `row` as the sections carry it without a stack, `found`, where the words are in its title, and `hiddenBy`, what this page's list would change to show it — `filter`, `done`, `folded` and, in the fork, `week-folded` (a folded Recent), in that order, none when the list shows it; `more`, how many matching sessions were left out; `restore`, stage C's offer, 12.7, null from the view model; from follow-up F36 `settings`, true when that text names the command `> settings`, 12.13; from follow-up F41 `tour`, true when it names the command `> tour`, 12.14; `new`, true when it names the command `> new`, or when a text without `>` is a start of `new session` of at least three characters, its items listed as for any text, 12.7; each absent, as from a server before it, is false) and `selectedRow` (12.9: the row of the session `view.selected` names, as the sections would carry it without a stack, also when they leave it out — a filter, the chips, done sessions hidden, a folded Earlier; null when the view selects none or a session the view model does not list even with done ones shown; the page uses it only while its id is the page's own selection, since a list can answer the selection before). A row carries the list row's display fields (design 7.4: id, short id, title and its source, group and its source, state and detail, times, directory, marks, note mark and the note's first three lines, done, pull requests — each with its level, its error and, from stage D, `okAtNs`, its last successful read, for "checked 4m ago" and "last read 3h ago" —, and the window's chip of 12.3: `level`, `open` and `merged`, not design 7.3's chip of `ls`; from follow-up F19 `ticketStatus`, `{ name, status, category }` — the ticket's short name, the status' text (at most 40 characters) and its category, one of the six words or null — while the session's ticket has a known status (12.2), else null: 20 bytes a row without (`,"ticketStatus":null`), 76 with `{"name":"ABC-123","status":"In Progress","category":"doing"}`, at most about 105 plus the name's length with a 40-character status; absent, as in a list of a server before F19, is none; from follow-up F33 `copyOf`, `{ id, title, hiddenWhileEmpty }` — the session it began as a copy of, its title as listed (null when skydeck has no row for it), and whether the list shows it only with done sessions shown or a typed search (an empty copy the user did not keep that no terminal of the window shows, 12.1; absent is true) — for a copy (design 5.3 "Copies"), else null; absent, as in a list of a server before F33, is none; from follow-up F44 `parked`, whether the session is parked now — design 7.1's derived mark: marked, and no prompt of the user's since —, and `parkedAtNs`, the time it was parked while it is, else null, both always sent, absent, as in a list of a server before F44, false and null) and the window's own: `terminal`, `slot`, `elsewhere` (running in another terminal: `pid`, `tty`, `dir` and, from follow-up F34, `background`, true while Claude Code runs the session in its background, 7.9; absent, as from a server before F34, is false), `attention` (null, or reason, detail and since), from follow-up F44 `needsYou` (whether the row counts as needing you, 12.4: `attention` set and the session not parked; always sent; absent, as in a list of a server before F44, is `attention` not null; the page counts and closes on it and decides nothing of it), `stack` (null, or from stage E the block the row is drawn in — the protocol calls a block a stack —, 12.2: `group`, `size` — its rows, the first included —, `role` — `head` for the first row, `member` for the others —, and `head`, the first row's session id; since follow-up F9 only a row of an OPEN block has one, and it lost `open` and F3's `hiddenNeedYou` — the page draws every row of a card alike, and a closed block's rows are not carried, its count is the section's `closedStacks`). |
| `snap` | `term`, `ch` (the channel number for its output), `cols`, `rows`, `data` (the snapshot). |
| `size` | `term`, `cols`, `rows`, `owner` (this page or another): the terminal's size changed, in stream order. |
| `exit` | `term`, `code`, `signal`, `atNs`, `lost`, `notStarted` (null, or the reason the program was never started, 8.1). |
| `result` | `id`, `ok`, `lines` (what the command line would print, design 7.6), `error`, `sessionId` (the session a successful `resume` or `new` started, so that the page can select its row, 11.3; from issue #166 also `restart`; else null); `ended`, for `end-session` (above) and from issue #166 for `restart` once its program was hung up (absent for a refusal); from follow-up F36, for `settings`, `setting-set` and `setting-default` only, `settings`: the settings screen as below; from follow-up F38, for `update-check`, `update-look`, `update-apply` (also with a refusal) and `update-seen` only, `update`: the check's state as below; in the fork, for a refused `send` or `model` whose text was typed into the terminal but not sent, `typed` (true; absent otherwise). |
| `settings` | Follow-up F36, 12.13: `settings`, the settings screen, to every page after a change: `path` (the file's), `backup` (where its copy goes), `exists`, `problem` (why the window changes nothing in the file until it is mended by hand, or null) and `settings`, in the server's table's order, each with `key`, `group`, `meaning`, `kind` (`change` or `show`), `names` (`program`, `folder` or `port` for a shown one, else null), `control` (`number`, `text` or `choice`), `choices`, `nullable`, `applies` (`now`, `restart`, `commands` or `install`), `default` and `defaultText`, `inFile`, `value` (exact) and `valueText`, `pending` (the running server uses another value) and `runningText`. Every text but `value` is sanitised. |
| `update` | Follow-up F38, 16.5: `update`, the check for a newer skydeck, to a page right after its `start` and to every page on each change: `checking` (one runs), `check` (null: this server's own first check or look has not ended — it sends no stored outcome before), `checkedAtNs` (when the last check ended, whatever it found, or null), `fetchedAtNs` (when the last fetch that worked ended, or null) and `failure` (`{ atNs, line }` when the last check failed — its fetch, a git call of its look, or the check itself —, else null). `check` is `{ state: 'cannot', summary }` (the look could not tell: its line), `{ state: 'current', summary }` (`skydeck is up to date (<branch> at <version>, <id>, as <upstream>)`, or `nothing new on <upstream>: this checkout has <n> commits that it does not have`) or `{ state: 'available', summary, from, to, versions, upstream, notes, moreNotes, others, otherCount, upgradesDatabase, blocked }` (`<n> new commits on <upstream>`; `from` and `to` HEAD's and the new commit's full ids; `versions` their versions as the server writes them, `0.9.16 → 0.9.19` (one not known: its short id), or null when neither is known; `upstream` its short name; `notes` the notes of what is new the update brings, newest first, at most 20, each `{ title, paragraphs }` in runs `{ text, code }` cut by the server at the backticks, and `moreNotes` how many more; `others` the subjects of the newest commits that add none, at most 20, and `otherCount` how many there are; `upgradesDatabase` whether it changes the database's upgrade steps; `blocked` why it cannot be applied as it is, or null; 16.5 "What an update brings"). Milestone 2's three fields: `applying` (`{ to, sinceNs, name }` while an update started from a window runs — the commit's full id, since when, and how the running form names it, its version or else its short id —, else null), `log` (`<stateDir>/update.log`, what the page names while the server is away, 6.3) and `result` (`{ ok, text }`: how the last update from the window ended, `updated to <version>` or why not, until a page sends `update-seen`; else null). `version`: the version of the server's checkout (`0.9.16`, or `0.9.16+2`; 16.5 "The window's check"), read at the server's first tick and then from each look that gets as far as HEAD (a check, the dialog's look: a tag a check's fetch brought shows at once), for the settings screen; null until then, and when it has none. Every text sanitised and clipped to 300 characters (`result`'s to 600). |
| `env-hint` | Issue #234, 5.2: `hint`, the bar of a changed startup file, to a page right after its `start` (after `update`) and to every page on each change: `{ file, takenAtNs }` — the startup file modified most recently after the server's environment was taken, `~/…` under the home and sanitised, and when that environment was taken (`envOrigin.atNs`) —, or null for no bar (sent at the `start` too, so that a page that reconnects to a server with a fresh environment loses a bar it still shows). |
| `chat` | The fork's chat feed (8.2.9): `session`, `agent`, `epoch` (a whole number), `version` (the latest `v` of the chat), `reset`, `messages` (the chat's messages, `src/claude/chat-types.ts`). With `reset` the page drops the messages it has of that chat first. |
| `prompt` | The fork's answer panel (8.2.10): `session`, and `prompt`, what the session asks now, or null when it asks nothing in the window: `{ kind: 'permission', id, agent, agentType, tool, summary, input, more, description, fields, unsandboxed, hidden, allow, always }` (`summary`: the command, the file or the address the tool acts on; `input`: a Bash command, else the whole input as JSON, at most 8,000 characters; `fields`: every other key of a Bash input, `{ key, value }`, the value as JSON unless a text, each at most 2,000 characters, as is `description`; `more`: how many characters were cut, of all of them; `unsandboxed`: a Bash input with `dangerouslyDisableSandbox: true`; `hidden`: a shown text — `tool`, `summary`, `input`, a field, `description`, a rule of `always`, `agentType` — held a character that can hide or reorder text (a control character but LF and tab, a format character such as a bidirectional control U+202A–U+202E, U+2066–U+2069, U+200E, U+200F, U+061C), each written as `<U+XXXX>` in every text and `agentType`; `allow`: false when `more` is above 0 or `hidden` is true; `always`: the rules Allow always adds, each in words, `[]` for none, and `[]` when one is of a kind not described exactly or `allow` is false) or `{ kind: 'question', id, agent, agentType, questions }` (each `{ question, header, multiSelect, options: [{ label, description }] }`). Sent to every page on each change, and to a page after its `start` for every session that asks. |
| `notify` | `sessionId`, `title` (the row's, sanitised), `reason` (the kind: `asks`, `ended` or `finished`, 12.4; the page writes the words), `detail` (the row's attention detail, else null) (13). |
| `notice` | `kind` (`keepalive-lost`, `keepalive-back`, `gap`, `newer-keeper`, `input-full`, `tick-failed`, `restore-progress`), `term` (the terminal a `gap`, `newer-keeper` or `input-full` notice concerns; null for the others), `text`. `tick-failed` ("skydeck could not refresh the list: <reason>; it tries again") is sent once when a tick fails (10.1) and not again until a tick has succeeded. `restore-progress`: one report line of a restore, sanitised, to every page, whoever asked for the restore (11.3, 12.7; stage C). |
| `bye` | `reason` (5.5). |

From follow-up F40, `list.selected` has the member `carryOver` exactly when the selected session
has an offer to carry fields over after `/clear` (design 7.1; absent is none, so no list of before
changes): `from` (the old session's `id`, its `title` as the list shows it, and its ticket's short
name `ticket` or null), `fields` (the offered fields in the order label, group, ticket, note, pull
requests: each its `name` — `label`, `group`, `ticket`, `note` or `prs` —, `text` — the label, the
group, the ticket's short name, null for the note and the pull requests — and `ticked`, its
starting tick), `prs` (how many pull requests `prs` would attach; 0 when it is not offered),
`kept` (the names of the fields the old session has that the new one already has: named, not
offered), `done` (`{ ticked }`, the starting tick of `mark the old one done`, or null when it is
not offered) and `rev` (16 lower-case hexadecimal digits: what the offer was computed from, which
`act carry-over` sends back). The note's text is not sent. A failure to compute the offer costs the
list nothing: it goes without `carryOver`, and the server logs one line by the failure's kind.

Output is sent in binary frames: one byte 1, the channel number as a 4-byte big-endian integer,
then the bytes of one record. The channel number is the one `snap` gave; a page attached to
several terminals tells their output apart by it.

#### 8.2.4 Snapshot and stream

On `attach` the server takes a snapshot at the current point of the terminal's chain (7.2), sends
`snap`, and from then on forwards every record after that point to the page: output as binary
frames, resizes as `size`. The page resets its xterm.js to the snapshot's size, writes the
snapshot, then the stream. The snapshot is taken at a point where every earlier record has been
applied, so nothing is lost or doubled.

#### 8.2.5 Reconnect

A page that reconnects (6.3) goes through the whole handshake again — `challenge`, `hello`,
`welcome`, `start` (8.2.2) — in mode `key`, then sends its `view` and `focus` and attaches the
terminals it had attached; each starts over with a fresh `snap`. There is no resume from a position: a snapshot is cheap enough
(7.3) and always right. A session's shell (issue #199, 7.10) is not attached again: after a
reconnect, as after a reload or a restart of the server, every shell is hidden on the page and the
header's dot says that it is there (12.5, 12.6); showing it again attaches it with a fresh `snap`
(the keeper kept its screen).

#### 8.2.6 Size

A terminal has one size, the pty's. The server remembers, per terminal, the size each attached
page last proposed (`attach`, `resize`). The rules:

- **First size.** A terminal opened from a page (`act resume`, `act new`) starts at the size that
  page sent with the action: its terminal area less the right side's header, as shown or as last
  shown. A window that has shown no header yet sends its area whole, and that first terminal is
  resized once when it is shown (a known limit; ruled, Z1 of plan task 26). One opened by the command line or by a restore starts at the `area`
  the page that had focus last reported in `focus` (8.2.3), or 120 × 40 when no page is connected.
- **Owner.** The size owner is the page that last sent `input` for the terminal; before any input,
  the first page that attached. A page that attaches to a terminal without an owner becomes it.
- **Changes.** When a page becomes the owner, its remembered proposal applies at once; afterwards
  each `resize` of the owner applies, and those of other pages are only remembered. When the owner
  detaches or disconnects, ownership passes to the attached page that sent input last, else the one
  that attached last, and its remembered proposal applies; with no page attached the size stays.
- **Applying.** The server sends `Z` to the keeper, and when the `R` record comes back it applies
  it to the screen side and sends `size` to every attached page. A page sets its xterm.js size only
  from `snap` and `size` — never from its own fitting — so page and screen side reflow at the same
  point of the stream. A page that is not the owner shows the terminal at the owner's size (cut off
  or with a margin) and a hint "sized by another window"; typing makes it the owner (and so does a
  focus change while the program has focus reporting on, 9.2). A proposed size is first clamped
  to at most 1,000 columns and 500 rows (a wider one is not an error): 65,535 columns would make
  the screen side allocate gigabytes of scrollback (ruled, plan task 12's review). The page
  computes its proposal itself (not with the fit addon): the most columns and rows whose screen
  fits the terminal's area, the screen being cell × count rounded to whole pixels as xterm.js
  6.0.0 rounds it, and the room the addon gave its scroll bar (14 px) and the margin the page
  keeps around the terminal's text (12.6) counted out (its left margin's first 5 px lie under the
  list's handle, 12.1: they are counted as margin all the same; a press there resizes the list, a
  wheel there does nothing, and the margin's rule holds from its px 6) — read at every count from
  the element the
  style sheet gives it to, as lengths, so that the margin drawn and the margin counted cannot
  drift apart (whatever unit or element sets it); the answer does not depend on the terminal's
  current size. A first size the page asks for (an act's, `focus.area`) is counted by the same
  rule for the terminal area's box as it is laid out, not rounded to whole pixels: at a display
  scale of 125 % that box is a fraction, and the rounded one could hold one column more than the
  view proposes once the terminal is there (F2, review 2). The fit addon's does (it
  divides by the cell of the current size), so at some widths no size proposes itself — 104
  columns propose 103 and 103 propose 104 — and a terminal shown there was resized every second
  (ruled by the plan owner, M4 of plan task 28's review). The proposal is a function of the box,
  the pixel ratio and the cell only (the terminal takes the page's font size first, so its screen
  and its proposal are measured at the same font).

The page's xterm.js keeps 5,000 lines of scrollback, as the screen side does (7.2), so that both
reflow alike and find (9.7) sees what the snapshot holds.

**Two terminals in one area** (issue #199, 7.10, 12.6). While a page shows a session's shell, its
terminal area holds two terminals: the session's above, the shell's panel below, with the bar
between them (12.6's split). Each has its own size by the rules above — one size state per
terminal id, a shell's included, its owner the page that typed into it last, `list.shells`
carrying whether this page owns it as `list.terminals` does —, and each of the page's two terminal
views proposes its own terminal's size from its own box when that box changes: showing the panel
makes the session's terminal lower, so it is told its smaller size, hiding it gives the full
height back, and a drag of the bar tells both. In an area too low for both the shell takes the
whole area while it is shown; the session's terminal is not laid out then and proposes nothing,
so it keeps its last size. A shell's **first size** is its act's (`act shell`, 8.2.3): what fits
the panel's box as 12.6's rules make it for the terminal area at the press (the stored height, a
third of the area while none is stored, the whole area when it is too low), counted by the rule
above for that box, or 80 × 12 while the page cannot tell. `focus.area` stays the whole terminal
area, the panel and the bar not counted out (ruled): its one reader is the first size of a
terminal the command line or a restore opens, and such a terminal has no shell.

#### 8.2.7 Several windows

Any number of pages may attach to one terminal; they share its ordered stream. Input from any of
them goes to the program in the order the server receives it. `list` goes to every page; each
page's `view` state is its own. A session's shell (issue #199, 7.10) is shared by the windows as a
terminal is — one per session, in every window's `list.shells`, its size owned by the page that
typed last —, and whether its panel is shown is each window's own: a shell one window opened is
hidden in the others until the key there shows it. Notifications go to one page only (13).

Attention (12.4, 13; stage B's plan, B20) is the server's, so it is the same in every window: the
marks, the title bar's count and the window title — but for what a window lists at all: a done
session that has stopped counts only in a window that shows done sessions (`showDone`, 12.8); and
`needYou.order` follows each window's own filter and fold. A session seen in any window that has focus is seen for all of them, and a typing
from any window counts. A notification goes to the one window that had focus last, and only while
no window has it.

#### 8.2.8 Backpressure

The server never pauses a program; it may stop reading a keeper's connection (7.3, Reading), which
only fills the keeper's send queue until the keeper closes that connection. When a record for a
page (output, a size, an exit) or its `list` finds more than 1 MiB queued on the page's socket,
the server stops forwarding records to that page, marks the terminals whose records it drops
**behind**, and holds the page's `list`. A `snap`'s own bytes do not count toward the 1 MiB: a
large screen is not a slow page, and counting it would make the fresh snap put the page behind
again. When the queue has drained (Node.js's `drain`: nothing is left queued, so below 64 KiB),
the server sends the page's current `list` at once and attaches each terminal that is behind
again: its fresh `snap` follows when the hub gives it, then the state the terminal is in (its
`exit`, a `gap` or `newer-keeper` notice), and records are forwarded again; a terminal that lost
nothing keeps its stream. With more than 64 MiB queued, not counting what is still queued of the
latest `snap`, the server drops the connection, and the page reconnects (6.3, 8.2.5). The latest
snap is left out because one screen can be that large: 5,000 lines of image-like output (each
cell its own colours) give a snap of about 40 MiB at 200 columns and 60 MiB at 300 (measured
with the screen side, 7.2), and counting it would make such a screen a reconnect loop; a page
that lets snap after snap pile up without reading is still cut. The snaps of several terminals
attached at the same moment count, all but the latest, so a page that attached about nine screens
of 7.5 MiB, or three of the image-like ones of 40–60 MiB, at once would be cut: the page therefore
attaches its visible terminal first and the others one at a time, each after the previous `snap`
has arrived (a named limit). These rules
were ruled in plan task 17. A page attaches only to terminals it shows or has shown recently
(12.6), so a hidden terminal costs nothing. The fork's chat feed follows the same rule (8.2.9): the
changes of a chat are dropped while the page is behind, and its full page goes out at the drain.

#### 8.2.9 The chat feed (the fork)

Fork only (docs/plans/chat-view.md, unit 1); upstream does not take it, as it relaxes principle 1.
A session can be shown as a chat read from its transcript. The page tells the server which chats
it shows, and the server sends their messages; no input goes the other way (the composer and the
answer panel are later units).

A chat is one transcript: `(session, agent)`, the main one of a session when `agent` is `null`, else
the file of one of its subagents. The server finds the main transcript in the store's `transcripts`
table (5.6) and a subagent's at `<folder of the main one>/<session>/subagents/agent-<agent>.jsonl`;
an `agent` that is not a name of letters, digits, `_` and `-` (at most 64, the first not `_` or
`-`) is refused by the validator. `src/claude/chat.ts` folds the transcript's records into messages
(`src/claude/chat-types.ts`, the `ChatMessage` model of agent-sesh-manager, unchanged): a user
prompt, an agent text, a thinking, a tool call with its result, and system lines (a compaction, a
slash or `!` command and its output, an interruption, a notice, an error). Each message has an `id`
and the version `v` at which it last changed: a tool result gives its call a new `v`. A thinking,
a tool's input and its result are cut at 8,000 characters, and `more` says how many were cut. Of an
image only its type and size are sent. Rows of a subagent are in its own file and marked sidechain,
and only that file's chat shows them.

The server holds, for each chat some page watches, its messages in memory; nothing of them is
stored, logged or kept in a fixture (principle 4). Reading goes on from the byte the last read
stopped at, once a second on the tick (10.1), and a last line without a newline is left for the
next read. When the file shrinks or is replaced, or the transcript the list picks for the session
(the newest, then the smaller path) is another file than the one read, the chat starts again under
the next `epoch`. The first read of a newly watched chat runs synchronously in the message
handler, like the tick's reads.

A page that starts to watch a chat gets a `chat` with `reset` and all its messages at once, then,
on each tick that changed it, a `chat` with the messages whose `v` is above the last it was sent,
in the order of the transcript (the page replaces the message with the same `id`, or adds it at the
end). A chat whose transcript does not exist yet gives an empty first page; its messages follow
when it appears, as a full page, and so does a change of more than 1 MiB. A long chat goes out in
several `chat` messages of about 256 KiB, the first with `reset` and the rest without, all with the
same `version`. A full page counts like a `snap` toward 8.2.8's limits, and full pages written one
after the other count as one: it is not counted toward the 1 MiB, and held back only while the page
is behind. A chat the page no longer lists, or a page that closes, ends its watching, and a chat no page
watches is dropped.

#### 8.2.10 The answer panel's hook (the fork)

docs/plans/chat-view.md, unit 4. A session started in a window terminal runs with the window's
`--settings` (11.2), so Claude Code runs the hook program `bin/skydeck-permission-hook.mjs` for
each `PermissionRequest` (a tool call that needs a yes, and an AskUserQuestion) and waits for the
answer, up to 600 seconds. The program sends the request to `POST /hook/permission` on
`<runtimeDir>/server.sock` (8.3) and prints the reply.
For the main agent Claude Code shows its own dialog in the terminal at the same time, and either
side can answer; for a subagent it shows its dialog only after the hook returned (checked on
Claude Code 2.1.355), so a held subagent request has no dialog anywhere but the panel.
This hook is separate from `bin/skydeck-hook`, which still never waits (design, principle 3).

**Why a program of its own.** `bin/skydeck-hook` is `sh` with builtins and a few programs: it must
not wait and must not need Node.js. The permission hook waits by design, and it needs a client
for a unix socket, which `sh` does not have. A mode of `bin/skydeck-hook` would break that
hook's rules, so the permission hook is a second, small program. It is plain JavaScript run by the
Node.js of the server (its path is in the command), and it uses Node.js's own modules only.

**The program** reads the request on stdin. Before it connects, it checks with `lstat` that the
socket's directory is a directory of the user's with no group or other bits, and that the socket is
a socket of the user's (not a symbolic link). Then it sends the request and prints the reply when
it is a JSON object. In every other case it prints `{}`: no socket, the check fails, the connection
is refused or breaks, an answer that is not 200, or a reply that is not a JSON object. It always
exits 0. Claude Code takes `{}`, and also an empty output, as no decision, and shows its own dialog
(checked on Claude Code 2.1.355 with a `command` hook, 23-12-2026: an allow reply allowed the
call; `{}` and an empty output left the call to the normal rules). The program never exits 2,
which a Claude Code hook uses to block. Its command holds no secret: only the paths of Node.js,
the program and the socket.

**The route** (`src/window/permission-hook.ts`) is on `server.sock`, which only the user's own
processes reach (8.3), so it needs no token. It checks the method, then reads the body, at most
10 MiB (not the 64 KiB of the other routes of `server.sock`). A request is held only while it can be answered here: a
request of a session no running terminal of the window shows is answered `{}` at once, and Claude
Code then shows its own dialog as without the hook. So is a request of the main agent while no page
is open, and one of a subagent while no page has its session selected (`view.selected`, 8.2.3): the
main agent's dialog shows in the terminal too, so its request can wait for the user to come to the
session; a subagent's shows nowhere until the hook returns. ExitPlanMode is answered `{}` too, and so is a question the
panel cannot show and answer in full: a malformed question or option (refused, never dropped), a label twice, more than 4 questions or 4 options (Claude Code's own bounds), a label that is not well formed or longer than 4096 UTF-8 bytes, the limits of the `answer` act (8.2.3), or a question, header, label or description with a character that can hide or reorder text (a control character but LF and tab, a format character) (`src/claude/permission-request.ts` parses the body and makes every reply). Every other request is held in memory (`src/window/prompts.ts`) under a random
id of 8 bytes, and its session's `prompt` (8.2.3) goes to every page. A session shows its oldest
held request.

**The answer** goes back as `{ "hookSpecificOutput": { "hookEventName": "PermissionRequest",
"decision": … } }`, the decision one of:

- Allow: `{ "behavior": "allow" }`;
- Allow always: `{ "behavior": "allow", "updatedPermissions": [<every rule Claude offered>] }`,
  offered only when every suggestion is of a kind the panel describes exactly (`addRules` with
  `allow`, `deny` or `ask` and named tools, `addDirectories`, `setMode` to a known mode, each to a
  known destination); any other kind (`replaceRules`, `removeRules`, `removeDirectories`, …)
  leaves only Yes and No;
- Deny: `{ "behavior": "deny", "message": "The user denied this tool call", "interrupt": true }`
  (Claude Code shows `Interrupted`, not the message);
- the answers of an AskUserQuestion: `{ "behavior": "allow", "updatedInput": { …the tool's input,
  "answers": { <question>: <labels and the own answer, joined by ", "> }, "annotations": {
  <question>: { "notes": <note> } } } }`, `annotations` only for questions with a note.

Nothing is ever allowed without the user's act, and nothing the user did not see: the page is
sent every field of the input the decision covers (`prompt`, 8.2.3), and when any of it had to be
cut, or any shown text holds a character that can make the browser show it in another order than
it runs (`hidden`: a control character but LF and tab, or a format character such as a
bidirectional control, each shown as `<U+XXXX>`), the panel offers no Allow and the server refuses
one; the user then denies, or leaves it to the terminal (`terminal`, answered `{}`). The page
applies the same rule again to what it is sent.

**Release.** A held request is answered `{}` (Claude Code keeps its own dialog), or dropped when
Claude Code closed the connection, for one of these reasons, each one log line
`prompt <id>: closed (<reason>)`:

| Reason | When |
|---|---|
| `answered` | the page's `answer` was sent to Claude Code. |
| `newer` | a new request of the same session and agent came. |
| `terminal` | no running terminal of the window shows the session any more. |
| `unwatched` | a request of the main agent: no page is open any more. A request of a subagent: no page has its session selected any more. |
| `to-terminal` | the user chose Answer in the terminal. |
| `not-waiting` | a request of the main agent while the session's live status is not `waiting` for 3 seconds after it was, or for 10 seconds if it never was: the user answered in the terminal. A subagent's request is not released so: its session's file says busy while it waits. |
| `expired` | 630 seconds after it came, 30 more than Claude Code waits. |
| `stopping` | the server stops; every held request is answered `{}` before `server.sock` closes. |
| `cancelled` | the program's connection closed: Claude Code ended the program (the user pressed Esc in the terminal, the timeout, Claude Code ended), or the program died. Nothing is sent. |

At an Esc, Claude Code sends SIGTERM to the program, also under the `sh -c` of the command. A yes
in the terminal does not end the program (both checked on Claude Code 2.1.355, 23-12-2026): the
request is released as `not-waiting`, after the terminal's decision. Each request has its own
program and connection, so a late reply can never answer a later request.

The text of a request (the question, the tool's input) exists only in the server's memory and in
the pages: it is never stored, spooled, logged or written to a file (design, principle 4). The log
names the id and the reason only.

### 8.3 Command line and server

The command line talks to the server over `<runtimeDir>/server.sock`, a unix socket of mode 600 in
a directory of mode 700: only the user's own processes can connect, and no secret is needed or
sent. HTTP/1.1 over that socket, JSON bodies with fixed fields (an unknown field is 400).

**No request carries a program or an argument list to run.** The server prepares every launch
itself, through the guard and the lock (11.1): for a resume from a session id and, from issue
#188, the flags given for it in place of the recorded ones, which the server checks as `skydeck
resume <ref> -- <flags>` checks them (design 7.6 "Other flags"); for a new
session from a directory, a label, a group and `claude` flags, the only request fields that become
part of a launch, which the server checks as `skydeck new` checks them (design 7.7: the directory
absolute and existing, no flag that picks a session or names it). The program is always
`claudeCommand`, and the argument list is always built by `buildResumeCommand` or
`buildNewCommand`.

| Request | Answer |
|---|---|
| `GET /ping` | `{ serverId, bootId, build, protocol, pid, port, checkout }` (`checkout`: the checkout the server runs from, which 5.1 compares). |
| `GET /status` | `{ starting, pages, terminals: [{ id, slot, state, sessionId, pid }], keepAlive, python, build, checkout, startedAtNs, envOrigin, windowExpectedMs, envChanged }` (`envOrigin`: where the server's environment came from and when, 5.2; `starting`: true while the server's start is not done and a page's upgrade is answered 503 (8.2.1) — a server answers before then, 5.2; a server of an older build sends none, which means false; ruled by the plan owner, follow-up "server-findable"; `windowExpectedMs`: the milliseconds left while the server expects a window back (5.1) — 7,000 while its start is not done, then counting down from its end —, else null; a server of an older build sends none, which means null; plan C20); from issue #234 `envChanged`: `{ file, changedAtNs }`, the startup file of the login shell modified most recently after the environment was taken and not after now (`~/…`, sanitised) and when, or null when none is — a fresh look at each request (at most five `stat` calls), whatever `window.envHint` and the bar's × say (5.2); a server of an older build sends none), for `skydeck window` and `doctor`. |
| `POST /resume` | `{ sessionId }` (a session id) and, from issue #188, an optional `flags` (the words after `skydeck resume <ref> --`, an array of strings, not split again, as `/new`'s; sent only when the command was given `--`, `[]` for `--` alone) → `prepareResumeById` (with `flags`: those flags in place of the recorded ones, refused as design 7.6 "Other flags" says, exit 2) and the window terminal (11.2) → `{ code, lines, sessionId }`: the exit code `skydeck resume` would end with and the lines it prints on stderr (design 7.6), refusals included, each as printed (`skydeck: …`); `sessionId`, the session it started, else null. A server of a build before #188 answers a body with `flags` 400 (`body: unknown field`): the command then says that the window's server is older than it, as for a server before stage C (C11). |
| `POST /new` | `{ dir, label, group, flags }` (`label` and `group` null when the option was not given, and passed to `prepareNew` as the command passes them; `flags` the words after `--`, an array of strings, not split again) → `prepareNew` with `dir` (absolute, an existing directory) and the refusals of design 7.7 → `{ code, lines, sessionId }`. |
| `POST /restore` | `{ sessionIds, all }` (the ids the user selected, 1 to 1,000; `all` as `--all`) → 11.4. The answer (200, chunked) is a stream of JSON lines: `{ "line": … }` per report line of the run, `{ "line": "waiting for <n> sessions" }` (`waiting for 1 session` for one) after 10 s without one, and last `{ "outcome": { code, started, timedOut, failed, notStarted } }`. A request refused because a restore runs already is its one line, then an outcome with code 1. A run that cannot begin (the boot id cannot be read, the store is busy) is its line, `restore finished: nothing was started`, then an outcome with code 1. |
| `POST /token` | `{ seconds }` (30 for a window, 600 for `--print-url`) → `{ id, token, expiresAtNs }`: a launch token, minted and held in memory (8.2.2). |
| `GET /token/<id>` | `{ state }`: `waiting`, `used`, `reused` (a second proof came: the alarm, 8.2.2), `expired` or `dropped`. |
| `POST /token/drop` | `{ id }` → `{ ok }`: the token is given up; a later proof with it fails with 4003 (or 4004 when it had been used). |
| `POST /shutdown` | `{ ok: true }`, then 5.5. |
| `POST /hook/permission` | The fork's answer panel (8.2.10): the body of Claude Code's `PermissionRequest`, as the hook program sends it, at most 10 MiB (413 above). Another method is 405, a body that is not a `PermissionRequest` of a session 400. The answer is the hook's reply, held until the user answers or the request is released. |
| `POST /env-digest` | From issue #235: `{ key }` (the asking command's fresh random key, exactly 32 bytes as canonical base64url without padding: 43 characters) → `{ variables, path }`: `variables` the pairs `[name, hash]` of every name of the server's copy of the environment (5.2) that is compared, in name order, PATH not among them; `path` the hashes of PATH's distinct entries, sorted, or null without PATH. Each hash is the HMAC-SHA-256 under the key of the UTF-8 of `"skydeck env 1\nvalue\n" + NAME + "\0" + VALUE` for a variable, and of `"skydeck env 1\nentry\n" + ENTRY` for an entry of PATH (split at every `:`, an empty entry too, nothing trimmed), in base64url (`src/window/env-compare.ts`): no value, and no hash an asker without the key could compare, is in the answer. Answered at any time, also while the server starts (the copy is fixed at its start); a request that succeeds is not logged. |

**Stage C's three routes** (plan C2–C5). Their bodies have fixed fields: every session id passes the
session-id rule (a lower-case UUID, 4.3), a restore's are distinct; strings are well formed; `dir`
holds at most 4,096 bytes and no NUL, `label` and `group` at most 1,024, `flags` (`/new`'s, and
from issue #188 `/resume`'s, which may be absent) at most 1,000 words, none with a NUL (the body's
64 KiB bounds the rest); an unknown or missing field is 400.
While the server starts (a page's upgrade is answered 503, 8.2.1: before its keepers are found it
does not know its terminals, so the "already open" rule of 11.1 could not see one) they answer 503
`{ error: 'starting' }`, and the command asks again every 500 ms within its 30 s; once its stop has
begun, 503 `{ error: 'stopping' }`, which the command reports. The `code` of `POST /resume` and
`/new` is the exit code the command would end with: 0 when it started; 1 for a failed launch, a busy
store (`skydeck: skydeck's database is busy; try again`) or a failure inside the server (`skydeck:
the window's server could not start it (<kind>)`, logged by kind); 2 for `prepareNew`'s refusals; 3
for a reference that names no session; 4 for the guard, the lock and the window's own "this session
is already open in the window" (11.1) — a command must print something, so none of these is a 500.
The `code` of a restore's outcome is design 7.8's: 5 when the run was stopped before it finished
(the memory check, the server's stop, its asker's connection closing, a batch in which no session
started while entries were left), else 1 when any selected session failed, was no longer offered or
timed out, else 0. A restore asked for here stops when the asker's connection closes before the
outcome: the sessions already opened go on, the rest are not started (11.4).

A refused request answers `{ error: <kind> }`: 404 for an unknown route (a server of a build before
stage C answers `/resume`, `/new` and `/restore` so, whatever text the body holds, and one before
issue #235 `POST /env-digest`: the command line takes that for "no comparison" and says nothing),
400 for a bad body (for `/env-digest` a key that is missing, not a string or not of that one form:
`body.key: missing`, `wrong type`, `wrong value`), 413 for a body over 64 KiB, which is not read on;
`GET /token/<id>` is 404 for a token the server does not know. When answering a request fails
inside the server (`ping`, `status`, the tokens, the digest or a launch throw or reject), the
answer is 500 `{ error: 'failed' }` — a restore whose answer has begun ends without an outcome
instead — the log names the error and its code, never its message (5.2), and the server goes on;
a failure while stopping is the server's uncaught error. On the command line, `ping` reports a
socket that refuses or is missing as refused, and no answer in time — or a full queue of
connections, of a server that lives — as not answering (5.1); `POST /token/drop` for a token the
server does not know is no error.

## 9. Typing into and reading from a terminal

### 9.1 Keys the page maps

xterm.js 6.0.0 turns key presses into bytes, and cancels the browser's action for a key it sends.
Two facts of its keyboard code shape this table (verified in its source, section 21): it sends
**nothing** for Ctrl+Shift with a letter (it builds the control byte only without Shift) and then
cancels nothing, so the browser's default happens; and for a plain Ctrl+V it sends `\x16` **and
cancels the key**, so the browser would never paste. So the custom key handler
(`attachCustomKeyEventHandler`) returns `false` — xterm.js then neither sends nor cancels — for
every key in this table, and the page does what the table says:

| Key | The page | Why |
|---|---|---|
| Shift+Enter | sends `\n` and cancels the key | xterm.js 6.0.0 sends `\r` whatever Shift says; Claude Code inserts a newline on Ctrl+J (`\n`) in every terminal without setup (section 21). |
| Ctrl+V | leaves the key to the browser, which pastes; the page takes the paste before xterm.js does (in the capture phase of the terminal's element), cancels the browser's own action, takes every ESC out of the text and hands the rest to xterm.js's paste, which sends it as a bracketed paste (section 21: xterm.js 6.0.0 neither cancels a paste, so the text would stay in its hidden textarea, nor filters it, so a pasted `ESC [ 2 0 1 ~` would end its own bracketed paste) | Pasting text, as in the developer's terminal. No `\x16` is sent (a page test checks it, 17.4). |
| Ctrl+Shift+V | sends `\x16` (a raw Ctrl+V) and cancels the key | Claude Code's own image paste: on WSL it reads the Windows clipboard itself (6.4); the browser's clipboard is not involved. |
| Ctrl+Shift+C | copies the selection to the clipboard and cancels the key | Copy. With `window.copyOnSelect` on (issue #184, 9.5) a selection made with the mouse is copied at its release already; Ctrl+Shift+C copies it again, the same text by the same function, with the setting on or off. |
| the window's own chords (12.9; from issue #199 Ctrl+Shift+S, the session's shell, among them) | acts on them and cancels the key | xterm.js would send nothing for them anyway, so the window takes nothing from Claude Code. |
| Alt+F4 | nothing: neither sent nor cancelled | The window closes with it (12.9). |

Every other key goes to xterm.js as it is: the bytes it sends, and the cancelling it does, are
xterm.js's own. A Ctrl+Shift chord that the window does not use keeps Edge's default in an app
window (12.9). Keys are matched as section 12.9 says. AltGr and dead keys reach xterm.js unchanged
(section 21; check W8). No kitty keyboard protocol and no `modifyOtherKeys`: xterm.js 6.0.0 has
neither; 6.1 is re-evaluated when released (20).

### 9.2 Focus and mouse

Focus reports (mode 1004) and mouse reports are what the page's xterm.js produces, sent as
`input`. They are the user's own events, not query answers (9.3): xterm.js 6.0.0 also reports
the focus by itself the moment it parses `CSI ? 1004 h` (from the program or a snapshot), and
the page drops that report. With focus reporting on, a real focus change is `input`, so a window
becomes the size owner (8.2.6) by being clicked, not only by being typed in (ruled for stage A,
plan task 28's review).

### 9.3 Terminal queries

The program's queries are answered once, by the screen side (7.2). The page's xterm.js parses the
same stream and would answer them too, so the page registers parser handlers that swallow, without
answering: DA1, DA2, DSR and CPR, DECRQM, DECRQSS, XTVERSION, the window reports of `CSI t`, and
OSC 4, 10, 11 and 12 with `?`. A test checks that the page's terminal sends nothing for each of
them (17.4).

XTVERSION is not answered in the first version. Claude Code recognises xterm.js from a reply that
starts with `xterm.js` and then changes wheel scrolling, glyph-atlas resets and link clicks
(section 21); an honest answer `xterm.js(6.0.0)` would turn that on. Whether that helps is check
W5; the answer is a one-line change in the screen side.

The colours OSC 10 and 11 are answered with are the page's (7.2). From follow-up F13 a program that
asks after a pick of Mode or Colour theme in the settings screen (12.1), or after a
change of the system's scheme, is told the colours its terminal has then. A program that asked
before keeps what it was told until it asks again: nothing tells a running program that the colours
changed — no notification of a theme change is sent to programs, which is not part of F13. Claude
Code's `/theme` has an "Auto (match terminal)" theme; its documentation (read 2026-11-18) says only
"Selecting the auto option detects your terminal's light or dark background, so the theme follows OS
appearance changes whenever your terminal does". How and when it detects — whether through OSC 11,
at a session's start or again while it runs — is not documented; W5 and W34 write down what is seen.

### 9.4 Widths

Claude Code measures text width with its runtime's `stringWidth`, ambiguous characters narrow
(section 21). The page and the screen side both use `@xterm/addon-unicode-graphemes` 0.4.0, which
gives emoji with VS16, ZWJ sequences and skin tones two columns; without a width addon 🙂 is one
column and the screen drifts. The addon is marked experimental by xterm.js; check W10 compares it
with Claude Code's own layout, and `addon-unicode11` 0.9.0 is the fallback.

### 9.5 Clipboard

A program may write the clipboard (OSC 52 with data): the page handles that with its own
write-only handler (`navigator.clipboard.writeText`), not `addon-clipboard`, and only for the
terminal that is shown in a focused window, and only up to 1 MiB of text — the up to eight hidden
terminals a page keeps attached (12.6) cannot replace the clipboard behind the user's back. A
request to read the clipboard (OSC 52 with `?`) is never answered (design 13: programs in a
terminal can write to the clipboard but not read it). From issue #199 the page has two terminal
views, the session terminals' and the shells' (12.6): the rule is each view's own, so the shown
terminal of each may write — a session's terminal and its shown shell —, and a hidden panel's
shell is shown in no view and may not. Ctrl+Shift+C, Ctrl+V and the raw Ctrl+Shift+V act on the
terminal that has the keyboard, and copy on select on the view the selection was made in, once.

**Copy on select** (issue #184; the owner's decisions of 2026-11-23: built, on by default, a switch
in Settings). While `window.copyOnSelect` is `true` (16.4, the default), a selection the user ends
with the mouse in the shown terminal is written to the clipboard at once: the same text by the same
function as Ctrl+Shift+C (9.1), once per ended selection, at the release — never at a move. It ends
at the release that ends the press which began it, wherever the release is (xterm.js follows a drag
outside the terminal, and scrolls with one past its top or bottom), so every way xterm.js's
selection takes the mouse counts: a drag, a double click (a word), a triple click (a line), a
Shift+click that extends. The press counts when xterm.js's own selection takes it (its
`handleMouseDown`'s rule, one small function of the page): the primary button, and while the
program has turned mouse reporting on, only with Shift (xterm.js uses another key on a Mac) — a
plain drag is then the program's, xterm.js makes no selection, and a program's own copy still
comes by OSC 52 as above. Ruled by the lead (R1): a press that does not CHANGE the selection copies
nothing. The page compares where the selection is before the press, right after xterm.js handled
it (cleared, a word, a line, an end moved by Shift) and at the release: a release copies only when
one of the three differs from the one before, the selection is not empty, and the terminal of the
press is still the one shown. So a Shift+click where the selection ends already, or a drag of the
scroll bar (whose press reaches the page as none at all), never writes an old selection over a
clipboard the user filled since; a drag over the text just copied is a new selection (its press
cleared it) and copies again. The places are compared rather than xterm.js's own
`onSelectionChange`, which reports neither the clearing at a press nor a release that ends where
its last report was (also after a resize or a key cleared the selection). Every press of the
primary button forgets the last one first, and the release of any button ends it, as xterm.js
ends its own; the window losing the focus (Alt+Tab in the middle of a drag, whose release it then
never hears) forgets it too. The page reads the selection at the release after xterm.js's own
release listener, which can still change it: a quick Alt+click (at most one character selected,
within 500 ms) is xterm.js's cursor move, whose arrow keys clear that character — scrolled up it
sends none and leaves the character, but ends no selection either —, and it copies nothing. No
release xterm.js hears is missed: the only listeners of the page that stop a mouseup do so in the
capture phase on the window, which keeps it from xterm.js too. A selection of blank cells is not
copied: one whose text is empty or only spaces, tabs and line breaks would empty the user's
clipboard (Ctrl+Shift+C copies whatever is selected, blanks too, as before). The scroll bar
cancels its `pointerdown`, so the browser makes no mouse event of its press at all. So nothing else writes the clipboard: not a selection the page or
an add-on makes (the search's match, 9.7: it comes with no press; and while the find bar is open
the add-on finds again by itself 200 ms after output or a resize and selects its match, which,
during a press, ends the press without a copy — xterm.js drops its own drag then), not one that
only went away (a click clears a
selection at its press, so its release finds nothing; output and a resize that clear one have no
release), not a terminal that is no longer shown, not a release with nothing selected — the
clipboard is never emptied — and not output that trims the scrollback under a selection, which
moves it, during a press the program takes. A program cannot cause a copy by its output: the
copy needs a press of the user's on the terminal and its release, which no output makes; output can
change only what an ongoing selection covers, as it can for Ctrl+Shift+C. No message, toast or mark
says that it copied; a write the browser refuses is swallowed as Ctrl+Shift+C's is. The page reads
the value from each `list` (8.2.3: `copyOnSelect`, the value the running server uses), so a change
in Settings applies to the next selection of every page of that server without a reload; a page
holds no default of its own (a list without the field copies nothing). With `false`, only
Ctrl+Shift+C copies, as before. Text in the header, the list, the cards and the dialogs is not part
of it (the browser's own selection, copied with Ctrl+C or Ctrl+Shift+C as 12.9 says), and nothing
pastes on a middle or right click.

### 9.6 Links

Ctrl+click on a URL in a terminal (an OSC 8 link, or plain text that looks like `http://` or
`https://` followed by URL characters) and a click on a pull-request link in the list or header send
`act open-link` with the URL. An OSC 8 link's visible text can differ from where it leads, so for
one whose text is not its URL the page first shows the target and opens it only on a second click.
The target shows in a bar over the top of the terminal, `this link leads to <url>; Ctrl+click it
again or click Open`, with a button **Open** before its ×. The bar lies over the terminal's first
row, so a link on that row could never get its second Ctrl+click (it lands on the bar); Open is the
other way, ruled by the owner: a click on it does what the second Ctrl+click does — the bar goes,
the link is no longer armed, the page sends `act open-link`. It opens the target the bar shows at
that moment: a first Ctrl+click on another link replaces the bar's target, and Open then opens that
one, so a target is only ever opened after the page showed it. As the ×, a mouse click on Open
leaves the keyboard where it was; pressed from the keyboard, it gives the terminal the keyboard back
as the bar goes. The second click of a double click on it acts on nothing (as on 12.7's Restore
and Not now), so a double Ctrl+click on a link the bar then covers opens nothing. Open is the
page's button (`card-button`) without room above and below its text, so a bar of one line is no
higher than with the × alone. Open takes about 65 px of the bar's width from its text, so a
target of middling length wraps onto a second line, and covers one more row, a little earlier than
before Open (a long target wraps either way). No other bar has it.
The server opens a URL only when it is at most 2,048 characters, parses as a URL with scheme `http`
or `https`, and is still at most 2,048 characters once the WHATWG URL parser has re-serialised it
(so it cannot start with `-`; percent-encoding can make it several times longer, and the
re-serialised URL is what the Windows program gets), and holds no `"` and no backslash: it becomes
one argument of a Windows program, and either can change how that program splits its command line.
Ruled by the lead: the server opens it in the user's
**Windows default browser**, where they are logged in, by running
`/mnt/c/Windows/System32/rundll32.exe` with exactly two arguments, `url.dll,FileProtocolHandler` and
the re-serialised URL (`explorer.exe <url>` is not used). That entry point opens what it is given as
the Windows shell would, a program or a `file:` address included, so the `http` and `https` check is
also what keeps a link from starting a program on the Windows side (15.5). `FileProtocolHandler`
takes the rest of the command line as it is, and WSL's interop quotes an argument only when it must,
so the URL must be one unquoted word: the re-serialised URL holds no white space and no control
character, whatever the page sent (and the server refuses one that would hold anything but printable
ASCII, so that this does not rest on the parser alone) — the parser removes tab and line breaks
everywhere and the C0 controls and spaces around the address, percent-encodes every other white
space and control character (and everything beyond ASCII) in the user name, password, path, query
and fragment, and fails a host (also once its escapes are decoded) or a port that would keep one
(IDNA maps most Unicode spaces in a host to a space, and drops U+FEFF and U+200B). With
`window.links` `"edge"` (16.4) it runs `window.edge` with that URL as its only argument instead (no
profile folder): it opens in the user's own Edge profile, not in the window's profile. When the
program cannot be started the action is refused with `the link could not be opened: the default
browser could not be started (window.links "edge" opens links in Edge)`, or, with `"edge"`, with
`the link could not be opened: Edge could not be started`. That covers only a start that fails on
the WSL side (the program is not there, interop is off): once interop has started it, what Windows
does is not seen, so a start that Windows refuses afterwards (privilege management) or a browser
that opens nothing leaves the action done and the key bar empty. The page itself never navigates
away: it cancels drag and drop over the window, which would otherwise open a dropped file in place
of the page. Whether a link opens in the user's default browser, logged in, is check W12.

### 9.7 Find

Ctrl+Shift+F opens a find bar over the terminal (`@xterm/addon-search`): it searches the page's
copy of the scrollback, which after a snapshot is the screen side's (5,000 lines). From issue #199
each terminal view has its own find bar: Ctrl+Shift+F opens the one over the terminal that has the
keyboard, the session's terminal or its shell (12.6).

## 10. What the server keeps

### 10.1 In memory, and the tick

In memory only:

- the latest rows (design 7.4's list model, through `loadRows`) and each page's view model;
- per terminal: the keeper connection, its `hello`, the screen side, the record number, the last
  park, the expected and the shown session, the slot, the state (starting, running, ended, lost),
  the exit, the attached pages and the size owner;
- per page: the socket, window id, focus, selection, view state, attached terminals, queue size,
  last input time;
- the last status the server saw in each live-session file (10.3);
- a running restore (12.7).

Nothing of a terminal is stored but a slot moved by hand, or given to it when it waited for one
(follow-up F37, issue #189, 7.6: `window_slots`, 10.2) and, from follow-up F44, whether its slot is
withheld (`window_slots_withheld`): a server restart rediscovers terminals from
`<runtimeDir>/terms/` and their keepers' `hello`. Follow-up F42: once a move made Open's order the
server's, every refresh that worked
takes the order drawn then as the kept one (`window_open_order`, 12.1), and the restore memory takes
it too (design 7.8); neither runs once the stop began, and neither makes a refresh count as
failed.

The **tick**, every second: read the live-session files (`readLiveFiles`, cheap) for state changes
and turn ends (10.3); check the keep-alive. Every second tick: the refresh every command runs
(design 5.3: ingest, reconcile, transcript scan, lock sweep), the automatic pull-request refresh
(design 7.3) for the sessions the pages list, a round of the tickets' statuses (below, from
follow-up F19), and a reload of the rows when that refresh saved
something, a live file or its trust changed, another process committed to the store
(`Store.dataVersion()`), or a minute passed — the interactive list's rule — or when a row's last
holding that was alive at the last load is gone now (stage B, ruled 2026-11-15): a session's end
event can be ingested before its process exits, `ended-unexpectedly` (design 6.3) and a window end
judged on it (12.4) need that process gone, and an exit after the live file went moves no change
mark, so without it the mark would wait for the minute. A /proc read that fails, or a boot id that
cannot be read, is not taken for gone (design 5.5). The server then sends
`list` to every page whose view model changed. An edit a page made (12.5) does not wait for that:
the server's own writes move no change mark, so after one the server loads the rows again and
sends the lists at once, within the pages' once-a-second rule, and so does a pull-request fetch
of 12.5 that saved something or failed after it may have; a reload that fails is logged by kind
and left to the next refresh (stage D, plan D7). Follow-up F44: after such a reload, before the
lists go out, and after every refresh that worked, the server sets the numbers of parked sessions'
terminals (7.6). A tick that fails is logged and shown once to the
pages; the next tick tries again. The server's store connection checks the schema version at the
start of every write transaction, and before every write that is a single statement; when the
store is newer than the server knows (a command of an updated checkout migrated it, 16.5), the
write is not made and the server stops (5.5) with `bye "skydeck was updated; run skydeck window"`.
A tick between the migration and the next write therefore writes nothing into the migrated store.

**The tickets' statuses** (follow-up F19, design 7.3), in the same second tick, beside the pull
requests' refresh. The server keeps the sessions the pages listed since its last round and takes
their ticket addresses — each row's `ticketStatus.url`, there only when a provider takes the
address (12.5) —; while no read runs or waits it starts a round: it reads the cached rows again,
keeps the addresses that are due — never tried, or last attempted more than `ticketRefreshMinutes`
ago (10 by default), or, for a status whose category is `done` or `closed`, more than 12 hours ago
— and reads them: the GitHub issues first, in batches of their own through `gh`, then the
configured programs one after the other, at most 5 of them in a round (the rest is due again at the
next one). While a read runs or waits the listed sessions are kept for the next round. A read that
was asked for — a ticket set or changed (`act ticket`), the ticket dialog's ↻ (`act
ticket-refresh`) — does not wait for the tick: it runs in the background at once, whatever the
age, and so that no more than one status program runs in the server at a time, whoever asked, the
reads asked for while one runs wait for it and then run together. Each saved result makes the
server load the rows again and send the lists, as an edit does (within a second). Nothing is read
for a session no page lists, and nothing at all for an address no provider takes. The server reads
`ticketStatus` and `ticketRefreshMinutes` from the file at its start only (16.4; from follow-up F36
a change of `ticketRefreshMinutes` in the settings screen applies at once, 12.13); its stop aborts a running read
and saves nothing more of it.

**The check for a newer skydeck** (follow-up F38, 16.5). Every second, after the keep-alive, the
tick offers the checker a turn. With `window.updateCheck` `"15min"`, `"hourly"` (the default) or
`"daily"` (read at each tick, so a change in the settings screen applies at once) it starts a check
in the background, never delaying the tick or the server's start, when none runs, no update from
the window runs or is being started (milestone 2), and this server has made no check yet — the
first tick is part of the start, so every server start checks — or its last one ended the value's
wait ago or more by the wall clock — 15 minutes, an hour, 24 hours (`CHECK_EVERY_NS`, the owner's
decision of 2026-11-24) —, or the clock stepped back behind it; after a check that failed — its
fetch failed, a git call of its look failed or timed out, or the check itself threw (a git that
could not be started) — the wait is `RETRY_AFTER_FAILURE_NS`, one hour (the owner's decision of
2026-11-22), and never longer than the value's own wait: 15 minutes with `"15min"`
(`retryAfterNs`). So `"hourly"` is: at every start, then every hour from the last check this
server made, a Check now included. A change applies at the next tick: changed to a shorter wait, a
check due by it is made at once; to a longer one, the next check waits for it from the last one.
Why every hour by default: an update restarts the server, which checks at once and then waits; with
a day's wait and several merges a day, the owner found each newer version first by Check now; a
check is one quiet fetch of a small repository. With `"off"` no check
starts by itself; a server that finds a stored outcome of its checkout looks once without the
network at its first tick, so that a notice does not outlive an update made by hand. A server
sends no stored outcome before its own first check or look has ended. The checker's own promises
each end in a catch that logs the failure by kind, so nothing it does can end the server; the
server's stop ends a running check or look (its git call gets SIGTERM, then 2 seconds, and no
further one starts, 16.5) before the store is closed.

**The environment hint** (issue #234, 5.2). Right after the update check, every second, the tick
offers the hint a turn; it looks at the startup files of the login shell (their dates only) at
its first turn and then once a minute, counted on the clock that cannot step, and tells every page
when what it shows changes. A look that fails (a busy store) is logged once per run of failures
and tried again a minute later.

Cost, from step 1's measurements: an idle refresh is about 16 ms at 3,000 recorded sessions and
about 60 ms when 3,000 transcripts are listed; at one every 2 seconds that is under 3% of one core.
A headless terminal with 5,000 lines of scrollback is about 15 MB (measured: 25 MB at 10,000
lines), so ten terminals cost about 200 MB.

### 10.2 In the store

**Migration 2** (lands with stage B, 19):

```sql
CREATE TABLE attention (
  session_id      TEXT PRIMARY KEY,
  turn_ended_seq  INTEGER,  -- order of the latest turn end the server saw (10.3)
  turn_ended_ns   INTEGER,  -- its time, for display only
  seen_seq        INTEGER,  -- order of the latest moment the user saw the session (12.4)
  window_end_seq  INTEGER,  -- order of the latest end of a window terminal holding it, the
  window_end_ns   INTEGER   -- session then being marked ended-unexpectedly (12.4); its time
);
```

**Order is a counter, not a clock.** Whether a turn ended after the user last saw the session is
decided by the `*_seq` columns, never by times: `statusUpdatedAt` is Claude Code's clock and
`seen` would be the server's, and the wall clock of a WSL machine steps back (about 1.8 s every
32 s, design 7.6), so a short turn that ended right after a look could seem to have ended before
it. Each write takes the next value of the `kv` counter `attention_seq` in the same transaction.
The times are kept to show ("finished 2m ago") and for one test of identity: `turn_ended_ns` is
also compared with the time the session's idle status began, and a turn end older than that status
belongs to an earlier run (12.4). Within one run the two are the same value, so no order is ever
read from two clocks.

**The next value** (stage B's plan, B2) is one more than the larger of `attention_seq` and every
`*_seq` stored in `attention`: a counter that is missing, or whose value is not a canonical decimal
whole number below 2^53 (`abc`, `09`, ` 9 `, `1e3`), counts as 0, and after the write it holds the
last value given. So a counter that was deleted, damaged or set back can never make a later
observation look earlier than a `seen`. One write is one transaction, and inside it each session's
observations take their values in the order turn end, window end, seen (B3): a turn that ends while
the user looks at the session is seen after it ended, never "finished".

These are skydeck's own observations, not the user's data (design principle 6); a row is written
the first time one of them is known and never removed.

**Migration 3** (follow-up F18, the ticket of a session, design 7.1 and 12.5):

```sql
ALTER TABLE session_meta ADD COLUMN ticket_url TEXT;  -- F18: the ticket the user set, its address; NULL for none
```

The first `ALTER TABLE`: it adds one nullable column and nothing else, so every row keeps its values
(the column is NULL in each) and a reader of schema 2 still reads `session_meta` (its rows carry one
column more). The column holds the address as `readTicket` gave it (an `http` or `https` link the
window may open, a key already filled into `ticketUrl`), never the text as typed: a later change of
`ticketUrl` moves no stored ticket. Like every migration it runs in one transaction with its `kv`
update, the version read again inside the write lock. **An older skydeck refuses it**: from then on
an older skydeck refuses the database at its open ("written by a newer skydeck", exit 1), a server of
an older checkout still running stops at its next write (10.1's guard), and nothing removes the
column. The way back is the copy the store keeps before a migration (design 9.2, follow-up F21;
install.md, "Going back").

**Migration 4** (follow-up F19, a ticket's status, design 7.3 and 12.5):

```sql
CREATE TABLE ticket_status (
  url          TEXT PRIMARY KEY,  -- a ticket's address (F19), as a session's ticket gives it
  status       TEXT,              -- its status' text; NULL until a read succeeded
  category     TEXT,              -- todo | doing | review | blocked | done | closed; NULL for none
  ok_at_ns     INTEGER,           -- the last read that succeeded
  tried_at_ns  INTEGER NOT NULL,  -- the last attempt
  error        TEXT               -- the last attempt's failure; NULL after a success
);
```

It only adds a table, so every other table keeps its rows as they were and a reader of schema 3
still reads them. A row is made at the first attempt to read an address, and never removed: an
address no session uses any more keeps its row (a few bytes). A read that succeeded sets `status`,
`category`, `ok_at_ns` (equal to `tried_at_ns`) and a NULL `error`; one that failed sets only
`tried_at_ns` and `error`, so that the last status and the time of its read stay. Like every
migration it runs in one transaction with its `kv` update, the version read again inside the write
lock. **An older skydeck refuses it**, as for migration 3: from then on an older skydeck (one of
schema 3, F18's) refuses the database at its open ("written by a newer skydeck … update skydeck",
exit 1), a server of an older checkout still running stops at its next write (10.1's guard), and
nothing removes the table; the way back is the copy kept before the migration (design 9.2,
install.md "Going back").
`test/store/migration-4.test.ts` migrates a filled schema-3 database and compares every value.

**Migration 5** (follow-up F44, a session's parking, design 7.1):

```sql
ALTER TABLE session_meta ADD COLUMN parked_at_ns INTEGER;  -- F44: when the user parked the session; NULL for none
```

As migration 3's, it adds one nullable column and nothing else, so every row keeps its values (the
column is NULL in each) and a reader of schema 4 still reads `session_meta` (its rows carry one
column more). The column holds the time the session was parked (design 7.1: the later of the clock
and one nanosecond after the last input known then), never cleared by itself: whether the session
is parked now is derived, as Done is. Parking writes it and clears `done_at_ns` in one statement,
marking done clears it in the same way, so a row has at most one of them. Like every migration it
runs in one transaction with its `kv` update, the version read again inside the write lock, after
the copy the store keeps before a migration (design 9.2, follow-up F21). **An older skydeck refuses
it**, as for migrations 3 and 4: from then on an older skydeck (one of schema 4, F19's) refuses the
database at its open ("written by a newer skydeck … update skydeck", exit 1), a server of an older
checkout still running stops at its next write (10.1's guard), and nothing removes the column; the
way back is the copy kept before the migration (install.md, "Going back").
`test/store/migration-5.test.ts` migrates a filled schema-4 database and compares every value.

**Migration 6** (issue #207, the order of one process's events, design 5.2 and 5.3):

```sql
ALTER TABLE events ADD COLUMN uptime_cs INTEGER;  -- #207: /proc/uptime at the event in centiseconds, which orders one process's events; NULL for none
```

It adds one nullable column and nothing else, as migration 3 did: every row keeps its values (the
column is NULL in each; nothing is filled in afterwards) and a reader of schema 5 still reads
`events`. The column holds the machine's uptime when the event was stamped: the hook's `uptime`
key (design 5.2), and for the server's own events (the window's end, 12.10; reconcile's
`observed`, design 5.4) its own read of /proc/uptime. It is never shown: it only orders the events
of one process (design 5.3 "Order"), whose stamps a wall clock that stepped back can invert. **An
older skydeck refuses it**, as for migrations 3 to 5, and the way back is the copy kept before the
migration (design 9.2, install.md "Going back"). A spool file with the new key, read by an older
skydeck still running, parses as before: the key is not one it knows, and those are ignored.
`test/store/migration-6.test.ts` migrates a filled schema-5 database and compares every value.

**Migration 7** (the mark unread, 12.4):

```sql
ALTER TABLE attention ADD COLUMN unread_seq INTEGER;  -- order of the latest time the user marked the session unread (12.4); NULL for none
ALTER TABLE attention ADD COLUMN unread_ns INTEGER;  -- its time, for display only; NULL for none
```

It adds two nullable columns and nothing else, as migration 3 did one: every row keeps its values
(both columns NULL in each) and a reader of schema 6 still reads `attention`. `unread_seq` takes the
next value of the counter, as every `*_seq` (the next value counts it too), and `unread_ns` the
server's clock, shown only (`marked unread · 2m`): a session is unread while its `unread_seq` is
greater than its `seen_seq`, or no `seen_seq` is stored, by the counter as the other marks. In one
write the unread comes after a turn end and a window end and before a seen (B3's order). The two
columns are set NULL again only for a done session (12.4: a done session needs nothing), so that
an undone later does not bring the mark back; the row stays. **An older skydeck refuses it**, as
for migrations 3 to 6, and the way back is the copy kept before the migration (design 9.2,
install.md "Going back"). `test/store/migration-7.test.ts` migrates a filled schema-6 database and
compares every value.

`kv` entries (no migration; `kv` is free text):

| Key | Value |
|---|---|
| `window_secret` | The secret (15.2): 32 random bytes, base64url. Created on first need, inside one transaction (only one server runs, 5.2, but `--print-url` and the first server may race). A stored value that is not 32 bytes in canonical base64url is replaced as if absent: it could prove nothing, and a page that held a key from it gets 4003 and asks for a new launch (8.2.2). |
| `window_server` | The lock of the one server (5.2). |
| `window_runtime_dir` | The runtime directory the server uses (4.2); kept while any keeper lives, so that commands and the next server find it; a record whose directory is missing or holds nothing alive is replaced at the next server start. |
| `window_alarm` | The time a used launch token was presented a second time (8.2.2); cleared by `--new-secret`. Launch tokens themselves are never stored. |
| `window_launching` | The lock of the one command that starts Edge (5.1). |
| `attention_seq` | The counter above. |
| `window_restore_dismissed` | The boot id whose restore the user dismissed with "Not now" (12.7): written only when it is the earlier boot the banner offers; while it names that boot the banner is not shown. |
| `window_pages_open` | `1` while the server has pages connected (5.1, plan C20): each refresh that works makes it agree with the server's page count, the first one after the start whatever the store holds; at an orderly stop the server writes it once more as its pages are, and when it dies it stays as the last refresh left it, so that the next server knows that a window may come back (ruled by the plan owner, plan task 74). |
| `window_favourites` | The new form's favourite flags (12.6, follow-up F15): a JSON array of their texts, in the order they were added, at most 12; absent while there is none (the last one removed takes the entry away). One write is one transaction that reads the list first. A value that is not such an array is read as no favourite, and of an array only the entries 12.6's rule takes are read; the next save writes the list afresh. An older skydeck reads only the keys it knows and leaves this one alone. |
| `window_slots` | Follow-up F37 (7.6): the slots moved by hand, a JSON object from terminal id (12 lower-case hex characters) to slot 1–9 or, from follow-up F42, null (a slot a move took away; only a move writes one), holding every live terminal whose slot is not the one of its keeper's meta; absent while there is none. Written whole at a move (before it is applied, in one transaction with `window_open_order`), when a moved terminal's slot is freed at the end of its program (follow-up F43, 7.6), at the close of a moved terminal, at a `hello` that changed an entry, from follow-up F44 whenever the withheld terminals change (with `window_slots_withheld`, in one transaction: a terminal that enters loses its entry, one that leaves gets one when its slot is not its meta's, 7.6), and when a free slot is given to a terminal that waits (issue #189, 7.6: before it is applied, with `window_slots_withheld` and, when an order is kept, `window_open_order`, in one transaction); pruned to the terminals listed or being found. A write that failed outside a move is tried again after the next refresh (7.6). Read tolerantly: an entry with another key or value is left out. An older skydeck leaves it alone and goes by the meta slots. |
| `window_env_hint_dismissed` | Issue #234 (5.2): the modification time of the startup file whose hint the user closed with ×, decimal ns: the bar shows again only for a file modified later. Written at the ×, never removed (a server with a fresh environment has a copy time later than it, so it no longer matters). Read tolerantly: a value that is not decimal ns reads as none. |
| `window_env_diff_said` | Issue #235 (5.1): what `skydeck window` said last about the variables this terminal has that its running server's copy lacks, as JSON `{ "server": <the server id of 8.3's ping>, "names": [<name>, …] }`, the whole sorted list (not the 12 shown). Names only, never a value or a hash. Written after the line is printed, only when there was a difference; never removed. The line is not said again while the stored value names the same server and the same names; any other value (absent, not such a record, another server, another list) lets it speak and is replaced. Read tolerantly; a store that cannot be read or written does not hold the line back. |
| `window_slots_withheld` | Follow-up F44 (7.6, 12.15): the terminals whose slot the server withholds (their sessions are parked), a JSON array of terminal ids (12 lower-case hex characters) in id order; absent while there is none. Written whole with `window_slots`, in one transaction, at every write of the slots outside a move (a move's own write leaves it alone), a free slot given to a terminal that waits too (issue #189); pruned to the terminals listed or being found. Applied at each `hello`: such a terminal takes no slot. Read tolerantly: what is not a terminal id is left out. An older skydeck never sees it: after migration 5 it refuses the database. |
| `window_restore_order` | Follow-up F37, F42 (design 7.8): the order the sessions last had under Open in the window, a JSON array of at most two parts, the newest boot first, each `{ "bootId", "order": [<session id>, …] }`: Open's drawn order (done ones shown) in that boot, with each session that left Open while still a restore's candidate put back after the nearest earlier session still there; at most 500 ids a part. The server takes Open into its own boot's part after each refresh that worked and after a move, writing only when that changes it; nothing changes while Open is empty, so a reboot that ends the keepers first cannot empty it. Read tolerantly: a part F37 wrote, `{ "bootId", "sessions": { <session id>: <slot> } }`, is read as its sessions in the order of their slots. The command's restore reads it too. A limit: an F37 skydeck reads an F42 part as none, restores in list order and drops the part at its next write. |
| `window_open_order` | Follow-up F42 (12.1): Open's kept order, a JSON array of session ids (at most 500 read, each once); absent until the first move by hand, and while it is absent Open is computed and nothing is written. Written whole at a move (with `window_slots`, one transaction), when a free slot is given to a terminal that waits while an order is kept (issue #189, 7.6: its row at its slot's place, with `window_slots`, one transaction) and, from then on, at every refresh that worked where Open's drawn order changed (the freeze): the drawn order with done ones shown, plus the place held for a process's next session after `/clear`, an in-session `/resume` or a fork in that process (12.9; at most one per running process). A refresh that sees Open empty and holds no place removes it: the kept order ends. A failed write is logged once by kind and tried again at the next refresh. Read tolerantly. An older skydeck leaves it alone; a limit: after a switch back to a version before F42 and forward again, the old kept order wins over the older version's moves until the next move or until a refresh sees Open empty (7.6). |
| `window_update_check` | Follow-up F38 (16.5): what the window's server's last look for a newer skydeck said, as JSON: `{ v: 3, root, lookedAtNs, checkedAtNs, fetchedAtNs, failure, head, headVersion, outcome }` — `root` the checkout it looked at (its real path: one database serves every checkout of the user), `checkedAtNs` when the last check ended, whatever it found (null: none yet), `fetchedAtNs` when the last fetch that worked ended (null: never), `failure` `{ atNs, line }` while the last check failed, `head` HEAD's full id at the look, `headVersion` its version (`0.9.16`, or `0.9.16+2` past the tag; null when it has none, or with no `head`), and `outcome` one of `{ kind: 'cannot', line }`, `{ kind: 'current', line }` and `{ kind: 'available', upstream, count, from, to, fromVersion, toVersion, notes, moreNotes, others, otherCount, upgradesDatabase, blocked }` (`fromVersion` and `toVersion` the two commits' versions, each null when not known; `notes` each `{ title, paragraphs }` as the look read them, `others` the subjects; 16.5 "What an update brings"). Written by the server only, after each check and look; read by it and by `doctor`. Every line in it clipped to 300 characters, a note's title to 120 and its text to 600. A value that is not exactly such a record is read as none, and so is one of another root, which the next look writes over. Its `v` is 3 since the versions (2026-11-25; 2 brought the notes of what is new the same day): a record of version 1 or 2, a shape before, reads as none (the server then makes its own check, `doctor` says `never checked`), and the code before reads a record of version 3 as none; no migration. |
| `window_update_run` | Follow-up F38 (16.5, "Update now"): the one update started from a window, as JSON: `{ v: 1, root, state, to, atNs }`, and `line` for `failed` — `state` `applying` (written by the server that starts the updater), then `applied` or `failed` (written by `skydeck update --from-window` once the merge's outcome is known, before the window is brought back; nothing after it), `root` the checkout (its real path), `to` the commit the window listed, `atNs` when it was written, `line` the command's line without the bring-back's tail, clipped to 600 characters. Read and removed by the next server of that checkout (its result), or by the server whose updater ended while it ran; an entry of another root is left as it is. A value that is not exactly such a record is read as none. |
| `window_carry_over_since` | Follow-up F40 (design 7.1): the server's clock at its first start with F40 on this store, a decimal number of nanoseconds (canonical: no sign, no leading zero). Written at the server's start, before its first tick, in one transaction that writes only when there is no usable entry; when that write fails, the tick tries again once a second until it works. A usable entry is never changed or removed. Without one, and with a damaged one (replaced by the next try's time), no `clear` link makes an offer. |
| `window_carry_over:<session id>` | Follow-up F40: `carried` or `dismissed`, the answer to the offer of that new session; its existence alone ends the offer (a damaged value reads as answered). Removed at the server's start, after its first tick, for a session that has a row, does not run and that the list would not show even with done sessions shown; an entry whose session has no row is left. |
| `window_carry_over_ticks` | Follow-up F40: the ticks of the last `carry-over` that was written, a JSON object of booleans `label`, `group`, `ticket`, `note`, `prs`, `done`, the starting ticks of the next offer. Each member is read alone: anything but a boolean is that member's default (label, group, ticket and done ticked, note and pull requests not). A carry over writes the act's ticks over the offered checkboxes and keeps the stored ones of the others. Never removed. |

### 10.3 When a turn ends

A turn ends when a holder's live-session file changes its `status` from `busy` or `waiting` to
`idle`, the file still naming the same session and the same process (pid and process start). The
server sees that at its one-second look and records, for that session, the next `attention_seq` as
`turn_ended_seq` and, as `turn_ended_ns`, the idle file's status time: its `statusUpdatedAt`, else
its `updatedAt`, else the time the server saw the change. When the file has one of the two, that is
exactly the time the look keeps for the file (stage B's plan, contract 2.5's `sinceNs`), so that it
can be compared for equality with the status time the session shows (12.4), never across two clocks.
A session with several holders (a duplicate) records the latest status time among its idle holders
(stage B's plan, task 52): never earlier than the time the session shows, also when a look missed
one holder's idle file and sees it end later.
When the session is being seen at that moment (12.4), the same write sets `seen_seq` to a later
value, so a turn that ends in front of the user is never "finished". A session marked unread
(12.4) is being seen only by a coming back: a page that stays on it since the mark is not seeing
it, so a turn that ends then shows `finished`.

`busy` to `waiting` is not a turn end (a dialog opened inside the turn). A file that names another
session than at the last look (`/clear`) starts over. A look that cannot read a file (it is being
rewritten, or the read fails) keeps the last status seen as the baseline; only a file read whole
and parsed moves it. The first look after the server starts only sets the baseline: a turn that
ended while no server was running is not recorded (a known limit; 12.4).

The look keeps one **baseline per pid** (stage B's plan, B4): the last file of that pid read whole,
parsed and trusted (design 5.5: its `pid` and `procStart` are a running process). A file not read at
a look — being rewritten, unreadable, untrusted, or `/proc` could not be read — keeps its baseline;
a file read is the new one. A baseline is dropped when its pid is gone and no file of it was read at
that look: `/proc` says the pid has no process, or a process with another start (a pid taken by
another program, whose baseline would otherwise keep a dead holder's `waiting`, so that the session
would ask until that program ends). The statuses attention reads (12.4) are the baselines', so a
file being rewritten does not make a mark blink. The rule is pure, `isTurnEnd` and `lookAt` of
`src/claude/terminal.ts` (4.3); the server reads the files and asks `/proc`.

**A busy store** (stage B's plan, B11; 14). The look writes this look's turn ends (12.4: with the
`seen` of a session being seen) in one transaction. A store another process keeps locked refuses it
after the server's 250 ms: the write is kept, and the next look tries the kept writes again first,
in their order, each as an entry of its own, then its own. Nothing is folded but two turn ends of
one session, the later kept: a kept `seen` folded into a later turn end would make that turn seen although the user
had left. The baselines move on, so a turn end is neither lost nor recorded twice. While writes are
kept, a refresh's window ends (12.4) and the `seen` that a hold or a typing brings are put behind
them, and the store is not tried again before the next look: a busy store costs its 250 ms once a
second at most, never at every key press. Any other refusal of a write — the counter at 2^53 − 1
(10.2), a damaged table — is logged by its kind and dropped, not kept; a `seen` that would still
clear a mark is made anew at the next look, or the next key that begins a seen, while the hold
lasts, and each such try is refused at once. A live file's time that no INTEGER column holds (past
2^63 − 1 ns, from the year 2262 on) is taken as unknown, so that one foreign file cannot make the
write of every session fail. The marks are read from the
store once, at the first look that can, and then follow from what each write returns; a read that
fails for another reason than a busy store (one damaged row makes every read of the table fail, and
so does a schema version 2 without the table) leaves no marks from the store, logged once by kind:
the list goes on, and a session that asks still shows it, from its live file. A store migrated under
the server stops it (10.1).

**Decided against: a `Stop` hook** (design 16 had planned turn hooks for step 2). The live-session
file already says when a turn ends, for every session, including those running outside the window,
and it needs no new settings entry. A `Stop` hook would add one hook run per turn, and since the
hook writes its input unchanged into the spool (design 5.1: it interprets nothing) and the input of
`Stop` carries `last_assistant_message`, the assistant's final text (documentation, section 21), it
would also need a second exception to principle 4: assistant text in the spool until ingest drops
it, at every turn, for a fact skydeck already has. So:

- `install` adds no hook entries in step 2; the settings entries stay `SessionStart` and
  `SessionEnd` (design 5.1);
- `uninstall` removes what it removed in step 1;
- `doctor`'s hook check is unchanged.

`Notification` and `UserPromptSubmit` are not hooked either: "asks something" is the live file's
`waiting` status (12.4), and the start of a turn is its `busy`.

## 11. Resume, new and restore in the window

### 11.1 One implementation

The window starts sessions through exactly the functions the commands use, so every rule of
design 7.6–7.8 holds unchanged: the session's own launch command rewritten by the flag table,
`claudeCommand`, never an added permission flag, the label passed as the name, the guard on
freshly refreshed rows (`prepareResumeById`), the refusal without a boot id, the lock and its
release and renewal rules, the start-event rule (`resumeStarted`), the memory check and batches of
restore.

One rule is added for the window's own terminals (ruled by the plan owner, review of plan task
32): a resume from the window is refused — "this session is already open in the window", before
the lock, nothing opened — while the window has a terminal for the session whose program may still
run (starting, running, reconnecting, a newer keeper), whatever the lock says. A terminal's session
is the one it shows, or while it shows none the one it was opened for. The lock alone does not
cover it: claude can wait at a dialog before its `SessionStart` for longer than the lock holds, and
the guard then sees no holder; step 1 accepts that hole only for terminals it cannot see.

Five changes to step 1's code make that possible, with no change of behaviour for the commands
(4.4 lists every change step 2 makes to step 1's code, with its stage):

- **Starting a prepared launch** (`launchPrepared`, in step 1 in `src/cli/launching.ts`) moves to
  `src/sessions/launch.ts` and takes the `Terminal` to open with as a parameter. The command line
  keeps choosing the terminal (`--here`, `--tab`, configuration: `launchWhere`, all that stays in
  `src/cli/launching.ts`) and printing the lines; the server passes the window terminal (11.2) and
  shows the lines (12.6). The flag warnings, the printable
  fallback command, and `settleFailedLaunch` (which releases the lock, and for `new` removes the
  label and group, only after a definite failure with nothing printable) are the same code.
- **`prepareNew`** takes the directory as a parameter instead of reading the current directory.
  The command passes `platform.cwd`; the window passes the directory chosen in the form (12.6).
  `prepareNew` refuses one that is not absolute or not an existing directory, as a usage error,
  before it stores anything.
- **`LaunchSpec`** (`src/terminals/types.ts`, in step 1 `{ cwd, argv }`) gains `sessionId`, `kind`
  (`resume` or `new`), the lock value the launch took (or null), the deadline of 7.1 and the label,
  which `launchPrepared` and `runRestore` fill in (`launchSpec`) and pass to `openSafely`. One
  function computes the deadline, `startDeadline` in `src/sessions/launch.ts`: for a resume, the
  time in the lock's value plus `LOCK_TTL_NS − LOCK_START_TOLERANCE_NS`; for a new session, the
  clock when `prepareNew` ran plus the same (`PreparedLaunch` records that time as `preparedAtNs`,
  and the label as `label`). The `here` and `wezterm` adapters ignore the new fields; the window
  terminal needs them for the keeper's spec (11.2).
- **Restore planning** moves out of `src/cli/commands/restore.ts`, where `plan()` is private (the
  boot-id refusal, `buildList`, `flatRows`, `planRestore`), into `src/sessions/restore.ts` as one
  function the command and the server share. It also returns the earlier boot and the time of its
  last event, which `planRestore` computes and today keeps to itself: the banner shows that time as
  the last activity before the restart (12.7) — the stop itself is not recorded.
- **`runRestore`'s hooks** (`src/sessions/restore.ts`), optional, which only the server passes;
  without them a restore runs as in step 1. `refuse` is asked before the guard: the window's
  "already open" above, so that a restore opens no second terminal for a session the window is
  starting. `gone` is asked at every look of the wait for each session whose start is not seen:
  a session whose window terminals have all ended, were lost, were not started or were closed is
  reported `failed <short>: <reason>` at once and restore's lock (its last renewed value) is
  given back, instead of being waited for until `restoreStartTimeoutSeconds`, as a tab must be.
  A `signal` lets the server end the run at its next step (its own stop, or the command that
  asked for it going, 11.4): no further entry is prepared or opened, the wait ends at its next
  look, the sessions still waited for are reported `timed out` (their locks stay: their terminals
  may still start them), then one line `stopped: <reason>`, then the rest `not started`. The
  signal stops the run only when it is seen while the stop changes something — a session the wait
  would still wait for, or an entry not opened; otherwise (every session started, or the wait's
  time ran out at that look, with no entry left) the run ends as it would have. The fourth hook, a stop after a batch in which no session started, is 11.3's. Each report line also
  names the session it ends and how (started, timed out, failed, not started, handed off,
  printed), and the outcome says whether a hook stopped the run.

### 11.2 The window terminal

`Terminal` (design 7.6 "Where") gets a third adapter, `window`, with `opensTabs: true`. It lives
in `src/window/` (4.3) and exists **only inside the server**: no other process opens a terminal of
the window, and nothing hands the server a launch to run (8.3); the `Terminal` type's names gain
`window`. Its `open(spec)` spawns a keeper (7.1) with the spec's launch, session id, kind, lock
value and start deadline (11.1), the first size (8.2.6) and the next free slot (follow-up F44: also
for a parked session, whose terminal gives that slot up in the same synchronous step: right after
the spawn is called, before it is awaited, the server sets the numbers of parked sessions'
terminals, 7.6; a throw there is ignored and the spawn is always awaited); claims it, sends
`G` on its `hello`, and resolves on what comes back:

- `T` (8.1): `{ ok: true }`; the program runs, and the terminal is tied to its pid and process start
  (7.5);
- a keeper that cannot be started at all (python3 missing, a socket path too long, a spawn error):
  `{ ok: false, timedOut: false }` with the reason — no keeper runs;
- `X` with `notStarted`, or a keeper that ends before `T`: `{ ok: false, timedOut: true }` with
  "not started: <reason>" — nothing was started, the terminal stays listed with its exit and offers
  Resume, and its exit gives back the lock (7.8);
- no `hello`, or no `T` after `G`, within 5 seconds, or the server stopping while the keeper starts:
  `{ ok: false, timedOut: true }`. The keeper may still start the program before its deadline; a
  later server that finds it runs the guard first (7.3), and this server keeps the terminal and
  shows it when `T` comes.

So a failure behaves as a failed tab does in step 1 (`settleFailedLaunch`), with one rule of the
window's own (ruled by the plan owner, stage A's plan task 21): `timedOut: false` (step 1 then
prints the command to run by hand) is answered only for a launch for which no keeper process was
ever started (python3 missing, the socket path too long, the registry refusing before it spawns) or
whose keeper is known dead with no terminal left (it ended at start). Every other failure takes the
timeout's path: no command — a keeper may run, and a hand-run `claude` could start the session
twice, or the terminal offers Resume itself — and the lock and the label stay; the terminal's exit
gives them back when its program never started (7.8).

**The permission hook** (the fork, 8.2.10). Every launch in a window terminal gets one
`--settings` right after the program, which names `<stateDir>/permission-hook.json` (4.2). Claude
Code takes the last `--settings` it is given as a whole, so a launch that has the user's own
`--settings` (a file or JSON text) gets instead a copy of it with the hook's group added,
`<stateDir>/hook-settings/<terminal id>.json`, and the user's own value is kept beside it
(`.flag`). The user's flag is removed from the arguments; when several were given, only the last
counts, as for Claude Code. A copy is made at launch and does not follow later edits of the user's
file. When the user's settings cannot be read the launch keeps them as they were, without the
hook, and the log says so. The recorded launch (design 7.5) maps these values back, so the store, `show`, `ls
--json` and the resume command never hold the window's file, and a resume or restore
in the window adds the hook again, once. A session started outside the window (`--here`) has no
hook.

Issue #199: a terminal opened for a restart (12.10, 7.6's hold) carries the held terminal's
session's shell, if it has one that is not being ended: right after `take` gives it the held
number, in the same synchronous step, the shell is moved to it (`moveShell`) and its id goes into
the new terminal's meta as `shell` (7.1, 7.10).

### 11.3 In the window

- **Resume.** Enter on a selected session that is not running, a double click, "Resume here" on
  the resume card, or Enter in the switcher: `act resume` → `prepareResumeById` → `launchPrepared`
  with the window terminal. The new terminal gets the next free slot and is selected, with focus in
  the terminal. The answer's `lines` (flag warnings; on a refusal the guard's message, such as
  `<short> is running (pid <n>)` or `is being resumed (<n> s ago); try again in <m> s`) are shown
  on the card. Issue #188: `Start` of the card's `Other flags…` (12.6) is the same `act resume`
  with the field's text as its `flags`, resumed with those flags in place of the recorded ones
  (design 7.6 "Other flags"); its answer's lines are shown in that form, not on the card.
- **New.** The form (12.6) → `act new` → `prepareNew` with the chosen directory → `launchPrepared`.
- **A window terminal that fails unexpectedly** (its `open()` rejects or throws, for a resume or a
  new session) is answered as an open that timed out (11.2): the window terminal may already have
  a keeper, so no command to run by hand is shown — a hand-run `claude` could resume the session
  twice — and the lock and the label stay. The failure is logged once by its kind ("the terminal
  failed unexpectedly (<kind>)" on the card), never its message (ruled by the plan owner, review of
  plan task 32).
- **Restore.** The banner (12.7) → the shared restore planning (11.1: design 7.8's set and preselection, on rows
  refreshed just before, which never holds a parked session (follow-up F44: it stays ended, and is
  resumed from its row like any other, still parked), in the set's order: from follow-up F37 that of the slots the sessions
  last had in the window in their boot, from follow-up F42 the order they last had under Open
  there, then list order, design 7.8) → `runRestore` with the
  window terminal, the entries in that order, so that their new slots, each the lowest free one,
  ascend in it: batches of `restoreBatch`, the
  memory check, the wait for start events with lock renewal, exactly as from the command line,
  and the hooks of 11.1. One more rule is the window's: once a batch that opened at least one
  terminal ends with none of its sessions started, while entries are left, the run stops —
  `stopped: no session of this batch started`, the rest `not started` —, because a `claudeCommand`
  that cannot start (the server's `PATH` after a boot) would otherwise open a keeper for every
  session in turn. A last (or only) batch that starts nothing ends the run as any run with
  failures. **One restore runs at a time** in the server, whoever asked for it (a page or a
  command, 11.4): another request meanwhile is refused with `a restore is already running; wait
  until it has finished`, and a refused request is no run — only its asker gets that line, no page
  does. Every report line of every run goes to every page (12.7), and **every run ends with exactly
  one line** `restore finished: <n> started, <n> timed out, <n> failed, <n> not started` (the parts
  that are 0 left out; `restore finished: nothing was started` when all are), also after a stop of
  any kind — its `timed out` lines for the sessions still waited for, the `stopped:` line and the
  `not started` lines come before it — and after a run that cannot begin (the boot id unreadable,
  the store busy: its line first). A run that a busy store ends says `stopped: skydeck's database
  is busy; press Restore again (or run skydeck restore) for the rest`; one that fails otherwise
  says `stopped unexpectedly (<kind>); the sessions it opened go on starting: run skydeck to see
  which`, logged by kind. Whatever ends a run, the terminals it opened go on starting their
  sessions, and a session it still waited for keeps its lock (its terminal may still start it).

### 11.4 `skydeck resume` (and `new`, `restore`) in a terminal while the window runs

- Without options they behave as in step 1: the configured `terminal` decides, `here` by default.
  A session resumed in a WSL terminal runs there; within two seconds the window lists it as
  "running in another terminal" (7.9). The guard sees every holder wherever it runs, so a session
  open in the window is refused as `running (pid <n>)` like any other running session; `show` adds
  `(in the skydeck window)` to a holder's line when the holder is a keeper's program or descends
  from it (7.5's walk: up to 8 parents below the program, so 9 below the keeper) and that keeper is
  alive by its `.pid` line in the runtime directory the store records (4.2, design 5.5's rule) and
  is no session's shell's keeper (its line's `shell`, 7.10: a `claude` started in a shell runs
  outside the window's terminals, as the window shows it, 7.9). It
  needs no running server: it creates nothing and connects to nothing, and with no runtime
  directory, no keeper line or no boot id there is no mark. `show --json` is unchanged.
- `--window` (new for `resume` and `new`; `--here`, `--tab` and `--window` exclude each other: two
  of them are a usage error, exit 2, `--here and --window cannot be used together`; plan C13), or
  configuration `"terminal": "window"`, sends the request to the server (8.3) instead of starting
  anything itself: `resume` sends the session id its `<ref>` resolved to (from issue #188 with the
  flags after `--` when it was given them; the server checks them, design 7.6 "Other flags"), `new`
  sends its current directory, `--label`, `--group` and the flags after `--`. It never starts,
  restarts or signals a server: the server's environment becomes every session's (5.2), so only
  `skydeck window` starts one. It finds the server as `skydeck window` does (5.1) and uses one of this checkout whatever its
  build (the window's own Resume runs on that build too). With no server running it says `the
  window is not running; run skydeck window first, or use --here` and exits 1; a server that does
  not answer, or is still starting after the 5 seconds, gets 5.1's line; one of another checkout
  `the window's server runs from <checkout>, not from this checkout; skydeck window --restart here
  replaces it, or use --here`; one of a build before stage C (it answers the request 404) `the
  window's server is older than this command and cannot start sessions for it; run skydeck window
  to restart it, or use --here` — also for a `resume` with flags that a server of a build before
  #188 refuses (a 400 for the unknown field) — each exit 1, and none of them is refused under
  `CLAUDECODE`, since no server is started (plan C11). It prints the answer's lines on stderr, sanitised (the server may
  be of another build), and exits with the answer's code; then, when no page is connected, it
  starts a window as `skydeck window` does (5.1 step 2, the wait of a window the server expects
  back included; 5.3) — not after a code of 2 or 3, a refusal of usage or reference that started
  nothing. A window that cannot be opened is one line, `the window could not be opened: <reason>;
  run skydeck window`, and the exit code stays the answer's. **Under `CLAUDECODE` a command never
  opens a window** (5.1 refuses `skydeck window` there, and this must not be a second door): it may
  still ask a running server to start the session, and with no page connected it says `no window
  is open; run skydeck window in a terminal of your own` (plan C12). When the server does not
  answer within 30 seconds it says so and exits 1, printing no command (it prepared nothing; the
  server may have started the session: `skydeck` shows whether it runs); while the server is
  starting it asks again every 500 ms within those 30 seconds, and a server still starting after
  them started nothing; one that is stopping is reported with `, or use --here`, and a body the
  server refuses (a label over 1,024 bytes; a prompt after `--` over 64 KiB, which the command
  refuses so before it sends anything) with `; use --here` (plan C 2.5). A connection that fails
  after the request reached the server and before its answer says that the server may have
  started the session (or the restore), as the 30 seconds do. With `"terminal": "window"`, no
  option and `--tab` mean the window too and `--here` this terminal (plan C13; with `"here"` or
  `"wezterm"` only `--window` goes to the window), and so does `R` in the interactive list, whose
  lines end before `, or use --here`; `R` opens no window. `R` sends `POST /resume` (nothing is
  prepared or locked in the list) and shows the answer the way it shows a tab launch's: `opened
  <short> in the window` and the answer's lines — with `; no window is open; run skydeck window`
  when no page is connected; when the server's status cannot be read after the answer, nothing
  more is said —, a refusal (codes 2–4) or a line of plan C 2.5 as the message line, and for a
  failed launch `starting <short> in the window failed; the details are printed when the list
  ends`, its lines (sanitised) printed when the list ends; an answer without lines (a server of
  another build) names its code instead. Named limits (ruled, task 77's review 2): a line longer
  than the terminal is cut in the list's message line, the advice at its end with it (the command
  line prints it whole); and the list paints nothing while `R` waits for the answer — up to the
  30 seconds while the server is starting —, and a key typed meanwhile acts only after it.
- `restore` with `"terminal": "window"` plans and shows its list and asks as in design 7.8, then
  sends the selected session ids (and `--all`) to `POST /restore` — when no page is connected
  after opening a window first, as `resume` does above (none under `CLAUDECODE`), so that the
  terminals start at the window's size and a start dialog can be answered; a window that cannot be
  opened is its one line, and the request is sent all the same (plan C12). The server takes
  design 7.8's set from freshly refreshed rows, keeps the entries the user selected (an id no
  longer in the set is reported `failed <short>: no longer offered for restore`), and runs
  `runRestore` with the
  window terminal (11.3), the selected entries in the set's order (follow-up F37: the order of
  their remembered slots; F42: their remembered order under Open; then list order). Each terminal
  starts at the area the page that had focus last reported (8.2.6), read when that terminal is
  opened; the configuration (`restoreBatch`, `restoreMinFreeMb`, `restoreStartTimeoutSeconds`,
  `claudeCommand`) is the one the server read at its start. The command prints each report line on
  stdout as it arrives (sanitised), heartbeats too, and exits with design 7.8's code for the
  outcome; with 5 (the run was stopped) it adds `skydeck: restore stopped before it finished; see
  above` on stderr (plan C14). **A restore asked for so stops when its command
  goes**: when the command's connection closes before the outcome (Ctrl+C, as in step 1), the run
  stops at its next step — `stopped: the command that asked for it stopped`, the sessions already
  opened go on starting, the rest are `not started`, then the finished line (to the pages); the
  server lives on. A command that goes after its outcome changes nothing. `--dry-run` asks the
  server nothing. The command asks the server for `GET /ping` before it plans or prompts, so "the
  window is not running" comes before any question. While a restore runs, the server sends a line at least every 10 seconds (`waiting for
  <n> sessions` when nothing else happened, `n` the selected sessions without an outcome yet; to
  the command only, not to the pages); a command that hears nothing for 30 seconds says `the
  window's server stopped answering; run skydeck to see what started` and exits 1.

## 12. What the window shows

This section is the design of the step 2 UI research (the mockup kept with the research notes)
and its nine picks (12.11). The mockup was approved, and so was an Edge app window that runs like
it, so what the mockup shows is decided; the pull-request chip's rule for several open pull
requests (12.3) is the user's ruling. What the mockup cannot show — the key policy (12.9)
and a crashed terminal needing the user (12.4) — are the lead's decisions under the user's
go-ahead to proceed. Every rule that orders, groups, filters or judges attention is a
pure function in `src/window/view/` (4.3).

### 12.1 Layout and sections

A title bar, the list on the left, the selected session's header and terminal on the right, a key
bar at the bottom. The list has four sections (from follow-up F44; three before it, Parked new):

- **Open**: every session that is running or starting, in the window or elsewhere, and not
  parked (follow-up F44: a parked session is under Parked, also while it runs). Never folded. Order: terminals of the window by slot, then terminals without a slot by opening
  time, then sessions running in another terminal by the time they started. The order does not
  change while the window is open except when a row joins or leaves, or the user moves one
  (follow-up F37, 12.9: the slots follow the move, 7.6); attention is a mark on the row (12.4),
  never a move. Follow-up F42: that order is computed until the first move by hand; from then on
  it is the server's, kept per session (`window_open_order`, 10.2): every refresh takes the order
  drawn then as the kept one, so a row keeps the place it was first drawn at and a session that
  ends or starts moves no other row. A new row is placed by the rule above until then: a terminal
  of the window with a slot goes after the last window terminal with a lower slot, before the
  next one after it with a higher slot (none higher: right after it; none lower: before the first
  window terminal with a higher slot, else before the first window terminal), so that a terminal
  a block draws out of its slot's order (one without a slot, or a higher one above lower ones)
  does not stop it; one without a slot after the window's terminals, a session of another
  terminal last. Issue #189: the row of a terminal given a freed slot (7.6) that no block draws
  is placed again by that rule, at its slot's place, also when it had a kept place; one a group's
  block draws keeps its place and only takes the slot; every other row keeps its place. The kept
  order ends when a refresh sees Open empty and holds no place (every reboot, or closing every
  session): Open is then computed again until the next move. Every window and a reloaded page show
  the kept order, and it survives a server restart while the sessions run.
- **Parked** (follow-up F44, 12.15): every session that is parked now (design 7.1), running or
  not, whatever its age: it never sinks into Recent or Earlier, and is in no other section, on
  every page. The most recently parked first, ties by id. It never folds as a whole section (only
  Earlier does); its blocks close as in every section (12.2). An empty Parked has no header, as
  every section but Open. A row under Parked never shows a number, nor does its terminal in the
  list's `terminals` (7.6), and it is in none of Open's order (it leaves the kept order at once,
  in the same step that frees its number, so an Undo right after a parking does not give the
  kept place back; back under Open it is placed as a row that was not kept, by the rule above, and
  no other row moves). Its band's bar is `--dim`, as Recent's,
  its title in the text colour; its header has no tooltip. Its key in the code and the protocol is
  `parked`.
- **Recent**: not running, last activity within 7 days (a rolling 7 days, not the calendar week),
  most recent first. A row under Recent or Earlier never shows a number (follow-up F43, 7.6): an
  ended terminal has none, and a row there whose terminal still holds one for a moment (a lost
  keeper's program in its 60 seconds, a session that ended a moment before its program) is drawn
  without it. Its title is `Recent`; its key in the code and the protocol is `week`. Its
  header's tooltip says `last active in the last 7 days` (follow-up F5); the other
  headers have no tooltip. In the fork it folds as Earlier does, and is folded by default.
- **Earlier**: the rest, folded by default; the folded header shows the count and the time span.
  A click on its header folds and unfolds it, as ← and → do, and leaves the keyboard on the list
  (ruled by the plan owner, plan task 27).

In the fork, the folded sections at the end of the list (Recent and Earlier, or Earlier alone) sit
at the bottom of the list column: the free space of a short list is above them, and while the list
scrolls their bands stay at its bottom edge, Earlier's lowest. An opened section goes back to its
place in the list's order; a folded Recent above an open Earlier stays in that order too. ← folds
the last open one of the two (Earlier before Recent); → unfolds the first folded one (Recent before
Earlier). The page keeps which of the two the user
unfolded in its localStorage (`skydeck-unfolded`: `week`, `earlier` or both, comma-separated), so
that a reload or a new page of the same browser starts as the user left it.

Each section's header is a band (follow-up F17, 2026-11-18, picked from six
pictures): across the whole width of the list column, edge to edge and square, on the page's own
background (`--bg`: a step darker than the list's `--panel`, so the band looks sunk into the list),
with a 1 px line above and below it in the line colour, 28 px high with them — within 1 px of the
header it replaced (27.85 px), and below the rows' scroll margin, so that a row or a caption the
keyboard scrolls into view is never left under it. Before the title a small bar (3 × 12 px, rounded)
marks the section: Open's in the accent colour, Parked's (F44) and Recent's in `--dim`, Earlier's in
`--faint`. The title is 12 px, bold, in capitals: Open's, Parked's and Recent's in the text colour,
Earlier's in `--dim`
(`--faint` reads too weakly on the darker ground); the count follows it, dim; a folded section's
span sits at the right end. Earlier's fold arrow keeps its place before the bar, at least 5 px apart
from it, so that the two never read as one sign. In the fork a folded section whose rows need you
says so after its count, in the needs-you colour, as a closed block's caption does (`· 1 needs
you`; the length of the section's `needYouIds`), since its rows are in no order of Ctrl+Shift+J. A
click on the notification of such a row unfolds that section (as a switcher pick does) and selects
the row. While its section scrolls, the band stays at the
top of the list and nothing of a row or a card shows through it. Two bands that meet (Open with no
row, right above the next section) share one line. A section's first row (no card before it) that
the keyboard brings into view from below rests right under its band, so that the band sits at the
list's top edge over the one stuck there, with no strip of that one above it (the other rows keep
their scroll margin). The bar is decoration: it is not announced, and it is no control of its own (a
click on it is a click on its header). Why a band: since F9 the cards of the blocks have a stronger
edge than a faint rule, and the old header — a small faint title with no line — was lost among them;
the band is the one thing
stronger than the cards, in the dark scheme too, and adds next to no height (half a pixel for the
three). Its words stay at least 4.5 : 1 against the band and Open's bar at least 3 : 1, in both
schemes (`test/web/section-band.test.ts`).

Done sessions are hidden (design 7.1), with a footer "17 done hidden · show". A typed search, the
chip Done and the switcher search done ones too; a chip alone does not (12.8, follow-up F35).

**An empty copy** (follow-up F33). A copy Claude Code's background feature made of a session
(design 5.3 "Copies": its process was started with `--fork-session --resume <the original>`)
that has had no message yet and sits idle (design 6.3's `empty-copy`: one whose process works, or
waits for an answer to a question, is in use and shows at once, whatever its transcript says yet),
and that the user did not keep (design.md 7.2: a label, a group, a note, a ticket or a pull
request attached by hand — not one skydeck attached by itself; one the user kept is listed as any,
marked `empty copy`), is not a second row of that session: no
terminal of the window showing it, it is listed as a done one is — only while done sessions are
shown (`a`, `Show done`) or a typed search finds it (a chip alone does not since follow-up F35;
the chip `Done` lists it only when it is done) —, also while it runs, so under Open
too it is hidden, in no count of the title bar, and not one of the footer's done ones (it is not
done). A
row that a terminal of the window shows — the session runs there, the terminal was opened for it
and is starting, or its ended bar is up — is listed by the rules above, whatever else holds.
Hiding is a matter of the list only: the guard, the double-resume check, reconcile and the holders
see the copy and its process as any session's. At its first turn or input it is listed by the rules
above, marked `continued` (12.2), with no reload: the list follows its transcript as it follows any.

**No session at all** (follow-up F22, for a new user's first window). While the list holds no
session at all — none in any section (a folded section counts its own; done sessions hidden count
for none) and no filter or chip set — it says so under the Open band, in a short note muted in
`--dim` (at least 4.5 : 1 on the list, in each scheme; `--faint` is not) and in the list's own
type, line by line: `No session here yet.`, `Start claude in any terminal: it shows here as soon as
it starts.`, `Or start one here with Ctrl+Shift+N.` (in a browser tab, where the browser keeps that
key, `Or start one here with + New in the key bar.`: the page's app-only and tab-only rule picks
the line) and `Ctrl+Shift+H shows every key.`. It is a note (`role="note"`), no control and not in
the tab order, and it wraps inside the list's width. A filter or a chip that hides every session
keeps its own line, `No session matches the filter.`, or `Only done sessions match the filter.`
while chips alone match only done sessions that are hidden (12.8). It comes and goes with the lists, with
no reload: it goes when the first session is listed and comes back when the last one is done or
gone (the footer then says how many are done). With sessions it is not in the list at all, so
nothing of a list with sessions moves. The right side, blank before while nothing is selected
there, then has one line in the same colour above the empty cards, `The selected session shows
here.` (12.6): its terminal, its card or its resume card, once there is one; it is no card of a
session. Whether the list holds no session is one rule of the page's (`holdsNoSession`,
`web/list-text.js`), read by both. Ruled by the plan
owner: a session started in a terminal is listed from its start, before its first prompt (design
7.2: only one that ends before its first prompt has no transcript and drops out), so the note says
"as soon as it starts"; and the right side's line names no session to pick (it shows only while
there is none) and no terminal (a session started in another terminal shows its card there).

The title bar shows the counts, e.g. `● 3 need you · 3 working · 2 idle`, and the window title is
`(3) skydeck` while 3 sessions need you, so the taskbar shows it. A session running in another
terminal is counted `in another terminal`; from follow-up F34 one in Claude Code's background (7.9)
is counted apart, `in the background`, right after it (`counts.background`, 8.2.3), and not among
those in another terminal.

The `need you` count is every listed session that needs you (12.4; from follow-up F44 never a parked
one, which is counted by its state instead), whatever the filter or the fold; a session that needs you is counted there and in no other count, so that the parts add up
(3 + 3 + 2 above). The window title's `(3)` is the same count. Which rows need you, and in which
order Ctrl+Shift+J goes, the server sends with each `list` (8.2.3 `needYou`): the page decides no
rule (4.3; stage B, plan B7).

**Settings** (follow-up F36; from follow-up F39 a gear): the title bar's last control, after
`Switch…`, opens the settings screen (12.13). It is a gear drawn inline (an SVG in the text's
colour, so that it looks the same on every system; no font's emoji, no picture fetched), with the
accessible name and the tooltip `Settings`; a click on it takes no keyboard (12.9) before the
screen opens. The title bar holds no switch of the theme any more: the theme is chosen in the
screen's Appearance (below, 12.13).

**Update available** (follow-up F38, 16.5): right before `Switch…` and the gear, on every page, shown exactly while the server's last look says that a newer skydeck is known
(`update`, 8.2.3: `check.state` is `available`, also after a check whose fetch failed) and hidden
otherwise. A click, through the gate of a window chord (12.9), opens a dialog of stage D's kind
(12.5: modal, the page inert under it, Esc closes, Tab stays inside, the keyboard goes back where it
was; while it is shown every window chord says `close the dialog first (Esc)`). The dialog asks the
server to look again without the network (`act update-look`), so that what it says is true now,
and draws the answer as text (never as HTML; no link is made), in the window's font, the commit
ids and commands in the terminal's (owner's picture, 2026-11-24):

```
Update available

 Parked: set a session aside
 Press w on a session that waits for someone
 else. It moves to its own section after Open
 and comes back when you send it a prompt.

 ▸ 3 other changes

 ! This update may upgrade the database. A copy
   is kept first; an older skydeck cannot open
   it afterwards. Going back to 1546b37:
   docs/install.md, "Going back".

 0.9.16 → 0.9.19 on origin/main (1546b37 → c75af0e)
 In a terminal instead: skydeck update

                     [ Update now ]  [ Close ]
```

For an update: the notes of what is new it brings (16.5 "What an update brings"), newest first,
each its title in a heavier weight and its paragraphs under it, a code run in the terminal's font
(`… and <n> more` past 20); `▸ <n> other changes` (`1 other change`), a button — a click, Enter
or Space opens and closes the list of the other changes' subjects under it (`▾` when open,
`aria-expanded`), folded at every open of the dialog; with no note at all the line reads `<n>
changes` and the list is open from the start; with no other change there is no such line; when
the update changes the database's upgrade steps, the database note, a block marked at its left;
and small, in `--dim`, `<old version> → <new version> on <upstream> (<old> → <new>)`, the two ids in
brackets in the terminal's font (with neither version known, the ids alone, `<old> → <new> on
<upstream>`), and `In a terminal instead: skydeck update`. The versions are the server's text
(`versions`), the commits' own (design 8, the version line: `0.9.16`, or `0.9.16+2` past the
nearest version tag; a commit without one is named by its short id there).
For a checkout that cannot be updated as it is (`blocked`: changes, or commits the upstream does
not have), the same notes, fold and database note, then `This checkout cannot be updated as it
is: <why>` and `Once that is set right, in a WSL terminal of your own: skydeck update`, and of
the bottom lines only the commits; for an answer that is up to date (the notice was stale), its
summary; for one that cannot tell (the branch follows no branch of a remote any more, HEAD
detached), `skydeck cannot tell here whether there is an update: <the look's line>` and the same
`Once that is set right, …`. A dialog longer than the window scrolls inside itself; its heading
and its buttons stay in view. Every text reads at least 4.5 : 1 in both schemes and every colour
theme. `Close` has the keyboard from the start; for an update that can be applied as it
is (`available`, not `blocked`) `Update now` stands before it (milestone 2, 16.5 "Update now": it
sends `act update-apply` with the commit drawn, and a refusal is drawn under the answer, before
the bottom lines). Tab and Shift+Tab go round the fold line (when shown), `Update now` (when shown)
and `Close`; ↑ and ↓, PageUp and PageDown, Home and End scroll the body, whichever of them has the
keyboard (Enter and Space still press it). While an update runs every connected page closes any other dialog it shows and
shows the dialog's running form (one line, no button, Esc does nothing, every window chord says
`skydeck is being updated`), lifted
when the connection is lost or ends fatal and at every welcome (6.3); a bar under the title bar
(`#update-result`) says how the last update from the window ended until its × dismisses it on
every page (`act update-seen`). The look's
answer goes to every page, so a control the look found stale goes on every page. The page decides
no rule (4.3): what is known, and whether it can be applied, is the server's, and so are which
notes an update brings, their order, their limits and their code runs.

**The bar of a changed startup file** (issue #234, 5.2). Under the update's result bar (both can
show, each with its ×), `#env-hint`, a bar in the same style, shows while the server's `env-hint`
(8.2.3) is not null: `<file> changed after this window's server took its environment (<date>).
New sessions here do not have the change yet. To apply it, open a new terminal and run skydeck
window --restart, then restart the sessions that need it.`, the file and the command as code;
the command stays on one line (a long path may wrap). The date is absolute, `12 Nov at 18:02`
(with the year in another year), in the page's time zone (`dateTime` of `web/banner-text.js`): a
bar can stay for days, and a "today" would turn false; without a readable time the parenthesis is
left out. Its × sends `act env-hint-seen` and leaves the keyboard where it was (a click on it takes
none, as on the other bars' ×); the server's `env-hint` null then hides it on every page, this one
too, and a page loaded or connected later gets no bar. The words are `web/env-hint-text.js`'s, a
pure function; the page decides nothing of when it shows.

**The theme's mode** (follow-up F13, 2026-11-18: so that the theme can also be chosen by
hand; from follow-up F39, 2026-11-22, chosen in the settings screen, no longer by the title bar's
switch). The page is light or dark as the
system is (Windows' Settings, Personalization, Colors: the `prefers-color-scheme` media query), and
changes with it while it is open. The settings screen's first group, Appearance (12.13), has
`Mode`, a choice of `Auto` (the system's, the default), `Light` and `Dark`; a pick applies at once.
Its hint (issue #204) says that Claude Code's own colours follow it only with its `/theme` at Auto.
Forced dark is exactly the system's dark and forced light exactly the system's
light: every colour of the page and `color-scheme` (scroll bars, form controls); at a pick every
terminal of the page is repainted in the new colours — background, text, the cursor, the sixteen
colours, the selection —, a hidden one too, as after a change of the system's scheme. A pick
changes no selection, and Esc gives the keyboard back where it was before the screen opened;
there is no key chord, no `config.json` key and no command-line flag for it. The choice is the
page's: one key of its
`localStorage` (`skydeck-theme`, `light` or `dark`; none for Auto), so it holds across reloads and
restarts of the window and in every window of the profile, and another window of the profile follows
a change at once (the `storage` event). A stored value that is neither, or storage that throws or is
missing, is Auto; a pick then still works for the life of the page. A classic script of its own
(`web/theme-early.js`, loaded in `<head>` ahead of the style sheets, which the policy allows as it
is, 8.2.1) puts the stored choice on `<html data-theme>` before the first paint, so that no frame
shows the other theme. Nothing of it is sent to or kept by the server but the colours, which the
page reports again for OSC 10 and 11 (8.2.3 `theme`; 7.2, 9.3). In each style sheet with a dark
scheme (`style.css`, `terminal-view.css`, `attention.css`) the dark values are written twice — the
system's, scoped to "not forced light", and a twin for forced dark — and a unit test holds the two
equal declaration by declaration. Check W34.

**The colour themes** (2026-11-20: so that the colours can be chosen, not only the scheme). Each
scheme has themes of its own, as Windows Terminal's light and dark colour schemes do: the default —
skydeck's colours, as above — and Iris in both, after Windows Terminal's T3 Iris Light and Dark (the
light one's lavender stronger); Pleiades in dark only, after VS Code's Andromeda theme (Eliver Lara,
MIT); Fomalhaut in both, an original palette, calm autumn hues: a sage accent on stone and linen
in light, on warm charcoal in dark; Mistral Dark in dark only, after Mistral's dark colours, an
orange accent on deep indigo; Gruvbox Material in both, as `Gruvbox Material Light` and `Gruvbox
Material Dark`, after sainnhe's gruvbox-material (MIT; its `material` foreground, `medium`
background, its terminal colours but the grey and white slots, which are moved for contrast), with a
few roles moved just enough for the contrasts below (`--dim`, `--faint`, `--sel`, `--line`, `--panel`
and `--panel2`, and in light an accent a shade darker); Mistral Dark's `--panel`, `--line` and
`--sel` are likewise a shade from its source, and its sixteen colours are made from its own. Appearance's `Colour theme`, under `Mode`, shows the theme of the scheme the page shows now
and offers that scheme's themes (`Default`, `Iris`, in dark `Pleiades`, `Fomalhaut`, in dark `Mistral Dark` and `Gruvbox Material
Dark`, in light `Gruvbox Material Light`); a pick applies it and
leaves the other scheme's as it is (its hint: `Light and dark each keep their own.`); it follows
the scheme shown when `Mode` or the system changes it. A theme changes the page's neutral
colours — the backgrounds, lines, text, the selection, the accent and the text on it (`--on-accent`)
— and the terminal's: background, text, cursor, the sixteen colours, the selection. The attention
marks, the waiting and crash colours and the chips' tints stay the scheme's, and every contrast the
unit tests hold for the default holds for each theme (they read the schemes through
`test/web/colour-schemes.ts`). In both themes of Iris and of Gruvbox Material, in Fomalhaut and in Pleiades, the list is a little
brighter than the terminal. The choice is the page's, as the scheme's is: one key of its
`localStorage` per scheme (`skydeck-palette-light`, `skydeck-palette-dark`: the theme's name, none
for the default), put on `<html data-palette-light>` and `<html data-palette-dark>` by
`web/theme-early.js` before the first paint and followed by another window of the profile at once; a
stored value that is no theme of its scheme is the default, and storage that throws or is missing
keeps the choice for the life of the page. In the style sheets that have themes (`style.css`,
`terminal-view.css`) a light theme is a plain rule ahead of the dark scheme that sets only
properties the dark scheme sets, so that dark overrides it whole; a dark theme is a dark block of
its own, scoped as the default's, with its twin for forced dark; `test/web/theme.test.ts` holds that
structure and the page suite the computed values. As for the mode, there is no key chord, no
`config.json` key and no command-line flag, and nothing of it goes to the server but the colours
(8.2.3 `theme`).

**The list's width** (issue #192, 2026-11-23: so that the list can be wider for long titles, or
narrower for a wide terminal). The border between the list and the right side is a handle: a strip
6 px wide, over the list's 1 px edge and the first 5 px of the right side, none of the list: its
scroll bar lies at its right edge. Narrower would be hard to hit; in those 5 px the terminal has
only the first half of its blank 10 px margin (it keeps the other 5 px for a press that gives it
the keyboard or starts a selection at column 1), and the header, the cards, the New form, the
carry-over bar, the terminal's bars and the empty note have nothing that takes a click there. A
press there resizes and a wheel there does nothing, so the margin's rule of 12.6 holds from its
px 6 (a small named limit). The handle has the column-resize cursor, a line in the accent colour
on the border line on hover and while it is dragged, and the tooltip `Drag to change the width of
the list. Double-click: back to 400 px.` (`web/list-width-text.js`). A press of the primary button
on it and a move change the list's width with the pointer, live. The drag begins once the
pointer is more than 3 px (CSS px, compared as whole px) from the x of its press; until then the
press changes nothing and keeps nothing, so a slip of a px or two never stores a width (at any
display scale). Once begun, the width follows the pointer exactly, also back inside those 3 px.
The release ends the drag, and so does losing the pointer (the handle captures it, so a release
outside the window ends it too). A press of another button does nothing. A begun drag released at
the x of its press (the pointer went and came back) keeps nothing and leaves the width as it was
before the press: nothing stored stays nothing stored, and a kept width that a narrow window holds
is not replaced by the width shown; when another window of the profile changed or removed the
kept width meanwhile, it leaves that one, so both windows agree. A width
is a whole number of px from 240 to 800; while one is stored, the width shown is also at most the
window's width less 320 px, so that the right side keeps 320 px, and never under 240 px; a narrower
window shows less and changes nothing kept, and a wider one shows the kept width again. With
nothing stored the list is 400 px wide, whatever the window's width, with no such clamp: the
layout before issue #192; so with nothing stored, in a window under 720 px the first px of a drag
takes the list from 400 px to the window less 320 px (a named limit). A double click on the handle
gives 400 px back and removes the stored value, unless its second press became a drag (it went
more than 3 px from its x): a double click whose presses slip a px or two still resets. The width is
the page's, as the theme's choice is: one key of its `localStorage`
(`skydeck-list-width`, decimal px), written when a drag ends with the width shown then, so it holds
across reloads and restarts of the window and in every window of the profile, each PC keeping its
own; another window of the profile takes it when the drag ends (the `storage` event). A stored value
that is no whole number (a word, a fraction, white space) is nothing stored, and a whole number
outside 240 … 800 (negative, huge) is held to them; storage that throws or is missing keeps the
width for the life of the page. A classic script of its own (`web/list-width-early.js`, loaded in
`<head>` right after `web/theme-early.js`) puts the stored width on `<html>` as `--list-width`
before the first paint, so that a reload does not jump; style.css's `.main` holds it to the
window (`max(240px, min(var(--list-width), 100vw - 320px))`, 400 px without it), so a window
resize needs no script; `test/web/list-width.test.ts` holds the script's reading, and the style
sheet's numbers, equal to `web/list-width-text.js`'s. The handle and the keyboard: 12.9. The
terminal follows the width as at a window resize, by the page's refit after a size change of its
area (`resize`, 8.2.6, and `focus`); nothing else goes to the server, and a terminal hidden during
the drag fits when it is shown. While a dialog, the switcher or the tour is shown the handle does
nothing, as nothing else under them does, and a drag that meets one (a chord pressed meanwhile)
ends there as at a release; the tour's ring around the list and the right side lies on their
boxes as they are (12.14). The rows keep their rules at every width: only the title gives way
(it ends in an ellipsis), every other part of a row (its number, group, marks, the pull requests'
chip, the ticket's status, the note mark, the age) keeps its width. So at 240 px a row with the
title, the number, the age and a short group or one chip fits, with no horizontal scroll bar, and a
row whose fixed parts are wider than the list scrolls the list sideways, as such a row already did
at 400 px before issue #192 (a named limit). There is no key for it, no `config.json` key and no
command-line flag. Check W48.

### 12.2 Rows

- A running session has two lines: the first as below, the second its state line (`working 4m`,
  `needs you · permission · Bash · 3m`, `finished · not seen · 2m`, `running in another
  terminal`, `starting…`).
- A row that needs you (12.4) has two lines whatever its state, an ended one that is not running
  too: the second is its reason, in place of the state line — `needs you · <detail> · 3m` (`needs
  you · 3m` without a detail), `finished · not seen · 2m`, `ended unexpectedly · not seen · 2m`,
  `marked unread · 2m` —, its age from the time 12.4 names, left out while that time is not known; the first line then
  has no age (stage B, plan B13).
- A session that is not running has one line: state icon, the ticket key (dim, monospaced) and the
  title, marks (`crashed`, `crashed mid-turn`, `expires 3d`, `expired`, `done`: design 6.3's marks
  in words), the pull-request chip (12.3), `✎` when it has a note, and its age. Stage A shows every
  mark of design 6.3 in words (`continued` and `2 processes` too) and the expiring one as `expires
  soon`: the row carries only that the session is expiring, not when its transcript is deleted
  (ruled by the plan owner, plan task 27). A copy's mark (follow-up F33; the row's `copyOf`
  names the original, 8.2.3) takes the place of `continued`: while it is empty, `empty copy`,
  whose tooltip says `an empty copy of "<the original's title>" made by Claude Code; it shows by
  itself once it has a first message` while the list hides it (shown by `a` or a search) and `an
  empty copy of "<the original's title>" made by Claude Code; it has no message yet` while it is
  listed anyway (the user kept it, or a terminal of the window shows it); once used, `continued`,
  whose tooltip says `it began as a
  copy of "<the original's title>"`. An original skydeck has no row for is named
  `session <its short id>`. Every other `continued` keeps its tooltip, `it continues another
  session (/clear or a fork)`.
- **The ticket's status** (follow-up F19). While the session's ticket — the one set on it, else its
  group's link (12.5) — has a known status, a second small chip stands right after the
  pull-request chip: the status' text cut at 14 characters (13 and `…` when it is longer), in the
  tint of its category (12.3), in the pull-request chip's box (6 px of padding at each side, a 1 px
  border in `--line2`, a radius of 9 px, 11 px text on a 16 px line: 18 px high); its tooltip is
  `<name> · <status>`, the whole status. A ticket with no status known — one that was never read,
  or whose reads all failed — shows nothing: the chip is hidden and takes no room, so that a row
  without one is drawn exactly as before F19; with one, the title gives it the room (the title
  alone shrinks, as for the pull-request chip). The quick switcher's rows do not show it. The
  server sends the row's `ticketStatus` (8.2.3), the page cuts the text and draws the chip, and
  the filter finds the text (12.8).
- No group headers, except the caption of a block (below): most groups have one session. The
  group (design 7.1) is printed dim at the start of the title when the title does not already
  start with it. In every section the rows of one group sit together as a block, drawn as a card:
  a box with a caption line — the group's name and the number of its sessions — and its sessions
  inside as ordinary rows; open by default. A click on the caption, or ← on a session of the
  card, closes it to its caption alone; a click on the caption, or → on it, opens it again. A
  filter flattens every block: flat rows, each with its group, no card. (Ruled on 2026-11-16,
  follow-up F3: blocks in every section, open by default, grouped by the state and then by
  group; until then only Recent and Earlier stacked,
  closed by default, and running sessions never did. Drawn as a card since follow-up F9,
  2026-11-17, so that a group reads as one and no session looks like another's sub-session; before
  it the first session was the block's head, with `ORB-2107 ×4`, the
  others indented under it, and a closed block was its head and a line `+3 more`.)
- Slot numbers 1–9 show at the left of Open's rows.
- **A parked row** (follow-up F44, 12.15) carries the mark `parked 6d` — how long it has been
  parked, in skydeck's one age format (`parked` alone when the time cannot be read), drawn as the
  `done` mark is, repainted with the other ages —, whose tooltip is `parked 6d ago: it waits; a
  prompt in it, or k, brings it back under Open`. It shows no number, also while it runs in a
  terminal of the window (7.6). Its other marks, its attention mark and second line included
  (12.4), show as on any row.
- **The selected line** — a row, a row inside a block's card, a selected closed caption — has an
  outline in `--selline` (the 1 px edge every line has, transparent until then) whichever zone has
  the keyboard (12.9). While the list has it, the line also keeps its `--sel` fill, so that the line
  itself says that the list's keys act now; while the terminal has it, the outline stands alone, no
  fill. Nothing moves between the two: the line's box and its text are the same. In every colour
  scheme and theme the outline is seen against the fill and against the ground around the line
  (`test/web/selected-outline.test.ts`; what the page draws, `test-page/selected-outline.test.ts`).

The rule of blocks is the server's (4.3; stage E, plan E6 as ruled on 2026-11-16 for follow-up F3,
and follow-up F9). A block is what the code and the protocol call a stack (`stackRows`, the row's
`stack`, `data-stack`). In every section — Open, Parked (follow-up F44), Recent and Earlier —, each
on its own, the rows of one group (the row's group as sanitised, compared as exact text) form a
block when there are at least two: Open holds only blocks of running sessions, Parked only of parked
ones, Recent only of recent ones (not running, last active within 7 days), and a group with rows in
two sections is two blocks. Every row of the group
is in its block, one that a terminal of the window holds (running, starting or ended: it may hold a
slot) and one that needs you (12.4) too. A block sits where its first row sits in the section's
order (12.1), its other rows right after it in that order; the protocol calls that first row its
head (8.2.3), but in the card no row is special. So the slot numbers of Open can read `1 3 2` when a
block gathers a later slot under its first row; the first move by hand (12.9, follow-up F37) gives
Open's slots out again in drawn order, and a move keeps a block together. Follow-up F42: a new row
of a group is drawn with its block, also a block that was moved, and a block can draw a terminal
without a slot above slotted ones (since issue #189 one that waits while all nine are held, 7.6);
the next move hands the slots out again from the top. Issue #189: a waiting terminal drawn in a
block that takes a freed slot keeps its place while Open's order is kept, so the block's slots can
read out of order (`7 8 6`) until the next move; before the first move Open is computed by slot, and
the block follows its first row's slot, as for a new terminal (7.6). A row whose
group no other row of its section has, and a row without a group, are drawn as before; during a
typed search (a word in the filter, 12.8) no block is formed. Under chips alone (follow-up F35) the
blocks are formed by this rule over the rows the chips leave: a block of fewer than two of them is
no block, a closed block stays closed and its caption counts the rows left, and setting or clearing
a chip opens and closes none by itself. A block closed under a chip while the chip hides the
selected session, one of the block's group (a click on its caption looks only at the rows drawn), is
drawn open again when the chip is cleared, since it then holds the selected session, as below, and
the page forgets that it was closed (ruled). A block is open unless the page's view names its
section and group in `closed` (8.2.3): the page remembers the blocks the user closed, per window,
until a reload; a block the user closed stays closed until it is opened or the page reloads, also
when its rows leave and a block of that section and group forms again later (ruled on 2026-11-16,
review 2 of follow-up F3). A closed block is open while the selected session is ANY of its sessions
(its first too since follow-up F9, which hides the first session of a closed block like the others),
and the page then forgets that it was closed, so that it stays open when the selection leaves
(ruled): whatever selects a hidden session — a click, a slot chord, Ctrl+Shift+J, Ctrl+Tab, a
notification's click, a pick in the switcher, the server's own selection after a resume (12.9,
12.8), → or Enter on its caption — opens its block, so the selection is never on a row hidden in a
block. A closed block is open too while any of its sessions — its first too — is drawn with a
terminal of the window that has not reported a session (7.5: a start not yet reported, which may
stay so, or a program that ended before it reported, until its terminal is closed), so that such a
row is on screen — while it starts, under Open, with its slot and reached by its slot chord; one
that ended has no slot (follow-up F43, 7.6) —; the page forgets that it was closed,
as for a selection, and while such a session holds the block open ← on a session of it and a click
on its caption do nothing and the key bar says why (ruled on 2026-11-16; two lines from follow-up
F6): `this block holds a session that is still starting; it stays open` while that session's
terminal may still come to hold a session (it changes by itself), and `this block holds a terminal
that ended at its start; close it first` when it can no longer start one (it ended, was lost or
never started), since waiting never frees the block and the ended bar's Close does; when both kinds
hold one block, the first. The page's rule is a copy of the server's (`build.ts` and `web/list.js`
each say so): a terminal's `sessionId` null in `list.terminals` for the terminal a session's row is
drawn with; and which of the two lines is told by the terminal's state, the page's set of the states
that may still start, a copy of the server's `MAY_START` (`sections.ts` and `web/pane.js` each say
so, and a unit test holds them equal). A closed block never hides that a session needs you: its
caption says how many of its sessions need you (below), Ctrl+Shift+J reaches them (`needYou.order`
holds them, 8.2.3), and the title bar's counts (12.1) are the same whether a block is open or
closed. A section's count and time span are all its rows', a closed block's included. A view without
`closed` closes no block: the page and the server are one build (8.2.2), and an open block hides no
row.

How a block looks (stage E, plan E7 as ruled on 2026-11-16; as a card since follow-up F9,
2026-11-17). Each block is a card: a box of its own with a 1 px border (`--card-edge`, chosen so
that it is seen as an edge in the light and in the dark scheme), rounded corners, a background one
step off the list's (`--panel2`) and 8 px of room around it. Its first line is its caption: the fold
arrow (▾ while open, ▸ while closed), the group's name (cut with an ellipsis when it is long; it
reaches the page as text only), the number of its sessions (small and dim) and, while the block is
closed and sessions it hides need you (follow-up F44: counted by the rows' `needsYou`, so never a
parked one; the group card of an open block, 12.9, counts the same way, `web/pane.js`), ` · 1
needs you` (` · 2 need you`), that part alone in the
colour of the title bar's `need you` count, with no bar and no bold, which stay the marks of a row
that needs you (12.4). The arrow, the count and that part always show; the name gives way. The count
is the server's (`needYou` of the closed block, 8.2.3), taken from the same fact as a row's own
mark, never from a text. An open card holds every session of the block as an ordinary row inside it:
no `×4`, no indent, no row is special, and the group — the row's ticket key, or its group text — is
not repeated on them, since the caption says it. A closed block is its caption alone: no row, its
first session hidden like the others (follow-up F3's line `+3 more in ORB-2107` and the head's `×4`
are gone). Which rows form a block, where it sits, their order and the slots are as before. With a
word in the filter there is no card: the rows are flat, each with its group (12.8); under chips
alone the cards stay (follow-up F35).

How a block is used (plan E7 as ruled on 2026-11-16; follow-up F9). The caption of a CLOSED block
can hold the selection: it stands for the block, and no session is selected then — the page tells
the server `selected: null` in `view` and `focus` (8.2.3), so that nothing is seen (12.4), no
notification is held back and no resume card is shown — and the pane shows a small card of the group
(12.9). The caption of an OPEN block cannot hold it. A click on the caption line — the whole line is
the control — opens or closes the block; it leaves the keyboard where it was, and the second click
of a double click does nothing (12.9). A click never moves the selection (ruled on 2026-11-16,
review 2 of follow-up F3), with one exception: a click on the selected closed caption itself opens
the block and selects its first session, as → does (the list zone takes the keyboard first, so that
no terminal gets it). While the block holds the selected session — any of its sessions —, a click
that would close it leaves it open, and the selection, the focus and the right side as they are, and
the key bar says `this block holds the selected session; it stays open` (closing it would put the
selection on its caption, and a click moves no selection); ← on that session closes it (12.9). A
selected caption whose block opens without a key — a session starts into it (its terminal has not
reported a session, above), or the 65th closed block drops it from `closed` — or goes — fewer than
two sessions of its group are left in its section — leaves NOTHING selected, never a session that
the user did not choose; ↑ ↓ then start again from the first line. While a filter is typed a
selected caption stays selected, as a selected session that the filter hides does (12.9): the pane
keeps its card, and the caption is drawn selected again when the filter is cleared. The keys are
12.9's. The page sends `closed` in every view (`[]` at least), at most 64 entries, the oldest
dropped (that block opens again); a group the server would refuse — not well formed, or over 1,024
bytes (8.2.3) — is never sent, so its block cannot be closed: ← on a session of it and a click on
its caption do nothing, and it stays open (a named limit). A long group name is cut with an ellipsis
in the caption, and the arrow, the count and ` · 1 needs you` always show (F3's other named limit, a
`×4` pushed past the list's edge by a long group, ended with the card). `d` on a session of an open
card marks that session only: the others stay a card, or the last one stands alone as a plain row,
and stage D's selection after `d` (12.9) takes the row after it of those the list drew when `d` was
pressed. On a selected caption `d` does nothing (12.9). During a typed search every row stands
alone (12.8).

### 12.3 The pull-request chip in the window

The window's chip differs from the list's (design 7.3), which stays as it is for `ls` and the
interactive list: open and finished pull requests are counted apart.

- **Open ones** are the attached pull requests not known to be merged or closed: open, draft,
  never fetched, and those that cannot be read (design 7.3 never fetches a merged or closed one
  again, so an unreadable one was last seen open, or never seen).
- **The chip** shows the number of open ones when there is more than one, and the state of the
  one that most needs the user, in design 7.3's order without merged and closed: can't read
  (`can't read`), not fetched (`not fetched`), checks failing (`failing`), changes requested
  (`changes`), checks pending (`pending`), review required (`review`), unresolved comments
  (`comments`), draft (`draft`), a required check not reported (`pending`), blocked (`blocked`),
  open (`open`), checks passing (`green`), approved and green (`approved`); what the five that
  follow-up F32 added mean: design 7.3.
  After it `+<n>` for the merged ones, when there are any: in the chip's
  tint (below), dim only on a grey chip. Closed ones are not counted.
- **With nothing open:** `<n> merged` (in merged's tint) when any is merged, else `closed` (dim);
  no chip when none is attached.
- A chip whose state is `can't read` is drawn dotted.
- **The tooltip** lists each open pull request with its own state (`repo #n · failing`, or `can't
  read · last read 3h ago`), then the merged and closed counts. The header (12.5) shows the open
  ones side by side on its one line for pull requests, as far as they fit, and the pull-request
  dialog each attached one on a line of its own.

| Attached | Chip |
|---|---|
| 1 open, review required | `PR · review` |
| 1 open, checks failing; 30 merged | `PR · failing +30` |
| 2 open: a draft and an approved, green one | `2 PRs · draft` |
| 2 open: one that cannot be read and one with changes requested; 4 merged | `2 PRs · can't read +4` (dotted) |
| 3 open, the worst failing; 30 merged | `3 PRs · failing +30` |
| none open; 3 merged, 1 closed | `3 merged` |
| none open; 1 closed | `closed` |

**Colours** (follow-up F4; the tints ruled by the lead). Each
state has one quiet tint: on a chip, its text colour and a faint background of the same hue
(`--pr-<tint>` and `--pr-<tint>-bg` in `web/style.css`, with values for both colour schemes), with
the size, border and weight of a grey chip — the header's chip looks as the list's, with the
neutral border (it had a red or amber border for failing, changes and pending before). Where a
state is named outside a chip — the header's open pull requests (`acme/web #7 · failing`), the
state on a line of the pull-request dialog, the quick switcher's chip — only the state's words take
the tint's colour, without a background. A chip that sums several takes the tint of the state its
text names, its `+<n>` too. The words stay, so the colour never says anything alone; an element
names its state by its level (design 7.3), the page's own name for it, never a text of the
server's. The tints stay below the attention marks (12.4), the user's one condition (needs
you and finished stay the stronger marks): only a row that needs you has a left bar and its
reason's line in the reason's colour, and its title is the boldest (700; a running session's is
600, any other row's 400); each tint is softer than the mark's colour of its family, and its text
is no stronger than an ordinary row's title (`--dim`): on `--panel` and on `--sel` its contrast is
at most `--dim`'s + 0.1 (ruled). Each tint's text has a contrast of at least 4.5 : 1 against its
own background and against every background its words stand on (a row, hovered or selected; the
header; the dialog; the switcher and its highlighted item), in both schemes
(`test/web/pr-tints.test.ts`).

| State | Tint |
|---|---|
| checks failing (`failing`), changes requested (`changes`) | red |
| checks pending (`pending`), a required check not reported (`pending`) | amber |
| review required (`review`), unresolved comments (`comments`), blocked (`blocked`) | blue |
| approved and green (`approved`), checks passing (`green`) | green |
| merged (`3 merged`, a merged line of the dialog) | purple |
| draft, open, closed, not fetched, can't read, a state the page does not know | grey, as before |

**A ticket's status** (follow-up F19) takes the same tints and no new colour, by its category — one
of six words, which the page checks against its own list (`knownCategory`; any other word, and no
category, is grey) —: its chip in the list's row (12.2) and the ticket's chip in the header (12.5)
carry the word in `data-category`, and the rule `:where(.row-ticket, .header-ticket)` of
`web/style.css` maps it to the variables of the pull requests' tints (`--pr-*` and `--pr-*-bg`,
which hold in the light scheme, the dark one and the forced themes alike).

| Category | Tint | The pull requests' level of that tint |
|---|---|---|
| `blocked` | red (`--pr-red`) | checks failing, changes requested |
| `review` | amber (`--pr-amber`) | checks pending, a required check not reported |
| `doing` | blue (`--pr-blue`) | review required, unresolved comments, blocked |
| `done` | green (`--pr-green`) | approved and green, checks passing |
| `todo`, `closed`, none, or a word the page does not know | grey (`--dim`), as a draft or a closed pull request's chip | draft, open, closed, not fetched, can't read |

Purple (merged) is not used. The words stay, so the colour never says anything alone. The two chips
stand on the grounds that `test/web/pr-tints.test.ts` measures (a row, hovered and selected; the
header), so the 4.5 : 1 rule above holds for them; `test/web/ticket-status-tints.test.ts` pins
the mapping — each category with a colour takes its tint's two `--pr-*` variables, and the rule
writes no colour of its own — and the rule itself for the six categories: each one's text (its
tint, or `--dim`) has at least 4.5 : 1 against its own background and every ground a chip stands
on (`--panel`, `--panel2`, `--sel`), light and dark; the page suite compares each chip, in the row
and in the header, with a pull request's chip of the same tint drawn beside it, light, dark and
under both forced themes.

### 12.4 Attention: needs you and seen

A session **needs you** for one of four reasons, in this order:

1. **asks**: a holder's live-session file has status `waiting` (a dialog is open: permission, a
   question); the detail is `waitingFor`. It ends when the status changes. (Design 6.2's state
   `waiting` also covers `idle`, so "asks" is decided on the raw status, not on the state.)
2. **ended**: a terminal of the window ended (7.8) and the session it held is marked
   `ended-unexpectedly` at the next refresh: `window_end_seq` is set (10.2). It ends when seen.
3. **finished**: `turn_ended_seq` is greater than `seen_seq`, and the session is running and idle.
   It ends when seen or when the next turn starts.
4. **unread**: the user marked it so (`e` or the header's `Unread`, 12.5, 12.9): `unread_seq` is
   greater than `seen_seq` (migration 7, 10.2), and the session is not done (a done session needs
   nothing); running or not, so a row under Recent or Earlier can be marked too. It ends when the
   user comes back to it (below: "The mark unread") or marks it read.

A session with several reasons shows the first. A turn that ends unseen on an unread session shows
`finished`, and coming back clears both; once the earlier reason ends without a look (an ask is
answered, the next turn starts), the mark shows again.

**A parked session is quiet** (follow-up F44, 12.15; the owner's decision of 2026-11-24). Its marks
— asks, finished, ended, unread — show in its row as on any row (the bar, the bold title, the reason's
line), but it does not **count** as needing you: it sends no desktop notification (13), the title
bar's `need you` count and the window title's `(n)` leave it out (it is counted by its state
instead, so the parts still add up), Ctrl+Shift+J skips it, a closed block's caption does not count
it, and the switcher never ranks it `Needs you` (12.8). The rule sits in one place, the view model
(`buildListMessage`): a row counts as needing you when its `attention` is set and it is not parked,
and the server says that per row (`needsYou`, 8.2.3), which feeds `needYou.count`, `needYou.order`,
a closed block's `needYou`, the switcher's rank and the notifier (which reads `needYou.order` of the
list it builds). The page's two readers of it — the group card of an open block (`web/pane.js`
`blockInfo`) and the closing of a notification (`web/notify.js` `update`) — read that boolean too
(`needsYou` in `web/attention-text.js`; a row without it, a scripted one, is judged by its
`attention`), so the page decides none of it: what it draws is `attention`, what it counts or closes
on is `needsYou`. Un-parked, the session counts again at the next list; if it needs you then, it
starts to need you then and gets its one notification by the rule of 13. Seen is unchanged:
selecting a parked row marks it seen as any row.

How the view model judges them (stage B, plan B5, B6, B13). "Running" is the row's state: anything
but not running (an ask and a finished turn need it; an end of the window does not). A session with
several holders (a duplicate) has one status: `waiting` when any holder waits, else `busy` when any
is busy, else `idle` when any is idle, else the first holder's; of several holders with that status,
the first one's detail and time. A session running without a readable live file is not finished; nor
is a turn end of an earlier run: "finished" also needs that the idle status the row shows did not
begin after the recorded turn end (`turn_ended_ns` and the status time both known, the status time
later). Within one run the look records the file's status time as `turn_ended_ns` and keeps that
file, so the two are the same value while the session stays idle; a session resumed elsewhere days
after a turn end nobody saw is therefore not `finished · not seen · 3d`, and nothing notifies. Its
limits: a live file with `updatedAt` but no `statusUpdatedAt`, rewritten while idle, loses its
"finished"; a turn that starts and ends between two looks is not recorded, and its later status time
drops the older mark (as the next turn's start does); and, not closed, `/resume X` inside a process
that has been idle since before X's last turn end keeps its status time, so X is still "finished".
An end counts while its `*_seq` is greater than `seen_seq`, or no `seen_seq` is stored; an equal
value is not later. The detail of an ask is the `waitingFor` sanitised (design 7.4), trimmed, and
cut to 120 UTF-16 units with `…`, never inside a surrogate pair (a `waitingFor` has no length limit,
and the list is sent whole); one that is blank once sanitised (empty, or only white space) is no
detail. The time a row shows is the file's `statusUpdatedAt` (else `updatedAt`) for an ask,
`window_end_ns` for an end of the window, `turn_ended_ns` for a finished turn, `unread_ns` for the
mark unread. Ctrl+Shift+J's order, in full: those that ask by that time, the longest-waiting first
and an unknown time last; then those that ended by `window_end_seq`; then those that finished by
`turn_ended_seq`; then those marked unread by `unread_seq`; each the oldest first; ties by session
id.

**When a window end is recorded** (stage B's plan, B10). At each refresh that worked — after the
exits it settled (7.8) — each terminal of the window in state `ended` or `lost` (a keeper that died:
its exit time is the server's clock) that started its program is judged, once, at the first refresh
where its session's row no longer runs and that row's last holder is gone (a lost keeper's program
lives on its SIGHUP for a moment, and its end event can be ingested before it exits, while
`ended-unexpectedly` needs the holder gone, design 6.3; the rows are loaded again once that holder
is gone, 10.1):
its session, the one it shows or else the one it was opened for, gets `window_end_seq` and, as
`window_end_ns`, the exit's time when that row is marked `ended-unexpectedly`; nothing when the
session ended deliberately. A terminal that leaves the list is forgotten. It is the same end when the stored `window_end_ns` equals the exit's
time, so a server restart, which finds a lingering keeper again, never marks it twice; nothing is
judged before the server has read the marks. A session being seen at that moment gets its `seen` in
the same write. At the first start of a stage B server the table is empty, so each lingering keeper
of a session that ended unexpectedly gives `ended` once, with no notification (13).

Seen is a **condition that holds**, not a moment: a session **is being seen** while it is the
selected one in a window that has focus, from 1.5 seconds after it was selected; typing into its
terminal makes it seen at once. While it holds, the server sets `seen_seq` to the next counter
value (10.2) when that clears a mark, and always in the same write as a turn end that happens
meanwhile (10.3) — so a turn that ends in front of the user never shows "finished". Order is by
the counter, never by clock times (10.2). A turn that ended while no server ran is not recorded
(10.3), so it shows no "finished".

**When the hold starts, what typing is, when `seen` is written** (stage B's plan, B9; ruled by the
plan owner). A page holds a session from the moment that page has focus with that session selected;
any change of either starts the 1.5 s again, so a window that comes back to the front sees after
1.5 s too, and focus lost ends the hold at once. Several windows each hold their own; a session held
in any of them is seen. Typing is an `input` that is not `binary` and is not a report a terminal
sends by itself, told by its shape: focus reports (`ESC [ I`, `ESC [ O`), SGR mouse reports (`ESC [ <`
digits and `;`, then `M` or `m`) and the answers to queries (device attributes, cursor position and
status reports, mode reports, `CSI t`, the colours of OSC 4, 10 and 11, DECRQSS). A program that
asks for focus reports (9.2; Claude Code is expected to, not yet checked with the real program) gets
one at every click, chord and return to the window, and a mouse report is no key, so none of them is
typing (else every selection would clear its mark at once). The page swallows the queries (9.3), so
no answer arrives today; were one to come, it is still not typing (a false "typing" clears a mark
unread, a false "not typing" costs the user 1.5 s), and a key whose encoding has a report's shape,
such as Shift+F3 (F3 with any modifier has the bytes of a cursor position report), does not count as
typing either: the hold's 1.5 s apply. An OSC or DCS answer counts only when it is whole in one
message, and a paste holds no ESC (9.1) but its two brackets. The user's own acts on a terminal
without a key are typing: the wheel over a program in the alternate screen that asked for no mouse
reports and an Alt+click, both arrow keys, and an empty paste. Typing into the selected session's
terminal of a focused window completes the hold at once and it holds as long as the selection and
the focus do; typing into another terminal, or into the selected one's while the window has no
focus, makes the session it shows seen once. A `seen` is written only when it clears a mark — a hold
completes, a typing comes, or a mark of a session already being seen becomes known — and always in
the write of a turn end or window end of that session while the hold lasts; there is **no periodic
`seen` write**: nothing writes to the store every few seconds because a window has focus. It is
written on its own only for a session among the list's rows, so that a selection naming no session
leaves no row; one in the write of that session's own end goes with it all the same, since the end
makes the row. The hold is `src/window/seen.ts` on the server's clock (`Clock.after`, which a step of the wall
clock does not move).

**The mark unread** (the owner's decision of 2026-11-25: "when you come back to it"). The user
marks the selected session unread with `e` in the list or the header's `Unread` (12.5, 12.9), and
marks it read with the same key or control (`Read` while the session has a mark seeing clears:
ended, finished or unread; `act unread`, `act read`, 8.2.3). The mark is in the store (migration 7,
10.2): it survives a server restart and shows in every window. A session that asks is not changed
(it needs you until it is answered), a done one and a row of a session not started yet neither;
each is said in a toast. The mark is read again only by:

- a selection that moves to the session from another row or from none, by a key, a click, the
  switcher or Ctrl+Shift+J, in a page that has focus, held 1.5 s (the hold above);
- typing into its terminal (above), at once;
- `e` or the header's `Read`.

Not by staying on the session after marking it (the page that marked it, and every other page that
has it selected at that moment, hold nothing for it until their selection moves away and back),
nor by the window losing and regaining focus with it still selected, a page loaded or reconnected
with it selected, a server restart, or a refresh of the list. This is the one difference from the
hold above, and it applies only while the session is unread: the other marks keep their rules.

How the server decides it (S2 4.3; `src/window/seen.ts`, `src/window/attention.ts`). Each page's
hold also keeps whether its selection came to the session **anew**: moved there from another
session or from none, but for a selection the page reports as its own (`focus.byPage`, 8.2.3: the
first row a page that loads selects by itself at its first list, and the selection a page that
reconnects reports again; a fact the page states, from which the server judges). A page that loads
or reconnects with none selected and whose user then selects the session comes back to it. A
change of focus alone keeps what it was; typing makes it anew; marking
the session unread makes every hold of it not anew and drops a typing not yet taken. A selection
the page moves by itself after a key (the next row after `k` or `d`, a selection that follows
`/clear`) counts as a move. Attention writes no seen for a session that will be unread after its
writes unless it is seen anew, not even in the write of its turn end (10.3); for every other session
nothing changes. A server restart forgets the holds; the mark is in the store, and the pages come
back with a `start` and their own selection (`byPage`): not anew. A done session needs nothing: the
view model gives no `unread` to a done row, the `done` act sets the stored mark's columns NULL at
once, and the look does so for every other way of marking done (the command line's `done`, at the
look after the server's next reload of the rows; an end, a carry over), so that an undone later
does not bring it back. The mark sends no notification (13).

Ctrl+Shift+J selects the next session that needs you: those that ask, the longest-waiting first;
then those that ended; then those that finished, oldest first; then those marked unread, the
oldest mark first. Pressed again it goes on; after the
last it starts over.

How the page goes (stage B, plan B14): Ctrl+Shift+J selects the id of the list's `needYou.order`
(8.2.3, the order above over the rows this page shows) after the selected one, else the first, and
after the last the first again, as a slot chord selects (the session's terminal takes the keyboard
when it has one, else the list). With none, the key bar says `no session needs you`; when only the
selected one needs you it stays selected and the key bar says `no other session needs you`. When
`needYou.count` is greater than the order — the filter or a folded Recent or Earlier hides some —, the key
bar says how many instead: `2 more that need you are hidden by the filter or the fold` (`1 more that
needs you is hidden …`), with none shown `2 that need you are hidden by the filter or the fold`.
While a dialog of stage D is shown it is a window chord like the others (12.9): it says `close the
edit first (Esc)` and selects nothing.

A row that needs you has a coloured left bar, a bold title and the reason on its second line.

The page's marks and words (stage B, plan B13): the bar and the reason's line are in the reason's
colour — an ask in the waiting colour, a finished turn in green, an end of the window in the crash
colour (the mockup's), the mark unread in a blue of its own whose line reads at least 4.5 : 1 on
a plain row and on the selected one in every scheme and colour theme (the themes' accent does not:
3.8 : 1 on the selected row in two of them) —, the line is 12.2's, and the title bar's counts start with `3 need you`
(`1 needs you`), with a dot before it that the style sheet draws in the colour of an ask (a mark,
not a character of the text); the window title is `(3) skydeck`, and `skydeck` while none needs
you. A list without `needYou`, or a row without `attention` (a server of stage A), shows no count
and no mark.

### 12.5 The header

For the selected session: the title (a click edits the label, stage D), the group chip (dashed
`+ group` when none; its tooltip says when the group comes from the title; a ✎ beside it edits
it), the state pill, the project directory, "opened <time> · last active <age>", the short id (a
click copies the whole id), where the title comes from, from follow-up F16 the flags the session
was started with (below), and buttons Note, from issue #166 Restart (12.10: only while the row is
`endable` and not marked done), Done / Undone and, from follow-up F44, Park / Unpark (12.15:
tooltips `park it: it waits under Parked (k)` and `back under Open (k)`), and last `Unread` /
`Read` (12.4: `Read` while the session has a mark seeing clears — ended, finished or unread —,
else `Unread`; tooltips `mark it read (e)` and `mark it unread: it needs you until you come back to
it (e)`; the act and the toast are those of `e`, 12.9). From issue #228 the letter of a button's
list key is underlined in its label while the list's keys work (12.9). The buttons give way, none is cut (ruled
for #166): Restart is not shown while the header is 450 px wide inside or less, Unread / Read while
it is 382 px or less, and Park / Unpark while it is 290 px or less (measured in the suite's font:
with Restart, Unpark and Unread a button is cut below 372 px and the state lies under Note below
403 px; with Unpark and Unread, below 306 and 338 px; with Unpark alone, below 241 and 272 px; the
rules leave slack for other fonts). With the list 400 px wide a window up to about 878 px wide
shows no Restart, one up to about 810 px no Unread / Read and one up to about 718 px no Park /
Unpark (at 640 px Park was cut before); `r`, `e`, `k` and `skydeck park` remain. A done row at the narrowest windows (below about
650 px, with the list at 400 px) is the one case where the state may lie under Note (`Undone` is
wider than `Done`); no button is cut there. From issue #199 a button **Shell** stands before
Restart (before Done without it) while the pane is a terminal of the window that is not ended
(7.10): a click opens the session's shell, shows a hidden one, or hides a shown one, and takes no
keyboard itself (12.9): a shell it opens or shows gets the keyboard, as the key's does, since the
user asked for a shell to type into; one it hides gives the keyboard to the session's terminal only
when the keyboard was in the shell, and else leaves it where it was (the list, the session); its tooltips `open a shell in this session's folder (Ctrl+Shift+S)`, `a
shell is open: show it (Ctrl+Shift+S)` and `hide the shell: what runs in it keeps running
(Ctrl+Shift+S)`. While a shell is open, shown or hidden, a dot in the accent colour stands beside
its word, `Shell ●` (its tooltip and label `a shell is open`): the header's only mark of a shell,
nothing is on the list's row. Shell needs about 60 px more of the line, so while it is there
Restart gives way at 520 px inside, Unread / Read at 452 px and Park / Unpark at 360 px, and Shell
itself, which carries the mark, last, at 290 px (measured as above: no button cut and the state
never under Note down to 232 px); `Ctrl+Shift+S` remains. The fork adds **Chat** / **Terminal**
(12.6, "The chat view") before Shell, or before Restart or Done without it, for a pane whose row is a
session with a transcript: a terminal of the window (also an ended one), a session running elsewhere
or one that does not run; not for a row that is still starting or marked `expired`, nor on the new
form. Its word names the view it switches to; its tooltips are `show this session as a chat, read
from its transcript` and `show this session's terminal`. It has no key. It is 67 px wide whichever
word it shows, and takes about 73 px of the line with its gap, so while it is there Restart gives way
at 523 px inside, Unread / Read at 455 px and Park / Unpark at 363 px, and it itself at 330 px; with
Shell too, at 593, 525 and 433 px, and at 380 px (measured as above, with the same slack). Then
two lines, ruled by the lead on 2026-11-15 (the user may change it), so that the header keeps one
height from stage D on (the next paragraph): **one line for the pull requests** — from follow-up
F18 the session's ticket first (below, with its status from F19), then the window's chip (12.3),
then the open ones side by side as far as they fit (`repo #n · failing`; a click opens one, 9.6),
and at the line's right end
the ticket's button (`+ ticket`, `Ticket` while one is set) and a button that opens the
pull-request dialog (`+ PR` while none is attached) — and **one line for the note**: its first line (a click edits it), or a quiet hint
while there is none. Both lines are there for every session, with and without pull requests or a
note. What does not fit lies one click away in a dialog over the page, which never changes the
terminal's size: the pull-request dialog lists each attached pull request on a line of its own
(`repo #n · approved, green · checked 4m ago`, or `can't read · last read 3h ago · gh: HTTP 502`),
the merged and closed ones folded into `30 merged, 2 closed ▸`, with × to detach one, ↻ to read
their status now, and the field that attaches one; the note's dialog holds the whole note.

Stage A's header (19) has one height for every session and window width, so that the terminal
area under it does not jump between sessions and the page knows its size before a terminal is
shown: the directory is one line, cut with an ellipsis when it is long (the whole path stays in
the page, is selected and copied whole, and is its tooltip); the short id is never cut (ruled by
the plan owner, review of plan task 29).

**The flags it was started with** (follow-up F16; the details
ruled by the lead and on its reviews). The last item of the second line, after the short
id: the flags the session was started with as the hook recorded them (design 5.3) — first the ones
a resume passes on again (design 7.6; `passedOnFlags`) with their values, in the order recorded,
then the ones the recording knows only by name (in no table: a resume does not pass them on), bare,
as recorded (ruled: a session started with a flag never shows nothing) — as one text, `--model opus
--permission-mode plan`; a value is shown as recorded, one with spaces not quoted. They are the
flags of the latest start that has a recorded command line (a resume in another terminal with other
flags replaces them); a session whose start was never recorded shows nothing, as one started
without flags (its resume card says the original flags are unknown). The recording keeps neither a
prompt nor any flag a resume removes (design 7.6: the ones that pick, name, move or place the
session, such as `--resume`, `--continue`, `--session-id`, `--name`, `--worktree`, `--tmux` and
`--bg`), so those are never shown, also when they were typed into the New form. In the short id's
lighter grey (ruled: a side note, not the folder's grey) and its monospace font, with no label
before it and no box, the line's own gap before it whether "id copied" shows or not. At most 40
characters over the whole — characters as they are seen, a joined emoji or a letter with its mark
being one —, the last of them `…` beyond that; its tooltip holds the whole text uncut, `Started
with: <flags>`, and when there are names it does not know, a second line `Not recognised, not
passed again on resume: <names>`. "Started with": a model changed inside the session later
(`/model`) is not seen, and the tooltip claims no more. Not messy (the owner's condition): it never
adds a line and never moves what the line showed before it — it takes only the room the other parts
leave (its gap included), so when the line is short of room it is the first thing cut, down to
nothing before the directory or the short id lose a character; and it shows only once it has the
room of six characters (then six or more, the last of them `…` when cut, or all of a shorter text),
and nothing before, never a bare `-…`. A session with no recorded flag shows
nothing: no empty item, no separator left behind. It is shown for the session the pane shows,
whatever its state (running in the window, in another terminal, an ended terminal of the window, a
session not running), except while the resume card prints the command under "Will run" (12.6),
which holds the flags and names the ones it does not pass on: no flag is printed twice in one view.
A resume card without the command — a word skydeck cannot print or no known directory ("skydeck
cannot show the exact command"), or an expired session, whose card has no "Will run" — leaves the
item shown (ruled on review 2), so the flags are never shown nowhere either. The flags reach the
page as `list`'s `selected.launchFlags` and `selected.unknownFlags` (8.2.3), sanitised by the server
and again by the page, and are shown only as text; nothing new is stored, and `skydeck show`, `ls`
and the list's rows are unchanged.

Editing (stage D) uses the step 1 rules and functions: a label or group that design 7.1 refuses is
refused with the same message; a note is edited in a text box instead of `$VISUAL`, saved as typed
(an empty note is no note), and a save is refused when the stored note changed since the edit
began ("the note was changed elsewhere while you edited it; your text is still in the box"); `+ PR`
attaches with origin `manual` and fetches at once (design 7.3). Done shows an Undo toast. An edit
acts only on a session the store knows (a `new` session not started yet: "this session has not
started yet; edit it once it runs"); a note whose stored text already is the text sent, or whose
text stores nothing (empty or white space) while there is no note, is saved with nothing written (a
save sent again after its answer was lost, also one that cleared the note), and between two windows
label, group and done are last-write-wins, as two commands are. That fetch, and ↻'s explicit
refresh, run in the background on the server, so that the dialog answers at once: one at a time per
server, a request the running one already covers joining it and every other waiting to run
together when it ends, all of them ended by the server's stop; one that fails shows as `can't
read`, as after `pr add`. A note saved in the window removes the note file a failed editor kept,
as `note --set` does (design 7.1).

**The ticket link** (the details ruled by the lead).
The group stays only a group (design 7.1), and nothing in the core depends on one ticket system
(design 1): with `ticketUrl` set (16.4), the group chip opens the session's ticket. When the group
holds a ticket key — the text `groupPattern` matches in it, made of letters, digits, `-`, `_` and
`.` and starting with a letter or a digit (the default pattern matches nothing else) — the address
is `ticketUrl` with `{key}` replaced by exactly that text, as 9.6's rule re-serialises it, and only
while it has no user name or password and its host is the one the parser reads in `ticketUrl` with a
stand-in for `{key}`, and while `ticketUrl` holds no white space or control character and leaves no
percent-escape unfinished right before `{key}` (a key would finish it: `…/%2{key}` with `e.` makes
`..`). The chip then shows that it is a link (an arrow after the key, underlined), its tooltip is
the address, and a click on it that selected no text opens it where any link opens (9.6: `act
open-link`, which the server checks again; the default browser, or Edge with `window.links`
`"edge"`). Without a link the chip is plain text.
The chip never edits: the ✎ beside it and `g` edit the group, with and without a link, and while
there is no group the dashed `+ group` sets one. So nothing a program wrote into a title can add a
host, a path or a query: the key holds no `/`, `?`, `#`, `@`, `:`, `%` or white space, and the URL
parser, not the text, decides that `{key}` stands after the host (16.4). The address reaches the
page as a string of `list` and is shown only as text; it never becomes markup. skydeck itself reads
nothing from the ticket system: no API, no login (a status, when one is read, comes through `gh` or
through a program the user configures: "A ticket's status" below). `skydeck show` prints the
address as `ticket:` after `group:` while the session has no ticket of its own (below; its `--json`
does not hold the group's link), followed by its status when one is read (below).

**The ticket of a session** (follow-up F18, step 1;
the details ruled by the lead). A session has at most one ticket, which the user sets: a JIRA
issue, a GitHub issue, a ticket of any tracker — whatever has an `http` or `https` address. It is
set from one text (design 7.1): a whole link, taken as the window opens it (linkToOpen's form, 9.6:
the host in lower case, a default port dropped, a space encoded) when the window may open it, at
most 2,048 characters, with no control character and no user name or password; or a bare key
(the key rule above), which becomes `ticketUrl` with the key filled in by the rule above — the
address is what is stored, so a later `ticketUrl` moves no stored ticket —, refused without a
`ticketUrl` with what to do (`a ticket key needs ticketUrl in config.json: set ticketUrl, or give
the whole link`); an empty text removes it; anything else is refused with its reason (`a ticket
link must start with http:// or https://`, `a ticket must be one line`, `a ticket cannot contain
control characters`, `a ticket link is at most 2,048 characters`, `a ticket link cannot hold a user
name or a password`, `the window does not open this link: …`, `ticketUrl makes no link the window
may open from this key; give the whole link`, `not a ticket: give an http or https link, or a key
like ABC-123`). Setting one replaces the one before. It is stored (10.2, migration 3).

Its **chip** starts the header's third line, before the pull requests: a short name and ` ↗`, in
the accent colour with the name underlined, as the group chip's link; the whole address is its
tooltip, and a click on it that selected no text opens it as the group chip's link does (`act
open-link`). The name is worked out from the address by one function on the server and sent with
it: the key when the address is the configured `ticketUrl` with a key filled in; else `KEY` for a
path `/browse/KEY`; else `repo #n` for `github.com/owner/repo/issues/n` or `/pull/n`; else the last
part of the path that is not empty, decoded, at most 24 characters with `…`; else the host. It is
only ever text (sanitised by the server and again by the page). A session without a ticket shows
nothing there, and what the line shows today keeps its place; when the line is short of room the
open pull requests give way, whole, before the chip loses a pixel (it takes its room first). Below
that it is the room of the chip, the pull requests' chip and the two buttons that counts, measured
in the page suite's Chromium with the list 400 px wide and three open pull requests: the ticket's
chip is whole down to a window of about 760 px, then cut with an ellipsis (at 720 px its arrow
alone, at 700 px an empty pill); `Pull requests` is whole down to about 700 px with a ticket and
about 690 px without one (on `main` before F18, about 620 px: the new button takes about 70 px of
every session's line), and narrower the line is clipped at its end. The header's four lines and
their heights never change, at any width (ruled by the lead: no layout change in F18; a narrower
button or another place for it is the owner's later choice). The name is one part of the
chip, so that a status can stand beside it (follow-up F19, below; those widths are F18's, of a
chip without a status). The button
`+ ticket` (`Ticket` while one is set) stands just before the pull-request button, which keeps its
place at the line's end; it and `t` in the list (12.9) open the ticket's dialog: one field holding
the ticket's address (empty while there is none), its placeholder `a link`, and `, or a key like
ABC-123` only while `ticketUrl` is configured (`list.selected.ticketKeys`); Enter saves, Esc and
Cancel close, a refusal shows the server's words under the field and keeps the text, as in the
other dialogs. The group chip and its link are unchanged: the two stand side by side, the group's
link worked out from the group as above, the ticket the one the user set. The filter (12.8) finds a
session by its ticket's name and address, and by its status' text (F19); `skydeck show` prints the
ticket as `ticket:` (in place of the group's link) and in its `--json`; `skydeck ticket set <ref>
<link-or-key>` and `skydeck ticket clear <ref>` set and remove it, and `t` in the interactive list
(design 7.4). Nothing about a ticket is read from a transcript; its status, where a provider reads
one, is fetched and shown (below, follow-up F19), and nothing else about it is fetched.

**A ticket's status** (follow-up F19, step 2 of the ticket
field; the details ruled by the lead). *Whose.* The ticket whose status is read is the session's
own (above), else the address its group gives through `ticketUrl` (the group chip's link, above).
*By whom.* A status exists when a provider takes that address, tried in this order: the first rule
of `ticketStatus` (16.4) whose `match` is the start of the address — a program the user names —;
else, for an issue's address `https://github.com/<owner>/<repo>/issues/<n>` (a pull request's key
rules, with `issues` for `pull`: the host in any case, with or without `www.`, anything after the
number stripped), GitHub, through `gh`. The address of a pull request (`/pull/<n>`) gets no status,
even when a rule's `match` would take it, and an address no provider takes has none: everything is
then as F18 left it. One fetch and one cached row (10.2) belong to an address, however many
sessions share it. skydeck holds no tracker's own code but GitHub issues' and handles no
credential: a program reads its secret from a file its owner keeps, never from `config.json`.

*The program.* A rule is exactly `{ "match": …, "command": [ … ] }`. `command[0]` is the program — a
name looked up on `PATH`, or a path, a relative one being relative to the user's home directory —
and the rest are its arguments; in the arguments only, never in the program, every `{url}` becomes
the address and every `{key}` the ticket's KEY (ruled on review 2: never the chip's display name),
both in one pass, so that what was put in is not read again. The key (`ticketKeyOf`) is the part
the address holds in the place of the configured `ticketUrl`'s `{key}`; else the `KEY` of a path
`/browse/KEY`; else the last part of the path that is not empty, as written (not percent-decoded),
whole, when it passes the key rule above (letters, digits, `.`, `_`, `-`, starting with a letter or
a digit: never an option such as `--help`) and holds at most 128 characters. When a rule's command
uses `{key}` and the address gives none, the program is not run and the read fails with `the
ticket's address gives no key for {key}; use {url} in the rule`, the old status kept; a program
still checks what it is given. The runner starts it without a shell, as a list of words, so that
an address with spaces, quotes, `;` or `$(…)` arrives as one argument, unchanged; its standard
input is `/dev/null` (closed); it runs in the server's environment (the command's own for
`skydeck ticket refresh`; the launcher's variables that 7.4 strips for a terminal's program stay
in it) with the user's home directory as its working directory, for 10 seconds; of its standard
output and of its standard error the first 4 KiB (4,096 bytes) are kept, the rest is read and
dropped. skydeck kills only the program it started — at the 10 seconds and at the server's stop —,
not what that program started (ruled: a process group is a later choice of the owner's): a script
bounds what it starts (`curl --max-time 8`, `timeout 8 …`) or ends with `exec`. The first line of
standard error is kept in the database and shown (never logged): a program must not print its
secret.

*The answer's contract.* The first line of the program's standard output is the status' text: a
carriage return at its end dropped, escape sequences and control characters dropped and tabs turned
into spaces (design 7.4's sanitiser), trimmed, its first 40 characters kept. The second line, if
there is one, is the category, one of six words — `todo`, `doing`, `review`, `blocked`, `done`,
`closed` —, trimmed and compared in lower case; any other second line means no category (grey); the
lines after it are ignored. A **failure** keeps the status the address had and its age and saves
the failure's words, which the window shows: for a timeout, `the status command timed out after 10
s`; for a program that is not found, `the status command <its last path part> is not installed`;
for an exit other than 0, the first line of standard error that has anything on it once sanitised
(at most 200 characters, a cut one ending in `…`), else `the status command exited <n>` (`the
status command was killed by a signal` when a signal ended it); for an exit 0 with an empty first
line, `the status command printed no status`; for a program that cannot be started, `the status
command could not be run: <the first line of the reason>` (not executable: `… could not be run:
spawn <the program> EACCES`, the runner's words; test/ticket-status-programs.test.ts).

*GitHub issues.* `gh api graphql --hostname github.com`, in a batch of its own — the pull
requests' query is not changed —, one alias for each issue, `i<n>: repository(owner: …, name: …) {
issue(number: …) { state stateReason } }`, at most 50 to a call, 10 seconds, `gh` in the caller's
environment without `GH_HOST`, `GH_FORCE_TTY` and `CLICOLOR_FORCE` and with `GH_PROMPT_DISABLED=1`
and `NO_COLOR=1`, as for the pull requests. `OPEN` reads `open` (category `doing`); `CLOSED` as
`COMPLETED` reads `closed` (`done`), as `NOT_PLANNED` `not planned` (`closed`), as `DUPLICATE`
`duplicate` (`closed`), without a reason `closed` and no category; a reason or a state not known
here reads as its own words in lower case with `_` as spaces, and no category. A failure has the
pull requests' words: `gh timed out after 10 s`, `gh is not installed`, `gh returned output skydeck
could not read`, the first line of standard error (when `gh` is not logged in: `To get started
with GitHub CLI, please run:  gh auth login`), `gh exited <n>` (`gh was killed by a signal`), `gh
could not be run: <the first line of the reason>`, and, for an issue GitHub does not find,
GitHub's own message, else `not found`. Two addresses of one issue are asked once.

*When it is read.* At once, in the background, when a ticket is set or changed in the window (`act
ticket`) and a provider takes the new address (`skydeck ticket set` reads nothing, ruled by the
lead: F18's behaviour and output; the status then comes with the server's next round while a page
lists the session, or with `skydeck ticket refresh <ref>`); by the server's tick (10.1), for the sessions the pages list, when a
status is due — never tried, or its last attempt older than `ticketRefreshMinutes` (16.4; 10 by
default), or, when its category is `done` or `closed`, older than 12 hours instead —; and whatever
its age, on demand: the dialog's ↻ (below; `act ticket-refresh`, 8.2.3) and `skydeck ticket
refresh`. The server runs one read at a time, so one status program at a time, and starts at most
5 programs in a round of its tick (10.1); `skydeck ticket refresh` runs its own reads in its own
process, one after the other. A result the server saved reaches every page within a second, as an
edit does; one a command saved, with the server's next refresh (within 2 seconds, 10.1). Nothing is read for a session no page lists, and nothing at all for an address no
provider takes. The server reads `ticketStatus` and `ticketRefreshMinutes` from the file at its start only:
after changing either by hand, `skydeck window --restart` (from follow-up F36,
`ticketRefreshMinutes` changed in the settings screen applies at once, 12.13).

**The ticket's chip with its status.** Once a status is known the chip reads `<name> · <status> ↗`
in the category's tint (12.3: the text colour and the faint background of the tint; grey, `--dim`
with no tinted background, for `todo`, `closed` and no category) in place of F18's accent colour,
the name still underlined and the status not. Its tooltip holds the address, then `<status>,
checked <age> ago` (the age of the last attempt, which is the last read when it succeeded); after
a failure `status not read: <words>` and, under it, the last known status and its age (`<status>,
checked <age> ago`, the age of the last read that succeeded). While no status is known the chip is
F18's (accent colour, underlined name, ` ↗`), its tooltip the address and, after a failed first
attempt, `status not read: <words>` under it. A ticket that comes from the group (not stored) has
the chip only once a status is known or an attempt was made, so that a session whose ticket no
provider reads looks as F18 left it; and that chip shows the STATUS ALONE (ruled by the lead on
2026-11-19, amending T6: the group chip of line 1 already names that ticket in most sessions, so a
second `ABC-123` would name the key twice) — in the category's tint, with no name and no ` ↗` —,
or `status not read` in grey while every read failed; its tooltip holds the ticket's name first,
then the address and the status' age or the failure's words as above. A click on it opens its
address, the button stays `+ ticket` (it names the ticket the user set), and the group chip and
its link do not change. The header
keeps its four lines and their heights: when the line is short of room the open pull requests give
way first, then the status part is cut, with an ellipsis, before the name (it shrinks a thousand
times as fast), and only then the name; the chip may be up to 36em wide with a status (24em
without, as in F18).

**The ticket dialog's status line.** While a provider reads the session's ticket, the dialog (`t`,
the header's button) has, above its field, a line `In Progress · checked 3m ago` — after a
failure `status not read: <words> · last <status>, checked <age> ago`, or `status not read:
<words>` while no status is known, and `status not read yet` before any attempt —, in the
dialog's own grey (it takes no tint: the header's chip and the row's carry the colour), one line
cut with an ellipsis where the dialog ends and whole as its tooltip, and a ↻ at its right end (its
title is `read its status now`); without a provider the line and the ↻ are not
there. ↻ sends `act ticket-refresh`, is disabled while the answer is awaited, leaves the keyboard
in the field, and a refusal shows under the field as the dialog's other refusals do. The line is
drawn again by each `list`, so that a saved result shows in it.

**In the commands.** `skydeck show` prints its `ticket:` line with ` · <status>` after the address
and, after a failure, a line under it, `status not read: <words>`, indented to the values' column;
its `--json`'s `ticket` (still only the ticket the user set, F18) gains `status`, `category`,
`okAt` and `triedAt` (ISO times) and `error`, each null when not known, also when no provider reads
it. `skydeck ticket set` prints F18's line and reads nothing; `skydeck ticket refresh <ref>`
reads that session's ticket now — the one set, else its group's — and prints `<short id> ticket:
<address> · <status>` (after a failure ` (status not read: <words>)`), or `<short id>: no status is read for this session's ticket`;
without `<ref>` it reads the ticket of every session, done ones included (as `skydeck pr refresh`
reads every session's pull requests), each address once, one program after the other (in the
command's own process: the server's one-at-a-time rule is the server's), and prints `fetched <n>,
failed <m>`. `show`, `ls` and the interactive list print what is cached and run
nothing; `ls` is unchanged.

### 12.6 The right side

- **A session open in the window**: its terminal. The page attaches to the terminal it shows and
  keeps the terminals it has shown attached (their xterm.js instances live), up to 8, the least
  recently shown detached beyond that; while the window is hidden (minimised) it detaches all but
  the selected one. Switching between attached terminals is instant; switching to another costs one
  snapshot (7.3).
  The terminal's text keeps a margin in the terminal's own background: 8 px above and below,
  10 px at the left, and 10 px between the text and the scroll bar's room, which stays at the
  terminal's right edge and is always kept, whether the scroll bar shows or not (so without one
  the text ends 24 px or more from the edge; ruled by the plan owner, F2's review 1: the size must
  not depend on the scrollback). The size is in whole cells, so at the right and the bottom the
  margin is wider by what is left of a cell. The size the page proposes is counted inside it
  (8.2.6); what lies over the terminal (its bars, the hint, the find bar) keeps its place in the
  terminal's box. A wheel in the margin does what a wheel over the nearest cell of the text does,
  once: it scrolls the scrollback, or in the program's mouse mode reaches the program as one
  report (ruled, F2's review 2); at the left from the margin's px 6, since its first 5 px at the
  border lie under the list's handle (issue #192, 12.1). The lines that frame the terminal — the
  list's right edge, the
  line under the header (in every pane: one header, one colour; and under an ended bar), the line
  over the key bar — have one colour of their own (`--edge`), softer than the page's other lines
  in both colour schemes; the focused zone's coloured top edge (12.9) is the focus sign and keeps
  its colour. The notice bars over the terminal keep their own line (`--line2`): they lie over
  the terminal, not on its frame, and must stand out from its text (ruled, F2's review 1). Follow-up F2:
  before it, the text touched the list and the header, and xterm.js's
  own style painted the 4 px and 2 px it had there black, which read as a hard border, above all
  in the light scheme.
  The terminal's text is drawn at least 4.5 : 1 against the cell's background — xterm.js's
  `minimumContrastRatio`, at the default of VS Code's terminal; dim text at half that, by xterm.js's
  rule —, so that a colour meant for the other background is made lighter or darker until it can be
  read: a program that assumes the other colour scheme (Claude Code in a theme of its own for it,
  which a running Claude Code keeps when the page's scheme changes), or a fixed 256-colour or 24-bit
  colour chosen for a dark background. A colour that can be read already is drawn as it is
  (2026-11-20).
  The terminal's font list names no symbol or emoji font (`"Cascadia Mono", "Cascadia Code",
  Consolas, monospace`, the same in `--term-font`): what those fonts lack, Windows' own fallback
  draws — an emoji in colour, a joined emoji (ZWJ, skin tone) as one picture, and a symbol of
  text presentation such as Claude Code's `⏺ ⎿ ⏵ ✻ ⚠` in the program's colour. With "Segoe UI
  Symbol" in the list every emoji was drawn from it, in one colour (the red, orange, yellow and
  white circles were all grey), and a joined one as its parts squashed into two cells; with "Segoe
  UI Emoji" ahead of it, `⏺ ⚠ ❤` would be colour emoji too, whatever colour the program gives them
  (#154; 2026-11-21).
  What the server says about a terminal is shown over that terminal, as the page's own text and
  never written into it (so that the page's screen stays the screen side's): the reconnecting bar
  (7.8) and "sized by another window" (8.2.6) while they hold; a gap or a newer keeper, which the
  server repeats after every snapshot, until a later snapshot is followed by the terminal's stream
  without it — and one the user dismissed is not shown again for a repeat; a dismissal is
  forgotten once a snapshot's repeat ends without that notice, and a notice that comes in the
  stream shows again (a new occasion). The page cannot tell a new occasion that comes right
  after a snapshot, before the terminal's stream goes on, from the repeat of one dismissed: it
  stays hidden then (a named limit). And `input-full` ("this terminal is not taking input at the
  moment: not all of what you typed or pasted reached the program", true of all three reasons the
  server takes no input) until input sent after it was taken (the server answers input it
  refuses at once; plan task 28). Of a paste that is refused in part, the program gets the parts
  that were taken and may be left inside the bracketed paste (no end marker): the server takes
  or refuses each `input` message on its own and answers only a refusal, and the page has sent
  every part of the paste before the first refusal can come, so it cannot hold back the rest or
  send the end marker later (a named limit).
- **A session's shell** (issue #199, 7.10): a panel under the session's terminal, `#shell`
  under `#terminal` in the right zone, with a bar between them (`#shell-bar`). The split
  (`web/shell-panel.js`, its rules pure in `web/shell-panel-split.js`): the terminal area is the
  right zone's box less its borders and the cards; each of the two keeps room for at least 4 rows
  (`least`: what 4 rows of the measured cell and the margin of the text need, 84 px while no cell
  can be measured); the bar is 6 px; in an area lower than twice `least` and the bar the shell
  takes the whole area (`data-shell="full"` on the zone: neither the session's terminal nor the bar
  is laid out, and the key shows and hides the whole-area shell); else (`data-shell="split"`) the
  shell is the stored height, a third of the area rounded while none is stored, held to `least` …
  the area less the bar and `least`, and the session's terminal the rest. A `ResizeObserver` on the
  zone and the cards applies the rules again when the area changes, and each terminal is told its
  size (8.2.6). **The bar** (modelled on the list's handle, 12.1): a press of the primary button
  and a move change the height with the pointer, live, within the bounds; the drag begins once the
  pointer is more than 3 px from the press; the release keeps the height in the page's own
  `localStorage` under `skydeck-shell-height` (whole px; anything but a whole number of 1 to
  100,000 counts as none; a begun drag released at its press stores nothing); a double click
  removes it (back to a third); a `storage` event makes the profile's other pages follow. One
  height for all sessions, remembered for the window and nothing of it sent to the server; storage
  that throws keeps nothing, and the height holds for the life of the page. Its tooltip: `Drag to
  change the height of the shell. Double-click: back to a third.` It takes no keyboard (12.9) and
  does nothing while a dialog is shown (a drag that meets one ends as at a release). The panel is
  a second instance of the terminal view, with its own terminals, find bar, shown terminal,
  refit and limit of attached terminals: the page keeps up to 8 session terminals and up to 8
  shells attached, each the least recently shown detached first, and while the window is hidden
  only the shown one of each. `snap`, `size`, `exit`, a terminal's `notice` and the output go to
  both views, each ignoring a terminal or a channel it does not have; the exits and the re-attach
  of a reconnect stay the session terminals' own. Which shells it shows is the page's own and in
  memory only (`state.shellsShown`): the panel is drawn while the pane is a terminal that is not
  ended, `list.shells` has a shell of it and the page shows that shell; a shell is attached only
  once its panel was shown, and stays attached while hidden. The page that sent `act shell` shows
  the shell when a list brings it (and gives it the keyboard while its terminal is still the
  pane's, the keyboard is still where it was at the press and no text is selected: what the user
  typed or clicked meanwhile keeps its place, and a dialog its keyboard); an act whose shell the first list after its answer does not bring is forgotten, so a
  shell another window opens later opens no panel here. A refusal is the toast also when a list
  brought the shell already: one that ends at once is listed while the server waits for its end,
  so its panel comes and goes, and the answer says why. Selecting another session keeps each
  session's panel shown or hidden as it was on this page. A shell a list no longer has (its
  `exit`, its session's end) leaves the page — also one this page hid, whose terminal the view
  still held —, and the keyboard goes to the session's terminal when it was in the shell (ruled);
  else it stays where it was.
  After a reload, a reconnect or a restart of the server every shell is hidden (8.2.5) and the
  header's dot says it is there (12.5).
- **A session running in another terminal**: the card of 7.9.
- **A session not running**: the **resume card**: how it ended (exited normally, ended
  unexpectedly, mid-turn), last activity, the directory, the exact command (design 7.6's), the flags
  that will not be passed on, a warning when the transcript is expiring; for an expired session the
  button is disabled. A single click on a row selects it and shows this card; it does not resume
  (a resume costs a process, and history is easy to misclick). Enter, a double click or "Resume
  here" resumes (11.3). Refusals and launch failures show their lines on the card.
  **Other flags…** (issue #188, part 1; design 7.6 "Other flags"): a second button beside "Resume
  here" on the card's action line (title `Resume it with other flags for claude (f)`; disabled with
  it for an expired session), or the list key `f` (12.9), or the ended bar's `Other flags…`
  (below), puts in place of that action line the
  New form's flags line — the same component: the field `Flags for claude`, the ★, the favourite
  chips (all of the favourites' rules above) — then `Start`, the hint `resumes in this window with
  these flags · Esc goes back` and the form's own result line. While it is open "Will run" (the
  plain resume's command) is not shown, the warnings stay, and Esc brings it back (ruled: no live
  preview of the command the field would give). The field opens with the flags a plain resume
  passes on (`list.selected.resumeFlags`, 8.2.3), written so that the rule above splits them back
  word for word: a word as it is when it is not empty and holds no white space and no quote, else
  in `'…'` when it holds no
  `'`, else in `"…"` when it holds no `"`, else as touching pieces — its runs without `'` in `'…'`,
  each `'` in `"…"` —, one space between words (`web/favourite-text.js`'s `flagsText`, held to the
  server's split by a test). When a recorded flag holds what the field cannot hold as it is
  (`resumeFlags` null: a line break, another control character, a bidirectional control) it opens
  empty, its result line saying `the flags it was started with hold a character this field cannot
  show; Resume here passes them on as they are`. The keyboard goes into the field, at its end.
  Pressed (or `f`) before the list has brought the session's payload (`list.selected`, which
  comes with the list that answers the page's view), it opens once that list has come, never empty
  for flags it does not know yet. Start
  (Enter in the field, on the ★ or on the chips, as in the New form) sends `act resume` with the
  field's text as `flags`; an empty field resumes with no flags at all. A refusal, and a launch
  that failed, show on the form's result line, where the New form shows its own — so does the
  refusal of a plain resume made while the form is open (Enter in the list, a double click; ruled
  by the plan owner) —, and the form keeps
  its text and the keyboard; a resume that started gives its terminal the keyboard, as "Resume here"
  does. Esc returns to the card, nothing sent, the keyboard on `Other flags…`. The form belongs to
  the card it was opened on: when the right side shows anything else (the session's terminal,
  another session, the New form), it goes, and the card shown again later is the plain one, whose
  form opens again with the plain resume's flags. The text is held to `act new`'s bounds (1,024
  bytes of UTF-8: a longer one is refused by the page before it is sent, a named limit for a long
  recorded system prompt); a text made from the recorded flags that is longer is said on the form's
  result line when it opens, not only at Start (ruled): `the flags it was started with are longer
  than this field takes (at most 1,024 bytes of UTF-8): shorten them before Start, or use Resume
  here`, the field holding them. Nothing is saved for the session (design 7.6): its start is
  recorded, and the header shows the new flags once it has started (12.5, follow-up F16).
- **An ended terminal**: its last screen, dimmed, under the bar of 7.8 (Resume, Close), without a
  number (follow-up F43, 7.6). Until
  the page has the terminal's exit the bar says `claude is not running in this terminal`. Issue
  #188 (ruled by the plan owner: the usual case is a session just exited in the window): with
  both, the bar has
  `Other flags…` between them (title `Close this terminal and resume the session with other flags
  for claude (f)`; the list key `f` does the same there). It does what Close does (`close-terminal`;
  a refusal shows on the bar's line, as Close's), and once the list no longer holds that terminal
  the right side shows the session's resume card with its `Other flags…` already open — the field
  filled as below, the keyboard in it —, whatever came first, the list or the answer. Esc there
  leaves the plain resume card. The request ends when the session runs again (a terminal of it
  other than the one closed is shown, or it runs elsewhere) or anything but that card shows, so a
  later plain Close never opens the form. It closes nothing unless the form can then be shown
  (ruled by the plan owner): for a session the list does not show it says on the bar's line `the
  list does not show this session; show it there to resume it with other flags` (`f` says the list
  keys' own `no session selected` in the key bar, as those keys do), for an expired one `its
  transcript is gone: it cannot be resumed`. A
  selected session the list does not show (a filter, the chips, done sessions hidden, a folded
  Earlier; 12.9) has its row in the list's `selectedRow` (8.2.3, stage E): its terminal of the
  window is shown with its header and, once ended, under this bar with Resume and Close, as for a
  listed row (issue #188: its `Other flags…` there closes nothing and says on the bar's line that
  the list does not show the session, since no resume card would show it). Known limit, narrowed
  by stage E: a session the view model does not list even with done ones shown (an ended
  terminal of a session without a transcript) has no `selectedRow`, so
  while the window shows its ended terminal the bar has no Resume, and Close only once the page
  has the terminal's exit — the bar is drawn from the row, not from the terminal (stage A's plan,
  contract 2.9 `endedBar(row, exit)`; accepted by the plan owner, review 2 of plan task 29).
- **New** (Ctrl+Shift+N, `+ New` or the switcher's `new` or `> new`, 12.7): a form with the directory (a list of the known project
  directories, most recent first, defaulting to `window.newDir` when it is set (16.4, `New sessions
  start in` in Settings, 12.13: it always wins), else to the selected session's — from stage E also one
  the list does not show while a terminal of the window shows it (12.9) —, else to the most recent
  one, or a typed absolute path; a `window.newDir` that no longer exists is shown all the same, and
  Start's refusal says so, as for a typed one),
  the label, the group, the **Permission mode** and the **Model**, and extra flags. A label or group left empty, or holding only white space,
  is none (ruled by the plan owner, review of plan task 32: `skydeck new --label ' '` is refused,
  a blank form field is not). A label that starts with a ticket key gives the group
  through `groupPattern` (design 7.1) unless a group is typed. Flags are words separated by
  any whitespace (spaces, tabs, line breaks, the no-break space of a pasted text: nothing can hide
  inside one word);
  `'…'` and `"…"` group words (no escapes, no variables); a NUL is refused (no program can be given
  it); design 7.7's refusals apply. Permission mode and Model (the fork owner's request of
  22-12-2026) are two choices of fixed lists, each `Claude’s default` first: the modes of
  `claude --permission-mode` (2.1.355: `manual`, `acceptEdits`, `plan`, `auto`, `dontAsk`,
  `bypassPermissions`, the last shown as `Allow everything (bypass permissions)`) and the aliases
  of `--model` (`fable`, `opus`, `sonnet`, `haiku`, `opusplan`). They start with
  `window.newMode` and `window.newModel` (16.4, Settings 12.13), else `Claude’s default`; a
  choice changed in the form counts for that session only. A pick other than `Claude’s default`
  becomes `--permission-mode <mode>` or `--model <alias>` in front of the form's flags (`act new`'s
  `mode` and `model`, 8.2.3; the server checks them against the same lists). A flag of the same
  kind in the flags field wins, and the pick is then left out: `--permission-mode` or
  `--dangerously-skip-permissions` for the mode, `--model` for the model (so a favourite such as
  `--model sonnet` keeps working). The form follows the flags field as it is typed and as a
  favourite is clicked (`flagsChoices` in `web/new-choices.js`, the server's rule; a test holds the
  two together): a line under a choice the field overrides says that the flags field sets it and
  the choice is not used. While the mode that counts (the field's, else the choice's) is `Allow
  everything`, a line under the choice says that Claude runs every tool without asking and the
  answer panel shows no permission prompts; while it is `Deny what would ask`, that Claude refuses
  every action that would ask and the panel shows none. The choice names that line and the
  override line as its description. Enter on either choice is Start, as in the fields.
  The first session Claude Code starts in that mode shows its own warning dialog, to accept in the
  terminal; skydeck does not skip it. The flags are recorded as every start's flags are (design 7.6), so
  a resume passes them on; a resume never adds the settings' mode or model. `skydeck new` on the
  command line does not use the two settings. It starts in
  the window (11.3). Esc in the form closes it: the form is the page's own, not the terminal's
  (12.9; accepted by the plan owner, review of plan task 26).
  **Favourite flags** (follow-up F15): a ★ at the end of the
  flags field saves the field's whole text as a favourite, and a row of chips under the field
  shows every favourite, in the order they were added. skydeck keeps them for the window, in the
  store (10.2): every window and every server after a restart see the same list; not in
  `config.json`, not in the browser, and no command manages them. A favourite is one text of one
  or more flags as typed, trimmed. It is refused, with words the form shows, when it is empty,
  when the rule above cannot split it, when it holds a line break (U+2028 and U+2029 too) or
  another control character or a bidirectional control (what design 7.4's sanitiser takes away or changes, so that a chip shows
  the favourite as it is; ruled on review 2 of F15), when it is longer than 200 characters, when
  it has the same words as a favourite already (however spaced or quoted), as a thirteenth (at
  most 12), and when
  it holds a flag design 7.7 refuses (`prepareNew`'s rule and words: a favourite never holds what
  Start would refuse). The ★ (title "Save these flags as a favourite") is enabled only when the
  page sees none of those reasons but the last, which the server alone judges (ruled by the plan
  owner, F15: the page holds no copy of the flag table): its refusal is the form's result line,
  nothing is saved and the field keeps its text; a disabled ★'s title names its reason. A disabled
  ★ keeps the keyboard and its place in the order of Tab (it is `aria-disabled`), so that pressing
  it never moves the keyboard (review 2 of F15). A save's chip comes with the server's list, which
  can follow the answer by up to a second (8.2.3: at most a list a second): the page asks for it
  with a `view` after the answer, and the ★ stays disabled until it comes. A chip
  shows its favourite in monospace, cut at 28 characters with `…`, the whole text in its title. It
  is on while the field's words hold the favourite's words as one run, both split by the rule
  above — the page's copy of the rule, held to the server's by a test —, and off otherwise, every
  chip while the field cannot be split; its state follows the field as one types. A click on an
  off chip adds its text at the end of the field, one space between; on an on chip it takes every
  run of its words out of the field (so that the chip is off after it), the rest as typed; the
  page sets the field's text, which the browser's own undo (Ctrl+Z) then does not take back (a
  named limit, ruled on review 2 of F15). A
  chip's × (title "Remove this favourite"), shown on hover and while the chip has the keyboard,
  removes the favourite without asking; the form's hint line then reads `Removed <text> · Undo`,
  the text cut as the chip's, the whole in its hover title (ruled, F15), until the form closes or
  the favourites change again, and Undo puts it back at its old place. A removal and an Undo show
  in the chips at once, before the server's list: the page keeps the lists its own changes lead
  to until the server's lists have caught up, and a list that is none of them — another window's
  change — takes the Undo away. Removing a favourite never changes the field, also when the
  Delete or Backspace that removed it is held: the key's repeats remove no second favourite, and
  the keyboard never lands in a text field because of these controls (a key pressed elsewhere acts
  only when pressed again, 12.9): the ★ keeps it while it saves and once it is disabled (ruled
  on review 2 of F15); when the row that had it goes away (its last chip removed) the ★ takes it;
  Undo pressed from the keyboard gives it to the chip it puts back.
  Keys: the ★ and then the chip row come after the
  flags field and before Start; the row is one Tab stop, ← → move between its chips, Space turns
  the one that has the keyboard on or off, Delete or Backspace removes it; Enter is Start on the
  fields, the ★ and the row alike (Undo, a button after Start, takes Enter as a button does);
  Esc closes the form. None of the row's keys is a list key or a window chord, and the window
  chords act from the row as from the form's fields (ruled, F15). A click on a chip, its ×, the ★
  or Undo takes no keyboard. The form opens with the flags field empty and every chip off, whatever was
  used before: no favourite is ever on without a click, and Start sends the field's text, as
  before.
  **The group of the selected session** (follow-up F28, the owner's request of 2026-11-19: a new
  session that belongs with one already open should land in its group). When the session the
  form takes its directory from (the rule above, the same session) is in a group — its stored
  group, or the key at the start of its title, as the list shows it —, one chip with that group's
  name stands right after the Group field, on its line: in the look of a favourite's chip, cut at
  28 characters with `…` and, short of room, at half the line, its hover title and its name for
  assistive technology `Use the group <name>` with the whole name. It costs the form no height
  (the line keeps the field's), and a form without it is the form as before, but that once the
  list has a group the Group field shows the browser's own arrow at its right end while it has the
  keyboard or the mouse, as Directory does (what a list of completions brings). A click on the
  chip, or Enter or Space on it (a button, the stop of Tab right after the field), puts the name
  into the Group field in place of what is there (the page sets the field's text, which the
  browser's own undo, Ctrl+Z, then does not take back: the favourites' named limit); it starts
  nothing, takes no keyboard on a click and stays. Nothing is filled in by itself (the owner's
  choice of a one-click suggestion over a filled-in field: a wrong group would misfile the
  session, and a related session is the rarer case), so without the click the field is empty as
  before; Start sends the field's text, so a group the session has only through its title's key
  becomes the new session's own stored group. The Group field offers as completions the groups of
  the list's sessions (a closed block's too), each once, as the list shows them, the selected
  session's first, then in the list's order — as the Directory field offers the known
  directories. The form takes both when it opens, as it takes its directory.
- **The chat view** (the fork, docs/plans/chat-view.md). A session can show as a chat read from its
  transcript in place of its terminal: `#chat`, a sibling of `#terminal` in the right zone, shown
  while the zone has `data-chat="on"` (the terminal, a shell's panel and its bar are then not laid
  out, and a resume or elsewhere card is left out; the header and an ended bar stay). The choice is
  the page's own, per session, kept in `localStorage` (`skydeck-chat-chosen`, at most 200 session
  ids, the newest kept; default the terminal) and sent nowhere; the header's `Chat` / `Terminal`
  (12.5) turns it over. The terminal stays attached under the chat, and Ctrl+Shift+S shows the
  terminal first. While the chat shows, the page sends `chat-watch` (8.2.9) with the session's main
  chat and each open subagent thread, and an empty list when the chat hides, the session changes or
  the pane has none; after a reconnect it asks again. It merges each `chat` message by the server's
  rules (a reset or another epoch drops what it holds; then a message replaces the one with its id
  or follows the last) and shows nothing of a chat it did not ask for. Rows, as agent-sesh-manager's
  chat has them: groups of one author less than 5 minutes apart (4 px inside a group, 20 between);
  your messages on the right in a block, text as written with its line breaks, an image as a line
  with its type and size; Claude's messages on the left under a header (`Claude`, the model, the
  time) as Markdown (`web/markdown.js`: no markup of a message is ever markup; a link opens only if
  it is http, https or mailto, and an http or https one through `act open-link`); a thinking line
  and a tool line (name, summary, `running…` while the session works and the call has no result, `no
  result` when it does not, `failed` on an error with the row tinted) that open to their input and
  result in code blocks with a Copy button (`navigator.clipboard.writeText`, 1.5 s of `Copied` or
  `Copy failed`) and the note of the characters the server cut; system lines as quiet rows (a
  compaction as a dashed divider, a slash command, an output that opens, `Interrupted`, an error
  in the refusal colour, a notice); the button `Tool calls shown` / `hidden` above the chat hides
  tool and thinking rows, but a question (`AskUserQuestion`, `ExitPlanMode`) that waits for an answer
  stays, and is kept in `localStorage` (`skydeck-chat-tools`). A call with an `agentId` gets a card
  under it (`Subagent`, its summary, `running`, `done` or `stopped`); opening it adds the thread to
  `chat-watch` (at most 7 open, the eighth card disabled) and draws the thread's messages in the
  card. While the list row of the session is `working` the last row is `working…`, with the name
  and summary of the running tool while tool calls are hidden. Only the last 300 rows are drawn,
  from the start of their group when that is near; `N earlier messages` draws 300 more and keeps the
  place. The chat sticks to the end while it is at the end (within 40 px), keeps its place when
  scrolled up, then shows a button, `↓` or `New messages ↓`, that goes to the end; the scroll
  box (`role="log"`) scrolls with the arrow, Page and Home / End keys. The Tab order is the
  document's: the `Tool calls` button, the scroll box, `N earlier messages` when it shows, then
  each row's opener (a thinking, tool or subagent line), Copy button and link in the order of the
  rows, and last the `↓` button when it shows. A row that opens or closes, or is drawn again,
  keeps the keyboard on its opener. Before the first
  `chat` it says `Loading the chat…`, an empty chat `No messages yet.`. Colours are the page's
  variables only.
- **The answer panel** (the fork, unit 4), shown while the session asks something through the hook
  (8.2.10): in the chat view between the chat and the composer, in the terminal view over the lower
  part of the terminal (`#answer-cover`, at least 340 px high, never higher than the terminal, and
  as wide, so that it hides Claude Code's own dialog). While it covers the terminal the keyboard
  never goes there: whatever gives it to the terminal, the panel takes it (the find bar keeps it). It takes no room of the terminal, whose size stays, and it is
  not laid out while a shell's panel fills the area. A prompt that came while another session
  showed is there when its session is selected. Its title is
  `Allow <tool>?` for a permission, with the command, file or address the tool acts on in a code
  block, the rest of the input under it (`… <n> more characters, not shown` when cut), the tool's
  description, every other field of a Bash input as a labelled line, `Runs outside the sandbox`
  in red for one with `dangerouslyDisableSandbox`, and, for a subagent, `asked by <agent type>`;
  its answers are numbered options, as agent-sesh-manager's: `1. Yes`, and `2. Yes, and <every rule
  Claude offers, in words>` (only when every rule is described exactly). Nothing is picked at
  first. Its buttons are Answer in the terminal, No, and Yes, which sends the picked option. When
  anything was cut the line says `… <n> more characters, not shown. Answer it in the terminal to
  see it all.`, and there are no options and no Yes. For an
  AskUserQuestion each question shows as a group of radio buttons (one choice) or check boxes
  (several), numbered too, with `Your own answer` and `Note to Claude (optional)` fields, and the
  buttons Answer in the terminal, Cancel and Submit. Keys, while the panel has the keyboard: 1 to 9
  pick an option (of the question that has the keyboard, else the first), Enter sends what is
  picked, Esc answers no and stops Claude; a held key does nothing. The page sends one `answer` act (8.2.3), shows `Sending…` and then `Answered. Claude
  goes on.`, or `The answer did not go: <the server's words>.`, or `The connection dropped during
  the answer. Look at the terminal.`. What is picked or typed is kept in memory per prompt while
  the page is open, never in `localStorage`. When a new prompt comes while the chat (the
  composer too) or the session's terminal has the keyboard, the keyboard goes to the panel itself, never to a button, so a key
  already held answers nothing; Yes, Submit, the options and the panel's keys stay off until 500 ms
  pass without a key, also against a click meant for the prompt it replaced. A key the panel has
  no use for (a letter, Backspace, a Space right after a digit) starts the 500 ms again and takes back what digits picked. Named limit (the fork owner's choice of 29-12-2026: Enter sends, as in agent-sesh-manager, not Ctrl+Enter): text, a pause of 500 ms, then a digit alone and Enter still answers. While the panel has the keyboard
  the page's keys leave it alone. For the
  main agent Claude Code's own dialog stays in the terminal; an answer there releases the panel
  (8.2.10). Answer in the terminal takes the panel away and leaves the request to that dialog.
- **The composer** (the fork, unit 3), under the chat in `#chat`, shown only while the chat shows:
  one rounded box, as agent-sesh-manager's: on top the text field that types a prompt into the
  session's terminal with `act send` (8.2.3), and under it, at the right, the permission mode, the
  model and Send (a square with an up arrow, `Send (Enter)`, on while the field is on and holds
  text; a click is Enter). The box's border takes the accent while the field has the keyboard;
  colours are the page's variables only. Enter sends,
  Shift+Enter adds a line (the page does not cancel it here, as it does in the terminal), and an
  Enter of an IME composition (`isComposing`, key code 229) sends nothing. The box is on only for
  a pane with a terminal of the window that runs, and while the session's row does not say
  `waiting`; its placeholder is `Message <the session's title>…`, and the field's description says
  that Enter sends and that the prompt queues while Claude works. A prompt sent while Claude works carries the known limit of 8.2.3: a dialog Claude opens at that same moment can receive the Enter (the operator accepted it to keep queueing; an idle Claude opens one only when work starts without the user, such as a background task or subagent or a scheduled prompt, and a send at that moment carries the same limit).
  Otherwise it is off, and one line over it says why: `This session runs outside the window. Type in
  its own terminal.` (7.9: such a session cannot be typed into), `This session is not running.
  Resume it first.`, `This session has ended.`, `The terminal is not ready yet.`, `Claude waits for
  an answer. Answer it in the terminal.`; while the answer panel shows, only the placeholder says
  it (no line over the box): `Claude asks something. Answer it above, or in the terminal.`, or for
  a subagent, whose terminal shows no dialog yet, `A subagent asks something. Answer it above.`. When the box turns off while it has the keyboard, the
  keyboard goes to the chat's scroll box. The server decides again at each send, from what the
  terminal shows (8.2.3: only into Claude Code's empty input box, Enter only once it shows the
  text); a refusal shows as `The message did not go: <its words>.` in red over the box, a text
  typed into the terminal but not sent (`typed`) as the server's words as a sentence (`The text is
  in the terminal but was not sent: …`), and a send the lost connection cut as `The connection
  dropped during the send. Check the terminal before you send again.`; in all three the text stays
  in the box, and the next key clears the line. While a send waits for its answer the box of that
  session is read-only with `Sending…`, also when another session was shown meanwhile and this one
  again; on `ok` the box is emptied. What is typed, the send in progress and its line are kept for
  each session while the page is open, in `Map`s of the page, and come back when the session shows
  again; the text is never written to `localStorage` or anywhere else (principle 4, 2). A prompt
  that was sent shows after the transcript's messages as a faded user bubble until the chat has it
  after the chat's version at the moment of the send (the order of the feed, never a clock: the
  browser's and Claude Code's clocks can differ): a user message with the same text (line ends as
  LF, trimmed), for a slash command its command line, for a `!` command its `! <command>` row. One
  message answers one send. Without it, the bubble stays while the session is busy (a queued
  prompt can wait for minutes) and goes once the session was busy and is idle again, or stayed idle
  for 10 seconds (a command Claude Code runs without a turn). The box is a text field of the page:
  Esc in it gives the keyboard to the chat's scroll box, the key bar says `Focus: chat` while it has
  the keyboard, no list key or terminal key acts on a key typed in it, and nothing typed in it
  reaches a terminal but through `act send`. A slash-command menu is a later unit.
  **Attached files** (the fork owner's request of 29-12-2026). Files of any kind, images too, pasted
  while the chat or the composer has the keyboard, or dropped on the chat, are attached to the
  shown session's draft while the field is on; a paste that also brings text is a text paste. During
  a drag the chat says `Drop files to attach them`. Each file goes to the server at once (`act
  attach`, 8.2.3), one after the other, and shows as a chip over the text: its name, `attaching…`
  and then its size, and × to take it away. Send is on with a file and no text too, and off until
  every file is saved. The prompt is the text, then `@<path>` on a line for each file, which Claude
  Code reads itself: text and images go to the model with the prompt, and of any other file Claude
  sees the path. `send` ends a prompt whose last word is an `@<path>` with a space, because Claude
  Code's list of files would take the Enter. The chat shows such a line as `file: <name>`. A file
  that was not attached is named in the line over the box (`<name>: <why>.`); a folder says `A
  folder cannot be attached. Attach its files.`. The files stay with the draft like its text; a
  file taken away stays on the disk until it is removed with the old ones.
  **The mode and the model** (the fork owner's request of 23-12-2026: both change the running
  session, and each shows its current value). Each is a button with an icon in the attention
  colour (`--wait`: a gauge for the mode, a spark for the model), its value and a caret, which
  opens a menu above it (`role="menu"`, its right edge on the button's): one row per choice, the
  current one with a check; the keyboard goes to the current row, ↑ ↓ Home End move, Enter or a
  click picks, Esc closes and gives the keyboard back to the button, Tab and a click outside
  close. A pick of the current row sends nothing. Both are off while the field is off. While its
  act waits the button is busy (its icon pulses) and takes no click, also when another session
  was shown meanwhile. A refusal is the line over the box, `The mode was not set: <the server's
  words>.` or `The model did not change: <…>.` (a `typed` one as `send`'s), and an act the lost
  connection cut `The connection dropped during the change. Check the terminal.`; the next key in
  the field clears it. The mode's value is what the terminal's footer says, read by the server
  (the list's `terminals[].liveMode`, 8.2.3) in agent-sesh-manager's words: `Ask` (manual),
  `Accept edits`, `Plan`, `Auto`, `Deny what would ask` (dontAsk), `Approve everything`
  (bypassPermissions); its rows are the modes Shift+Tab reaches (`Ask for each tool`, `Accept
  edits`, `Plan`, `Approve everything`, `Auto, with safety checks`, `Deny what would ask`), and a
  pick sends `act mode`. Before the server read a mode it says `Mode` and is off. The model's
  value is the model of Claude's last message in the main chat, as the message header says it
  (`Opus 5.5`), `Model` before one came: the transcript's own record of what ran, which the screen
  does not show once its header scrolled away, and which the launch flags do not follow after a
  `/model`. But while Claude's last message is older than the terminal and the launch has a
  `--model` alias (`terminals[].launchModel`: a restart with a model), the button shows that alias
  (`Haiku`) until Claude's next message names its model. Its rows are the new form's aliases with
  their words, the alias of the shown family checked; for a launch with `opusplan`, opusplan is
  checked while Claude's message is Opus or Sonnet (the two models it runs). A pick sends `act
  model`: the server restarts the session with `--model <alias>` and the mode the footer shows,
  only while Claude is idle, the box is empty and the footer shows a mode that the launch reaches
  (8.2.3), and the same conversation goes on in a new terminal. When the footer shows no mode
  (the shortcuts panel is open), or skydeck does not know all the flags the session started with,
  the server refuses and ends nothing; the refusal sends the user to Restart > Other flags….
  While the restart holds the terminal, the server takes no key for it. Once it went the button shows the alias at once, until a message of Claude after the
  pick names its model. Named limits: a mode change and a model change act only while the main
  agent is idle; a subagent or a background task that runs then meets each mode a mode change
  passes (bypassPermissions or auto on the way), and the model restart ends it with the program. A
  mode change that stops partway can leave such a mode on; its refusal names the mode on now. A
  press that Claude Code takes after the 2-second wait can still move the mode after the refusal
  `the mode did not change in time`, which then names the mode as it was. Auto
  is assumed in the cycle (Claude Code leaves it out for some accounts, which a pick finds when it
  comes round); the mode is read at most once a refresh, so a change in the terminal shows within
  about two seconds.
- **The carry-over bar** (follow-up F40, design 7.1). When the selected session has an offer
  (`list.selected.carryOver`, 8.2.3), one bar stands under the header and above what the right
  side shows of it: its terminal of the window (running or ended), its resume card, or the card of
  a session running elsewhere; no other pane has it. It reads, left to right and wrapping:
  `Cleared from "<the old session's title>"`, ` · <its ticket>` when it has one; one checkbox per
  offered field (`label`, `group <group>`, `ticket <name>`, `note`, `1 pull request` / `<n> pull
  requests`); `already set here: <names>` for the fields the new session has already (named, no
  checkbox); the checkbox `mark the old one done` when it is offered; the button `Carry over`; the
  button `×` (`Dismiss: carry nothing over`). The ticks start from the offer's and are the page's
  while the same offer (`rev`) is drawn; a new `rev` starts them again. A click on the bar takes no
  keyboard: the keyboard stays where it was (the terminal, the list), as on the banner; its texts
  (the heading, the kept line, the message) stay selectable. `Carry over` sends one `act
  carry-over` with the ticks, `×` one `dismiss-carry-over`; while the answer waits the heading's
  place says `carrying over…` and the controls take no press; on `ok` the bar goes at once, and
  every page's list follows; a refusal is shown in the heading's place, in the refusal colour, and
  in the key bar, and the controls work again. The message lies over the heading on one line, so
  the bar's height changes only when it comes and when it goes: one `resize` of a terminal each
  way, none on a click or an answer. On two pages at once the first answer wins: the other page's
  bar goes with the list that follows. Its keys are 12.9's. A session cleared before the window
  first ran F40 never shows it (design 7.1).
- **Nothing, while the list holds no session at all** (follow-up F22): one muted line above the
  empty cards, `The selected session shows here.` (12.1), also while a session the
  list no longer shows (the last one marked done) is still selected; the New form takes the right
  side, and the line goes while it is shown. With sessions, nothing shown on the right still shows
  nothing (12.9).

### 12.7 The restore banner

At the top of the list while design 7.8's default set is not empty and the user has not dismissed
it for that boot: "Before the restart (last activity yesterday at 18:02) 3 sessions were open", a
checkbox per session
preselected by design 7.8's rule, "Restore 3" and "Not now". Restore runs as in 11.3; the sessions
show under Open as `starting…` and the banner reports each line of the run (started, timed out,
failed, stopped for memory). "Not now" stores the boot id (10.2): the banner does not come back for
that boot, and the switcher still offers "Restore 3 sessions from <time>" until the next WSL
restart. The time is the page's (plan C18): `today at 18:02`, `yesterday at 18:02`, `on 12 Nov at
18:02`, and `on 12 Nov 2025 at 18:02` in another year than this one, in the page's time zone, on a
24-hour clock.

The banner is the view model's (4.3: the page decides no rule). It offers design 7.8's default set
of the latest earlier boot, in its order (from follow-up F37 that of the slots the sessions last
had in the window in that boot, from follow-up F42 the order they last had under Open there, then
list order: design 7.8), each session once, every text sanitised as the list's
are; a parked session is never in it (follow-up F44, design 7.8), nor in the switcher's offer,
which is the banner's; the last activity is that boot's last event (11.1). An earlier boot whose id is not of the
form of `/proc/sys/kernel/random/boot_id` (a lower-case UUID) gets no offer: "Not now" could not
name it. "Not now" names the boot the banner offers and is stored only when that is still the one
offered (otherwise `this offer to restore is no longer shown`, nothing stored); while it is, the
banner is not shown, and the switcher still finds the offer. The server makes the banner again only
when its rows, the dismissal or whether a restore runs changed. While a restore runs — asked for by
any page or command — the banner says so and nothing more can be started from it. It has no Stop
control: `skydeck window --stop` ends a restore started from it (the sessions it opened go on); a
Stop in the banner is a follow-up candidate.

The page keeps the report lines it receives (`notice restore-progress`), as text, at most the last
200, in a report under the banner's place. A report ends at its `restore finished:` line (11.3:
every run ends with exactly one); when that line never reaches the page — the connection dropped,
the server stopped, WSL restarted during the run — it ends at the first `list` that says no restore
runs, with one last line of the page's own, `the end of this report did not arrive; the list shows
what started` (ruled on review 2 of plan C task 75). A `list` that says a restore runs never ends a
report, and no other line is a boundary; the line after an ended report starts a new one. The
report is drawn while it holds lines, whatever the banner says — none, or not shown: a restore
asked for by a command, or from the switcher after "Not now", shows its report too — and once it
has ended it has a × that removes it. A page that connects during a run sees that one runs and the
lines from then on (a named limit). The heading's `today` and `yesterday` are the page's clock's,
also when no list comes: the page draws the heading again while it is shown (ruled on review 2 of
plan C task 75). The banner and the report together take at most 40 % of the list zone's
height and scroll inside it, so that the filter and the list keep their room. Their controls take
no keyboard on a mouse click, as the page's other controls; "Restore" and "Not now" act once — not
while their own `act` waits, not on a key's auto-repeat, not on the second click of a double click.
A click sequence that began on the banner acts on nothing outside it: when its first click takes
the offer or the report away and the list moves up under the pointer, the later clicks of a double
click select nothing there and resume nothing (ruled on review 2 of plan C task 75).

The banner lies in the list zone above the list, in the list's width: it takes height from the list
(the list scrolls under it), never width, so the right side, the header's one height and every
terminal's area stay as they are — its coming and going sends no `resize`. A restore selects
nothing and moves no keyboard, in any page, also while a dialog is shown: its sessions are listed
under Open, and a command's restore does not move the window's selection either.

**The offer in the switcher** (stage E, plan E12; ruled by the lead on 2026-11-15). A restore
starts a process per session, so it is never one Enter away: the switcher lists the offer only in
command form — a text whose first character is `>` (nothing trimmed before it) lists commands, never
a session, and the offer when what follows the `>`, trimmed and lower-cased, is a start of
`restore` of at least one letter (`>r`, `> rest`, `>Restore`); `>` alone and `> foo` list neither,
and any other text searches sessions only (`restore drill` never brings the offer, ` >restore` with
a space first searches sessions for the word `>restore`). It is listed only while the banner is not
shown (after "Not now"), holds preselected entries and no restore runs; whether it is, is the
server's answer (`list.switcher.restore`, 8.2.3), so no tick of the banner can disagree with its
sessions. Listed, it is the switcher's first entry, `Restore 3 sessions from yesterday at 18:02`
(`1 session`; the time as the banner says it, on the page's own clock and in its time zone), and
Enter on it — Enter only: a click on it does nothing (ruled by the lead on 2026-11-15) — sends `act
restore` with the preselected sessions in the banner's order; a refusal shows in the key bar, and
the run's report where the banner's report is (it is drawn while it holds lines). A command that names no offer says so in the switcher, with the commands
written without quote marks (`> settings`, `> tour`, `> new`, `> restore`). From follow-up F36 the
command form has a second command, `> settings` (12.13), from follow-up F41 a third, `> tour`
(12.14), and then a fourth, `> new`, which opens the New form as Ctrl+Shift+N does (12.6; its line
`New: start a new session in a project directory`, the footer saying `Enter start a new
session`), through the same gate of a window chord: each offered when what follows the `>`, trimmed
and lower-cased, is a start of its name of at least one letter — the server's answer, never the
page's (`settingsCommand`, `tourCommand`, `newCommand`, `src/window/view/search/switcher.ts`) —,
and each starts nothing, so a click on its line acts as Enter does. The New line is offered
without `>` too, the one exception to the rule that only command form lists a command: when the
text, trimmed and lower-cased, is a start of `new session` of at least three characters (`new`,
`New`, `new s`, `new session`; not `ne`, `news`, `new sessions` or `renew`), it is the first entry,
highlighted, and the sessions that match the text are listed under it as for any other text, so ↓
reaches them (`newWords`, the server's answer). Enter waits for the list that answers the text last
sent (E10), so `new` typed and Enter pressed at once opens the form. `settings` and `tour` without
`>` stay a search.

### 12.8 Search

- `/` filters the list: title, group, note, pull-request repository and number, the ticket (its
  name and address, F18, and the text of its status, F19), directory, short id; several words must
  all match; while a word is typed it includes done sessions, unfolds
  every section and flattens every block (12.2: flat rows, each with its group, no card). A filter that leaves no row says so: `No session matches the filter.`
  (ruled by the plan owner, plan task 27); chips alone that leave no row while done sessions they
  match are hidden say `Only done sessions match the filter.`, the footer under it counting them
  (follow-up F35, ruled).
- Chips: Running, Open PR, Has note, Done; at the end of their row, apart from them, the switch
  Show done (follow-up F35).
- Ctrl+Shift+P opens the quick switcher over all sessions, ranked: needs you, open (in Open's
  order, 12.1), parked (follow-up F44: Parked's order, the most recently parked first), not
  running (most recent first), done. Enter switches to a running one and resumes
  one that is not running (11.3). A start of `new session` of at least three characters (`new`)
  puts the New line over the sessions it matches, highlighted (12.7).

The rules are the server's (4.3: `src/window/view/search/`, stage E, plans E2–E5 and E9); the page
sends what it wants to see in its `view` and draws the `list` it gets (8.2.3), deciding no rule.
One rule matches for the filter and for the switcher:

- **Words.** A search text is split at white space (spaces, tabs, line breaks, the no-break
  space) into words, each lower-cased. A row matches when every word, in any order, is found in
  one of its fields — the title, the group, the note (sanitised line by line), the directory, of
  each attached pull request `owner/repo`, its number and `owner/repo#number`, and the ticket's
  name, address (F18) and status' text (F19) (design 7.4's fields) — or, for a word of at least 4
  characters, when the session's id starts with it (the short id, and the whole id). Four
  characters, so that `fix 2` does not match nearly every session through the hex digits of its
  id. A word is never found across two fields. (Stage A had design 7.4's filter: one text, the
  fields of 7.4.)
- **Bounds.** A search text is at most 1,024 bytes of UTF-8; at most 16 words count (the page cuts
  a longer text after its 16th word and says so), each in its first 64 UTF-16 units; each field
  is searched in its first 16,384 units (a note in the first 16,384 units of its raw text). No
  pattern is ever built from a search text. The cost is linear in the rows, the words and the
  units searched, on the server's one thread at each keystroke; the switcher adds where the words
  are in each of the at most 50 titles it lists.
- **Chips.** Running: the row is running or starting, in the window or elsewhere (in Open, or,
  from follow-up F44, under Parked while it runs). Open
  PR: at least one attached pull request is not known to be merged or closed (open, draft, never
  fetched, can't read; 12.3's open ones). Has note. Done (follow-up F35): the row is marked done,
  running or not. Every chip set must hold, with every word. A chip narrows the list as it is
  without the filter: a row the list hides without it — a done session, an empty copy (12.1) — is
  listed under chips only while Show done is on, a word is typed, or, for a done one, Done is set
  (follow-up F35, the owner's decision of 2026-11-20; until then any chip listed them). So Has note
  alone lists no done session, and Done lists the done ones by itself. Under chips alone (no word)
  the list is drawn as without the filter over the rows that remain: the sections keep their fold,
  the blocks are formed by 12.2's rule, a closed one's caption counting the rows left, and setting
  or clearing a chip folds, unfolds, opens and closes nothing by itself (12.2); the footer of done sessions is shown
  and counts the done sessions the chips match (`2 done hidden · show`; its `show` turns Show done
  on), and when they leave no row the list says `Only done sessions match the filter.` above it
  (ruled; `No session matches the filter.` when no done one matches either); with Done set no
  footer is shown, since no done session is hidden.
- **Show done** is the view's `showDone`, the same state as the list key `a` and the footer's
  `show`. It adds sessions where the chips narrow, so since follow-up F35 it is no chip: it is a
  switch at the end of the chips' row, apart from them, drawn as a labelled check box (a button with
  `role="checkbox"` and `aria-checked`, its ✓ in the accent colour). The tooltips: `Done`, `only
  sessions marked done`; `Show done`, `also list sessions marked done (a)`. While Done is set the
  switch keeps its state, is drawn dimmed — its text and its ✓ in `--dim`, its box's edge in
  `--line2` — and its tooltip says `the Done filter lists done sessions by itself`; a click still
  turns it on and off, for when Done is cleared. Every text of the row, the dimmed switch's too, has
  at least 4.5 : 1 against its ground in every scheme and colour theme. The row wraps in a narrow
  list, the switch then on a line of its own at the right.
- **Filtering** is a word or a chip (`list.filtering`: the page draws its empty line); **a typed
  search** is a word (`list.searching`, follow-up F35). During a typed search, done sessions are
  listed (with their `done` mark), every section is unfolded, no block is formed (12.2) and the
  footer of done sessions is not shown; nothing folds. Both are the server's answers. The title
  bar's counts and the `need you` count (12.1) are taken over the rows listed without the filter,
  so that neither the title bar nor `(n) skydeck` moves when a filter lists a done row.
- **The switcher's ranking.** While the switcher is shown its text is part of the page's `view`
  (each change one `view`, answered at once), and the `list` carries its items: every session the
  list lists with done ones shown — also those the page's filter, chips, folded Recent or Earlier or closed
  blocks leave out, but an empty copy (12.1, follow-up F33) while the list does not show it —
  whose fields match every word of its text (all of them for none), ranked:
  needs you (in 12.4's order; never a parked session, 12.4), open (Open's order, 12.1: slots, then
  by opening time, then those elsewhere; from follow-up F42 the kept order once a move made it the
  server's), parked (follow-up F44: every session under Parked, running or not, in Parked's order —
  the most recently parked first, whatever its last activity —, under the heading `Parked`), not
  running (most recent first), done (not running and done, most recent first). At most 50, with how many
  more match. Each item carries where the words are in its title (every occurrence, overlapping ones
  merged, at most 32) and what this page's list would have to change to show it: the filter cleared,
  done sessions shown, Earlier unfolded (under chips alone a done session they match needs done
  sessions shown unless Done is set, and one in a folded Earlier Earlier unfolded; follow-up F35);
  in the fork, for a row in a folded Recent, Recent unfolded (`week-folded`). A
  text whose first character is `>` is a command and lists no session (12.7).
- **The switcher on the page** (stage E, plan E10, E11). Ctrl+Shift+P, or the title bar's
  `Switch…`, shows a panel over the page with an empty field, the items under the headings
  `Needs you`, `Open`, `Parked` (follow-up F44), `Not running` and `Done`, and a footer that names its keys
  (`↑ ↓ move · Enter switch · Esc close`; `Enter resume here` on a session Enter would resume,
  `Enter restore` on the offer, then `3 more: type to narrow` when items were left out). An item
  shows the state icon, the group dim before the title when the title does not start with it, the
  title with the words found in it marked, a second line (a running session's state line, else
  `not running · 3d`) with the directory, and at the right the chip, the slot and the short id.
  `No session matches.` when nothing does. The page cuts the field's text as it cuts the filter's
  (1,024 bytes, then 16 words) and the footer says `only the first 16 words are searched`, or `only
  the first 1,024 bytes are searched` when the cut of the bytes came first (ruled by the lead on
  2026-11-15); the filter's cut after 16 words is said in the key bar (`the filter is cut to its
  first 16 words`).
  The highlight starts on the first entry, follows ↑ ↓ (at each repeat of a held key) and PgUp
  PgDn, is scrolled into view, and stays on its session while a list keeps it.
- **A pick** (Enter on the highlighted item, or a click on one; plan E10). It acts only while the
  list drawn answers the text the page last sent: an Enter pressed before waits for that list and
  then acts on its highlighted item, and a click on an item of an older list does nothing (ruled:
  a fast `orb`, Enter never picks an item of the list for `or`). The waiting Enter is dropped when
  the text changes, the switcher closes or the connection is lost, and while the page is not
  connected — the panel then says `skydeck's server is not connected` in place of its items —
  Enter does nothing (ruled by the lead on 2026-11-15). A held Enter picks once. The switcher
  closes; when this page's list does not show the picked row, the page first changes its view so
  that it does, as the item says — the filter and the chips cleared (the key bar says `the filter
  was cleared to show 1a2b3c4d`), done sessions shown, Earlier unfolded; then it selects the row
  and does what Enter on that row in the list does (12.6): a session with a terminal of the window
  shows it (an open one with the keyboard, an ended one under its bar), a session elsewhere shows
  its card, one that is not running is resumed into the window (11.3), and a refusal shows on its
  card (an expired one too), or in the key bar for a session the list does not show (one that went
  away). Enter resumes exactly the sessions with no terminal of the window that do not run
  elsewhere, and the footer's `Enter resume here` says so for the highlighted one: one rule for
  both (ruled by the lead on 2026-11-15). A session of a closed block — its first too, since follow-up F9 —
  needs nothing more: the server opens the block of the selected session (12.2), so the switcher
  is the way to a session Ctrl+Tab skips (one that no terminal of the window holds, 12.9). The
  second click of a double click on an item acts on nothing — neither the item nor what lay under
  it once the switcher closed —, and one on `Switch…` opens the switcher once.
- Each window has its own filter, chips, closed blocks, folded Recent and Earlier, done shown, selection and
  switcher; what it shows of each session is the same in every window (8.2.7).

Named limits: a zero-width or control character in a search text is part of a word (as in stage
A's filter), so a text that looks empty can hide every session. During a typed search, stage D's
toast after `d` (`Marked done: hidden from the list…`) is untrue for as long as the filter lists
the row.
A done session that needs you and that a filter lists shows its mark and Ctrl+Shift+J reaches it,
but the `need you` count leaves it out (it is not listed without the filter), so the key bar's
count of those hidden by the filter (12.4) is then one too low for each such row. The switcher
marks no match in a title whose length lower-casing changes. The server's automatic refresh of
pull requests (design 7.3) follows the rows the sections carry, and a selected session the list
does not show while a terminal of the window holds it (its header shows its pull requests, 12.9),
so the sessions a closed block hides — Open's running sessions too, and since follow-up F9
(2026-11-17) its first session too, which the card no longer draws — get no automatic refresh
until the block is opened, and neither do the switcher's items, as a folded section's rows never
did (ruled on 2026-11-16, follow-up F3: unchanged by F9 but for its first session).

### 12.9 Keys and focus

No leader key: an app window reserves no keys (section 21; on a Windows PC every chord tested
reached the page, Alt+Space excepted). The window takes only Ctrl+Shift chords with a letter or a
digit, and Ctrl+Tab; never Alt, a bare Ctrl+letter, a function key or Esc, which belong to Claude
Code and the shell. Ctrl+Shift+- stays with Claude Code (undo).

**What the page cancels.** Because the page gets every key first, it decides what Edge does: a key
whose default the page cancels (`preventDefault`) does nothing in Edge, even Alt+F4 (tested: the
window stayed open). So the page cancels exactly the keys it handles itself (this table, the list
keys below) and the keys it passes to the terminal (xterm.js cancels those it sends), and no
other. Alt+F4 is never passed to the terminal and never cancelled, in either focus zone, so the
window closes with it as any window does. Alt+Space never reaches the page (Windows keeps it for
the window menu). The reload keys are the page's own in the list zone: F5, Shift+F5, Ctrl+F5,
Ctrl+R, Ctrl+Shift+R and the keyboard's BrowserRefresh key (alone, with Shift, with Ctrl) make the
page open a new connection, wait for the server's proof, and only then reload (15.3); in the
terminal zone F5, Shift+F5, Ctrl+F5 and Ctrl+R go to the program like any key while xterm.js has
the keyboard, while Ctrl+Shift+R and BrowserRefresh — for which xterm.js sends nothing and cancels
nothing (9.1) — are the page's there too, so that Edge never reloads the page by itself. When
something of the page has the keyboard in the terminal zone (the find bar, the New form, a card,
the ended bar), F5, Shift+F5, Ctrl+F5 and Ctrl+R are the page's own reload too, after the
server's proof, exactly as in the list zone. That Chromium also reloads on Shift+F5
and BrowserRefresh is from memory of its accelerator table, not verified; the page handling them
is harmless if Edge does not. A key that neither zone uses
keeps Edge's default: in the list zone Ctrl+W closes the window, which ends no session.

| Key | Action |
|---|---|
| Ctrl+Shift+P | quick switcher |
| Ctrl+Shift+J | next session that needs you; again goes on |
| Ctrl+Tab or Ctrl+Shift+O | back to the previous session (most recently used order) |
| Ctrl+Shift+1 … 9 | the session in that slot |
| Ctrl+Shift+L | focus between list and terminal |
| Ctrl+Shift+N | new session |
| Ctrl+Shift+F | find in the scrollback |
| Ctrl+Shift+C / Ctrl+Shift+V | copy the selection / send a raw Ctrl+V (image paste) |
| Ctrl+Shift+H | the key help (under its title, `Take the tour`: 12.14) |
| Ctrl+Shift+S | the session's shell (issue #199, below): opens it, shows it, gives it the keyboard or hides it |
| Ctrl+V, Shift+Enter, Ctrl+click | paste text, newline, open a link (9) |

Letters are matched by the character the key types (Claude Code's own rule). A digit is matched by
the character typed when that is a digit — on a Czech layout Shift on the number row types the
digits — and otherwise by the physical key (`Digit1` … `Digit9`), because on a US layout Shift+1
types `!`. The Ctrl+Shift letter chords (and Ctrl+R, Ctrl+V) are matched by the typed Latin
character, so on a layout whose letters are not Latin (Russian, Greek) they do not match — those
chords do nothing (Ctrl+Shift+1–9 and Ctrl+Tab still work), Edge reloads on Ctrl+R by itself and
Ctrl+V does not paste: a known limit, US and Czech are not affected. No chord is matched by a physical key alone that could type something else on another
layout: that is why the help is Ctrl+Shift+H and not Ctrl+Shift+/, whose physical key types `-` on
a Czech layout and would take Claude Code's Ctrl+Shift+-. If the user turns on the kitty keyboard
protocol in a later xterm.js and binds a `ctrl+shift+<x>` in Claude Code, the window shadows that
binding; the help says so.

**A session's shell** (issue #199, 7.10, 12.6). Two ways: Ctrl+Shift+S in both zones and a click
on the header's `Shell` (12.5) act on the selected session's shell by one pure rule (`shellPress`, `web/shell-panel-text.js`); a dialog, the
switcher or the tour shown first says its gate's line, as for every chord:

| Where it is pressed | What happens |
|---|---|
| no session selected (none, a caption) | the toast `no session selected` |
| the pane is no terminal of the window: the session does not run, or the New form is over it | the toast `a shell opens under a session's terminal in this window: open the session first (Enter)` |
| the session runs elsewhere | the toast `a shell opens under a session's terminal in this window; this one runs in another terminal` (`… in Claude Code's background` for one there) |
| the pane's terminal is ended | the toast `this session has ended: resume it first, then open a shell` |
| the terminal has no shell | `act shell` with the terminal and the first size of the panel's box as 12.6's split makes it for the area at the press (8.2.6; 80 × 12 while the view cannot tell); the server's refusal is the toast `Shell: <its words>` (7.10) |
| it has a shell, the panel is hidden | the panel is shown and gets the keyboard |
| the panel is shown and the keyboard is in the shell (anything inside `#shell`) | the panel is hidden, the keyboard goes to the session's terminal; the shell keeps running |
| the panel is shown and the keyboard is anywhere else (the session's terminal, the list) | the keyboard goes to the shell (the zone becomes the terminal's) |

The header's `Shell` hides a shown panel whatever has the keyboard, as its tooltip says, and takes
no keyboard itself: the keyboard goes to the session's terminal only when it was in the shell, and
else stays where it was (12.5). A held key acts once. The toasts for a pane without a terminal of the window
are words from the row's own fields, as `r`'s are; for a terminal the server decides again at the
act (4.3). **The keyboard** between the two: a click moves it (xterm.js takes the focus at its own
press); giving the terminal zone the keyboard — Ctrl+Shift+L, a click on the zone, a closed
dialog — gives it to the side that had it last (the shell only while its panel is drawn; in an
area too low for both, where the session's terminal is not laid out, the shell), and a pane that
changes to another terminal starts on the session's side. When the area is high enough for both
again, a keyboard that the change to too low took from the session's terminal to the shell goes
back to the session's terminal, unless it has moved since, the user did something with the shell
meanwhile (a key — not a modifier pressed alone, which every system chord such as Win+↑ or Alt+Tab
starts with, not a key pressed with the Windows key held (the arrow of Win+↑), and not a chord the
window takes for itself —, a press, a paste, or find, copy or the raw paste acting on it), text is
selected or a dialog is shown; a shell the user opened or showed while the area was too low keeps
the keyboard. Find, copy and the raw Ctrl+Shift+V act
on the view whose element holds the keyboard (9.5, 9.7). **The bar** between the two (12.6) takes
no key and no keyboard: it is not focusable and every mousedown on it is cancelled, so a press or a
drag leaves the keyboard where it was (in the shell, the session's terminal or the list). No single key of the
list opens a shell (ruled): a sentence typed into the list by mistake would open one at its first
`s` and type the rest into a login shell, to run at the next Enter.

**The keys in the labels** (issue #228; the owner's decisions of 2026-11-29 and 2026-11-30). The
list key of each button of the header (12.5) and of the carry-over bar's `Carry over` (12.6) is a
letter of the button's label, and the page underlines it there, at the first place the letter
stands, whatever its case: the N of `Note` (`n`), the R of `Restart` (`r`), the D of `Done` and the
d of `Undone` (`d`), the k of `Park` and `Unpark` (`k`), the e of `Unread` and `Read` (`e`), the t
of `+ ticket` and the T of `Ticket` (`t`), the P of `+ PR` and `Pull requests` (`p`), the g of
`+ group` (`g`) and the C of `Carry over` (`c`). A label that changes keeps the underline on its
letter. The underline shows only while the list's keys work, by the rule the page acts on them
by: the list zone, the keyboard on the list itself (not in the filter's field, not on a control),
and no dialog, switcher or tour shown (the key help is none of them); with the keyboard anywhere
else none shows, and a disabled button (`Carry over` while its act waits) shows none. The header's
buttons show it only while the list also shows the selected row (ruled on review, on the owner's
"only while the keys work"): a selected session that a filter hides keeps its header, but its keys
say `no session selected` there, so its buttons show none until the row is listed again; `Carry
over` keeps its underline then, since `c` acts on a hidden selection's bar too. An underline
takes no room: its coming and going moves nothing. The letter is wrapped in an element of its own
(`web/hotkey.js`) and no character is added, so the button's text and its accessible name stay
the label; the tooltips still name the key in brackets. `Shell` (its key is a chord,
Ctrl+Shift+S), the ✎ beside the group (an icon), every button of a dialog and every other button
of the page have none. So that every key stands in its label, Park took `k` and Unread `e` (they
were `w` and `u`, which now do nothing), and no letter moves the selection or a session any more:
↑ ↓ and Shift+↑ Shift+↓ do.

**Marking unread** (12.4). In the list zone `e` marks the selected session unread, or read while
it has a mark seeing clears (ended, finished, unread), as the header's `Unread` / `Read` does
(12.5): the page sends `unread` or `read` (8.2.3), picked from the row's `attention`, and the server
decides the rest. The toast says what was done — `Marked unread: it needs you until you come back to
it.`, `Marked read.` —, with no Undo (`e` again is its undo), or why nothing was: `it asks
something: it needs you until it is answered`, `it is marked done: a done session needs nothing`,
`this session has not started yet; mark it once it runs`. A held `e` acts once (its auto-repeats
do nothing), one act per session at a time; the selection and the keyboard stay. On a hidden
selection and a selected caption it says `no session selected`, as `d` does.

**Moving a session of Open** (follow-up F37, 2026-11-21; follow-up F42, 2026-11-23: any row). In
the list zone, with a session of Open selected, Shift+↑ moves it one place up and Shift+↓ one place
down, and ↑ ↓ alone still move the selection. No letter moves (issue #228, the owner's decision of
2026-11-30): Shift+K and Shift+J, which did until then, do nothing, and `k` parks (12.15). Every row of Open moves (F42): a numbered terminal of the window, a tenth or later one
without a number, a session running in another terminal and one in Claude Code's background. The
page sends `reorder` (8.2.3); the server computes the move over Open as that page draws it without
filter, every block open (4.3: the page decides no rule), and keeps Open's new order (12.1). A move
is one visible step on the page that made it: a row that page does not draw (an empty copy the list
hides without Show done) stays with its group, else after the row it followed; a page with Show
done moves it like any row.

The numbers follow the order (7.6): after a move the slots Open's terminals of the window hold are
handed out again from the top among the window's terminals, ascending, so the tenth moved above the
ninth takes 9 and the ninth loses its own; a session that does not run in the window never has a
number, wherever it sits. Ctrl+Shift+N then goes to the row that shows N. Follow-up F43: a
terminal whose program ended has no number, its row under Recent or Earlier shows none, and the
freed number goes to the first terminal on a row of Open that has none (issue #189, 7.6), else to
the next new or resumed terminal, so Ctrl+Shift+N never goes to an ended terminal. A terminal that still holds its number while its row is under Recent — a lost one in
its 60 seconds (7.6), or a running one whose session ended a moment before its program — is still
reached by Ctrl+Shift+N, through the window's terminals, though its row shows no number.
Follow-up F44: a parked session's terminal has no number (its number is free at once, 12.15), and
the list carries none for it on its row or in its `terminals`, also in the moment a write of the
numbers failed, so Ctrl+Shift+N never goes to a parked session. A move
hands every number out again from the top: when a block draws a terminal without a number above
numbered ones (12.2), any move — also of another row — gives that terminal a number and takes one
from the last numbered terminal; the first move after a block made the numbers read out of order
(`1 3 2`) renumbers all of Open once, rows that did not move too. Nothing is renumbered when a
session ends: a gap stays a gap while no terminal waits for a number (issue #189: else the first
terminal on a row of Open without one takes it, and its row goes to that number's place, 7.6), and
a new or resumed terminal still takes the lowest free number.

Blocks stay together: inside a block a row trades places with the neighbouring row of the block,
whatever either's kind; at the block's edge the whole block passes the next row or block; a single
row moving towards a block passes the whole block, open or closed. Nothing moves, the key bar
saying why (the lines of 8.2.3's `reorder`), for a row of Recent or Earlier, the first row upward,
the last row downward (`already at the bottom of Open`), and while a filter, a chip or a typed
search is set (`clear the filter first: …`; Show done is no filter); with no session selected,
`no session selected`. A session of Open that two terminals of the window show (a `/resume` inside
a terminal) has its row with the terminal of the lower slot, so a move of it, or of a row that
would pass it, can make that row go to its other terminal: the server builds Open again with the
new order and slots before it applies a move, and when that does not read as moved with its
numbers ascending, or a row would go to another terminal, it refuses the move with
`a session here is shown by two terminals; close one of them first`.

After `/clear` or a `/resume` inside a session, the new session takes the old one's place under
Open, in the window or in another terminal; one that already has a place keeps its own (F42). The
place is defined by the process: while the process that held the old session runs on and no kept
row of Open runs in it, the place is held (in the kept order, so across a server restart too), and
the row of that process's next session that has no place yet takes it — also a fork made in that
process, never a copy made in another. At most one place is held per process.

The selection and the keyboard stay on the moved session, and the page scrolls its row into view
once the new order is drawn (at the answer it asks the list to show the row at its next render; a
render that changes only the zone is no render of the list). One move of a page waits for its answer at a time: a held key
moves the session at the round trip's pace, and a press meanwhile does nothing. Every window shows
the new order (the registry's change pushes every page's list), and it survives a page reload and a
server restart while the sessions run (`window_open_order`, `window_slots`, 7.6, 10.2); a restore
after a reboot opens the sessions in the order they last had under Open (design 7.8).

**Dragging** (issue #179, 2026-11-30). A session of Open, or a whole group by its caption (open or
closed), is moved with the mouse too: pressed with the main button of a mouse or a pen and moved
more than 3 px, it is dragged (`web/list-drag.js`; touch is left alone and scrolls the list). A
press that moves less is a click, a double click on a row or a click on a caption as before; after
a drag the click of its release does nothing, and the list forgets the click that began a sequence,
so a quick press afterwards is no double click. While dragging, a line shows where it would land
and what would move is dimmed (the row; its whole card when a row of a group would carry it, and
for a caption). The line stands only between Open's units (a row, or a whole card), and, for a row
of a group over its own card, between that card's rows; over another card it snaps to that card's
nearer edge; outside Open (the other sections, anything outside the list) there is none, and a
release there sends nothing. Under a filter, a chip or a typed search no line is drawn, and a
release in Open sends the act naming the session's own place (`before`: the session itself, so
that a filter cleared within the round trip moves nothing), whose answer is the filter line. The
list scrolls while the pointer
is held within 28 px of its top or bottom (1 to 14 px a frame, faster the nearer the edge).

The release sends `reorder-to` (8.2.3): the session and the session it lands before (or that it
lands last), inside Open or inside its own group, by session ids as the page draws them at that
moment, never positions; the place is read from what is drawn at every move, every render, every
scroll of the list and at the release, so lists that arrive during a drag (about once a second
while a session works) are drawn and the drag survives them. The server decides what the place
means (4.3): a row placed inside its own group moves among the group's rows, a row of a group
placed anywhere else carries its whole group there (as Shift with an arrow does at a group's edge),
a caption moves its group, and no drop changes which group a session is in. The numbers are handed
out again by the same rule as after a key move (7.6), every window shows the new order, and it is
kept as a key move's is. The refusals are the key move's, in the key bar; a drop where the thing
already is changes nothing and says nothing; a drop while a key move waits for its answer sends
nothing.

Esc during a drag, the window losing focus, a dialog shown and the dragged row going away (its
session ended, or left Open) end it with nothing moved, and the line, the dim and the grabbing
cursor go at once. A drag whose release went to another window ends when the window has the focus
again; a drag that ends without its own release (that, a lost capture, a cancel) lets no click of
the mouse act until the next press, so a late release on the pressed row is no click. A press of
another pointer (a touch, a second device) during a drag leaves the drag on. That Esc does nothing else (it clears no
filter and reaches no terminal), and it is swallowed with its repeats until it is released, also
after the drag is over. A drag that ends with nothing sent gives the keyboard back to the zone it
was in at the press (a press on a row moves it to the list): the list, or the terminal side used
last; a field of the list or of a card that had it ends at its zone's usual holder (a small,
named limit). After a drop the dragged session is selected (a dropped closed group's caption; an
open group's first row), the list keeps the keyboard, and the row stays dimmed until the list of
the new order arrives, which scrolls it into view (no scroll to it meanwhile; another selection
made meanwhile, by an arrow key, scrolls as always); a refusal undims it
at once and brings the selected row into view. The keyboard stays the full way: nothing is
possible only with the mouse.

**The carry-over bar's keys** (follow-up F40, 12.6). `c` in the list gives the bar's first
checkbox the keyboard whenever the right side shows the bar; with nothing selected it says `no
session selected`, on a pane without the bar `nothing to carry over to this session`; with the
keyboard on the bar it does nothing, as every list key there. On the bar Space ticks a checkbox and
Enter presses a button (the browser's own), and Esc gives the keyboard back to the list. The
keyboard on the bar can never fall into the terminal, where an Enter would submit what stands in
Claude Code's prompt: (1) while a control of the bar has the keyboard the page is in the list zone
(`Focus: list`), where no rule gives the terminal the keyboard and no list key acts; only the
user's own zone chords (Ctrl+Shift+L, a slot chord, Ctrl+Tab, the new form) leave it, and then
the terminal is meant; (2) a list of the same offer replaces no element of the bar, so the focused
control keeps the keyboard; (3) a new offer that hides the focused checkbox gives the keyboard to
the next visible checkbox, else the one before, and a new offer while a button has it gives it to
the first checkbox, so an Enter never presses a button for an offer the user has not seen; (4)
when the bar goes away with the keyboard on it (answered here or on another page, the offer gone,
another pane), the list takes the keyboard; a bar answered by the mouse moves no keyboard; (5) the
bar is a focus trap: Tab and Shift+Tab move among its visible controls and wrap, always cancelled,
so the browser's own focus order — the terminal's text control after it, the header's buttons
before it — never applies from it; the ways out are Esc, an answer, the bar going away and the
user's own zone chords and clicks; (6) an Enter held on `Carry over` or `×` is no list key once
the bar is gone: its repeats are swallowed until it is released, as for the restore banner, so it
resumes nothing and moves no keyboard. A click on the bar's ground moves no keyboard. The bar is
not one of the things of the page that have the keyboard in the terminal zone (above), since it
never is.

**The selection follows its terminal** (follow-up F40). When the list drawn until now had the
selected session shown by a terminal of the window, and in the list that comes that terminal, not
ended, shows another session (after `/clear`, an in-session `/resume` or a fork inside it: the
page has no link kinds), while the selected session's row no longer has it, the page selects that
session: the same terminal stays shown, now under the new session's header, the zone and the
keyboard stay, and the page's `view` names the new session, whose answer brings its carry-over
offer. In the most-recently-used order the new session takes the old one's place (the old one is
dropped from it), so Ctrl+Tab goes back to the session the user came from, not to the old one's
resume card. A page whose selection was another session does not move.

Two focus zones; the terminal is the default. Clicking a running row focuses its terminal;
clicking a row that is not running focuses the list (so Enter resumes). Ctrl+Shift+L toggles; Esc
never leaves the terminal — while xterm.js has the keyboard; Esc in the page's own new form closes
the form (12.6), and Esc in a resume card's `Other flags…` goes back to the card (issue #188,
12.6). In the list: ↑ ↓ move (not `j` `k` as in step 1's interactive list: from issue #228 every letter
key of the list that a button offers is a letter of the button's label, 12.5), `/`
filters, `l` label, `g` group, `n` note, `t` ticket (follow-up F18, 12.5), `p` attach a pull
request, `d` done, `a` show done; new in the window, `c` (carry over after `/clear`, follow-up
F40: the keyboard to the bar of 12.6), `f` (issue #188: the selected session's resume card's
`Other flags…`, opened with the keyboard in its field, the zone the terminal's; on its ended bar
what that bar's `Other flags…` does (12.6); a held `f` acts once and types nothing into the
field; with nothing selected it says `no session selected`, while the right side shows neither
`f resumes with other flags only a session shown on its resume card or its ended bar`, for an
expired session `its transcript is gone: it cannot be resumed`), `r` (issue #166: the dialog
"Restart" of the selected row the list shows, 12.10, at its first keydown; for any other row a
toast says why), Home, End, PgUp,
PgDn, ← → (fold, unfold), F2
(label) and Esc (clear the filter, then back to the terminal). `/` gives the keyboard to the filter's field, where every key but Enter and
Esc is text; Enter and Esc there end the entry and give the keyboard back to the list (Esc also
clears the field), so from the field the terminal is one more Esc away (ruled by the plan owner,
plan task 27). Folding Earlier (← or a click on its header) with the selection inside it first
selects the line above it that can hold the selection — a row, or a closed caption (12.2) —; during
a typed search nothing folds (under chips alone Earlier folds, follow-up F35). On a block (12.2; stage E, plan E7 as ruled on 2026-11-16; as cards
since follow-up F9, 2026-11-17): ↑ ↓ (Home, End, PgUp, PgDn) move through the rows and the
closed captions in the list's order, over open captions, and with nothing selected they start at the
first of them. ← on any session of an open card closes the block and selects its caption, as folding
Earlier first selects the line above it (in the list zone, where the user sees the selection move; a
click on the caption never moves it, 12.2) — except on a block that a session's unreported terminal
holds open (its first session too), where ← does nothing, selects no caption and says one of 12.2's
two lines — `this block holds a session that is still starting; it stays open`, or `this block holds
a terminal that ended at its start; close it first` —, and on a block whose group is over 1,024
bytes, where ← does nothing (12.2: it cannot be closed). → on a session of a card is as before: it
unfolds a section (in the fork the first folded one, Recent before Earlier, 12.1). On a selected closed caption, → or Enter opens the block and selects its first
session (a real session, selected as by a click; the keyboard stays in the list and nothing is
typed), and ← folds a section (in the fork the last open one, Earlier before Recent, 12.1) — inside it it selects the line above it, a row or a closed caption
—; an auto-repeat of ← does nothing there, so that a held ← that has just closed a block goes no
further and does not select a session the user did not choose, and a held Enter opens the block
once, its repeats never resuming that session. Each of these gestures reaches the server in ONE
view (ruled on 2026-11-17, rulings 1 and 3 of F9): ← sends the block's closing with `selected:
null`, and →, Enter and a click on the selected caption send the block's leaving `closed` with its
first session's selection, so that no view of theirs names a block closed while a session of it is
selected. Every other way a session of a closed block becomes selected — a click on a row of the
card still drawn open right after ←, a slot chord, Ctrl+Tab, Ctrl+Shift+J, a notification's click,
the switcher, a resume's answer — keeps the way it had before F9: its view may name the block closed
with that session selected, and the server opens the block for the selection (12.2). Until the list
that answers the view comes, the list's keys move from where the page last drew the selection:
right after ←, the card still drawn open counts as its caption (ruling 2); right after →, Enter or
the click — or a slot chord, Ctrl+Shift+J or a notification onto a closed block's FIRST session —,
that closed caption counts as the selected line, ↑ ↓ step from it, and ← closes the block again and
selects its caption, never folding a section (review 2 of F9). `d`, `l` and F2, `g`, `n`, `t` and
`p` do nothing on a selected caption: no session is selected, and the key bar says `no session selected`. The pane then shows a small card of the group — its name, `3 sessions`, ` · 1 needs
you` in the needs-you colour while any of its sessions needs you, and `→ or Enter opens the group`
—, no terminal, and nothing on it has the keyboard; the key help's line reads `fold or unfold
Earlier; close or open a group`. The mouse: a click on a caption line opens or closes its block
(12.2; the whole line is the control, and the second click of a double click does nothing); it never
moves the selection, except on the selected closed caption itself, where it opens the block and
selects its first session as → does — the list zone takes the keyboard first, so that no terminal
gets it —, and with the block holding the selected session, any of its sessions, the click to close
is refused with `this block holds the selected session; it stays open`. Ctrl+Shift+1–9 select the
session of that slot also while a closed block hides it, and its block opens (12.2); a session whose
terminal has not reported a session is never hidden (its block is drawn open, 12.2), so its slot
chord finds its row as any drawn row's. Ctrl+Tab skips a session of a closed block — its first too —
that no terminal of the window holds (the page never knows a closed block's sessions), as it skips a
row a filter or a folded Recent or Earlier hides; a session that a terminal of the window holds it selects,
and its block opens, as for every other selection of a hidden session (ruled on 2026-11-16).
Ctrl+Shift+J, the switcher, a notification's click and a resume are as before: they open the block
of a hidden session first, now also when it is the block's first. During a typed search (a word in
the filter, 12.8) nothing folds and no block is formed, so ← and → do nothing; under chips alone
they fold and close as without them (follow-up F35). The chips under the filter field and the
switch `Show done` at the end of their row (12.8) take no keyboard on a click: the keyboard stays
where it was (in the field, on the list, in the terminal). They are buttons: Tab from the filter
field reaches the four chips, then the switch, Enter or Space presses one, and while one has the
keyboard no list key acts, as on any button of the list zone. The selection is never on a row the
list does not show: when the selected row stops being shown otherwise (a filter, done sessions
hidden again, the row gone from the list), no row is selected — the right side shows a terminal
of the window that holds the session, else nothing (but 12.1's line while the list holds no
session at all) —, Enter does nothing, and ↑ ↓ start from the
first row shown (ruled by the plan owner, plan task 27); when the list shows the row again, it is
selected again. From stage E the right side takes such a session's row from the list's
`selectedRow` (8.2.3): its terminal is shown with its header (stage D's, so that the header's
controls and their dialogs edit that session) and its ended bar with Resume and Close (12.6; and
`Other flags…`, which closes nothing for such a session); a
session without a terminal of the window shows nothing (but 12.1's line while the list holds no
session at all), never its card. The header's Done on such
a session takes its toast from the row, since it is in no section: `Marked done. Stays under Open
while it runs; …` while it runs or starts, else `Marked done: hidden from the list. …` (ruled by
the lead on 2026-11-15). The list keys (`l`, F2,
`g`, `n`, `t`, `p`, `d`, from follow-up F44 `k`, from the mark unread `e`) act only on a row the list shows: on a hidden selection, and on a selected
caption, they say `no session selected` and send nothing. `c` (follow-up F40) is the exception: it
acts whenever the right side shows the carry-over bar, a hidden selection's too (after `/clear`
the new session has a new title and often no row under a filter). A named limit: when Ctrl+Tab, a slot chord or a click on its
notification selects a session the list does not show that runs again in another terminal while an
ended terminal of the window still names it, the right side first shows that ended terminal as
stage A did (no header, no Resume), until the list that answers the new selection comes —
a few milliseconds —, then nothing, the focus zone still the terminal's: the server gives an ended
terminal to no session that runs again elsewhere, and such a session gets no card here (a
notification's session then counts as seen after 1.5 s, 12.4, though nothing of it was shown). One exception, ruled by the lead on 2026-11-15 (the user
may change it): when this page's own `d` in the list has marked the selected session done — its
answer came, and the list that holds its result (one that arrived since the act was sent — the
server sends it before the answer, unless a list went to the page within the last second — and no
longer shows the row as not done in its section, since one that still does is older than the write;
else the next one, which the page asks for with a `view`) no longer has the row, while that session is
still the selected one (moved away meanwhile, the selection stays where the user put it) — the row after it in the
same section is selected, else the one before it in that section, else none; never a row of Open.
From follow-up F44 that row can still run: under Parked a running session sits beside stopped ones,
so "never a row of Open" no longer means "never a running row". It is selected with the keyboard
kept in the list, as after `k`, and only while the user stayed in the list (below).
The Undo of that `d` selects the session again once it is back in the list, if the selection is
still where that `d` left it (the row it selected, or none); if the user moved it meanwhile, it
stays (ruled for plan D task 37). That list decides once: a row it still has (running, under
Open) moves nothing later either; a run of `d` marks one row each time (ruled 2026-11-15 on review 2
of plan D task 37). The header's Done leaves the selection to the main rule.

**After `k`** (follow-up F44, 12.15; the owner's decision of 2026-11-24, beside the exception for
`d` and on purpose unlike it). When this page's own `k` in the list has parked the selected session
— at once, or through either button of the dialog "Park" (12.15), the End button too —,
the selection moves to the row after it in the section it left, else the one before it, else none
(no row and no caption is selected, the right side shows no session, and no later list selects a
row by itself: the most-recently-used order is kept, so Ctrl+Tab goes back to the session just
parked and ↓ starts from the first row). Unlike `d`'s rule that row may be a row of Open: parking
stops nothing. It is decided at the first list that shows the row out of the section it left (the
server sends the list that carries the parking before the act's answer, and such a list proves the
write), before that list is drawn and without waiting for the answer; when the answer comes first,
the page asks for a list with a `view` and that list decides; a list that still has the row in its
section is older than the write, and only the row's place in it is kept. So the list stays where it
was: the next row is the one beside the cursor, and the parked row is never scrolled to under
Parked. A refused `k` moves nothing; when the user moved meanwhile, the selection stays. **Moving**
is, for `k` and for `d`'s exception above alike, decided by where the user is WHEN that list comes,
not by where they went meanwhile (there and back again still moves on): the list moves the
selection on only while the session is still the selected one and was not chosen again since (by
Enter, which shows or resumes it, a click or a double click on its row, or a chord), the list has
the keyboard's zone, the new session's form is not open and no dialog is shown (the switcher
included). Anything else counts as the user having moved: another row selected, the terminal
(Enter, Esc, a click there, the zone chord), the form, a dialog, or the same session chosen again.
Otherwise a key pressed in that moment would hand the keyboard to the next row's terminal, or the
next key to the next row (`k` then Enter on a stopped row resumes it; the next letter belongs to
it), acting on a session the user never chose. So `k` followed at once by Enter or Esc leaves the selection,
and the keyboard, with the parked session's own terminal (a prompt typed there brings it back, as
any prompt does); the same after a button of the dialog "Park" (the terminal of a session it ended
is closed: the keys reach no program). The
keyboard stays in the list, so a run of `k` parks one row each and types nothing into the next
session, also when that one runs. **`k` on a row under Parked** un-parks it and keeps the selection
with the session: it goes back under Open (or Recent, Earlier), stays selected, and the list follows
it there by the rule for a selected row that moved to another section (no call of its own), so a run
of `k` under Parked is the toggle on one session (a named limit: to un-park several, move to each).
The toast's Undo of a `k` selects the session again once it is no longer under Parked, if the
selection is still where that `k` left it (that row, or none); moved meanwhile, it stays. The
header's Park and Unpark leave the selection to the main rule (it stays with the session), and the
list then scrolls to the row in its new section by that same rule. **One guard** for `k`, `d` and
the end dialog: while this page's own `k`, `d` or end of a session has not been decided by its list
yet, a `k` and a `d` on that session do nothing (the header's Park and Done too), and from issue
#166 an `r` (and the header's Restart) opens no dialog "Restart" for it, so a second key on
the row just marked never un-parks what `k` parked, marks done what `k` parked, or parks what `d`
marked. The end dialog needs no check of its own: it opens only past `d`'s (as the dialog "Park"
past `k`'s), and while it is shown it is modal, so no list key and no header control is reachable. The second click of
a double click on a button of the header, or on a pull request's × in its dialog, does nothing
(ruled for plan D task 38), nor does it on a block's caption, wherever the list has moved under
it: such a double click opens or closes the block once, and its second click selects no row, takes
no keyboard and resumes nothing (ruled for plan E task 97; the caption since follow-up F9, before it
the `+n more` line and `×n`). A held
`d` or `k` acts once, at its first keydown, and not while its own action for that session waits. Enter changes meaning: it shows a running session's terminal, or resumes one
that is not running (12.6), where step 1 opened a detail view (the header is the detail). Step 1's
`R` and `q` have no use here: Enter resumes, the window refreshes by itself, and a window is
closed as any window; `r` is the window's own key here: it restarts a session (issue #166,
12.10). The focused zone has a
coloured top edge, and the key bar says `Focus: list` or `Focus: terminal`. The keyboard follows
the zone: where what had it goes away, or a click selects nothing, the page gives it to the zone's
holder (the terminal, else a form's first field, else the zone itself; never a button). But the
page never moves the keyboard by itself while visible text of the page is selected (a bar's
command, a notice, the header): giving the terminal's text control the keyboard would take the
selection away, and the Ctrl+C meant to copy it would reach the program. Meanwhile the keyboard may
be on nothing; the next plain click, a zone chord, or the next render once nothing is selected
gives it back. The user's own actions move it whatever is selected: a zone chord, Esc closing the
new form, and the terminal of a resume or new started from the page (11.3), unlike one that only
a list brought (ruled, plan task 26's review 2). That holds while the user waits for it: once they
select another session, or the connection is lost, its terminal is like one a list brought. A key
pressed while the keyboard was not on the program's own holder (in the list, the form, the help, a
text field, a button — the terminal's find bar too) reaches the program only when it is pressed again:
when that key moves the keyboard there (Enter on a running row or one that resumes, Esc back to
the terminal, the new form's Enter, the find bar's Esc or Enter), or anything else does while it
is held, its repeats and its release are the page's, and the next press is the program's; a held
Esc on the list with a filter only clears the filter. A held chord acts once, at its first
keydown. Ctrl+Shift+V sends its raw Ctrl+V only while the terminal has the keyboard — never from
the list, the form or the help; in a text field the browser's own Ctrl+Shift+V stands (ruled, Z1
of plan task 26).

**The dialogs** (stage D, plan D2; ruled by the lead on 2026-11-15 on the plan's review A). The
label, group, note and pull-request dialogs (12.5) lie over the page and are modal: a scrim covers
the window and takes clicks without acting, and the page under it takes no keyboard; a click inside
the dialog that selects no text gives the keyboard back to its field, and whenever nothing has the keyboard (a click on the key help or the toast, a disabled button) the next key gives it back to the field first, while a drag selects its text
as anywhere. While a
dialog is shown the page moves the keyboard nowhere by itself — not for a resume's or a new's
answer, a list or a render: the rest of a note must never be typed into Claude Code, whose line
breaks would submit it — and acts on no list key (`k` or `d` typed in the field are text). Every
window chord but Ctrl+Shift+H says `close the edit first (Esc)` and does nothing else; in a field
Ctrl+Shift+V stays the browser's paste. When the dialog closes, whatever closed it, a terminal that
this page's resume or new brought meanwhile takes the keyboard, else the zone's holder gets it, at
once (no list is waited for). Enter saves (Ctrl+Enter in the note, where Enter is a line break); a
held Enter saves once, and the key that opened a dialog types nothing into it while it is held. An Enter or Esc of an IME composition is the IME's: it neither saves nor closes. Esc
and Cancel (Close in the pull-request dialog) close; a note whose text was changed needs a second Esc (`Esc again discards your
text`; a held Esc is one Esc). The reload keys (F5, Shift+F5, Ctrl+F5, Ctrl+R, Ctrl+Shift+R and
BrowserRefresh) say `save or cancel the edit first` while the dialog holds changed text, and do not
reload; otherwise they reload as anywhere. A held Enter or Esc that closes a dialog over a terminal
is a key pressed off the program's holder: its repeats and its release are the page's, and the next
press is the program's. Over the list, the auto-repeats of a key pressed in a dialog act on no list key once it is gone (an Enter must not resume a session); the next press does (review 2 of plan D task 37). A save keeps the dialog open with its text and its keyboard when it is
refused, the connection is lost or the page refuses it before sending (over a limit of 8.2.3, or
text that is not well formed); its `ok` closes the dialog, except Attach in the pull-request dialog,
which empties the field and keeps the dialog open so that the new pull request shows in its list
(ruled for plan D task 37).

After this page's own save of a label, group or note, its key waits for the list that holds the
result (one that arrived since the act was sent, else the next one: `the label is not here yet;
press l again`; a named limit: a list that the server pushed just before it read the act also
counts as holding it), so that the dialog never starts from the old text and an Enter never writes the
old label back (the pull-request dialog does not wait). When no list came by the answer, the page asks
for one (a `view`, which the server answers at once; it sends no list equal to the last one, so a
save that changed nothing shown would otherwise wait for good). A named limit: when the store was
busy at that save, the list asked for may come before the server could read the rows again, and the
dialog then starts from the old text (a note's save is then refused as a conflict). A refusal whose dialog was closed meanwhile
(Enter, then Esc at once) is shown as a toast, `not saved: <the error>`. While a dialog holds
changed text, leaving the page in a way the keys do not cover — the tab's reload button, closing
the window, the page's own reload when a reconnect meets a server of another build (15.3) — asks
first, with the browser's own prompt; staying keeps the dialog and its text. In the last case the
page then stays not connected (a save says `skydeck's server is not connected; try again`) until
it is reloaded: copy the text, then reload. Two named limits (ruled for plan D task 37): text typed between an F5 on an
unchanged dialog and the server's proof, and the page's own reload on another build, are not held
back as the reload keys are: with changed text, only that prompt stands between the reload and the
text.

**The quick switcher** (12.8; stage E, plan E11) is modal by the dialogs' rule: a scrim covers the
window, the page under it takes no keyboard, and while the switcher is shown the page moves the
keyboard nowhere by itself (not for a resume's answer, a list or a render) and acts on no list key
(`k`, `d` or `/` typed are text in its field). Ctrl+Shift+P closes it; every other window chord,
Ctrl+Shift+H too, says `close the switcher first (Esc)` and does nothing else (its footer names its
keys, and the help never covers its items); the reload keys reload as usual, since nothing typed
there is worth keeping. Opening it hides the help. Stage D's toast lies under its panel and over
its scrim, so that it never covers the items and its Undo can still be clicked. In its field ↑ ↓
move the highlight, PgUp PgDn by a page, Enter picks, Esc closes, Tab and Shift+Tab stay in the
field and do nothing; every other key is text. A mousedown in the panel anywhere but in the field
is cancelled, so that the keyboard never leaves the field, and when nothing has the keyboard (a
click on the toast) the next key gives it back to the field first. A click outside the panel
closes it. When it closes without a pick the keyboard goes back where it was (the terminal, the
list, the filter's field), and a terminal this page's resume brought meanwhile takes it then, as
after a dialog; after a pick: the session's terminal (also one this page's resume of it brings),
else the list — whatever the switcher was opened from, the filter's field too (ruled by the lead on
2026-11-15). A held Esc or Enter that closes it over a
terminal sends the program nothing (a key pressed off the program's holder); Esc while the New
form is open closes the switcher only. Ctrl+Shift+P, and a click on the title bar's `Switch…`
(which passes the same gate as a window chord), while a dialog is shown say `close the edit first
(Esc)` and open nothing. The switcher opens while the page is not connected and says so.

**The tour** (follow-up F41, 12.14) is modal by the dialogs' rule too: the page under it takes no
keyboard and no click (a transparent layer over the window takes every click outside its panel),
the page moves the keyboard nowhere by itself while it is shown, and no list key acts. Enter or →
goes on (Enter on one of the panel's buttons presses that button), ← goes back, Esc skips the rest,
Tab and Shift+Tab walk the panel's buttons and stay in it; each acts once per press, a held key
once. Space (with any modifier held) and Shift+Enter do nothing: the tour takes and cancels them at
their keydown and at their keyup, so that they press no button — a sentence typed as the tour
pops up moves it one step at most (its Enter) and reaches nothing under it. Every window
chord, Ctrl+Shift+H too (the help would cover it), says `close the tour first (Esc)` and does
nothing else (while F38's running form shows, `skydeck is being updated` comes first, but the form
closes the tour); the reload keys reload as usual, since nothing of the tour is worth keeping. Opening
it hides the help. When it closes the keyboard goes back where it was (a text field, the list, the
terminal), else to the zone's holder, and a terminal this page's resume brought meanwhile takes it
first. The key help's `Take the tour`, a button under its title, and the quick switcher's
`> tour` start it again: each passes the gate of a window chord, so while a dialog is shown the
help's button says that dialog's `close … first (Esc)` and starts nothing; a mousedown on the
button moves no keyboard. After `> tour` the keyboard goes back, when the tour closes, where it was
before the switcher opened.

**The handle between the list and the right side** (issue #192, 12.1) takes no keyboard and no
key: it is not focusable and lies outside both zones (over the list's border and the right side's
first px, none of the list's), and every mousedown on it is cancelled, so
that a press, a drag and a double click move the keyboard nowhere (it stays in the list, the
terminal, a field), select no text, start no middle-button scroll and change the focus zone, the
key bar's `Focus: …` and the selection in no way; the next key goes where it went before. While it
drags it holds the pointer, so the rows and the terminal it passes over get no event: no row is
selected, and the terminal's program gets no mouse report and no key, also while it asked for the
mouse (any move reported, or focus reports). A press that slips up to 3 px is no drag (12.1), so
a double click that slips still resets. Resizing with the keyboard is not offered.

### 12.10 Done

A session marked done disappears as in design 7.1, except that a running session marked done
stays under Open with a `done` mark until it stops (then it is hidden). Marking a parked session
done ends its parking (follow-up F44, 12.15): it leaves Parked, under Open with its `done` mark while
it runs (its terminal with the lowest free number, 7.6), else hidden. Marking done shows an Undo
toast. An empty copy (12.1, follow-up F33) is not kept under Open by running: done or not, it is
hidden until it has a message or a terminal of the window shows it.

**Ending it (follow-up F30).** A row carries `endable` while its session runs in the row's
terminal of the window and that terminal can be ended: its keeper is of version 3 or later (7.7)
and connected. `d` or the header's `Done` on such a session, not marked done, marks nothing yet: a
modal dialog over the list and the terminal asks, in the manner of 12.5's dialogs — `Mark done:
<title>` (the list's title, cut to 60 characters with `…`, whole in its tooltip, isolated from the
words around it), `This session is still running.`, and while it works `It is working: ending it
now stops the current turn.` —, with three buttons: `End session and mark done` (the primary one),
`Mark done, keep it running`, `Cancel`. Esc is Cancel; Tab and →, Shift+Tab and ←, walk the three
and stay inside; Enter or Space press the one that has the keyboard, at a fresh press only (the
`d` that opened it, an auto-repeat, or a key held since before it opened presses nothing). The
keyboard always starts on the second button, `Mark done, keep it running` (ruled at review: any
word ending in `d` typed into the list by mistake before Enter or Space must never end a session,
and no rule about typed characters or a dead time stops that; the dialog "Park" reaches the same
end with a rule about typed characters, below and 12.15, and Done's dialog is unchanged by it); it comes to the End button only by
the user's own Tab, Shift+Tab, arrow or click, so `d`, ←, Enter ends a session. When the session
turns working while the dialog is shown, a keyboard on the End button moves back to the second
button, and nothing moves it by itself towards the End button. Ctrl+Shift+H is refused while the
dialog is shown (`close the dialog first (Esc)`), and opening it hides the key help: the help
would lie over it. The dialog belongs to the session and the
terminal it opened for: when that session stops running there, is marked done in another window or
leaves the list, it closes, nothing done, and the toast says why (`It stopped by itself: nothing
was marked done.`, `It was marked done in another window: nothing was ended.`, `It left the list:
nothing was marked done.`). Cancel changes nothing and gives the keyboard back where it was. `Mark
done, keep it running` is `d` as before. `End session and mark done` sends `end-session` (8.2.3);
the toast says `Ending the session…` until its answer: `Ended and marked done: hidden from the
list.` with Undo (which marks it undone: it shows under Recent and can be resumed; it does not
bring the program back), `Marked done. It has not ended yet: end it inside claude if it stays
open.` with Undo when it has not ended within 10 seconds, or `End session: <why>` for a refusal.
The terminal is closed by the server once the program ended (also after the 10 seconds), so the row
leaves Open and, done, is hidden; after `d` in the list the selection follows 12.9's rule for a row
gone after `d` (a row of Open: nothing else is selected). While `list.shells` has a shell of the
dialog's terminal (issue #199, 7.10), a line under the warning says `Ending the session ends its
shell too.`; it follows every list while the dialog is shown, so it comes and goes with the shell.
The dialog "Restart" says nothing of it: a restart keeps the shell (7.10, 12.6).

**The dialog "Park"** (follow-up F44, 12.15; the owner's decision of 2026-11-25) is this dialog for
`k` and the header's `Park`, in a parking's words: `End session and park` ends the session as `End
session and mark done` does and parks it in place of marking it done. Two rules differ (12.15 says
them and why): there the keyboard starts on the End button when the session is known to be idle,
with a warning line for every other state, and any key but the dialog's own (and a modifier alone,
and the page's window chords and reload keys) sends the keyboard to `Cancel` until the dialog
closes, in the manner of the dialog "Restart" (Space too, while the keyboard is where the dialog
itself put it).

A session ended so is an ordinary ended one: once its program has exited the server stores an `end`
of detail `exit` for each of its holders that belonged to the terminal (no spool file, raw detail
`skydeck-window`; no change of the schema), stamped with its clock but never below a time already
stored for that holder's process, and with the machine's uptime (#207, design 5.3 "Order": after a
step back of the wall clock it would otherwise lie before the session's own start); the done mark
is never below the session's latest start either (design 7.1). Design 6.3 reads that holding as a
deliberate exit
whatever end Claude Code's own hook sends after its hang-up (reason `other`, design 14), before or
after it — also when the program ends only after the 10 seconds (the server follows the terminal
until then). So it is never `ended-unexpectedly` or `was-working`, never needs you as an ended
terminal (12.4), restore never offers it (design 7.8), and it resumes as any other, with its flags.
A known limit: what the server follows is held in its memory only, so when the server is restarted
(or stops) while a program it hung up is still ending, the end is not recorded and reads as
Claude Code's own hook reports it (`other`: ended unexpectedly).

A running session the window cannot end — in another terminal (7.9), or in a terminal of the window
whose keeper is older, lost or not connected — gets no dialog: `d` marks it done, and the toast says
`Marked done. skydeck cannot end this one: end it in its terminal. Hidden once it stops.` For a
session in Claude Code's background (7.9, follow-up F34) it says `Marked done. It runs in Claude
Code's background: end it in claude agents. Hidden once it stops.` A session
that does not run, `d` on a session marked done, `Undone`, `close-terminal` and every command of the
command line are unchanged; nothing ends a session from the command line.

**Restarting it (issue #166, with part 2 of #188).** One action ends a session's program and
resumes the same conversation in its place, with the flags a plain resume passes on or with others
— for a `claude` that must start again to pick something up (another `--mcp-config`, another model,
changed settings, an update). It is offered for a row that is `endable` and not marked done: the
header's `Restart`, between Note and Done (12.5; tooltip `end claude and resume this session (r)`),
and the list key `r` on the selected row the list shows (12.9). For every other row `r` shows a toast
that says why: marked done (`r restarts no session marked done: mark it undone first (d)`), not
running in a terminal of the window (`r restarts only a session that runs in a terminal of this
window; Enter resumes one`, and for one in another terminal or in Claude Code's background the
same with `this one runs in another terminal` / `this one runs in Claude Code's background`), a
terminal skydeck cannot end (`skydeck cannot end this one, so it cannot restart it: end it in its
terminal`), one a restart holds (`skydeck is restarting this session`). Always a modal dialog first,
in the manner of the end dialog: `Restart: <title>` (cut to 60 characters with `…`, whole in its
tooltip), `It ends claude and resumes this session here, with the same flags.`, while it works the
end dialog's own `It is working: ending it now stops the current turn.`, and `Restart` (the primary
one), `Other flags…`, `Cancel`. The keyboard always starts on `Cancel` (ruled: an `r` and then
Enter or Space, or letters before them, typed into the list by mistake must never restart a
session); Tab and → walk towards Cancel and stop there, Shift+Tab and ← towards Restart and stop
there (no wrap, ruled), so `r`, ←, ← (or Shift+Tab twice), Enter restarts and `r`, ←, Enter opens
`Other flags…`; Enter or Space press the one that has the keyboard at a fresh press only; Esc is
Cancel. A key that types a character, while the dialog asks, is the dialog's (it reaches no list
key) and keeps the keyboard on Cancel until the dialog closes: Tab, Shift+Tab and the arrows move
nothing, Enter and Space cancel, Esc closes, and a click still presses any button (ruled: a command
typed into the list by mistake and corrected with the arrows must not land on Restart). The key
help is refused while it is shown and opening it hides the help. `Other flags…` puts the flags line
of the New form and the resume card (`Flags for claude`, the field, the ★, the favourites) in place
of the line and the buttons, filled with what a plain resume passes on (`selected.resumeFlags`, as
the resume card fills it; before the list brought it the dialog says so on its line and opens
nothing), with the button `Restart` (it ends a running program, so not `Start`) and `restarts with
these flags · Esc goes back`; Enter in the field presses it, Tab stays in the dialog, and Esc goes
back with nothing changed, the keyboard on `Other flags…`. Before a press the dialog follows its
own session as the end dialog does (`It stopped by itself: nothing was restarted.`, `It was marked
done in another window: nothing was restarted.`, `It left the list: nothing was restarted.`).

A press sends `restart` (8.2.3; with the field's text as `flags` from `Other flags…`), and the
dialog stays, its line `Restarting…` (in the muted colour: it is no refusal), until the answer. A refusal, decided before anything is
ended, stays in the dialog's line with the field's text and the keyboard. Every other answer closes
it: `Restarted.` in a toast once the session runs again; given up (the program did not end within
the 10 seconds, or its keeper was lost) `Not restarted: <why>.` (`it has not ended within 10
seconds; if it ends later, resume it from its bar`): the session runs on, and if it ends later it is
an ordinary ended terminal with its bar, and nothing resumes it; an end within 60 seconds of the
hang-up is recorded as the user's, as an end of the dialog "Mark done" is (a deliberate one), and a
later end is an ordinary one, read as Claude Code's hook reports it, with its attention and
notification (ruled: an hour later it would be a crash, not the restart's end); ended and not resumed (the resume refused, no terminal
made) `Restart: it ended, but was not resumed: <why>` in the toast and on the line of the ended
bar of its terminal (Resume, Other flags…, Close), or the bar of the new terminal whose program did
not start, which says why itself. Esc while the answer is awaited closes the dialog; the answer then
comes as a toast (a refusal too, `Restart: <why>`). Nothing is taken from the user meanwhile (ruled):
the answer selects nothing and moves no keyboard, so a user who selected another row or went to
another zone or window stays there, and finds the restarted session at its place. While the restart
holds the terminal (7.6, 7.8) the row stays under Open with its number, the pane shows the terminal's
screen without the ended bar and the header's state reads `restarting…`; once the new terminal is
there the row shows it, and a window that showed the session shows the new terminal, the keyboard in
it if it was in the terminal before (12.9's rule for a terminal that comes to be shown). The end
made by a restart is recorded as the dialog "Mark done" records its end (above), so it is never
`ended-unexpectedly`, needs no attention and raises no notification (13); the start it makes raises
nothing a plain resume would not. The dialog shows the resume card's warnings of what a plain
restart does not pass on (12.6: `original flags unknown; resuming with defaults`, `started with
flags skydeck does not know, not passed on resume: <names>`), so "with the same flags" is never
taken for more than it is. A server that stops meanwhile (5.5) leaves nothing to finish, and
nothing resumes the session by surprise: the dialog closes with `Restart: skydeck's server stopped
answering; the action may or may not have been done`, and after its next start the terminal is an
ordinary ended one without a number (or, when the new one was already open, that one is found as
any). The known limit of an end above holds for it too: a server stopped while the program it hung
up is still ending has not recorded that end, which reads as Claude Code's own hook reports it
(`other`): the session is then `ended-unexpectedly` (in the middle of a turn also `was-working`),
needs you as an ended terminal and is notified, and restore offers it. A parked session (12.15)
that runs in a terminal of the window is restarted as any other, and towards its mark the restart
is what an end and a plain resume are: a start is no prompt, so it stays parked, its terminals
hold no number through the restart (7.6), and its row stays under Parked. There is no `skydeck
restart` command, and nothing new is stored for the session.

### 12.11 The nine picks

Approved with the mockup on 2026-11-13. Picks 5 and 8 cannot be seen in the mockup: they are the
lead's decisions under the user's go-ahead to proceed.

1. A stable Open section with attention marks, not a "Needs you" section that rows move into.
2. A single click on a session that is not running selects it and shows the resume card; it does
   not resume.
3. The ticket key inline, stacks in history, no group headers. (A "by ticket" view is not in the
   first version.)
4. The pull-request chip: the number of open ones when more than one, the state of the one that
   most needs the user, and a tally of merged ones (12.3).
5. Only Ctrl+Shift chords plus Ctrl+Tab; no leader key.
6. A running session marked done stays under Open until it stops.
7. Seen = selected for 1.5 seconds with the window focused, or typed into.
8. A session whose window terminal crashed needs you until seen.
9. Slots 1–9 in opening order; since follow-up F37 reordered by hand (12.9), the numbers following
   the order; since follow-up F42 any row of Open moves, and the numbers are handed out from the
   top among the window's terminals; since issue #189 a freed number goes to the first terminal on
   a row of Open that has none.

### 12.12 The icon

The page has an icon of its own, so that the window and its taskbar button need not show Edge's
default: a picture, and PNG files of 16, 32, 48, 192 and 512 pixels (the 192 and 512 also as
maskable icons) and a `favicon.ico` made from it and committed beside it in `web/icons/` (no build
step: the files are made once from the picture and committed). `index.html` names the favicon
(`<link rel="icon">`) and the manifest (`<link rel="manifest">`), whose `name` and `short_name` are
`skydeck`, `display` `standalone`, and `icons` the PNGs. Whether Edge's app window and its taskbar
button show it, and whether it is sharp there, is check W3. Low priority: stage E (19).

As built (stage E, plan E14; the picture changed by follow-ups F10, F12 and F14, 2026-11-17 and
18; since 2026-11-23 one picture on a transparent background, drawn for every size the taskbar and
the title bar show at a scaling of 100 % to 250 % in steps of 25 %, its lines bolder below 24
pixels):

- **The picture** is one, `scripts/icons/skydeck-source.png`: 1076 × 903 pixels, RGBA, 749,296
  bytes, a cloud drawn as a line with a terminal box in front of it and a white `>_` in the box, in
  a blue-to-violet gradient, on a transparent background. It is not under `web/`: not served and
  not part of the build. It holds IHDR, IDAT and IEND only, like the drawn files, and it is clean:
  one solid piece (alpha 32 or more) with its soft edge (fainter pixels within 2 pixels of it) and
  nothing else, since faint pixels scattered over the transparent parts (alpha 1 to 31) would lay a
  haze on every file. `test/window/icons.test.ts` pins its sha256 and checks both. Every file is
  drawn from it. Before: until F10 a drawing of shapes, `web/icons/skydeck.svg` (three cards on the
  page's accent colour); from F10 to 2026-11-23 two pictures on a dark navy rounded tile, a
  detailed one for the large files and a simpler one, cropped to its drawing, for the small ones.
  All three are gone.
- **The files.** `icon-16.png`, `icon-32.png`, `icon-48.png`, `icon-192.png` and `icon-512.png` are
  the picture on a transparent square: no tile and no crop; the picture centred, its longer side
  filling the square but for 2 % of the side on each side (the drawing is 0.96 of the icon's width
  and 0.81 of its height). The corners, and every pixel the picture does not cover, are fully
  transparent, so that the taskbar's or the title bar's own colour shows around the drawing.
  **`favicon.ico` holds an image drawn for every size the taskbar and the title bar show at a
  scaling of 100 % to 250 % in steps of 25 %**, and 64: thirteen images, 16, 20, 24, 28, 30, 32, 36,
  40, 42, 48, 54, 60 and 64 pixels. Windows' taskbar shows 24 pixels times the scaling (24, 30, 36,
  42, 48, 54 and 60), a title bar 16 times it (16, 20, 24, 28, 32, 36 and 40). An icon of a size the
  file does not hold is a neighbour resized, which blurs it (the ICO before held 16, 32 and 48
  only), as it still is at another scaling. Each image is drawn from the picture for its size, never
  resized from another; the 16, 32 and 48 pixel ones are the PNG files' bytes. `index.html` names
  the thirteen in its `sizes`. The files are drawn by `scripts/icons.ts` with the page suite's
  pinned Chromium, headless and in an environment of its own, and committed; no test and no CI step
  runs the script, and two runs give the same bytes. Nothing is fetched from outside, at build time
  or at run time.
- **How a size is reduced.** Chromium decodes the picture; for each pixel of an icon the script
  averages the picture's pixels under it, weighted by the area they cover, premultiplied and in
  linear light: a box filter at exactly the icon's pixel pitch, so that no pixel of the picture is
  skipped (nothing aliases), nothing rings, and the light of a thin line is kept. Halving on a
  canvas with Chromium's high-quality smoothing was tried first and rejected: it left a grey halo
  on a light background and a duller 16 pixel icon. From 24 pixels up the picture is sharp reduced
  as it is.
- **Bolder lines below 24 pixels.** Reduced as it is, at 16 pixels the cloud's line is 1.4 pixels
  wide and the sign's stroke 1.1: faint and blurred. So the 16 and 20 pixel drawings are made
  bolder before the reduction: the solid shape (alpha 128 or more) is grown outward, each new pixel
  opaque in the colour of the nearest solid one (a chamfer distance, 3 a step straight and 4
  diagonal), on a border around the picture, so that where the drawing touches the picture's edge
  (the cloud at its top, left and right, the box at its bottom) it grows outward too; the white
  sign (alpha 224 or more, each channel 190 or more) is grown inside the box; then the reduction;
  then each pixel's coverage is raised by one fifth (full pixels stay full). The amounts come from
  two widths measured in the picture, the cloud's line (95 picture pixels: the mean of its width at
  its top, 93, its left, 93, and its right, 99) and the sign's stroke (76: the underscore's mean
  height across the middle half of it, 75 to 76), and two targets, the line at least 1.9 pixels
  and the stroke at least 1.6, each amount to the nearest whole picture pixel: at 16 pixels the
  shape grows by 19 picture pixels and the sign by 11 (the line 1.90 pixels, the stroke 1.40), at
  20 by 6 and 7 (1.91 and 1.61). At 24 pixels both are at their targets as drawn (2.03 and 1.63),
  so nothing grows from 24 up. The sign grows by at most 11: its chevron and its underscore are
  39.8 picture pixels apart where they come closest, and grown by the 18 each that the stroke's
  target asks at 16 pixels they would be 3.8 apart, a twentieth of a pixel of the icon: one mark.
  Down the column through the cloud's top the line covers 2.04 pixels of the 16 and of the 20
  pixel file (reduced as it is, 1.32 and 1.64).
- **Ember, a second picture** (the fork's, 22-12-2026; the owner picked it from a preview):
  `scripts/icons/skydeck-source-ember.png`, the blue picture recoloured by hue to a left-to-right
  gradient `#ffb347` → `#f9802a` (at 45 %) → `#e8430c`, its alpha and its white sign unchanged:
  1076 × 903 pixels, 629,411 bytes, IHDR, IDAT and IEND only, and clean by the same rule.
  `scripts/icons.ts` draws it by the same numbers into `web/icons/ember/`, the same eight files.
  Its shapes are the blue picture's, so the two widths, the sign's gap and the safe zone measure
  the same, and the test holds the same amounts for it; the maskable background stays `#040925`.
  `test/window/icons.test.ts` runs every check of the picture and its files on both.
- **Which picture the window shows: `window.icon`** (`"blue"`, the default, or `"ember"`; 16.4;
  Settings' Appearance, 12.13). The server picks, not the page: `/` (index.html),
  `/manifest.webmanifest` and `/favicon.ico` name that icon's folder (`ICON_DIRS` of
  `src/window/assets.ts`), read at each request, and the versioned files of both folders are
  always served. Every list carries `favicon`, the versioned path of the running icon's ICO, and
  the page sets its `<link rel="icon">` to it when it differs, so a change shows at once in every
  open page. A reload, or a window opened anew, gets the chosen icon in the page's first bytes:
  the link never names the other one first. Rejected: a choice of the page's own in
  `localStorage`, as the theme's (12.1), set by an early script. The HTML would name the blue icon
  until that script changed it, so Chromium could ask for the blue one first. The manifest and
  `/favicon.ico` could not follow, and a second Edge profile would not share the choice. The
  title bar and the taskbar button of an `--app` window take the page's favicon (no shortcut of
  skydeck's names an icon: `install` and `doctor` make none). Whether the taskbar button changes
  at once, or only once the window is opened anew, is not known: check W3.
- **The maskable icons** are the whole drawing inside the safe zone, the circle of 0.4 of the
  icon's width, centred, on a full background of `#040925`: the picture's longer side is 0.786 of
  the icon's width, the largest scale, to three decimals, at which every pixel of the picture that
  is not transparent lies inside the circle (its farthest corner is 547.2 picture pixels from the
  picture's middle; 0.4 × 1076 / 547.2 = 0.7865). No fade and no tile: where the picture puts
  nothing the pixel is the background exactly. No pixel of a maskable icon is transparent.
  `scripts/icons.ts` stops if the picture at that scale leaves the circle, or if a drawing would
  lose a part of the picture outside its square.
- **The tests.** `test/window/icons.test.ts` measures the two widths and the sign's gap again from
  the picture, derives the amounts and holds the script's numbers to them; draws every PNG and
  every image of the ICO again from the picture in plain Node (the bolder lines, the reduction) and
  compares, premultiplied, within 3 steps of 255 (the worst on this build is 2; an image resized
  from another size at a ratio that is not whole, as 30 from 32 or 48 from 64, eleven pairs tried,
  is 59 to 157 steps off, and a 16 or 20 pixel one not made bolder 79 to 127; at a whole ratio, as
  24 from 48, 30 from 60 or 32 from 64, an area average of the area average is the area average,
  the same drawing, so that each image is drawn from the picture is held by the script, each of
  whose jobs reduces the picture, not by this bound); and checks the ICO's thirteen entries, the
  transparency outside the drawing, the line's coverage at 16 and 20, and the maskable files' safe
  zone and background.
- **Which image a panel takes is not verified.** No test can look at a Windows taskbar, and nobody
  has looked at these files on a Windows taskbar or title bar: they were judged from enlarged sheets
  of them on a dark and a light background. Which image of the ICO (or of the manifest) Edge hands
  to the taskbar and to the title bar for a window started with `--app` is not known. With an image
  drawn for each size the two show at a scaling of 100 % to 250 % in steps of 25 %, none should need
  one resized there; W3 asks whether the icon is sharp in the taskbar at the display's scaling. Edge
  may keep the old icon until the window is opened anew.
- **The manifest and the page** are as before: `web/manifest.webmanifest` holds `name`,
  `short_name`, `display` and the seven PNGs, each `src` under the versioned path; it is served at
  `/manifest.webmanifest` with the build put in, and the ICO at `/favicon.ico` (8.2.1). `index.html`
  names the favicon by its versioned path (`/assets/<build>/web/icons/favicon.ico`, with the
  thirteen sizes, `sizes="16x16 20x20 24x24 28x28 30x30 32x32 36x36 40x40 42x42 48x48 54x54 60x60
  64x64"`) and the manifest by
  `/manifest.webmanifest`; the policy's `img-src 'self'` and `manifest-src 'self'` let the page load
  both. The manifest has no `start_url`, `scope` or `id` (ruled, plan E task 94): the page is not
  meant to be installed as an app — Chromium counts it as not installable without `start_url`, and
  an installed app's shortcut would hold no launch token (5.1).

### 12.13 Settings

Follow-up F36 (issue #164; the owner's two decisions of 2026-11-20: "plain values only" — a program
skydeck runs, a folder skydeck or Edge reads (`claudeHome`, `window.profileDir`) and the port are
shown and changed in the file only, since a page should not be able to tell skydeck which program
to run or which files to read; `window.newDir`, a folder skydeck reads nothing in, and
`window.newMode` and `window.newModel`, two flags of `claude` from fixed lists, are the exceptions,
accepted by the fork owner on 22-12-2026 (15.1) — and "at once where possible" — a change takes
effect at once where that is safe, one that cannot says so, and nothing restarts by itself).
skydeck's settings are `config.json`'s keys (16.4, design 9.1); the settings screen shows every one
of them and changes the plain ones, one at a time, through the server. `doctor`, every command and
editing the file by hand stay as they are, and the file's format does not change.

Follow-up F39 (2026-11-22; the owner: the screen was "really messy, its hard to see what is
important, and there is to much text"; the decisions: the settings easy to understand and worth
changing on a short screen, the theme moved there from the title bar, every other one in a closed
"Advanced", a change applied when it is made) makes the screen short; the bullets after the short
screen's describe Advanced, which keeps F36's screen whole.

- **The short screen.** Four groups (the fourth, Updates, follow-up F38's), in this order, each
  setting under a plain label (not its name in the file), its control on the same line, and a hint
  under it only where the label alone would mislead:
  - **Appearance**: `Mode` (`Auto`, `Light`, `Dark`; hint `Claude Code follows it only with
    /theme set to Auto.`, issue #204: Claude Code draws its diffs and prompts in its own theme,
    which follows the window only at `Auto (match terminal)`, install.md's "Claude Code's own
    theme") and `Colour theme` (the themes of the scheme the page shows; hint `Light and dark
    each keep their own.`) — the theme of 12.1, the page's own
    (its `localStorage`, read before the first paint, followed by another window of the profile and,
    at Auto, by the system), drawn at once, without the server's answer — and, from the fork's
    Ember icon (22-12-2026), `Icon` (`window.icon`: `Blue`, `Ember`), a key of the file like the
    other groups' (12.12: the server names the icon's files), shown once the server's answer came.
  - **Links**: `Open links in` (`window.links`: `The default browser`, `Edge`), `Web addresses in
    replies` (`window.webAddresses`: `As links`, `As plain text`; hint `In sessions started after
    a change.`, since a running session keeps how it was started, 7.4) and `Ticket address`
    (`ticketUrl`, a one-line field; hint `With {key} where the ticket key goes. Empty: no link.`).
  - **The window**: `Keep WSL running` (`window.keepAlive`: a switch, on `wsl`, off `off`; marked
    `after a restart`), `Typed commands start sessions in` (`terminal`: `That terminal`, `A
    WezTerm tab`, `The window`; hint `skydeck resume, new and restore, typed in a terminal.`) and,
    from issue #184, `Copy on select` (`window.copyOnSelect`: a switch, on `true`, off `false`; hint
    `In a session’s terminal; Ctrl+Shift+C copies either way.`, since the label alone could be read
    as the group's whole window, whose list and header text it does not copy, 9.5) and, from issue
    #234, `Shell startup file hint` (`window.envHint`: a switch, on `on`, off `off`; hint `A bar
    when one is newer than the window's environment.`, 5.2: newer than the environment, not than
    the server, since after Update now the server is younger than its environment) and, from
    issue #236, `Tell sessions about skydeck doctor` (`window.sessionHint`: a switch, on `on`, off
    `off`; hint `One line of context when a session starts in the window.`, 7.4: when and how a
    session is told) and `New sessions start in` (`window.newDir`: a text, empty is null; hint `~/… or
    \\wsl.localhost\…. Empty: the selected or latest.`, 12.6; 16.4
    says which paths it takes and what it writes) and `New sessions’ permission
    mode` (`window.newMode`: a choice, `Claude’s default` first, which is null, then the modes in
    plain words, 12.6; hint `Allow everything skips every permission prompt.`) and `New sessions’
    model` (`window.newModel`: a choice, `Claude’s default` first, then the aliases).
  - **Updates** (follow-up F38): `Check for updates` (`window.updateCheck`: a choice, `Off`,
    `Every 15 minutes`, `Every hour`, `Every day`, the server's order), then the group's extra
    block, the last check and `Check now` (the bullet Updates below).

  Which keys are there, in which group, under which words, is one table beside the server's, pure
  text: `web/settings-short.js` (a new setting or group joins by one entry; a group's extra block
  has one place in `web/settings.js`); a unit test holds it against `src/window/settings.ts` — every
  key a changeable one, a choice's words exactly the server's values in its order, the switch's
  two sides its two values (of a key that is true or false, the texts `true` and `false`, which the
  page sends as the values themselves) —, so the page decides no rule (4.3). The server's keys show
  once its
  answer came (`Reading the settings…` until then).
- **Saved as it is picked** (the short screen). A choice or the switch is sent (`setting-set`) the
  moment it changes; the text field when Enter is pressed in it or the keyboard leaves it (another
  control, a click elsewhere, `Close`; the window losing the focus, Alt+Tab, is not leaving it), and
  only when its text differs from the one drawn: an unchanged one sends nothing. Esc is the way out
  without saving: it closes the screen at once, a text typed and not saved is dropped, nothing is
  sent, and the next opening shows the file's value. A text saved as the screen closes (the field
  left by a click on `Close`) whose answer is a refusal is not lost: the key bar says it (`Ticket
  address was not saved: <the refusal>`), as it says an action's refusal while no dialog is open.
  There is no `Save` and no `Default`, no line about the default or the file, and none about when a
  change applies but `after a restart`. The answer's words stand beside the control: `Saved.`, or
  the refusal's (`"ticketUrl" must be null or an http or https address with {key} once, after its
  host`) — the field keeping what was typed (left again, the same text is not sent again), a choice
  or the switch showing the file's value again —, the file unchanged. `window.keepAlive` is always
  marked `after a restart`; while the running server uses another value than the file holds (a hand
  edit, `window.keepAlive` after a change), the mark says which in the control's own words — `after
  a restart: still on until then` (`still off`; a choice's words, `still “Edge” until then`; a text
  in quotes, or `still empty`) — and its tooltip in the file's (`applies after the window restarts:
  the window uses <value> until then`). Changed again while the answer waits, a choice is sent again
  once it came; the text field is read-only meanwhile. Every page's screen follows a change
  (`settings`, 8.2.3), a text being typed keeping its text. Until an opening's answer comes, the
  rows show the values the last opening drew, and can be used; a text typed meanwhile is kept when
  the answer is drawn.
- **Advanced.** The screen ends with a closed section, a button `Advanced (14 more settings)` (the
  count of the server's table's keys the short screen does not show), closed again at each opening
  of the screen and opened and closed by a click, Enter or Space. Opened, it holds F36's screen of
  those settings, as the bullets below say.

- **Opening it.** The gear, the title bar's last control (12.1; follow-up F39), or the quick
  switcher's command `> settings` (a start of it of at least one letter after the `>`, trimmed and
  in any case: `>s`, `> set`; the server's answer, `list.switcher.settings`, 8.2.3), with Enter or a
  click on its line `Settings: skydeck’s settings, the plain ones changed here`. Both pass the gate
  of a window chord (12.9). A dialog over the page as stage D's (12.5): modal, the page inert under
  it.
- **What it shows.** At the screen's top, above the short screen, while the window cannot change
  the file — a file that does not parse (not JSON, a key or a value its rules refuse), a symbolic
  link to nothing, a path that is not a regular file — that problem in `doctor`'s words (`<file>:
  unknown key "x"`) and `Mend the file by hand first: the window changes nothing in it until then.`;
  every change, on the short screen too, is refused until then. At Advanced's top the file's path,
  and where the copy of it is kept (below); `The file does not exist yet: a change creates it.`
  while there is none. Then every key the short screen does not show, in the guide's order under
  its group — Starting sessions, The list, Install, Pull requests, Restore, Claude Code, Tickets,
  The window —, each with its name as in the file
  (`prRefreshMinutes`, `window.links`), its meaning in one line (`groupPattern`'s says that it
  runs on every session's title at every list), its value, `default <value> · set in
  the file` (or `· not in the file: the default is used`; while the file cannot be read only the
  default), when a change applies, and, while the running server uses another value than the file
  holds — a hand edit, or a key the server reads at its start that was just changed —, `applies
  after the window restarts: the window uses <value> until then`. Values and defaults are shown as
  the file writes them (JSON), as text.
- **Which can be changed: the server's table.** `src/window/settings.ts` holds one row for every key
  of `Config` (a key without one does not compile, and a test holds the table against the defaults):
  its kind, its meaning, its control and when a change applies; the default is the configuration's
  own. Changed in the window, each in a control that fits it — a number field, a text field (an
  empty one is null for `ticketUrl`, `wezterm.domain` and `window.newDir`), a choice of exactly the values the file
  takes (for a key that may be null, first an empty choice that is null: `window.newMode` and
  `window.newModel`, both on the short screen), from issue #184 a switch for a key that is `true` or `false` —, in Advanced with `Save`
  and `Default`: `terminal`, `wezterm.domain`, `groupPattern`,
  `firstRunDoneAfterDays`, `prRefreshMinutes`, `restoreBatch`, `restoreMinFreeMb`,
  `restoreStartTimeoutSeconds`, `ticketUrl`, `ticketRefreshMinutes`, `window.keepAlive`,
  `window.links`, `window.updateCheck`, `window.copyOnSelect`, `window.webAddresses`,
  `window.envHint`, `window.sessionHint`, `window.newDir`, `window.newMode`, `window.newModel`,
  `window.icon` (from F39
  `terminal`, `ticketUrl`, `window.keepAlive` and `window.links` are on the short screen instead,
  saved as they are picked, from F38 `window.updateCheck`, in its group Updates, from issue #184
  `window.copyOnSelect`, in The window, and `window.webAddresses`, in Links, from issue #234
  `window.envHint`, in The window, from issue #236 `window.sessionHint`, in The window, and
  `window.newDir`, `window.newMode` and `window.newModel`, in The window, and from the fork's
  Ember icon `window.icon`, in Appearance:
  Advanced holds 14).
  Shown only, its value as text and `names a program: it is changed in the file only` (`names a
  folder`, `is the window's port`): `claudeHome`, `claudeCommand`, `ticketStatus`, `window.port`,
  `window.edge`, `window.profileDir`.
- **When a change applies.** At once — the running server reads it at each use, and the change is
  put into its configuration: `groupPattern` and `ticketUrl` (the rows are loaded again at once: the
  next list, the next link, the next ticket set, the next read of a status), `prRefreshMinutes` and
  `ticketRefreshMinutes` (the next automatic read), `restoreBatch`, `restoreMinFreeMb` and
  `restoreStartTimeoutSeconds` (the next restore; the timeout also the next mapping of terminals,
  10.1), `window.links` (the next link), `window.updateCheck` (the next tick, 16.5: turned on, or
  to a shorter wait, it checks at once when this server's last check is that old or there was
  none),
  `window.copyOnSelect` (every page's next list, and with it the next selection, 9.5),
  `window.webAddresses` (the next program a window terminal starts, 7.4; a running one keeps its
  environment), `window.envHint` (a check at once, 5.2: `off` takes a shown bar away from every
  page, `on` looks again), `window.sessionHint` (the next program a window terminal starts and the
  next session's shell, 7.4; a running one keeps the value it got), `window.newDir`, `window.newMode`
  and `window.newModel` (every page's next list, and with it the next new form, 12.6), `window.icon` (every page's next list, which
  sets its icon link, and the next request of `/`, the manifest or `/favicon.ico`, 12.12). After the
  window restarts: `window.keepAlive` — the
  keep-alive is made from it at the server's start (6.1), and one that runs keeps running until the
  window restarts. Used elsewhere: `terminal` and `wezterm.domain` (read by `resume`, `new`,
  `restore` and the interactive list's `R` at each run; the server never reads them),
  `firstRunDoneAfterDays` (`skydeck install` only). A change restarts, stops and starts nothing,
  and the file is not watched: a hand edit counts at the server's next start, and the screen says
  so beside it.
- **One setting at a time** (8.2.3 `setting-set`, `setting-default`). In Advanced, `Save`, or Enter
  in its field, sends that one key and the field's text (a number field's as a number when it reads
  as one, else as typed, for the server to refuse); `Default` removes the key from the file. The
  field and its buttons wait for the answer, whose words stand under the field: `Saved: it applies
  at once.` (`… after the window restarts.`, `the commands use it at their next run.`, `skydeck
  install uses it.`; `Put back to its default: …`), or the refusal — `config.json`'s own words
  without the file's path (`"prRefreshMinutes" must be a positive integer`; a ticket link with a
  user name or a password stays refused) —, the field keeping its text. A text longer than a request
  carries (4,096 bytes of UTF-8; the file takes a longer `groupPattern` or `wezterm.domain`) is
  refused by the page before it is sent, `Longer than the window sends (4,096 bytes as UTF-8):
  change it in the file by hand.` Every page's screen follows a change (`settings`, 8.2.3); a field
  whose text was changed and not saved keeps it; the screen opened again reads everything again. The
  line under a field goes when its text or choice changes. `Save` with nothing changed sends nothing
  (`Nothing changed, nothing saved.`). A text value a one-line field cannot hold faithfully — a line
  break, a control character — is shown as text for that row, with `holds a line break or a control
  character, which this field cannot show: change it in the file while it does`, and no `Save`.
- **The file.** Read again for every change. Only that key changes: every other key — the
  shown-only ones too — stays, in its order (a key the file did not hold comes last, inside
  `window` or `wezterm` for theirs), with the file's own indentation where it shows one, else two
  spaces, and its line ends (CRLF stays CRLF when every line ends so); `Default` removes the key
  (and a `window` or `wezterm` it leaves empty). With no file it is created with that one key (mode
  600), and `Default` creates none. The new file is checked whole by `config.json`'s rules
  (`parseConfig`, design 9.1) before anything is written, then written whole or not at all — a
  temporary file beside it, renamed over it — with the file's mode. The first time a server writes
  over the file, the file as it was is kept beside it first as `config.json.skydeck-backup` (mode
  600; one copy, replaced at the next server's first such write); it counts as kept only once that
  write worked, so after a write that failed, or a change that created the file, the next change
  that finds a file keeps it; when the copy cannot be kept, nothing is written. A symbolic link is
  followed as install follows Claude Code's settings file (design 8: its file is replaced, the
  link stays; one to nothing is refused), and a path that is not a regular file is refused. A file
  that does not parse, or is not UTF-8 text, is never written: it is the user's to mend. Neither is
  one its owner may not write (a mode without the owner's write bit, 444 say: the owner's
  statement, which a rename would overrule) or another user's: `<file> is read-only (mode 444): the
  window does not write over it; make it writable (chmod u+w) or change it by hand: nothing was
  changed`.
- **Keys** (12.9). The keyboard starts on the first control, `Mode` (from F39; before, the first
  field once the screen came). Tab and Shift+Tab walk its controls — Advanced's button, and
  Advanced's fields and buttons while it is open — and stay in it; Enter in a field saves it; Esc
  closes it, dropping a short text not saved — the key help first, when it lies over the screen
  (Ctrl+Shift+H): Esc closes the top layer only; the keyboard goes back where it was (a text field,
  the list, the terminal), else to the zone's holder. While an answer waits its field is read-only
  and nothing is disabled, and a draw moves no element: the keyboard and the dialog's scroll stay
  where they are, also when another window's change draws the screen again. While it is shown every
  window chord but Ctrl+Shift+H says `close the settings first (Esc)`; a reload passes while no
  field holds text that was not saved.
- **Look.** It is wider and taller than stage D's dialogs and scrolls inside itself in a small
  window; its texts hold 4.5 : 1 in every theme (`Save` is told apart by its border, not by an
  accent ground; the short screen's labels, hints, marks and words too); every text is text, a value
  only an input's value or text: one with markup stays text, a long one wraps, a right-to-left one
  keeps its order.
- **Updates** (follow-up F38, 16.5). The short screen's fourth group, after The window: the choice
  `Check for updates` (`window.updateCheck`: `Off`, `Every 15 minutes`, `Every hour`, `Every day`
  for `"off"`, `"15min"`, `"hourly"`, `"daily"`, saved as it is picked like every short setting;
  how long each waits is the server's, 16.5), then the group's extra block (`makeGroup`'s one place for it),
  shown from the start like the Appearance group: first `skydeck <version>`, the version of the
  server's checkout (the payload's `version`, 16.5; no such line before the server has read it, or
  when the checkout has no version), then
  what the window's server last found when it looked for a newer skydeck: `Last check: <age> ago — <summary>`, the age that of the last
  check's end, whatever it found (`No check was made yet.`); when the last check failed, first
  `The last check failed <age> ago: <its line>` (git's, or `skydeck could not check for an update
  (<kind>)`), then `Known from <age> ago: <summary>`, the age that of the last fetch that worked
  (`Nothing was fetched before.`) — that first line alone when the check's own outcome is that
  line (a git call failed, the check threw); a check that ends without a failure takes that line
  away; `Checking…` while a check runs. `Check now` runs a check at once (`act update-check`),
  whatever `window.updateCheck` says, `"off"` too, and the block follows every `update`
  message while the screen is shown. A checkout whose branch follows no branch of a remote never
  shows the title bar's `Update available` (12.1); this block is where it says why.

### 12.14 The tour

Follow-up F41 (issue #162, its first version; the owner's choice of 2026-11-22, "a tour in the
window", over a `skydeck tutorial` command and a demo mode). Someone who opens the window for the
first time learns in a minute where things are and, above all, that the keyboard is either in the
list or in the terminal. It runs over the real page as it is, with the sessions it has or with
none: no made-up data.

- **When it starts.** By itself once per browser: at a list from the server while the page is
  connected and no dialog (12.5, 12.13, the switcher, "Mark done", follow-up F38's update dialog or
  its running form, 16.5) is shown — the first such list
  of the page — when this browser has not seen it. It is decided once per page: a dialog open at
  the first list waits for a later list; a tour ended unmarked (below) does not start again by
  itself until the page loads again. It never starts while the page is not connected, so neither
  over the bar of a lost connection, a fatal bar, nor the bar that says the page has no key. The
  app window and an ordinary browser tab (`--print-url`) keep their storage apart and are two
  browsers here: each shows it once.
- **Seen.** Ending it with `Done`, `Skip the tour` or Esc marks it seen for this browser in the
  page's own `localStorage` (the key `skydeck-tour`, the value `seen-2`), as the theme's choice is
  kept (12.1); nothing goes to the server, and no other window is told. The value names the tour's
  version: the first version wrote `seen`, the second `seen-2`, and the tour starts by itself
  whenever the stored mark is not the current one, so a browser marked `seen` shows it once more
  after the update that brought version 2, and after `Done`, `Skip the tour` or Esc it does not come
  back. The constant (`TOUR_SEEN`, web/tour-text.js) is raised by hand, only when the tour changed
  enough that everyone should see it again; an update alone never raises it. It starts by itself
  only where that storage can be read and written: before it starts, the page writes the key and
  puts back what it found (nothing, or an older mark); storage that throws or refuses the write (a
  private mode without storage, a full quota) means the tour never starts by itself (the help's
  control still starts it). A lost
  connection or a fatal bar (6.3, 8.2.2) ends a shown tour without marking it, and the page is no
  longer inert; so does an update that runs (F38, 16.5): the page closes the tour as it closes its
  other dialogs, unmarked, before the update's running form locks it.
- **Again.** The key help's `Take the tour` (12.9) and the quick switcher's command `> tour`
  (12.7's command form: `>t`, `> to`, `>Tour`; with Enter or a click on its line `Tour: a minute’s
  walk round the window, step by step`, the footer saying `Enter start the tour`) start it at its
  first step, whatever was seen, in the words of the mode the page shows then. `> tour` is the
  server's answer (`list.switcher.tour`, 8.2.3), as `> settings` is: the page decides no rule
  (4.3). The switcher's line for a command that names none names it too: `No command matches. >
  settings opens the settings; > tour starts the tour of the window; > new starts a new session; >
  restore is listed after Not now on the restore banner, until WSL restarts.`
- **The steps.** Seven, each pointing at one region, in this order (the words are
  `web/tour-text.js`'s, pure text; `test/web/tour-text.test.ts` holds every key a step names
  against `web/keys.js`, as the help's test does, and every text it says to type against the
  server's commands (`> tour` and `> restore` the quick switcher's, `skydeck window` the command
  line's); `test-page/tour.test.ts` every control a step names against the page in each
  mode):

  | Region | Title | What it says |
  |---|---|---|
  | the list | The list | every session, one row each, of this window and of any terminal; Open, Recent (the last 7 days) and Earlier; the number 1–9 is the slot |
  | the right side | The right side | the selected session's terminal when it runs in the window, else its card, with the way to resume it, also with other flags (issue #188); from issue #199 `Ctrl+Shift+S opens a shell under the terminal, in the session’s folder.` (7.10, 12.6) |
  | the key bar | Where the keyboard is | `Focus: list` or `Focus: terminal`; Ctrl+Shift+L moves it; with `Focus: terminal` a letter goes to Claude Code |
  | the list | The list's keys | with `Focus: list` only: ↑ ↓ move, Enter shows or resumes; Shift+↑ Shift+↓ move a session up or down in Open (12.9, follow-up F37); `l` label, `g` group, `n` note, `t` ticket, `p` pull requests, `d` done, from follow-up F44 `k` park and from issue #166 `r` restart (the version is not raised for them: the tour is not shown again); `/` filter, `a` show done, and from the mark unread `e` mark unread on that line (the line of the letters is full; the version is not raised) |
  | `Switch…` | Getting around | `Switch…` (Ctrl+Shift+P); Ctrl+Shift+1…9 a slot; Ctrl+Tab back to the previous session; Ctrl+Shift+J the next session that needs you; Ctrl+Shift+N a new one |
  | the list | After a restart | a restart of the PC or of WSL ends the running sessions; run `skydeck window` again, and the top of the list offers the ones that were open (the banner, 12.7); `Restore` brings the ticked ones back, and after `Not now` `> restore` in `Switch…` offers it again |
  | the gear | Settings and every key (step 7) | the gear opens Settings; Ctrl+Shift+H shows every key; the tour again: `Take the tour` in the key help, or `> tour` in `Switch…` |

  The words name the keys of the mode the page runs in (`<html data-display>`, the rule of the key
  bar's hints): in a browser tab, which keeps Ctrl+Tab and Ctrl+Shift+N, Ctrl+Shift+O and `+ New in
  the key bar` stand for them. No key is new (no chord, 12.9).
- **Look.** The region stands out in a ring drawn inside its box (so that it shows at the window's
  edges too), whose shadow dims the rest of the page; nothing that takes a click lies on the
  region once the tour is gone, and the terminal's own layers are not restyled. A small panel
  beside it (to its right, else its left, else below, else above it, inside the window; the middle
  of the window when none fits, so that in a narrow window it may lie over the region; placed
  again, with the ring, when the window is resized and when the region changes size without a
  resize, as when a bar shows above the zones or another window of the profile changes the list's
  width, 12.1; so the ring around the list and around the right side lies on them at the width in
  force) holds the title, two to four short lines, `Step n
  of N`, `Skip the tour`, `Back` (shown disabled on the first step) and `Next` (`Done` on the
  last), with the keyboard on `Next` at each step. It lies over every layer of the
  page, the dialogs' and the toast's too. Its words are in the page's own colours (`--text`,
  `--dim` on `--panel`) in every theme. Every text reaches the DOM as text.
- **Keys**: 12.9's paragraph "The tour": Enter (the focused button, else `Next`), → and ←, Esc,
  Tab and Shift+Tab; Space, with any modifier, and Shift+Enter do nothing.
- **Tests.** Every browser context of the page suite is made by `newContext`
  (`test-page/helpers/browser.ts`), which marks the tour seen in each page's storage, so that no
  case but the tour's own meets it; those ask for a context without the mark, or with an older one.

### 12.15 Parked

Follow-up F44 (issue #193; the owner's decisions of 2026-11-23 and 2026-11-24). Some sessions are
alive but not the user's to move right now: the work is sent to review, waits for a person, or for
another part of the work. The user sets them aside with one manual mark, **Parked**, the sibling of
Done (design 7.1), and the list shows them in a section of their own after Open (12.1).

**What the acts write.** `park` (8.2.3) stores the time the session is parked
(`session_meta.parked_at_ns`, 10.2's migration 5: the later of the clock and one nanosecond after
the last input known then, design 7.1) and clears its done mark in the same statement; `unpark`
clears the time.
Parking a session that is parked already writes nothing and keeps its first time (a second page's
act, the command's). Nothing parks by itself, and the mark never stops or moves a process: a running
session goes on running, under Parked, unless the user also ends it in the dialog "Park" (below).

**The three states.** Open, Parked and Done exclude one another: parking a done session makes it
parked and no longer done; marking a parked session done ends its parking (12.10); a session that is
un-done is not parked. `skydeck park` and `skydeck unpark` (design 7.5) write the same mark from the
command line; the window follows within a refresh.

**What brings a session back.** Whether a session is parked now is derived, as Done is: it is parked
while it has the mark and no prompt of the user's in its transcript later than the time (design 7.1;
the transcript's `lastUserNs`, the signal Done's return uses, so a session outside the window comes
back too). So sending it a prompt brings it back under Open (Recent or Earlier when it does not run)
by itself, at the next refresh that reads the transcript (about 2 s); a start or a resume alone does
not, and neither does a key typed and not sent. The stored time stays: nothing clears it by itself.
`unpark` brings it back at once. A session left by `/clear` stays parked, and the session the
program goes on with is not parked: the mark is not carried (design 7.1, F40's offer is unchanged).

**In the window: one key and one button** (the owner's decisions of 2026-11-24). The
list's key `k` (the last letter of `Park`, 12.9; `w` until issue #228) parks the selected session, and un-parks a parked one; the header has
the same control after Done, `Park` (tooltip `park it: it waits under Parked (k)`), `Unpark` on a
parked row (tooltip `back under Open (k)`), 12.5. The page picks `park` or `unpark` from the row's
`parked`. The mark itself stops nothing (design principle 6); whether a running session also ends
is the user's separate answer in a dialog (below). A park shows the
toast `Parked: listed under Parked. It comes back when you send it a prompt.` — for a running or
starting session `Parked: listed under Parked, and it keeps running. It comes back when you send it
a prompt.` — with Undo, which gives back what was there: `unpark`, or `done` for a session that was
done.

**Parking a running session asks whether to end it** (the owner's decision of 2026-11-25: a parked
session need not hold its resources, so ending it is offered first). `k` or the header's `Park` on
a session not parked whose row carries `endable` (12.10: it runs in the row's terminal of the
window and that terminal can be ended; also one marked done, since parking ends its done mark)
parks nothing yet: the dialog "Park", 12.10's dialog in a parking's words, asks — `Park: <title>`
(cut and isolated as there), `This session is still running.`, a warning line unless the session
is known to be idle — `It is working: ending it now stops the current turn.`, `It is asking you
something: ending it now stops the current turn.` (it waits for an answer in the middle of a turn: a
permission, a question; the server's word, 12.4's attention `asks`, or a detail on its row) or `skydeck cannot tell whether it is working: ending it now may stop a
turn.` (state `running`, design 6.2) —, and `End session and park` (the primary one), `Park, keep it
running`, `Cancel`. Two rules differ from Done's dialog. **Where the keyboard starts:** on `End
session and park` only when skydeck knows the session is idle — `waiting` for the user's next
prompt with nothing pending: no detail on its row and no attention `asks` (ruled on review 2: the
page reads the server's `asks`, it derives no rule of its own, 4.3) — as the dialog opens; in every other state on `Park, keep it running`
(the owner's choice: parking is mostly done to sessions that wait, and ending them is what saves
their resources; ruled on review 1 that "not working" means "known idle", so that Enter never
stops a turn by itself). Any change away from idle while the dialog is shown (it works, asks, or
skydeck can no longer tell) moves a keyboard on the End button to the second button; nothing moves
it by itself towards the End button, so a session that becomes idle meanwhile leaves the keyboard
where it is. A named limit: the page learns that a session turned working a moment after it did
(the next list), so `k` and Enter in that moment can still end it. **Typed characters** (ruled on
review 1, in the manner of the dialog "Restart"): while the keyboard is where the dialog itself
put it — on End for an idle session, on `Park, keep it running` otherwise, also after a change
away from idle moved it there — and the user has not moved it, only a fresh Enter presses that
button, and Space there counts as a typed character; once any other key is pressed while the
dialog asks (ruled on review 2) — a letter, a digit, a sign, that Space, Backspace, Delete, ↑, ↓,
Home, End, PageUp, PageDown, a function key, a dead key, a key of an IME composition (or a
composition that begins), a character typed with AltGr, Shift+Enter, any chord with Ctrl, Alt or
Meta —, the keyboard goes to `Cancel` and stays there until the dialog closes: Tab and the arrows
move nothing, Enter and Space cancel, Esc closes, and a click still presses any button. Only the
dialog's own keys (Tab, Shift+Tab, ← and →, Enter, Space, Esc), a modifier or lock key pressed
alone (Shift, Control, Alt, AltGr, Meta, CapsLock), and the keys the page acts on while any dialog
is shown leave it where it is: the window chords, which say `close the dialog first (Esc)` (the
key help's too), and the reload keys (F5, Shift+F5, Ctrl+F5, Ctrl+R), which reload the page as
under any dialog with nothing changed. An auto-repeat
is no typed character: the `k` that opened the dialog held a little long, or a key held since
before it opened, does nothing, and a repeat of a key first pressed while it asks changes nothing
more. After the user's own Tab, Shift+Tab or arrow, with nothing typed, Enter and Space press the
button that has the keyboard, as in 12.10. So the whole cost the owner accepted is this: `k`
directly followed by a fresh Enter, with no other key between them, ends one idle session (the
quick path, on purpose), and nothing typed chains — after `kick`, `knock`, `ok `, `k `, `kook a
kook `, `k`, ↓, Enter or `k`, Backspace, Enter typed into the list by mistake no session is ended
and none is parked, idle or working. The session ended
so is listed under Parked and resumed from its row. Everything else is 12.10's: Esc is Cancel; Tab
and →, Shift+Tab and ← walk the three and stay inside; Enter or Space press at a fresh press only
(an auto-repeat, or a key held since before it opened, presses nothing); Ctrl+Shift+H is refused
while it is shown and opening it hides the key help; while the session's terminal has a shell
(issue #199, 7.10) it says `Ending the session ends its shell too.` under the warning, following
every list; it belongs to its session and terminal and closes by itself, nothing done,
with the toast `It stopped by itself: nothing was parked.`, `It was parked in another window:
nothing was ended.`, `It was marked done in another window: nothing was ended or parked.` or `It
left the list: nothing was parked.`; Cancel changes nothing and gives the keyboard back. `Park,
keep it running` is the park above, with its running words and Undo. `End session and park` sends
`end-session` with `mark` `park` (8.2.3): the server refuses it where it refuses Done's end (a
session parked already in place of one marked done), parks the session in the same act (its number
is freed at once) and ends it as Done's End does — the same 10 seconds, the terminal closed once the
program ended, the end recorded as a deliberate exit, so never `ended-unexpectedly`, never needing
you, never offered by restore. The toast says `Ending the session…` until the answer: `Ended and
parked: listed under Parked.` with Undo (which un-parks it: it shows under Recent and can be
resumed; it does not bring the program back), `Parked. It has not ended yet: end it inside claude
if it stays open.` with Undo when it has not ended within 10 seconds, or `End session: <why>` for a
refusal, with nothing parked. After either button the selection follows 12.9's rule after `k`. A
session ended and parked is listed under Parked, not running; resumed from its row it stays parked
until a prompt, with its flags.

No dialog, and parking at once as before, for a session that does not run; for a running session
the window cannot end, with the toast `Parked. skydeck cannot end this one: end it in its
terminal.` (another terminal, an older or lost keeper) or `Parked. It runs in Claude Code's
background: end it in claude agents.` (7.9, F34); for a session still starting in a terminal of the
window (not a session yet: the running words above); for un-parking (`k` or `Unpark` on a parked
session); for the Undo of a toast; and for `skydeck park` and every command of the command line
(nothing ends a session from the command line). A parked session that runs (parked with `keep it
running`, or resumed from its row) is un-parked by `k` at once, and `d` opens the dialog "Mark done"
as for any; nothing ends it in one step (a named limit). Both ways: the Undo after `d` on a parked session parks it again (its age starts again, a named
limit). An un-park shows no toast and has no Undo: `k` on its row, still selected, parks it again.
Where the selection goes after `k`, and the one guard for `k`, `d` and the end dialog, are 12.9's:
the selection moves on only while the user stayed in the list, so going to the terminal or opening
the new session's form before the list that decides counts as having moved, and no key reaches the
next row's session.
The key help names `k` after `d`, and the tour's line of the list's keys has `d done · k park`,
then from issue #166 `r restart` (12.14).

**The numbers** (the owner's decision of 2026-11-24, "parking frees it"). Parking a session that
runs in a terminal of the window frees its number 1-9 at once: the terminal holds none, and the
first terminal under Open that waits for a number takes it at once (issue #189, 7.6), else the
next new or resumed terminal by the lowest-free rule; `Ctrl+Shift+N` never goes to a parked
session. Back under Open while it runs (an `unpark`, a prompt, `done`), it takes the lowest free
number, which need not be its old one, none while all nine are taken (then it waits like any
terminal without one, takes the next number freed, issue #189, and is moved like any row without
one, 12.9). Its
terminal is otherwise untouched: it runs, and its pane shows when its row is selected. A parked
session resumed from its row gets no number. No two terminals ever hold one number, also at a
reconnect, a restart and a write that fails (7.6 has the rules and the races). Back under Open it
is placed by its number as a row that was not kept, also when the write of the numbers failed for a
while: once its terminal takes its number, it leaves the kept order and goes to that number's place.

**Where it shows.** Under Parked on every page, running or not, whatever its age, the most recently
parked first (12.1), its row with `parked 6d` and no number (12.2); quiet (12.4, 13); ranked
`Parked` in the switcher (12.8). Restore leaves it ended (design 7.8, 12.7): no banner, switcher
offer, `act restore` or `skydeck restore` starts it; resumed from its row it runs under Parked,
still parked.

## 13. Notifications

- When a session starts to need you (12.4: a change from not needing you to needing you, for any
  of the first three reasons; the user's mark unread plays no part) and no window has focus, the server sends `notify` to **one** page: the
  one that had focus last (several windows would otherwise each raise one).
- How the server judges it (stage B's plan, B12): over the rows a page without a filter lists,
  against its last judgement. It judges without the marks unread (`withoutUnread` of
  `src/window/view/attention.ts`): the user made the mark, so marking a session unread never
  notifies, and a turn that ends unseen on an unread session starts to need you (`finished`) and
  notifies as on any other. A session whose reason changes does not start to need you; one that
  stops needing you and needs you again later does. The first judgement records and notifies
  nothing, so that a restart does not notify everything that already needed you, and it is made
  only once the server has read the marks and a refresh has worked, with that refresh's window
  ends stored (a busy store that keeps them makes it wait): a start whose first refresh fails must not notify all of it at the next one. A `notify`
  that no page takes (a window has focus, or none is open) is not sent again later.
- That page shows a desktop notification with the Notification API (allowed: `127.0.0.1` is a
  secure context, section 21): title = the session's title, body = the reason (`asks: permission ·
  Bash`, `finished`, `ended unexpectedly`), both plain text; `tag` = the session id, so a newer
  notification for a session replaces the older one. A click focuses the window and selects the
  session.
- How the page does it (stage B, plan B15, B16). The permission is asked only by a click on `Turn
  on notifications`, in the title bar while the API exists and its permission is `default`; the
  item follows a permission changed in the browser's settings when the window comes back to the
  front or a list comes. A held key asks once: its auto-repeats on the item do nothing. Pressed
  from the keyboard and answered at once (a policy that denies), the keyboard goes back to the
  zone's holder and a held Enter acts on nothing there (12.9). A `notify`
  is shown only with the permission `granted`, never for the session that is selected while the
  page has focus: its title is the session's title, its body `asks: <detail>` (`asks` without a
  detail), `finished` or `ended unexpectedly`, both sanitised and nothing added — the detail is the
  server's, cut at 120 units (12.4) —, and its `tag` the session id. A click calls `window.focus()`,
  closes the notification and goes through the gate of a window chord (12.9): it selects the
  session, or while a dialog is shown says `close the edit first (Esc)` and selects nothing. A
  session that this page's list does not show (the filter, or a folded Recent or Earlier that does
  not name it in its `needYouIds`) and that has no terminal of the window is not selected either: the key bar says `that session is hidden by the
  filter, the fold or a closed block` (the closed block named from follow-up F6), and the selection,
  the right side and what the page reports stay as they
  were — the pane would be empty, and a focused page's selection is seen after 1.5 s, which would
  clear a mark the user never saw (ruled on review 2 of plan B task 55; showing a selected session
  the list hides is stage E's). A session a closed block hides — since follow-up F9 its first session
  too — is selected, also without a terminal of the window, and its block opens (12.2; follow-up
  F3): `needYou.order` holds it, while it
  holds no session the filter or the fold leaves out. So one case of a closed block is refused:
  a session that no longer needs you (its notification not yet closed), has no terminal of the
  window and sits in a closed block — the page cannot know a closed block's sessions, and
  `needYou.order` no longer holds it —, with the same line, which names the closed block for it
  (F6). The
  page closes a session's notification once that session no longer needs you: at a list that holds
  the session's row without attention — from follow-up F44 a row whose `needsYou` is false, so a
  notification shown before the session was parked closes at the list that carries the parking —,
  or in which nothing needs you (`needYou.count` 0); a session
  the list does not show (the filter, a folded Recent or Earlier) keeps its notification until a list shows
  its row (ruled). Best effort: what Windows does with a closed notification is check W11. Named
  limits: a notification whose session changes its reason (it asked, then finished) keeps the words
  it was shown with, since only a start notifies; and one shown before the page reloads is not
  closed by the new page. What a notification shows — the session's title and an ask's detail — is
  the user's to judge on a shared screen (ruled).
- No notification for the session that is selected in a focused window, and none while the page
  has no permission.
- None for a parked session (follow-up F44, 12.4): it never starts to need you while it is parked,
  since the server judges over the list's `needYou.order`, which leaves it out. Un-parked while it
  needs you, it starts to need you then, by the rule above.
- Permission is asked once, on a user gesture: a "Turn on notifications" item in the title bar
  while the permission is `default`. It is asked per origin and profile (section 21), so it stays
  granted while the port and profile folder stay the same.
- Notifications may be blocked on a managed PC (check W11). Without them the window title
  `(n) skydeck` and the title bar's counts still show that something needs you.
- Nothing else notifies: terminal bells, OSC 9 and OSC 777 notifications from programs are ignored
  in the first version.

## 14. Failures

| What happens | What skydeck does |
|---|---|
| **The server dies** (crash, killed) | Keepers and their programs keep running; output collects in each keeper's tail (up to 8 MiB, 7.1). Terminal queries a program sends meanwhile go unanswered (it times out, as in a terminal that does not support them). Pages show 6.3's bar. `skydeck window` starts a new server, which finds the keepers in `<runtimeDir>/terms/`, rebuilds every screen from snapshot and tail (7.3), and pages reconnect with the same boot id. `server.log` keeps the reason when one was logged. |
| **A keeper dies** | Its program gets SIGHUP and ends (`SessionEnd` with reason `other`; the session is marked `ended-unexpectedly`, so restore offers it). The server marks the terminal lost (7.8) and the session needs you (12.4, "ended"). Nothing else is affected. |
| **python3 is missing** (or older than 3.9; tested on 3.12 only) | The server runs and the list works; opening a terminal fails at once with `python3 3.9 or newer is needed to open terminals in the window (sudo apt install python3)` on the resume card, and `doctor` reports a problem. The commands are unaffected. |
| **The port is taken** | By a skydeck server of this installation: it is used (5.2). By anything else: `serve` exits 10 and `skydeck window` exits 1 with the line that names the port and `window.port` (5.2). A program that holds the same port on the **Windows** side is not visible from WSL: then the window shows that program's answer or an error; check W1 and 15.3. |
| **Edge is missing** | 5.3: a message naming `window.edge` and `--print-url`; exit 1; the server keeps running. |
| **`skydeck window` is run twice** | The second run finds the server and, when a page is connected, starts no second window (5.1). Two at the same moment start one server (the lock, 5.2) and one window (`window_launching`, 5.1). |
| **The server hangs** (alive, not answering) | `skydeck window` says so and names `--restart`, which stops it with signals after checking its identity (5.1). |
| **A server of another checkout runs** | `skydeck window` does not replace it unless asked with `--restart` (5.1). |
| **A program does not read its input** | The keeper keeps reading its output; input waits in the keeper's queue (at most 4 MiB), then the server refuses more with a notice (7.1). |
| **The PC sleeps** | 6.5. |
| **WSL stops** | Every process in WSL ends, so every session in the window ends (marked `ended-unexpectedly`). The window stays and shows 6.3's bar; after `skydeck window` it shows the new boot and the restore banner (12.7). |
| **The keep-alive cannot start or dies** | The server retries (6.1), pages show `WSL is not kept running`, and `doctor` reports it. The window keeps working while any WSL terminal is open. |
| **A page falls behind** | 8.2.8: it gets a fresh snapshot instead of the bytes it missed. |
| **A program writes very fast** | The keeper keeps reading; the server parses about 10 MB/s and stops reading a keeper whose records its screen side has not applied (7.3), so the keeper closes that connection at its send cap and the server reconnects; pages that cannot keep up get snapshots (8.2.8). The program is never paused by skydeck. |
| **The store is locked or broken** | As for every command (design 5.3): the tick fails, is logged and shown once, and is retried; terminals and their streams do not depend on the store. The server's own connection waits at most 250 ms for another process's write lock (the commands wait 5 s), so a lock held for long never freezes the server: the piece of work that met it is given up and tried again — the tick's store work at the next tick, an action answers `skydeck's database is busy; try again`, a `hello` is closed with 1013 and the page tries again, and a found keeper's decision (7.3) is put off to the next refresh while its deadline allows; a start that meets it fails at once (5.2), leaving nothing behind (ruled, plan task 23). |
| **skydeck is updated** | 16.5. |
| **The check for a newer skydeck fails** (follow-up F38: no network, a remote that needs a login, a remote gone, git missing) | No notice of its own: after a failed fetch an update an earlier fetch brought stays shown; after a git call that failed or a check that threw none is shown; either way the settings screen's block and `doctor` say that the last check failed, when, and why (12.13, 16.3). It never asks for a password or a passphrase and never waits at a prompt; it ends after 60 seconds at most, and a failed check is tried again an hour later (15 minutes later with `"15min"`). A check that was cut can leave a ref's `.lock`; 16.5 says what then. |
| **An update from the window fails** (follow-up F38, `Update now`) | The updater records the merge's outcome before it brings the window back; the server that comes back shows it in the result bar (`the update could not be applied: …`, or a refusal's line); a server that never stopped shows the refusal at once. An updater that could not record shows `… did not record how it ended; its log says: <log>`. No server comes back: the page's bar names `<stateDir>/update.log` first and `skydeck window` second (6.3). The window comes back later than `skydeck window`'s waits with a dead `WSL_INTEROP`: no second window, the log's last line says to run `skydeck window` though the server runs (16.5's named limit). |
| **The key is wrong** (after `--new-secret`, a launch address used too late or given up, a stale bookmark) | The page says that its key is not valid and to run `skydeck window` again (8.2.2). |
| **A launch token is presented twice** | Another program may have the secret: the alarm (8.2.2) — the page, the waiting `skydeck window` and `doctor` all say to run `skydeck window --new-secret`. |
| **Something else answers on the port** (a program on the Windows side, 15.3) | An open window gets no server proof, sends nothing, and says `something answers on port <n> that is not skydeck's server`. |

## 15. Security

### 15.1 Threats

The server listens on `127.0.0.1` only, but loopback is reachable by every process on the PC, in
Windows and in WSL, of every user, and by every web page in every browser on the PC (a page can
make requests to `127.0.0.1`). The terminals it serves can run any command as the user. What the
TCP port offers is therefore small: the page's static files, which are not secret, and one
WebSocket, which does nothing until the other side has proven that it knows the secret (8.2.2).
Every request the command line makes goes over a unix socket instead (8.3). So:

- **Other pages in the user's browsers.**
  - Cross-site requests: there is no HTTP request that acts, and no answer carries a CORS header,
    so no other page can read one. A cross-site WebSocket is refused by the exact `Origin` check
    at the upgrade, and could not give the proof anyway.
  - DNS rebinding (a page whose own host name is made to point at `127.0.0.1`): its requests carry
    its own host name in `Host`, which is refused (421); only `Host: 127.0.0.1:<port>` is served
    (for port 80 also `127.0.0.1`, 8.2.1).
  - Framing (clickjacking): `frame-ancestors 'none'` and `X-Frame-Options: DENY`.
- **Other local processes.** The WebSocket needs the proof, checked in constant time, and the proof
  shows nothing of the secret, so watching loopback traffic does not reveal it. `server.sock` and
  the keeper sockets are in directories of mode 700 and are mode 600, and keepers also accept only a
  peer with their own user id (7.1). Processes of other users cannot read the secret from the
  store (mode 600), from the window's Edge profile (where it is not extractable) or from the wire;
  they can obtain it, or the use of it, in the two cases 15.2 and 15.3 describe. Who those "other
  users" are on a PC with one person: service accounts on Windows and in the distribution and
  whatever runs under them. For them
  the two cases are a small door to the developer's shell; root and administrators own the machine
  anyway. A process that runs as the user can read the secret — and can equally run `claude` itself, read the transcripts or reach
  the WSL files from Windows (`\\wsl.localhost\…`); defending against the user's own processes is
  not a goal.
- **Programs pretending to be the server.** A page trusts a server only after the server's proof
  (8.2.2): an open window sends nothing — no proof it could reuse, no keys, no view state — to a
  program that answers on the port and cannot prove itself, and says so. The proofs cover the
  handshake only; nothing binds the frames after it, so a program that sits between page and
  server could pass both proofs along and then read and type everything (15.3).
- **What a proven connection can do.** Plainly: **anything the user can do.** It can type into any
  session in the window, `!` commands included, and `new`'s flags can carry `--settings` or
  `--mcp-config` with inline JSON that names commands. The proof (8.2.2) and the unix socket's
  permissions (8.3) are what stand between other processes and the user's shell. The rule skydeck
  keeps is narrower and exact: **skydeck itself never executes a request's words.** No request
  carries a program or an argument list to run (8.2.3, 8.3); the server builds every launch itself,
  through the guard and the lock, with `claudeCommand` as the program and `buildResumeCommand` or
  `buildNewCommand` building the arguments — from a session id, or from `new`'s directory, label,
  group and `claude` flags after design 7.7's checks; keystrokes go to the program in the terminal
  as keystrokes. The only other argument skydeck passes to a program from a page is a link, and
  only as 9.6 allows. From issue #199 a page can ask for one more program start: `act shell`
  (8.2.3, 7.10) starts the account's login shell (`/bin/sh` when none is known) in a session
  terminal's folder, with the environment a terminal's program gets (7.4). The act names only
  that terminal and a first size; the program, its `argv[0]` (`-<name>`, a login shell), its
  folder and its environment are the server's, and the parser refuses any other field of the act
  (8.2.3; a test holds it). A shell is what the user could open in any terminal: it gives a
  proven connection nothing it did not have (it can type `!` commands into any session already).
  From issue #234 `act env-hint-seen` (8.2.3, 5.2) closes the bar of a changed startup file: it
  names nothing (no path, no time), and what it stores is the time the server itself read.
  From follow-up F36 a proven connection can also change skydeck's own
  `config.json` (12.13) — one key at a time, of the server's table's plain ones only: never a
  program skydeck runs, a folder skydeck or Edge reads (`claudeHome`, `window.profileDir`) or the
  port, whose keys the window shows and leaves to the file; never a whole
  configuration or a path; each value by the file's own rules; the file written whole, with a copy
  kept the first time a server writes over it. What a changeable key can make skydeck run is fixed
  by skydeck: `terminal` picks among skydeck's own ways to start a session, `wezterm.domain` is the
  one value of `--domain-name`, `window.links` picks between the two programs of 15.5. `ticketUrl`
  decides the host of the group chip's link (opened only on the user's click, as 9.6 allows) and,
  for an address that starts with a `ticketStatus` rule's `match`, the `{url}` that rule's program
  is given — the rules, the programs, stay the file's. `window.keepAlive` `"off"` means that, from
  the next start of the server, WSL is no longer kept running (6.1): unless WSL's own
  `instanceIdleTimeout` is `-1`, it stops 15 seconds after its last Windows terminal closes, and
  every session in the window with it. A
  `groupPattern` is a regular expression the server runs on every title at every list, as a hand
  edit of it already is: one that backtracks without end stalls the server until the file is
  mended and the window restarted (ruled by the lead: it stays changeable, with no time limit; the
  screen's line for it says that it runs on every title, and the guide's trouble table how to get
  back — the copy, or the key taken out of the file, then `skydeck window --restart`).
  `window.updateCheck` says how often the window checks for a newer skydeck, or that it does not
  (16.5).
  `window.copyOnSelect` decides only whether a selection the user ends with the mouse is copied
  (9.5): no value of it lets a page or a program write the clipboard without one.
  `window.newDir` only fills in the New form's directory field (12.6): skydeck reads nothing in
  that folder, and a proven connection can already start a session in any folder with `new`
  (the fork owner's exception to "plain values only", 22-12-2026, 12.13).
  `window.newMode` and `window.newModel` are flags of the program skydeck runs, so "plain values
  only" would keep them in the file; the fork owner asked for them on 22-12-2026 (12.13). They only
  preselect the New form's two choices (12.6), from fixed lists that `parseConfig` and `act new`
  check, so a page names no program, no path and no free text through them; and a proven
  connection can already start a session with any flags through the form's flags field. The risk is
  `bypassPermissions` as the default: every session started from the form then runs every tool
  without a prompt, including tools a prompt injection asks for. It stays allowed, since the owner
  asked for "allow everything", and both Settings (the hint) and the form (the choice's words and
  a warning line while it is picked) say so. A page that sets `bypassPermissions` as the default
  changes only what the form shows: no session starts from the setting, and the user still sees the
  form with it picked and the warning, and presses Start.
  `window.icon` only picks which of two committed folders the page's icon files come from (12.12).
  From follow-up F38 a proven connection can also make the server fetch skydeck's own checkout's
  remote (`act update-check`; one check at a time, a second request joins it) and make it look at
  that checkout again without the network (`act update-look`). Neither carries a field: it cannot
  name a remote, a branch, a path or a program, and nothing it sends reaches a git argument. What
  the fetch brings is what the checkout's remote serves, as for `skydeck update --check`, and it
  writes what a `git fetch` writes (16.5: the remote-tracking refs, the tags it follows,
  `FETCH_HEAD`, what the owner's git configuration asks of a fetch), never the work tree, the
  index or HEAD; the check applies nothing. Milestone 2: it can also make the server apply the
  commit the server's own look names (`act update-apply`): the `to` it sends is only compared
  with that look's commit, never passed to git, and what is applied is what the checkout's remote
  served, as for the typed `skydeck update`; one update at a time, refused while a restore runs.
  Every text of the
  dialog and the settings block is git's or skydeck's, sanitised, written as text. A program in a
  terminal cannot press the page's buttons (15.4).
- **Browser extensions.** An extension that may read `127.0.0.1` pages could read the terminals and
  the secret. The window runs in its own profile folder, so the user's extensions are not there.
  Extensions that an Edge policy forces into every profile still are: check W13 lists them
  (`edge://extensions` in the window's profile, `edge://policy`).

### 15.2 The secret and the launch tokens

- **The secret**: 32 random bytes, kept in `kv` (10.2); created on first need and kept across
  server restarts, so a window can reconnect to a restarted server, and to the server of a new
  boot, without being reopened. It never crosses a connection (page and server prove that they
  know it, 8.2.2), is never put on a command line or into an address, and is never logged. In the
  page it is a non-extractable Web Crypto key in the origin's IndexedDB (8.2.2): usable by code
  running at that origin, readable by none. `skydeck window --new-secret` replaces it (5.1).
- **A launch token** is what reaches Edge: in the `--app` address on `msedge.exe`'s command line,
  and in the window's first address until the page removes it. The server holds tokens in memory
  only; each works once, and the command that asked for one gives it up when its wait ends (5.1),
  so none is left usable after its window has connected or given up. Edge may record the first
  address in its history (and sync it, check W13): by then the token is used or given up.
- **The permission hook has no secret** (the fork, 8.2.10). It reaches the server through
  `server.sock`, in the runtime directory of mode 700, so only the user's own processes can send
  it a request or answer one (15.3).
- **The remaining exposure, accepted.** Inside WSL the command line of the interop process that
  runs `msedge.exe` is readable in `/proc` by every local account for as long as that Edge process
  lives. A process of another account that watches `/proc` reads a new token in microseconds, while
  Edge's page needs hundreds of milliseconds to present it: if such a process presents it first, it
  **gets the secret**, nearly every time it tries. It is not silent: the window's own attempt is
  then the second use of the token, and the alarm (8.2.2) makes the window, the waiting `skydeck
  window` and `doctor` say to run `skydeck window --new-secret`. So it takes an account in the
  distribution, acting at the moment a window opens, and the user is told. The other side of the
  same coin: an account that can read `/proc` can also raise the alarm at will, by presenting a
  token after the window has used it; the cost to the user is one `--new-secret`. A way to close it, not
  taken in step 2 because it adds unverified Edge behaviour (the taskbar identity, a `file:` address
  on a managed PC): give Edge a `file://wsl.localhost/…` page from the runtime directory that
  forwards to the real address, so that no command line holds a token.

### 15.3 Accepted risk: a program that holds the port

Edge reaches the server through WSL's localhost forwarding. If another program listens on
`127.0.0.1:<port>` before the server — on the Windows side, or inside WSL while no server runs —
Edge reaches that program instead.

- **A window opened** while that program holds the port runs that program's page, which receives
  the launch token: if the program can reach the real server while the token lives, it gets the
  secret. No alarm comes in this case: the window's own page is the program's, so nobody presents
  the token a second time; only the foreign or broken window shows it.
- **Its page runs at the window's origin.** It can register a service worker, which stays in the
  window's profile after that program is gone, answers later loads of the page itself, and can use
  the stored key in every later window — lasting control of the window's profile. The server
  answering the worker's script with 404 does **not** drop it, measured in Chromium (the page
  suite, 17.4; plan task 26): the worker goes on answering every load of the page after the real
  server is back, and an update check that gets the 404 fails and leaves it registered. Whether
  Edge behaves the same is W25. So the recovery is the only way out: close every window, **delete
  the window's profile folder** (5.4), and run `skydeck window --new-secret`: `--new-secret` alone
  does not remove a worker. Stage A builds no remedy of its own (no `Clear-Site-Data`, no
  unregistering by the page; ruled, plan task 26).
- **A window already open** sends nothing to a program that cannot prove itself (8.2.2). But that
  holds only while the program cannot reach the real server too: one that can — if, with the port
  taken on Windows' `127.0.0.1`, the WSL server still answers on the IPv6 loopback (check W25) —
  can pass both proofs along and then read and type everything, without ever learning the secret
  (15.1).
- **A reload** fetches the page from whoever holds the port at that moment. The page therefore
  handles F5, Shift+F5, Ctrl+F5, Ctrl+R, Ctrl+Shift+R and the BrowserRefresh key (alone, with
  Shift, with Ctrl) itself in the list zone, and in the terminal zone Ctrl+Shift+R and
  BrowserRefresh always and the others while the page, not xterm.js, has the keyboard (12.9): it first opens a new connection, waits for the server's proof, and only then
  reloads. (Shift+F5 and BrowserRefresh as Chromium reload keys are from memory, not verified.)

Accepted: it takes a program that binds this one port at the moment a window is opened or
reloaded, the window then shows that program's page rather than skydeck's, and the worst case —
lasting control of the window's profile — has a recovery. It cannot be closed without encryption
between Edge and the server, which this design does not have. Processes of the user's own account
are no concern here (15.1); this is the second small door for other accounts.

**The answer panel's hook (the fork, 8.2.10): closed on 23-12-2026.** A session started in a
window terminal outlives the server (a restart, an update, a crash: 16.5, 7.1). Before this date
its hook was of type `http` to `127.0.0.1:<port>`, with a token. While no server listened, a
program of another account could listen on that port inside WSL, read each request (the tool's
input) and the token, and answer it: allow the call, or allow always with rules of its choice. The
hook could not be taken back at a stop, because Claude Code reads the `--settings` file once, at
start (checked on Claude Code 2.1.355, 22-12-2026).

Now the hook is of type `command`, and it uses no port. Its program connects to
`<runtimeDir>/server.sock` (8.3). The server makes the runtime directory with mode 700 and refuses
one that is not a directory of the user's with mode 700, or that is a symbolic link (4.2). The
socket has mode 600 from its first moment, and the server removes a socket that a dead server left
(5.2). Before the program connects, it checks again that the directory is the user's with no group
or other bits, and that the socket is a socket of the user's (8.2.10). Another account cannot make
a file in such a directory, so it cannot be the server the program talks to. While no server runs,
the program finds no socket, or its connection is refused: it prints `{}`, and Claude Code shows
its own dialog. A server that starts with another runtime directory (4.2) does not get the
requests of sessions started before: those sessions get their own dialog until they are started
again.

What is left: a session started before this date keeps its `http` hook until it is started again.
The server answers that hook 405, and Claude Code then shows its own dialog; but while no server
runs, the old exposure stays for such a session. The server no longer reads
`<dataDir>/permission-hook-token`: a file an older server made stays there, and the user can
remove it.

### 15.4 What a program in a terminal can do to the page

A program's output is untrusted (it may print a hostile file):

- xterm.js renders it as cells, never as markup; the page never puts any server-provided string
  into `innerHTML` (only `textContent`), and the CSP forbids inline script.
- The clipboard: write only (9.5).
- Links: opened only on a Ctrl+click, only `http` and `https`, and in the default browser (or
  Edge), never in the page (9.6).
- The program's window title (OSC 0, 2) is ignored: the window shows skydeck's own titles.
- Query answers come only from the screen side (9.3), and the page's terminal answers nothing, so
  output cannot make the page type into the program.
- The fork's composer (12.6, 8.2.3) decides from the screen whether a prompt and its Enter go in,
  so output that imitates Claude Code's input box could make a send look safe. It can only ever
  write a paste and one Enter that the user asked for, into the session's own terminal; the box is
  taken only at the bottom of the screen with nothing but its footer under it (a box a dialog
  prints, in a command's preview, has the dialog's choices and footer under it and reads as the
  dialog), and the
  live status (`waiting`) is checked as well.

### 15.5 What runs

The keeper runs the launch the server gives it: `claudeCommand` and the arguments design 7.6 and
7.7 build. The server runs `rundll32.exe` (links, 9.6), `window.edge` (links with `window.links`
`"edge"`), `wsl.exe` (the keep-alive) and `python3` (keepers), each with an argument list; `skydeck
window` runs `window.edge` (the window). `rundll32.exe url.dll,FileProtocolHandler` opens what it is
given as the Windows shell would, a program or a `file:` address included: 9.6's check (`http` or
`https` only, re-serialised, one word of printable ASCII) is what stands between a page's input
(a terminal's text, a program's output, a pull request's data) and a program start on the Windows
side. `openLink` applies it itself, whatever its caller checked, and it is not widened (another
scheme) without this in mind. So no input from a page becomes a program name or a shell string by
skydeck's hand, but a link does reach the Windows shell: only an `http` or `https` address that
check let through; a page's `new` flags become `claude` arguments only after design 7.7's refusals.

From issue #199 a keeper runs one more thing: a session's shell (7.10), the account's login shell
from the account database (`Platform.loginShell`), or `/bin/sh` when none is known or it is no
executable file, with the `argv` the server builds (`-<name>`, a login shell) in the session
terminal's folder and the environment of 7.4. In a marked test sandbox (`SKYDECK_TEST_NO_WINDOWS=1`)
the account's shell is not read: `SKYDECK_TEST_LOGIN_SHELL` (an absolute path) names it, else
there is none (17.3), as `SKYDECK_TEST_PYTHON3` stands for the launcher's python3 there. The spec's `file` exists for it only (7.1): a
session terminal's keeper still runs `argv[0]`. The server chooses the program, its arguments,
its folder and its environment; what opens a shell names only the session's terminal.

From issue #235 `skydeck doctor`, and nothing else, starts the account's login shell once more,
inside the window only (16.3): `Platform.loginShell`, and only when its base name is exactly
`bash`, `zsh` or `fish` (any other shell is not started, and one line says so). The argument list
is skydeck's own: `-i -l -c` and one command text that holds two random markers and nothing from
any input (it prints the environment between the markers, 5.2). Its environment is a small base
built from the platform (`HOME`, `USER`, `LOGNAME`, `SHELL`, `TERM`, a fixed `PATH`, and `LANG`,
`LC_*` and `XDG_RUNTIME_DIR` of the command's own), never the server's copy; stdin is `/dev/null`,
stderr is dropped at the descriptor, it runs in a session of its own (no controlling terminal),
in the home, and at its limit of 10 seconds its whole process group is killed. In a marked test
sandbox the shell is `SKYDECK_TEST_LOGIN_SHELL`, as for 7.10.

From follow-up F38 the server also runs `git` on its own checkout (16.5: the check for a newer
skydeck, and the looks around it), as `git -C <checkout> …` with an argument list it builds itself,
never a shell; the remote is the one the checkout's branch follows, and nothing a page sends
becomes one of its arguments. The fetch runs in a session of its own with no terminal and no askpass
program, so neither git nor ssh nor a credential manager can ask anything. For Update now (16.5)
it starts one more process, detached: its own checkout's launcher, `<checkout>/bin/skydeck update
--from-window <commit>`, with the commit its own look named — through `/usr/bin/python3 -I -S -c
<program>` (never one on `PATH`) when the user's core limit is to be given back first —, each with
an argument list, the server's own environment, stdin `/dev/null` and the update's log as output.

## 16. Install, uninstall, doctor, configuration, updating

### 16.1 Install

Unchanged in what it writes: the same two hook entries (10.3), the same links, nothing on the
Windows side. It adds one line, in a section `Window` of its own (design 8), when `python3` 3.9 or
newer is not found: `the window (skydeck window) needs python3 3.9 or newer; the commands do not`. (3.9 is the oldest the keeper's
code allows; it is tested on 3.12, which Ubuntu 24.04 and the CI runners have.)

### 16.2 Uninstall

Before what it does in step 1:

- when a server runs, it stops it as `skydeck window --stop` does (5.1) and says `stopped skydeck's window server; <n>
  terminals in the window keep running` (for one: `1 terminal in the window keeps running`), where
  `<n>` counts the keepers whose `.pid` line is alive or cannot be judged (4.2), read before the
  stop: a server that does not answer cannot say how many it has. Keepers and their sessions are
  never stopped (2). From issue #199 `<n>` counts every keeper, a session's shell's included
  (7.10): it is a terminal in the window that keeps running too (`window --stop`, `--restart` and
  `update` say the same words with the same count).
- it names the Edge profile folder — the configured one, or the derived one (5.4) — when that
  folder exists (Edge creates it at the window's first start): `the window's Edge profile is in
  <folder>; Edge wrote it and skydeck leaves it (delete it yourself)`.

`--purge` refuses (exit 1) while any keeper is alive — by its `.pid` line and design 5.5's rule,
never by connecting to it (7.1); a line that cannot be told dead counts as alive (4.2) — naming the
open terminals. It looks for `.pid` lines in every
directory that can be the runtime directory: the one the store records and each one the rule of
4.2 can give (`$SKYDECK_HOME/run`, `$XDG_RUNTIME_DIR/skydeck-<store id>`, `<stateDir>/run-<store
id>`), because the command may run with another environment than the server did. Purging
`<stateDir>` can remove keeper sockets under it, and the screens of those sessions could not be
shown again; the user ends those sessions first. A `terms/` of one of them that cannot be listed
refuses the purge the same way: what runs there cannot be told. Every check that can refuse the
uninstall comes before anything is undone or stopped, and such a refusal leaves the settings file, the links and a
running server as they are. One look can only come after the server's stop — a keeper the server
was starting as it stopped — and it refuses only the purge: the uninstall is then done, the data
stays, and the command says exactly that (`skydeck is uninstalled, but --purge removed no
directory: …`, exit 1). Otherwise it also removes every one of those directories that exists —
the recorded one with repeated and trailing slashes dropped, so that a symbolic link is seen as
one (`<link>/` would be followed) — one that is not a plain path (a `.` or `..` in it), is a
symbolic link, is another user's, holds a subdirectory (`terms/`) of another user, holds anything
a runtime directory does not (4.2) or an entry of another kind than skydeck writes there, or
cannot be looked at, is left alone, since the store's record is only a path and nothing of the
user's is destroyed (2, principle 6). Its removal goes entry by entry, each directory once it is
empty: one that fails, or an entry that came while it was purged (it stays), leaves that directory
too. The rest of the purge goes on, and the command ends with one line naming each directory left
and why — the entry in the way when there is one (`skydeck is uninstalled, but --purge did not
remove <dir>: it holds notes.txt, which skydeck did not write`) — and exit 1, as for skydeck's own
directories (design 8; ruled by the plan owner, purge-care). The list of what a runtime directory
holds is `RUNTIME_DIR` in `src/cli/purge.ts`. What `<stateDir>` may hold is that file's
`stateDirSpec`: from follow-up F38 the update's log (4.2) is among it — `update.log`, `update.log.1`
and `.update.log.1.tmp` go as the server's logs do; any other name (`update.log.2`) is not
skydeck's and leaves the directory alone. From issue #205 the theme file (4.2), `theme`, and the
temporary of its write, `.theme.<12 hex digits>.tmp`, are among it too.

### 16.3 Doctor

New lines, with `ok`, `info` or `problem` as in design 8, under its Window heading after the
terminal's line. It still starts no program but those it
already runs (`gh`, `wezterm`, and for its first three lines git and `<claudeCommand> --version`,
design 8, follow-up F20) and `python3 --version`, with one exception from issue #235: inside the
window (`SKYDECK_WINDOW` set, 7.4), and only when a server of this checkout and build answers
`POST /env-digest` (8.3), it starts the account's login shell once, through the platform's
runner, with a limit of 10 seconds, to read the environment a new terminal would have (5.2; how
it is started: 15.5); never in a terminal of the user's own, never in a command of Claude Code
outside the window (where it compares nothing), never by the server, never by `skydeck window`,
never on a timer. It starts nothing on Windows, signals nothing but that shell's process group at
its limit, and creates nothing. While the window has never been used — no `window_secret`, or no
database to read it from — every line below that would be a `problem` is `info`, so that `doctor`
judges an installation that uses only the commands as step 1's did; once the window was used they
are problems.

| Check | `problem` when |
|---|---|
| python3 | `python3` is not found or is older than 3.9 (`info` instead when the window has never been used: no `window_secret`). A second line: `/usr/bin/python3`, through which the launcher sets the server's core limit (2), is missing or not executable. |
| server | never: `info` says whether a server runs (`GET /status` on `server.sock`), its pid, checkout, build, uptime, pages and terminals, and where its environment came from (5.2), or, while its `GET /status` says `starting`, `the window's server (pid <n>) is starting, from <checkout>, build <build>; run skydeck doctor again once it has started` (ruled by the plan owner, follow-up "server-findable"); `problem` when it runs another build of this checkout (`run skydeck window --restart`), runs from another checkout, is alive but does not answer, answers `GET /ping` but not `GET /status`, or is starting and did not finish within the 5 seconds of the ping wait — it has not written `server.json`, or wrote it late in the wait and has not answered in what was left (5.2: its `window_server` lock names it; `the window's server (pid <n>) is starting and did not finish within 5 s (it holds the window_server lock and has not answered yet); see <stateDir>/server.log; skydeck window --restart stops it`; ruled by the plan owner, follow-up "server-findable"). From issue #234 one more `info` line follows the server's while its `GET /status` names a startup file of the login shell newer than the environment (`envChanged`, 5.2): `<file> changed at <time>, after the window's server took its environment: new sessions in the window do not have the change yet; open a new terminal and run skydeck window --restart, then restart the sessions that need it`; none when it names none, while the server is starting and when no server runs (there is no copy to compare with). It follows neither `window.envHint` nor the bar's ×: it is a fact the user asked for. From issue #235 one more `info` line follows those, in a terminal of the user's own and only when the server is of this checkout and build, has started and answers `POST /env-digest` (8.3): `this terminal has <n> variables the window's server lacks or has with another value: <names>; sessions started from the window do not get them; to apply: run skydeck window --restart here or in a new terminal, then restart the sessions that need it` (`1 variable` for one; the first 12 names, then `, and <n> more`; each name sanitised), none when there is no difference (5.2, "What doctor compares"); in a command of Claude Code (`CLAUDECODE` set, no `SKYDECK_WINDOW`) instead `the environment is not compared from inside Claude Code: its commands have variables of Claude Code's own; run skydeck doctor in a terminal of your own to compare that terminal`; when the request or anything else of the comparison fails, `the environment was not compared: <why>` (the client's words, or the error's kind, never its text). Inside the window (`SKYDECK_WINDOW` set, whatever `CLAUDECODE` is) the side compared is a fresh login shell `doctor` starts once (5.2, 15.5; only once the server answered the route), and the line reads `a fresh shell has <n> variables the window's server lacks or has with another value: <names>; sessions started from the window do not get them; to apply: open a new terminal and run skydeck window --restart, then restart the sessions that need it`; when that shell gives nothing to compare, one of: `the login shell is <path>, not bash, zsh or fish: skydeck doctor does not start it, so the environment was not compared; run skydeck doctor in a terminal of your own to compare that terminal`; `the account's login shell is not known, so the environment was not compared; …` (the same end); `a fresh login shell (<path>) <what>, so the environment was not compared: a shell startup file may stop halfway; run skydeck doctor in a terminal of your own to compare that terminal`, `<what>` one of `did not finish within 10 s and was stopped`, `ended with a failure (exit <n>)`, `ended with a failure (ended by a signal)`, `could not be started (<code>)` and `printed no environment` (for that one the middle reads `a shell startup file may stop halfway or hand over to another shell`). No such line, and no shell started, with no server, a hung one, another build or checkout, one still starting, or one that does not know the route. All `info`: the exit code does not change; `doctor` inside the window can take up to 10 seconds longer, and runs the user's startup files once more. |
| port | something that is not this installation's server answers on `127.0.0.1:<window.port>`: `/proc/net/tcp` or `tcp6` lists a listener on that port and no server of this installation is alive: one that answers `GET /ping` holds it, and while one is alive but does not answer, or cannot be judged, the port is most likely its own (`info`; the server's own line is the problem). `doctor` never binds the port, not even for an instant (a server starting at that moment would exit 10), and sends nothing to a foreign program. |
| launch alarm | `window_alarm` is set: a launch token was presented twice at <time>, so another program may have skydeck's key (8.2.2); `run skydeck window --new-secret`. |
| update | never (follow-up F38): `info` gives what the window's server's last check for a newer skydeck said (16.5), from `kv window_update_check` alone — `doctor` uses no network and runs no git but its first line's: `update: <n> new commits on <upstream> (fetched <age> ago); skydeck update applies them`, `update: skydeck is up to date (<branch> at <version>, <id>, as <upstream>) (fetched <age> ago)`, `update: <the look's line>` when it could not tell, or `update: never checked (the window's server checks when it starts)`; with a failed last fetch the line goes on `; the last check failed <age> ago: <git's line>` (`(never fetched)` where no fetch ever worked); a check that failed in itself (a git call failed or timed out, the check threw) is its own line, said once: `update: <its line> (the last check failed <age> ago)`. An entry whose HEAD is not the commit of doctor's first line: `update: last looked <age> ago at <version> (<id>), which is not the commit this checkout is at now (`at <id>` when the entry knows no version); the window's server checks again when it starts`; one of another checkout: `update: the last check was of another checkout (<root>); none of this one yet`. |
| keep-alive | a server or a keeper runs and neither protection is in effect — while the server's `GET /status` says `starting` and its keep-alive is still starting by the server's own word (`keepAlive.state` is `starting`), the line is `info` (`keep-alive: not confirmed yet: the window's server is starting, and its first check starts the keep-alive or takes over one that still runs`; ruled by the plan owner, follow-up "server-findable", review 2). A keep-alive that is `off`, or has `failed` (it cannot start: no `WSL_DISTRO_NAME`, …), stays the problem while the server starts too. The line names the one in effect: `.wslconfig has instanceIdleTimeout=-1 (WSL does not stop by itself)`, or `keep-alive wsl.exe running (pid <n>, since <time>)`. `.wslconfig` is read from the Windows profile folder found as in 5.4. Whether the keep-alive runs is the server's word when it answers; otherwise `doctor` judges it as the server judges one it did not start (6.1): its `keepalive.pid` line (one that cannot be read or judged is "cannot be told", never "not running"), and one connection, sending nothing, to the socket `keepalive.interop` names (refused or gone: its `wsl.exe` is gone; never a socket inside the runtime directory). The problem line names the setting and that it takes effect at the next WSL restart; it names `wsl --shutdown` only with what it does (6.1). |
| interop | `WSL_INTEROP` is not set or `<runtimeDir>/interop` points at nothing that answers. While the server's `GET /status` says `starting` the link is pointed later in that start, so a link that is missing or points at nothing that answers is `info` then (ruled by the plan owner, follow-up "server-findable"). |
| C: drive | the C: drive is not mounted at `/mnt/c`, where all of the window expects it (Edge's working directory, the keep-alive's `wsl.exe`, the users' folders of 5.4). |
| Edge | `window.edge` does not exist or is not a file (`info` when the window has never been used). |
| profile folder | it cannot be derived (5.4) and `window.profileDir` is not set. |
| runtime directory | it is not mode 700 or not the user's, or a socket path would be 108 bytes or longer. The line names the directory the store records, or else which rule chose it (4.2), and says `info` when `XDG_RUNTIME_DIR` was passed over because the user does not linger (systemd would remove it when the last terminal closes). |
| vendored files | a file of `vendor/MANIFEST.json` is missing or its hash differs (a broken checkout). |
| keepers | never: `info` counts them from their `.pid` lines (4.2), alive by design 5.5's rule, with their keeper versions and whether each program was started; from issue #199 a session's shell's keeper is counted too, and its line says so after its version (`keeper <id>: running (pid 4242, keeper version 4, a session's shell, its program started)`, 7.10); the server's line (`<n> terminals`, from its list) does not count a shell; it never connects to a keeper (7.1). When a server runs, `GET /status` adds what it knows. A `.pid` line of a dead keeper is `info` (removed at the next server start); a `.pid` file that cannot be read is named on its own, as one whose keeper cannot be judged. |

In a test sandbox (`SKYDECK_TEST_NO_WINDOWS=1`, 17) `doctor` and `uninstall` read nothing under
`/mnt/`: the directory `SKYDECK_TEST_MNT_C` names stands for `/mnt/c`, and without it the C: drive
counts as not mounted; the `/usr/bin/python3` line honours `SKYDECK_TEST_PYTHON3` as the launcher
does.

### 16.4 Configuration

New keys, all optional:

| Key | Default | What it does |
|---|---|---|
| `terminal` | `"here"` | Gains the value `"window"` (11.4): `resume` and `new` without an option or with `--tab`, `restore` and the interactive list's `R` start their sessions in the window, through its server, which `skydeck window` must have started; `--here` still starts one in this terminal (plan C13). Any other value is refused as every key of the file is: `<file>: "terminal" must be "here", "wezterm" or "window"`. `doctor` names it: `ok terminal: window (sessions start in the skydeck window; resume, new and restore need skydeck window to run)`. |
| `window.port` | `47613` | The server's port on `127.0.0.1` (5.2). A whole number from 1 to 65535: 0 ("the system picks") is not a setting; tests give it to the server directly (17). |
| `window.edge` | `"/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"` | The Edge program (5.3; and links with `window.links` `"edge"`, 9.6). An absolute path. |
| `window.profileDir` | `null` | The Windows folder of the window's Edge profile (5.4). `null`: derived. An absolute Windows path (`<letter>:\…`). |
| `window.keepAlive` | `"wsl"` | `"wsl"` or `"off"` (6.1). |
| `window.links` | `"default"` | Ruled by the lead. Where the links the window opens go (9.6): `"default"`, the Windows default browser (`rundll32.exe url.dll,FileProtocolHandler <url>`), or `"edge"`, `window.edge` in the user's own Edge profile. Anything else is refused as every key of the file is: `<file>: "window.links" must be "default" or "edge"`. |
| `window.updateCheck` | `"hourly"` | Follow-up F38. `"15min"`, `"hourly"`, `"daily"`: the window's server looks for a newer skydeck when it starts, then 15 minutes, an hour or a day after its last check, and an hour after one that failed (15 minutes with `"15min"`) (16.5, "The window's check": a `git fetch` of skydeck's own checkout; nothing is applied without a click); `"off"`: only Check now in the settings screen looks (12.13). A file without the key checks every hour; one that says `"daily"` or `"off"` keeps it (the owner's decision of 2026-11-24). Read at each tick, so a change in the settings screen applies at once. Anything else is refused as every key of the file is: `<file>: "window.updateCheck" must be "off", "15min", "hourly" or "daily"`. |
| `window.copyOnSelect` | `true` | Issue #184 (the owner's decisions of 2026-11-23: on by default, a switch in Settings). `true`: a selection the user ends with the mouse in the shown terminal is copied to the clipboard at its release, as Ctrl+Shift+C copies it (9.5); `false`: only Ctrl+Shift+C copies. Every list carries the value the server uses, so a change in the settings screen applies at once, to the next selection of every page (12.13). `true` or `false` only; anything else is refused as every key of the file is: `<file>: "window.copyOnSelect" must be true or false`. |
| `window.webAddresses` | `"links"` | The owner's suggestion of 2026-11-25 on #216 (issue #219): a choice in Settings, links by default. How Claude Code shows a web address in the window's terminals (7.4): `"links"`, a program the window terminal starts gets `FORCE_HYPERLINK=1`, and Claude Code draws a URL in blue as an OSC 8 link and a Markdown link as its text alone; `"text"`, `FORCE_HYPERLINK` is left as the server's environment has it, and Claude Code prints them as plain text. A `FORCE_HYPERLINK` in the server's environment wins either way. Read at each program's start, so a change in the settings screen applies to the next session started; a running one keeps its environment (12.13). `"links"` or `"text"` only: `<file>: "window.webAddresses" must be "links" or "text"`. |
| `window.envHint` | `"on"` | Issue #234. `"on"`: the window shows a bar when a startup file of the user's login shell was modified after the window's server took its environment, and says how to apply the change (5.2); `"off"`: no bar, and the window makes no check for it (`doctor`'s line, 16.3, does not follow the setting). Read at each check, and a change in the settings screen checks at once: `off` takes a shown bar away, `on` looks again (12.13). `"on"` or `"off"` only: `<file>: "window.envHint" must be "on" or "off"`. |
| `window.sessionHint` | `"on"` | Issue #236. `"on"`: a program a window terminal starts and a session's shell get `SKYDECK_WINDOW=1`, so that the hook gives a session that starts there one constant line of context: its environment is a copy, and `skydeck doctor` says why a command fails only there (design.md 5.1); `"off"`: they get `SKYDECK_WINDOW=quiet`, and the hook says nothing (7.4). Read when a program or shell is started: one that runs keeps the value it got (12.13). The line reaches a session only through the `SessionStart` command `skydeck install` writes now. `"on"` or `"off"` only: `<file>: "window.sessionHint" must be "on" or "off"`. |
| `window.newDir` | `null` | The directory the window's new form always starts with (12.6), over the selected session's and the most recent one; another can still be picked or typed there. `null`: none. Every list carries the value the server uses, so a change in the settings screen applies to the next form (12.13). A folder the page may change, unlike `claudeHome` and `window.profileDir`: the form already starts a session in any directory it is given, and skydeck reads nothing in it. `null` or an absolute path (in the file `~/` is not expanded, as in the form): `<file>: "window.newDir" must be an absolute path or null`. The settings screen takes what a user knows and writes the absolute path it names (the fork owner's request of 23-12-2026: the page runs in Windows, the server in WSL). Spaces around the text are dropped, then one pair of double quotes around it (Explorer's Copy as path) and the spaces inside them. A text with a control or bidirectional character (one `sanitize` removes) is refused (`the directory <dir> holds a control character; type it without one`). `~` and `~/…` are in the server's home. `\\wsl.localhost\<distribution>\…` and `\\wsl$\<distribution>\…`, with either slash, are the path in that distribution when it is the server's own (`WSL_DISTRO_NAME`, in any case), and refused for another (`the directory <dir> is in the WSL distribution <name>; skydeck runs in <own>`) or while `WSL_DISTRO_NAME` is not set (`… is in WSL, but WSL_DISTRO_NAME is not set, so skydeck cannot tell which distribution it runs in`). A drive path `C:\…` or `C:/…` is `/mnt/c/…` (WSL's default mount folder; drive.ts `windowsLinuxPath`, which refuses an empty, `.` or `..` segment), and refused while `WSL_DISTRO_NAME` is not set (`… is a Windows path, but WSL_DISTRO_NAME is not set, so skydeck cannot tell that it runs in WSL`). The absolute path is then normalised (`posix.normalize`: repeated slashes, `.` and `..` resolved) and a trailing `/` but that of `/` is dropped. Any other text is refused: `\\<host>\…` for another host (`… is on another computer; type a folder of this one, such as ~/… or /…`); `~<user>` and `~<user>/…` (`… is in the home of another user; type its full path, such as /home/…`); a text with no `\`, no `:` and no leading `~` (`the directory <dir> is not a full path; type one like ~/<dir> or <home>/<dir>`); anything else (`… is not a full path; type one such as ~/… or /…`). The conversion is the screen's only: the file keeps one form, so a hand edit and every reader see the path itself. The screen also refuses one that is not an existing directory, in the form's words (`the directory <dir> does not exist`), while a hand edit is taken as it is; in a test sandbox the check reads through drive.ts `readablePath`, so a `/mnt/c/…` path is looked for under `SKYDECK_TEST_MNT_C` and nothing under the real `/mnt/` is read (task 24), and the message names the path written. The field then shows the path written. |
| `window.newMode` | `null` | The fork owner's request (22-12-2026). The permission mode the window's new form starts with (12.6): it passes `--permission-mode <mode>` unless the form's choice or flags say otherwise. `null`: `Claude’s default`, no flag. Every list carries the value the server uses, so a change in the settings screen applies to the next form (12.13). `"bypassPermissions"` runs every tool of every session started from the form without asking (15.1). `null`, `"manual"`, `"acceptEdits"`, `"plan"`, `"auto"`, `"dontAsk"` or `"bypassPermissions"` only: `<file>: "window.newMode" must be null, "manual", "acceptEdits", "plan", "auto", "dontAsk" or "bypassPermissions"`. `skydeck new` does not use it. |
| `window.newModel` | `null` | The fork owner's request (22-12-2026). The model the window's new form starts with (12.6), as `--model <alias>`. `null`: `Claude’s default`, no flag. Read as `window.newMode` is. `null`, `"fable"`, `"opus"`, `"sonnet"`, `"haiku"` or `"opusplan"` only: `<file>: "window.newModel" must be null, "fable", "opus", "sonnet", "haiku" or "opusplan"`. `skydeck new` does not use it. |
| `window.icon` | `"blue"` | The fork's Ember icon (22-12-2026). Which picture the page's icon files are drawn from (12.12): `"blue"`, `web/icons/`, or `"ember"`, the orange one, `web/icons/ember/`. The server names that folder in `/`, `/manifest.webmanifest` and `/favicon.ico` at each request, and every list carries the running icon's favicon path, so a change in the settings screen applies at once (12.13); the taskbar button may keep the old icon until the window is opened anew (W3). `"blue"` or `"ember"` only: `<file>: "window.icon" must be "blue" or "ember"`. |
| `ticketUrl` | `null` | The details ruled by the lead. The address of a ticket, with `{key}` where its key goes (`"https://example.atlassian.net/browse/{key}"`): the group chip of the window's header opens it, and `skydeck show` prints it (12.5). `null`: no link. Accepted only with `{key}` exactly once, at most 2,048 characters, no white space, control character, `"` or backslash, and only when the URL parser, given two different keys in place of `{key}`, reads both as `http` or `https` without a user name or password (`skydeck show` would print it, and Edge's command line would carry it) and with the same host (a host the key went into would differ), and with no `%`, or `%` with one hex digit, right before `{key}` (a key would finish that escape): where the key stands among the address's parts is the parser's to decide, not the text's (`https:///{key}/x` and `https:{key}` are read with the key as the host, `https://{key}.example.net/` with it in the host, `https:///{key}@h/x` with it as the user name: all refused). Anything else is refused as every key of the file is: `<file>: "ticketUrl" must be null or an http or https address with {key} once, after its host`. |
| `ticketStatus` | `[]` | Follow-up F19; the details ruled by the lead. The programs that read a ticket's status (12.5): a list of at most 8 rules, each exactly `{ "match": "<the start of an address>", "command": ["<program>", "<argument>", …] }`; the first rule whose `match` is the start of a ticket's address takes it, before GitHub's own reading of an issue's address. `match`: an `http` or `https` address, printable ASCII with no white space, at most 2,048 characters, with no user name or password, that starts with `<scheme>://<host>/` exactly as the URL parser writes them — scheme and host in lower case, a default port left out —, so that `https://tickets.example.com/` never takes `https://tickets.example.com.other.net/…` and a rule whose scheme or host could never match a stored address is refused instead of silently doing nothing (the rest of its path is not checked). `command`: 1 to 16 non-empty strings without control characters; `command[0]` is the program (a name on `PATH` or a path; a relative path is relative to the home directory), and in the other words every `{url}` becomes the address and every `{key}` the ticket's key (12.5; a rule whose command uses `{key}` is not run for an address that gives none); the program is run without a shell. No credential or token belongs in a rule: a program reads its secret from a file its owner keeps. Anything else is refused as every key of the file is, after `<file>: `: `"ticketStatus" must be a list of at most 8 rules`; `"ticketStatus[N]" must be an object with "match" and "command"`; `unknown key "ticketStatus[N].<key>"`; `"ticketStatus[N].match" must be the start of an http or https address, its scheme and host in lower case and followed by "/", at most 2,048 characters`; `"ticketStatus[N].command" must be a list of 1 to 16 non-empty strings without control characters`. Read at the server's start: after a change, `skydeck window --restart`. |
| `ticketRefreshMinutes` | `10` | Follow-up F19. How long a ticket's status is left before the server reads it again (12.5, 10.1): a whole number of minutes from 1 to 1440, counted from the last attempt; a status whose category is `done` or `closed` is read again after 12 hours instead. Anything else is refused as every key of the file is: `<file>: "ticketRefreshMinutes" must be a whole number from 1 to 1440`. Read at the server's start; from follow-up F36 a change in the window's settings screen applies at once (12.13). |

Unknown keys inside `window` are an error, as everywhere in `config.json`. From follow-up F36 the
window's settings screen (12.13) shows every key and changes the plain ones; which, and when each
change applies, is its table.

### 16.5 Updating skydeck while terminals are open

`git pull` changes the checkout — or `skydeck update`, which does it in an order that keeps the
window (below; follow-up F8, its decisions ruled by the plan
owner). Then:

- **Commands** run the new code at once, and the store migrates at the next command (design 9.2).
- **The server** keeps running the old code — and only its own: at start it reads into memory
  every file it will serve and the keeper's code, writes the keeper's code to
  `<runtimeDir>/keeper-<build>.py` for the keepers it starts, and never reads `web/`, `vendor/` or
  `bin/skydeck-keeper` from the checkout again. So an old server never serves new files under its
  old, immutable asset path, and never starts a new keeper it does not speak. Its **build** is a
  hash (sha256, first 16 hex characters) over the paths and contents of every file under `bin/`,
  `src/`, `web/` and `vendor/`, computed from what it read; names that start with `.` and
  `__pycache__` directories are left out at any depth, so that `python3 -m py_compile` writing
  `bin/__pycache__/` (or an editor's swap file) neither changes the build nor restarts the server
  for nothing, and they are not served either. `skydeck window` computes the same for
  the checkout and restarts a server of the same checkout whose build differs (5.1). A server whose
  store is migrated under it makes no further write and stops (10.1). Sessions keep running across
  the restart, every screen is rebuilt (7.3), and pages reload themselves for the new assets
  (8.2.2).
- **Keepers** keep running the code they started with (7.7). The server speaks their protocol.
  From issue #199 that holds for a session's shell's keeper too: an update keeps every shell and
  what runs in it, and the new server finds each again under its session's terminal (7.10). A
  switch back to a build before shells does not see them, and keeps its session terminals working
  (7.7, with its limits).
- **Vendored xterm.js** changes for page and screen side together, at the server restart: the new
  screen side rebuilds each terminal from a snapshot written as escape sequences, which any version
  reads.

**`skydeck update [--check]`** (src/cli/commands/update.ts) updates the checkout it runs from
(`platform.appRoot`). It is a command the user types, or that the window's server starts after the
user's second click (`--from-window`, "Update now" below); nothing applies an update by itself —
the window's server looks for one ("The window's check" below, follow-up F38) —, and there is no
prompt, no `doctor` run at its end and no command to go back (the store keeps a copy of the
database before it migrates it, design 9.2; install.md, "Going back", gives the steps by hand).

1. **It looks, and refuses** (exit 1, one line, nothing changed) in this order: `CLAUDECODE` set
   without `--check` (the server it restarts would give every session in the window that
   session's environment, 5.1); `git` not on `PATH`; the root not the top of a work tree of its own
   (`rev-parse --show-toplevel` fails or names another real path); a detached HEAD; a branch that
   follows no branch of a remote (no upstream, or a local one); a tracked file changed, staged or
   unmerged (`status --porcelain --untracked-files=no`; untracked files do not count); the fetch
   failing; HEAD not an ancestor of the fetched upstream (ahead or diverged). git always runs as
   `git -C <root> …`, an argument list through the runner — never a shell, never a change of
   directory —, in the command's environment without the variables that would point it at another
   repository (git's own `rev-parse --local-env-vars` list and `GIT_NAMESPACE`), each call with
   10 seconds (the fast-forward 60) and formats that depend neither on the locale nor on the user's
   git settings (`status --porcelain -z`, `for-each-ref` and `log` with NUL-separated fields,
   `rev-list --count`, `ls-tree -z`; `--no-optional-locks` on the status, a look). The fetch is the
   exception: `fetch --quiet -- <remote>` in the user's own terminal with no timeout, as `git pull`
   would be (a passphrase prompt works; Ctrl+C ends it, nothing changed). `--check` fetches too:
   that changes the checkout's remote-tracking refs and nothing else.
2. **It reports** on standard output: `skydeck is up to date (<branch> at <version>, <id>, as
   <upstream>)` (exit 0, and nothing else happens: no server is looked at), or `<n> new commits on
   <upstream> (<old version> → <new version>, <old>..<new>):` and one line per commit, newest
   first, at most 20 (`… and <m> more`). Ids are the first 7 hexadecimal digits of the commit's
   id, for reading only; the fast-forward uses the whole id. A version is the commit's own (design
   8, the version line: the nearest version tag on its first-parent history, `0.9.16`, or
   `0.9.16+2` past it), read from the tags and the history git has after the fetch — the fetched
   commit's before anything is applied, so a new minor the update brings shows (`0.9.16 →
   0.10.0`); the tags come with the fetch (git brings the tags that point at the commits it has) —,
   offline (nothing more is fetched), the two side by side, each call within the 10 seconds; a
   commit without a version is named by its short id there, and with neither known the
   parenthesis holds the ids alone, as the up-to-date line does (the up-to-date line drops the
   version). Reading them never costs the look: whatever stops it leaves every other line as it is. When `src/store/migrations.ts` differs between HEAD and the new commit (or is gone),
   one more line says that the update may upgrade the database, that a copy of it as it was is kept
   first (design 9.2), and that install.md ("Going back") says how to return to HEAD's commit,
   which it names (`SCHEMA_VERSION` is computed, so
   the file's change is the fact that can be known without running the new code; no file of the
   new commit is run or imported to learn more). Between the commits and that line, when the update
   brings notes of what is new ("What an update brings" below), `what is new:` and their titles,
   one per line, indented two spaces, newest first (past 20, `… and <m> more`); nothing else of the
   output changes. `--check` ends with `run skydeck update to apply it`.
3. **It applies**, in exactly this order. First two looks that change nothing: the index lock
   (`rev-parse --git-path index.lock`, against the root) must not exist — else `this checkout's
   git index is locked (<path>): …; nothing was changed`, before the server is looked at, so that
   an update that must fail at the merge does not stop the server first —, and the untracked files
   are listed (`ls-files -z --others --exclude-standard`) (ruled by the plan owner, review 2).
   (a) The window's server of this checkout (`findServer`, 5.1) — `ours` or another build of it —
   has its `pages` read from `GET /status`, then is stopped as `--stop` stops it (5.5), with
   `--stop`'s line on standard error; one of another checkout is left as it is (one line says so);
   one that does not answer refuses the update (the window's line and `nothing was changed`); a
   database written by a newer skydeck is no refusal (its message asks for this command): the
   server is not looked at, and (a) and (c) are left out (ruled by the plan owner). (b) `merge
   --ff-only --no-squash <the commit the report named>`, by its id — no second fetch, no `pull`;
   `--no-squash` because a `branch.<name>.mergeOptions` of `--squash` would make it exit 0 with HEAD
   unmoved — in a session of its own (`RunOptions.newSession`), so that the terminal's Ctrl+C and
   hang-up do not reach it; after an exit 0 HEAD must be the new commit. (c) Only when (a) stopped
   a server that had a page: the new checkout's own `bin/skydeck window`, run as a new process with
   the command's own environment, working directory and terminal. It upgrades the database (16.5
   above), starts the server of the new code, and waits for the open window: the stopped server
   kept its pages mark (5.1, plan C20), so the new one expects the window back, and the page, which
   tries again for ever (6.3), reloads itself for the new build (8.2.2) and counts as the open
   window; no second window is opened. When the stopped server had no page nothing is started
   (`skydeck window starts it again`); windows are left as they were, and one that does not come
   back within the 7 seconds is replaced as `skydeck window` replaces it. (d) `updated to
   <version>` (the new commit's, as the report named it; its short id when not known), exit 0;
   exit 1 when the child ended otherwise.

   A fast-forward that git refused (it ended with a code), or that could not be started, is looked
   at: HEAD, the tracked files' status and the untracked files against the list read before. As it
   was, (c) brings the window back and the command ends with `the update could not be applied:
   <git's line>; the checkout is as it was`. Not as it was — or not to be told, or a merge that did
   not end by itself (the 60 seconds: `git merge timed out`; a signal), which is never taken for
   "as it was" whatever HEAD and the status say (a cut-off fast-forward leaves HEAD old, the tracked
   status clean, new files untracked and the index lock), or an exit 0 with HEAD elsewhere —
   nothing is started on the files on disk, and the line names where the recovery is described
   (`set it right as docs/install.md says ("Updating"), then run skydeck window`; ruled by the plan
   owner, review 2).

   **Signals** (ruled by the plan owner, review 2 and its re-check): from the moment stopServer is
   called — or, when no server is stopped, from the merge's start — until the last line, SIGINT
   and SIGTERM do not end the command (`Io.holdSignals`), so that it never ends silently with the
   server stopped or the checkout being written. One that came before the merge was started ends
   the update there, once the stop is done: no merge, (c) as for a refused merge, `interrupted
   before the update was applied; the checkout was not changed`, exit 1. One that comes from the
   merge's start on abandons nothing: the merge ends, (c) runs, the result line is printed. The
   merge and every git call after it (the looks at HEAD, the status and the untracked files) run
   in a session of their own, so that the terminal's Ctrl+C cannot cut a look and fake "not as it
   was". After the two lines that follow a bring-back (`interrupted …` and `… the checkout is as it
   was`) a child that did not end with 0 is said as after an update: `…, but skydeck window ended
   with exit <n>; run skydeck window` (or `could not be started or was ended by a signal`). SIGHUP
   is not held: with the terminal gone nobody would read the lines; the merge, in its own session,
   ends by itself. Before the hold starts Ctrl+C ends the command as before (the fetch above all),
   and nothing has changed. install.md's recovery for "may not be as it was" reads the reason
   first, and its default is no reset: only for the command's own three reasons (`git merge timed
   out`, `git merge was ended by a signal`, `git merge ended, but HEAD is not at <id>`) or a line of
   git's saying that it could not write, create or remove a file, the four steps with `git reset
   --hard <upstream>`; any other line of git's is a refusal that wrote nothing (`git status`, move
   away what git names, `skydeck window`, `skydeck update` again; ruled by the plan owner).

   The fetch can wait at a prompt while the checkout is used, so the branch, HEAD and the status
   are read again after it: a changed status is refusal 6's line, a branch switched or HEAD moved
   `this checkout changed while git fetch ran (<branch> at <id>); run skydeck update again`.
   Subjects are shown up to 200 characters (a longer one ends with `…`).

So the old server is stopped **before** any code of the new commit opens the database: the case
`skydeck window` alone cannot make certain (it opens, and so upgrades, the database before it asks
the old server for its pages, and the old server stops by itself at its next write, 10.1) does not
arise, and the window may stay open across an update that upgrades the database.

**The process that runs `update` is the old code.** After (b) the files on disk are the new code,
so from then on it loads nothing: every module it needs for (c), (d) and its way out is imported
statically at its start, no `import()` and no read of `src/`, `web/` or `bin/` follows the merge,
and everything the new code must do is done by the child. The launcher `bin/skydeck` is a shell
script that `sh` is still reading while git replaces it; that is safe because git never rewrites a
file in place — it removes the old file and creates a new one (a new inode), so `sh` reads on in the
old file it holds open —, and after node has ended the launcher only runs a handoff when there is
one (`update` writes none) and exits with node's status.

**The window's check** (follow-up F38, issue #163; the owner's decision of 2026-11-21, design 2
principle 8). The window's server says when a newer skydeck is there: the title bar's `Update
available` (12.1), its dialog, the settings screen's group Updates and `Check now` (12.13), and
`doctor`'s `update:` line (16.3). The check applies nothing; Update now (below) does, after the
user's second click.

- **One look, three callers.** The looks of steps 1 and 2 above live in `src/update/look.ts`
  (`lookForUpdate`), used by the command, by the server and, through what the server stored, by
  `doctor`; git is run as above (`src/update/git.ts`). The command's order is unchanged (a changed
  file refuses before the fetch; a failed fetch, an ahead or a diverged checkout refuse after it).
  The window's order is tolerant: no git, not a work tree, a detached HEAD and no branch of a remote
  are still "cannot tell" (their lines); a fetch that fails does not end the look, which goes on
  with what the remote-tracking ref already says; the branch and HEAD are read again after the
  fetch (`this checkout changed while git fetch ran …`); and the two refusals that only stop an
  apply — a changed tracked file, commits the upstream does not have — are kept as why it cannot
  be applied as it is (`blocked`; the changes line first), the commits, the notes and the database
  line read all the same.
- **What an update brings** (the owner's decision of 2026-11-24). The repository keeps one small
  note per change a user can see, `docs/news/<yyyy-mm-dd>-<name>.md` (its README says the format;
  AGENTS.md part 2 says when one is written; the suite's `test/news.test.ts` holds every note of the
  checkout to it): a title line `# <title>`, a blank line, a few plain sentences in paragraphs; a
  run between two backticks is code, nothing else of Markdown means anything
  (`src/update/news.ts`). The notes an update brings are the note files the upstream's commit has
  and HEAD's does not, by path — one both have, one changed or removed between them, a file of
  another name or in another folder are none —, newest first by file name. They are read from git's
  objects of the two commits, never from the work tree, through `src/update/git.ts`, each call
  with `GIT_NO_LAZY_FETCH=1` (a git that knows the variable fetches no missing object): `config -z --get-regexp`
  of the partial-clone settings (a partial clone — `extensions.partialclone`, a `promisor` remote —
  gets no notes, so that a git that does not know it fetches nothing either); `cat-file --batch-check` of
  `<commit>:docs/news` for both (no such tree in the new commit: no notes; a tree larger than 256 KiB
  in either: no notes); `ls-tree -l -z --full-tree <commit> -- docs/news/` of each (regular files
  only, at most 1 MiB of listing kept, past it no notes); then `cat-file blob` for each new one, at
  most 40 files read, none larger than 8 KiB and no more than 8 KiB kept of any; `log
  --diff-filter=A --no-renames -z --format=%H <old>..<new> -- <their paths>` names the commits that
  add them. Reading the notes never costs the update itself: a call of it that fails or times out,
  or a limit passed, gives no notes and every commit one of the other changes, and the look goes on
  as it did before the notes. A note comes from a fetched commit that is not applied: it is foreign text, treated as
  the subjects are — sanitised, its title clipped to 120 characters and its text (all its
  paragraphs) to 600, each with `…`; a file that is not a well-formed note (no title line, an empty
  title or text, binary: a NUL or a byte that is not UTF-8) is not shown and breaks nothing. At
  most 20 are shown (`… and <n> more`, the files not read counted among them). The other changes
  are the update's commits that add none of its notes (a note shown or counted in `… and <n> more`;
  a commit whose note file was read and refused — malformed, empty, binary, over 8 KiB — is one of
  them), by their subjects as `--check` lists them
  (newest first, at most 20, then their count), without the ids. A checkout only ahead of its upstream is up to date for the notice (`nothing new on
  <upstream>: this checkout has <n> commits that it does not have`).
- **The fetch that never asks.** `git -C <root> -c core.askPass= fetch --quiet -- <remote>` through
  the runner, with git's environment of step 1 and `GIT_TERMINAL_PROMPT=0`, an empty `GIT_ASKPASS`
  (with `-c core.askPass=`: whichever git reads first, and an empty one ends git's search),
  `SSH_ASKPASS_REQUIRE=never` and `SSH_ASKPASS=/bin/false` (an ssh older than 8.4 does not know
  `SSH_ASKPASS_REQUIRE` and, with no terminal and a `DISPLAY` — WSLg sets one —, runs its askpass:
  then a program that asks nothing; `DISPLAY` itself is left alone, a credential helper may need
  it), and `GCM_INTERACTIVE=never`, also named in `WSLENV` (on WSL the
  usual credential helper is the Windows `git-credential-manager.exe`, which gets only the
  variables `WSLENV` names); in a session of its own (no controlling terminal: neither git nor ssh
  can open `/dev/tty`, also under `skydeck serve --foreground`), stdin `/dev/null`, 60 seconds, its
  output capped at 16 KiB. The owner's `GIT_SSH_COMMAND` and `core.sshCommand` are not rewritten:
  with no terminal and no askpass ssh cannot ask. It writes what `skydeck update --check` writes:
  the fetched objects, the remote-tracking refs, the tags it follows and `FETCH_HEAD`, and what
  the owner's git configuration asks of a fetch (`fetch.prune`, a `gc --auto` or maintenance it
  starts); never the work tree, the index or HEAD (git refuses to fetch into the checked-out
  branch). Its failure line is `git fetch
  from <remote> failed: <git's first line>` (or `no answer within 60 s`), clipped to 300
  characters.
- **When** (10.1): with `window.updateCheck` `"15min"`, `"hourly"` (the default, 16.4) or
  `"daily"`, at every server start — in the background, never delaying it — and then 15 minutes,
  an hour or 24 hours after the last check this server made, a Check now included
  (`CHECK_EVERY_NS`); after a check that failed (its fetch, a git call of its look that failed or
  timed out — not a state of the checkout such as a detached HEAD —, or the check itself, which
  threw) the wait is `RETRY_AFTER_FAILURE_NS`, one hour, or 15 minutes with `"15min"`. The setting
  is read at each tick: a change applies at once. Check now (`act update-check`) checks whatever
  the setting says; with `"off"` a server that finds
  a stored outcome looks once without the network. At its first tick, whatever the setting says,
  the server reads its checkout's version (`version`, for the settings screen, and from then on
  each look that gets as far as HEAD gives it anew: design 8's
  rule on HEAD, from the tags and the history git has, without the network, each call within 10
  seconds; none when HEAD has none or git cannot say, and then the settings screen shows no
  version line; in a marked test sandbox without the seam no git runs and there is none). One check runs at a time; a request while one
  runs joins it. The dialog's look (`act update-look`) runs without the network, so that what it
  says is true now (a change made, a branch switched, a `git pull` since the check).
- **What a failed check leaves.** A notice always comes from a look that ran to its end. A failed
  fetch hides nothing: the look goes on with the remote-tracking ref it has, so an update an
  earlier fetch brought stays shown. A git call that failed or timed out, or a check that threw (a
  git that could not be started), shows no notice: the outcome is a `cannot` with its line (git's,
  or `skydeck could not check for an update (<kind>)`), which replaces what was known — nothing of
  an earlier check's or an earlier server's outcome is taken up again (the stored entry gives only
  the time of the last fetch that worked) — and the dialog then says why. Either way the failure —
  its line and its time — is kept for the settings screen and `doctor` until a check that ends
  without one, and the next check comes after the wait after a failure (an hour, 15 minutes with
  `"15min"`); a failed fetch is kept also when the look after it ends `this checkout changed
  while git fetch ran`. A failure makes no notice of its own, and a look that cannot tell shows
  none. The dialog's look follows the same rule: one whose git
  call fails is a `cannot` with git's line and replaces what was known. The
  settings screen gives the time the last check ended, whatever it found (`checkedAtNs`), and the
  time of the last fetch that worked for what is known (`fetchedAtNs`).
- **What is stored.** `kv window_update_check` (10.2), naming the checkout it is of; a server sends
  no stored outcome before its own first check or look has ended, so the window that comes back
  after an update never shows the notice of the update it just applied.
- **What a check can leave or meet.** The server's stop (5.5) and the 60 seconds end a check with
  SIGTERM, on which git removes its lock files, and with SIGKILL only 2 seconds later
  (`RunOptions.killGraceMs`), sent to git alone; the runner answers at git's exit, not when its
  pipes close (an ssh or a credential helper git started may hold them). Every git call of a check
  and of a look gets the stop's signal (`gitOn`'s `signal`): the one that runs is ended the same
  way, and no further one starts — the rest of the look is not run. So the stop waits at most
  those 2 seconds. A git that is killed anyway, or dies with the machine, can leave a ref's
  `.lock`, and every later fetch — the window's and the user's own — then fails with `cannot lock
  ref …` until the file git names is removed (install.md, "If something goes wrong"). The user's
  own `git fetch` or `git pull` at the very moment of a check can meet the check's lock and fail
  once. A check runs while a restore runs (it touches no session). While another git works in the
  checkout the look says what it sees (its changes are `blocked`).
- **In the tests** (17): in a marked sandbox the checker looks only at the checkout
  `SKYDECK_TEST_UPDATE_CHECKOUT` names, and without it runs no git at all.

**Update now** (follow-up F38, milestone 2). The dialog of `Update available` offers `Update now`
for an update that can be applied as the checkout is (`available`, not `blocked`); its click sends
`act update-apply` with the commit the dialog drew (8.2.3). The order and the guarantees are the
command's, because the command is what runs:

- **Who applies.** The server that gets the click is the process the update stops, so it starts
  one detached process that outlives it (`Processes.startDetached`: a session of its own) and *is*
  the command: `<checkout>/bin/skydeck update --from-window <commit>`, `<checkout>` the server's
  app root (in a marked test sandbox the checkout `SKYDECK_TEST_UPDATE_CHECKOUT` names, never this
  repository; without it nothing is started). That process runs step 3 above — the one copy of its
  order, with the signal hold, the looks at a failed merge and the bring-back unchanged; it is the
  old code, loaded before the merge, and after the merge it loads nothing.
- **What the server refuses**, nothing started: while it stops; while an update runs (`an update
  is already running`: a second page cannot start a second one); while a check runs (`a check for
  updates is running; try again once it has ended`); while a restore runs (`a restore is running;
  update once it has finished`); and unless a look made now, without the network and run to its
  end, says `available`, not blocked, with that commit — else the new state goes to every page and
  the answer is the reason (the `blocked` line and `; open the dialog again once that is set
  right`, or `the window's last check does not name that commit; open the dialog again`). The
  commit the page sends is only compared; the server never passes it to git. The apply compares
  `to` only: when HEAD was moved back to an older ancestor between the dialog and the click (a
  `git reset` or a checkout by hand), the fast-forward to `to` also brings back commits that were
  installed before and that the dialog did not list. While an update runs or is being started,
  Check now (`act update-check`) and the check by the clock start nothing and answer the state as it is.
- **The start.** `kv window_update_run` says `applying` (10.2) and every page is told before
  anything is started; one line goes to `<stateDir>/update.log` (`update to <id> started from the
  window`; rotated at 1 MiB as the server's logs are, 4.2); then the process, with the **server's
  own environment** as its programs get it (5.2: through launcher → `update` → `skydeck window` →
  `serve` the new server's `serverEnvironment` gives the same variables again, so the sessions'
  environment stays what it was) **plus `SKYDECK_ENV_AT`** (the time that environment was
  taken, `envOrigin.atNs`), the **working directory** the server's environment came from
  (`envOrigin.dir`, 5.2; `/` when it is no directory any more), stdin `/dev/null` and **both
  outputs appended to `update.log`** (mode 600), which replaces "the command's own terminal": the
  child `skydeck window` inherits them and asks nothing. The server's soft core limit is 1 byte,
  and the launcher would record that 1 as the user's: so when the launcher recorded the user's
  limit (`SKYDECK_CORE_SOFT`, 5.2) the command is started through the launcher's python3
  (`/usr/bin/python3`, never one on `PATH`; `SKYDECK_TEST_PYTHON3` in a marked sandbox) with `-I
  -S -c`: it sets the soft limit back within the hard one (clamped to it), gives back the
  caller's `LC_CTYPE` and the default SIGPIPE and SIGXFSZ, and execs the launcher; a limit it
  cannot set ends it with exit 1 and one line, no update run. A start that fails removes the
  entry, takes `applying` back and answers `the update could not be started (<kind>); run skydeck
  update in a terminal of your own`.
  The new server records the carried `SKYDECK_ENV_AT` as its own `envOrigin.atNs` (5.2): after
  "Update now" `server.json`, `GET /status` and `doctor` still name the time the copy was taken,
  and that server sets the same time on its own updater in turn. No program or shell of a session
  gets the variable (7.4 removes it); the server's own helpers (the keeper process, python3, `gh`,
  the ticket-status programs, the window's `git fetch`) and the updater's own programs see it, as
  they see `SKYDECK_ENV_ORIGIN`. The first update INTO a build that sets it cannot carry: the old
  server sets nothing, and the new one records its own start, as before. So the bar of a changed
  startup file (5.2) survives "Update now" as it is: the same copy time, and its × kept in `kv`.
- **`--from-window <commit>`** (a flag the usage text does not name; with `--check` a usage
  error; refused under `CLAUDECODE` as the command is) changes these things and nothing else. The
  look makes **no fetch** (nothing can wait at a prompt, the network is not used) and the
  upstream must be at `<commit>`, else `<upstream> is at <id>, not at <id>, the commit the window
  listed; check again in the window; nothing was changed`. The **outcome of the merge** is written
  to `kv window_update_run` through the store (the old server is stopped or was never touched, and
  no code of the new commit has opened the database yet), **before** the bring-back: `applied`
  with the commit, or `failed` with the command's line **without** the bring-back's tail
  (`interrupted before the update was applied; the checkout was not changed`, `the update could
  not be applied: <why>; the checkout is as it was`, or the whole "may not be as it was" line); a
  refusal before the merge (the look, the index lock, a server that does not answer, a failed
  stop) is recorded as `failed` with its line, and a checkout already at `<commit>` as `failed`
  with `nothing was applied: this checkout is already at <id>; run skydeck window in a terminal
  of your own to restart the window for it`. **Nothing is recorded after the bring-back**: what
  `skydeck window` did is in the log alone. A write that fails is one line on stderr (the log),
  and the entry then still says `applying`. The entry names its checkout (`checkoutRoot`: the
  real path, so a path through a link and the one Node resolved cannot differ). A page asked
  for the update, so step (a) must stop this checkout's server: when it stopped none (none runs,
  the one that runs is another checkout's, or the database was written by a newer skydeck) nothing
  is merged, and the line — `<why>, so the update started from the window was not applied;
  nothing was changed` — is recorded as `failed`; and step (c) brings the window back whenever
  (a) stopped a server, whatever its page count said (a `GET /status` that did not answer counts
  0). Its lines go to its standard output and error, which are the log.
- **The outcomes.** A server that starts reads the entry of its checkout, keeps it as the result
  and removes it: `applied` → `updated to <version>`, the version of the commit as the stored
  record of the look Update now made names it (`to` of its `available` outcome; the record of
  version 2 an older server stored, the first update into the versions, reads as none: then the
  commit's short id, as before; the run entry keeps its shape, version 1, because the updater that
  writes it is the code before the update); `failed` → its line; still `applying` (the
  updater never said, or could not write) → `an update started from the window at <time> did not
  record how it ended; its log says: <log>` — true also after an update that worked and could not
  record it. If the updater ends while the server still runs (a refusal before the stop), the
  server reads the entry the same way (still `applying`, another checkout's or none: `the update
  ended without saying how (exit <n>); see <log>`, and an entry of another checkout is left as it
  is), takes `applying` back, looks again and tells every page; once its stop has begun it does
  nothing. The result goes with every `update` message until a page dismisses it (`act
  update-seen`). A result is shown at a start only once its entry is removed: one whose removal
  fails (the store busy) stays for the next start, which shows it then. When the removal fails
  after an updater that ended while the server ran, the result is shown at once and can be shown
  once more at the next start. So: it worked — the new server is another build, the page reloads itself (8.2.2)
  and its bar says `updated to <version>`; git refused the merge, the checkout as it was — the window
  comes back on the old code (the same build: no reload, 6.3's "restarted") and the bar gives the
  line; refused before the stop — the server never stopped, the lock goes and the bar gives the
  line; no server comes back (the checkout may not be as it was, `skydeck window` failed) — the
  page cannot be told, so it knows beforehand: 6.3's bar names the log first and `skydeck window`
  second, and the next server that is started shows the recorded line.
- **Several pages.** `applying` reaches every page before the server stops; each closes any other
  dialog it shows (the settings screen, "Mark done", the switcher, the editor — a text half typed
  there is dropped —, and from follow-up F41 the tour, not marked seen, 12.14) and shows the dialog's running form (`skydeck is being updated to <version>. The
  window comes back by itself.`, the version `applying.name` gives, the commit's short id when none
  is known, no button, the page inert, every window chord answered `skydeck
  is being updated`), so that no key and no click reaches anything under it. The form and
  the lock hold only while the page is connected and told `applying`: they are lifted when the
  connection is lost (6.3), when it ends fatal (8.2.2: a new build whose page cannot reload because
  its key is not stored, a key that is not valid, another protocol — such a page never gets
  another `update`), and at every welcome (the server's `update` after `start` says what holds
  now).
- **The window that comes back late** (a named limit; `skydeck window`, src/cli/window-open.ts,
  is not changed for it). `skydeck window`, run by the updater, waits for the page; one that comes
  back within its waits is "a window is already open", and nothing on Windows is started. Later
  than that it starts Edge with its own `WSL_INTEROP`, which here is the stopped server's and may
  name the socket of a terminal long closed. While that socket answers, a second window opens, as
  5.1 names for the typed command; when it is dead, Edge cannot be started, so **no second window
  opens**, `skydeck window` ends with 1, and the log's last line reads `updated to <id>, but
  skydeck window ended with exit 1; run skydeck window` **although the server runs**. The page
  that comes back later still reconnects, reloads and shows the right result (the entry was
  written before the bring-back). Running `skydeck window` as the log says is harmless: it finds
  the server and, with the page connected, says that a window is already open.
- **A restart typed meanwhile.** A `skydeck window --restart` typed while the updater starts
  leaves the checkout untouched (the updater finds no server of this checkout to stop and refuses
  before the merge), but the restarted server reads the entry still `applying` and says that the
  update "did not record how it ended"; the updater's `failed` entry shows only at the next start.
- **One database, several checkouts.** The entry names its checkout, but there is one: an update
  from a second checkout's window writes over the first one's entry (an unread result of the
  first is then lost; its log stays).

### 16.6 Vendored files

`vendor/xterm/` holds, at exact versions, each with its `LICENSE`: `@xterm/xterm` 6.0.0 (with its
CSS), `@xterm/headless` 6.0.0, `@xterm/addon-serialize` 0.14.0, `@xterm/addon-fit` 0.11.0,
`@xterm/addon-search` 0.16.0 (published together with xterm.js 6.0.0 on 2025-12-22, and its
latest release on 2026-11-13; npm registry), `@xterm/addon-unicode-graphemes`
0.4.0, and their type declarations for `tsc`. Only what is used is vendored, at
`vendor/xterm/<package directory>/<path in the package>` (`vendor/xterm/xterm/lib/xterm.mjs`,
`vendor/xterm/headless/lib-headless/xterm-headless.mjs`): each package's ES module bundle
(`.mjs`), its `typings/*.d.ts` and its `LICENSE`, and `@xterm/xterm`'s `css/xterm.css` — no UMD
`.js`, no source maps, no sources. `@xterm/headless` 6.0.0 and `@xterm/addon-serialize` 0.14.0
ship no `LICENSE` file: for them `npm run vendor` writes `@xterm/xterm`'s, and only after checking
that the package's `package.json` declares `MIT` and the repository of `@xterm/xterm`
(`github.com/xtermjs/xterm.js`; a `#branch` or a path inside the repository is ignored), and fails
otherwise. Beside each bundle it writes a declaration file `<name>.d.mts` that re-exports the
package's typings by the package's name, so that `tsc` for `web/` never reads a bundle; the
typings themselves are vendored beside the bundles, within a type checker's reach.
`@xterm/addon-unicode-graphemes` bundles adapted copies of tiny-inflate and unicode-trie (both MIT)
without their notices, so the script also writes `vendor/xterm/THIRD-PARTY-NOTICES`, which names
that bundle and holds both licences as their packages publish them on npm. Two vendored files are
changed. First, `@xterm/addon-serialize` 0.14.0's `_diffStyle` turns bold off and dim off both with
SGR 22, which turns off both, so a snapshot rebuilt a bold cell after a dim one without its bold
(section 21; unfixed on xterm.js's master on 2026-11-13). `npm run vendor` checks that the installed
bundle is the one the patch was written for (its version and sha256), replaces the two clauses —
each text must occur exactly once — so that SGR 22 comes first whenever bold or dim goes off,
followed by SGR 1 and 2 for what the cell keeps, and refuses otherwise; the notices file says the
bundle is modified and how. The patch is dropped when a release fixes it. Second, in the same way:
`@xterm/xterm` 6.0.0's Linkifier, when the pointer leaves the terminal, forgets the link under it
but not the cell it was over, and looks for a link only when that cell changes; a pointer that went
over the bar where the page shows a link's target (9.6) and came back to the same cell found no
link, so the second Ctrl+click of 9.6 opened nothing; after a resize of the terminal the same
happened to a pointer that stayed in its cell. The patch makes leaving also forget the cell and the
row, and a resize the cell, so the next move looks the link up afresh (unfixed on xterm.js's master
on 2026-12-04).
`vendor/MANIFEST.json` lists every file with its
package, version and sha256 — paths relative to the checkout, the shims and the notices under
the package `skydeck` with version `-`, a borrowed licence with `licenseFrom` (`@xterm/xterm`) and
`licenseReason`, the patched bundle with `upstreamSha256` (the file as the package ships it) and
`patch` (what was changed and why). The same packages at the same versions are development dependencies;
`npm run vendor` copies them into `vendor/` and writes the manifest, and a test fails when
`vendor/` and the installed packages differ, so they are updated only together. `addon-webgl` is
not vendored in the first version: the DOM renderer is enough for Claude Code's output, and WebGL
in a managed Edge is one more unknown.

## 17. Testing

Design 12's rules hold: tests are written before the code they test, never start the real
`claude`, never read or write the real `~/.claude`, never use the network, run under a temporary
`SKYDECK_HOME` and `claudeHome`. Added: tests never start a Windows program, and a server under
test listens on a port the system picks (port 0, given to the server directly; `window.port`
accepts 1–65535 only, 16.4).

**No Windows program, enforced.** A WSL machine has a real `msedge.exe`, `wsl.exe`,
`rundll32.exe` and `/run/WSL/1_interop`, so the rule is built in rather than only asked for. The test sandbox's
environment carries `SKYDECK_TEST_NO_WINDOWS=1`; while it is set — in skydeck's own environment or
in the one given to the child — the real platform refuses to start a program that is under `/mnt/`,
ends in `.exe` (any case) or starts with `MZ` (what WSL interop runs), also when the name reaches
such a file through `PATH` or a symbolic link: the start fails with the code `EWINDOWS` and nothing
runs. A test platform that can start a real process refuses them always, whatever any environment
says; the pure fake starts nothing: it records the start and returns what the test scripts, also for
a Windows program, so that a test can check the command line Edge or the keep-alive would get. Every
test that starts a server gives it a sandbox `config.json` whose `window.edge` is a stub that
records its arguments, whose `keepAlive` is `off` and whose `links` is `"edge"` (so that every link
reaches the stub; the default would hand it to `rundll32.exe`, which is refused), unless the test is
about them, and points the first interop candidate (6.4) into the sandbox. A test of the default
browser stands in for `rundll32.exe` in its own platform and never passes it on. Without the
variable nothing is refused: the rule belongs to the tests, not to skydeck.

**No check of this repository, enforced** (follow-up F38). A test server's app root is this
repository, and the window's server checks its own checkout for a newer skydeck (16.5): in a marked
sandbox (`SKYDECK_TEST_NO_WINDOWS=1`) the checker looks only at the checkout
`SKYDECK_TEST_UPDATE_CHECKOUT` names, and without that variable it runs no git at all (a check or
a look answers `no update is looked for in a test sandbox`) — so every root git is run on lies
inside the sandbox whatever a test forgets, as test/helpers/git-checkout.ts requires of `skydeck
update`'s tests. Every test sets the variable through one helper (`updateSeam` of
test/helpers/update.ts), which checks that the path lies inside the sandbox first; a checkout's only
remote is a bare repository beside it, or an `ssh://…invalid` address whose `ssh` is a sandbox stub
that connects nowhere. The sandbox's `config.json` has `window.updateCheck` `"off"`
(test/helpers/window-config.ts, beside `keepAlive` `"off"`), so that no test server checks unless
its test sets another value.

**Two test platforms.** Logic is tested on a platform with a fake clock, a fake `/proc` and fake
processes. Every test that starts a keeper, the stand-in or a server, or judges a real process
alive, uses the second one: the real clock, the real `/proc` (only the boot id it reports can be
overridden, to show the server what a WSL restart looks like, 6.3), this process's pid, real
processes that refuse Windows programs always, and the programs a keeper, the stand-in, the hook
and the launcher need linked into the sandbox. With the fake clock a keeper's start deadline would
lie in its real past and its `.pid` line would count as dead. A test that starts keepers ends them
itself, and only after checking that the runtime directory lies inside its sandbox.

**A wall clock that steps back** (issue #202). On a WSL 2 machine the wall clock was seen to step
back by 2.1 to 2.7 s every 32 s, while timers and the clock that cannot step (`monotonicNs`,
`performance.now()`) run on. So a test measures a duration it bounds from below with
`performance.now()`: two `Date.now()` readings would shorten it by the step (an upper bound on two
such readings is left as it is, since a step back only shortens what they measure); and a
deadline that a keeper judges is set and waited for on the clock the
keeper reads, the wall clock: one that has "already passed" lies a minute back, not a second (the
real clock's `nowNs()` holds its last value while the wall clock is stepped back, the keeper's
`time.time_ns()` does not), and a wait for one to pass polls `Date.now()` with a limit that leaves
room for steps, never a fixed sleep. `test/helpers/clock-step.ts` makes such steps on purpose:
with `SKYDECK_TEST_CLOCK_STEP=<step>/<period>` (milliseconds) and
`NODE_OPTIONS=--import=./test/helpers/clock-step.ts`, the wall clock that every process of a test
sees steps back by `<step>` once every `<period>`, timed on the clock that cannot step from one
start they all share; the sandbox (`test/helpers/sandbox.ts`) then passes both variables on to its
children and writes the `date` and `python3` of its `bin` as wrappers that read the same stepped
clock (the hook's time stamps, the keeper's deadline). Timers, file times and the machine's own
clock are left alone; without the variable nothing changes. So under the tool a file's
modification time stays real while `Date` falls behind: a file written a moment ago lies in the
future of the clock the code reads, by as much as that clock was stepped back. `npm test` and `npm run test:page` run
with a global setup (`test/helpers/clock-watch.ts`) that compares the wall clock with the clock that
cannot step for the whole run and, when the wall clock fell more than a second behind, says so in
one line after the summary, so that a red run can be read at once.

### 17.1 The stand-in program

`test/fixtures/standin/` is a Node.js program that the tests configure as `claudeCommand`. It
behaves like the parts of Claude Code that skydeck depends on, and nothing else:

- as a terminal program: on start it sends DA1 and waits for the answer (and says so on screen if
  none comes), asks for the cursor position, uses colours, the alternate screen and mouse mode on
  request, redraws on SIGWINCH, echoes input in a way the test can check (`\n` versus `\r`, a
  bracketed paste, `\x16`);
- as a session: it reads `--session-id` or `--resume`, writes a live-session file into the
  temporary `claudeHome` with status changes (`idle`, `busy`, `waiting`) on command, and runs the
  real `bin/skydeck-hook` with `SessionStart` and `SessionEnd` inputs and `CLAUDE_PID` set, so
  ingest sees it as it sees `claude`; it exits on `/exit` (reason `prompt_input_exit`) and on
  SIGHUP (reason `other`; from issue #166, after `/hup-late <s>`, only that many seconds after
  the SIGHUP: a program slow to end);
- in the fork, for the composer (12.6): after `/box` it draws Claude Code's input box as
  `src/claude/prompt-screen.ts` reads it, puts a bracketed paste into it, runs a command at Enter,
  and on command draws a dialog (`/dialog`) or a menu (`/menu`), or at the next paste opens the
  dialog (`/dialog-on-paste`), starts a new session as `/clear` does (`/clear-on-paste`) or shows
  nothing (`/hide-paste`).

### 17.2 The keeper

Driven over its socket by `node:test` with real python3 (CI has it):

- the program never starts on a connection alone; it starts on `G` before `startBy`,
  once; a `G` after `startBy`, a deadline that passes with no `G`, and `N` each end the terminal
  not started, with `X` `notStarted`, and the program is never run (the stand-in records every
  start in a file the test reads); `hello` says `started` truly before and after;
- the `.pid` line: written at start with `started` 0, rewritten with 1 at the start, removed at
  the end; non-dumpable — the kernel then gives the process's `/proc/<pid>/` files to root, so
  the check is that its `status` is owned by uid 0 and that the same user cannot open its
  `environ` (`EACCES`), while its program's files are the user's again after `exec` (`status` has
  no `Dumpable` line on this kernel, 6.18; checked by both plan reviews);
- input: a paste of 8 MiB into a stand-in that does not read for a while neither stops the
  keeper's output nor loses bytes; the queue limit and the server's `input-full`;
- output, input, resize as records in order; `R` echoed;
- park, the tail trimmed to the snapshot, reconnect giving snapshot plus exactly the tail;
- a new claim replacing the old screen side; a first frame other than `C` closes the
  connection; a peer with another user id refused (where the test can arrange it);
- a frame it cannot parse closes the connection and the keeper lives on;
- the tail cap and `gap`; the send queue cap;
- exit status after a normal exit, a signal, and `exec` failing (127); `A` ending the keeper; the
  10-minute linger (shortened through an environment variable that only tests set);
- killing the keeper ends the program (SIGHUP), and the stand-in reports `SessionEnd` `other`;
- `T` comes once after `G`, before the first output, with the program's pid and process start;
  with a failing `exec`, `T` then `X` 127.
- issue #199, a session's shell (`test/keeper/shell.test.ts`): a shell spec's hello (keeper 4, no
  lock, exactly the shell meta's five fields) and its six-field `.pid` line; `file` run with the
  spec's `argv` as given (`argv[0]` `-<name>`, the spec's folder and exactly its environment, with
  the test's Node.js as the program); a `file` that is not there (`T`, then 127 and the line naming
  it); `E` hanging the shell up; a session spec unchanged but for an optional `shell`; each bad
  spec of 7.1's shell rules. And A13's switch back: the hello of a real version 4 session keeper,
  its meta carrying `shell`, read by the frames codec of the build before
  (`test/fixtures/frames-before-shell/frames.ts`, kept as it was), which serves it and can end it,
  and a shell's hello, which it refuses.

**The keep-alive script** (`bin/skydeck-keepalive`), with real `sh` and real processes: it stays
while a `.pid` line names a live process; it ends when every line names a dead one, one of another
boot id, or a live pid with another process start (a reused pid); it writes its own two files
atomically. `wsl.exe` is replaced by running the script directly.

### 17.3 The server

With real sockets on `127.0.0.1` and real keepers running the stand-in:

- the WebSocket: the frame tests of the prototype (0 bytes to 1 MiB, fragments, ping and pong,
  close codes, invalid UTF-8, unmasked frames), with `ws` as a development dependency for the client;
- authentication: a wrong page proof, a proof replayed on a new connection (fresh nonce), a proof
  made with the server's label, a missing `hello`; wrong `Origin`, wrong `Host`, `OPTIONS`; CORS
  headers never present; the secret's bytes appear in no frame and no log line the tests capture;
- the handshake's vector (8.2.2): the server's proofs and `key` for the fixed inputs;
- `T` resolves `open()`; a holder whose pid is the program, or descends from it, maps to the
  terminal at once, without a server restart;
- nobody but the server connects to a keeper: `doctor` and `uninstall --purge` run against keepers
  whose sockets record every connection, a not-started one included, and none is recorded; the
  not-started keeper stays not started;
- `skydeck resume --window` and `new --window` with no server running print `the window is not
  running…` and exit 1, and start nothing; `restore` says it before its prompt;
- `serve` refuses with `CLAUDECODE` set (exit 13); the `serve` process has a soft core limit of 1
  byte and the old hard limit (`/proc/<pid>/limits`), and a keeper's program has the soft limit the
  launcher found; `skydeck window` prints each fixed message of 5.2 for each exit code of a
  fake `serve`;
- launch tokens: minted over `server.sock` and never written to the store or a file; one works
  once — two pages racing with the same token, one gets `welcome`, the other 4004 and the alarm
  is raised (`window_alarm`, `GET /token/<id>` says `reused`, `doctor` reports it) —; an expired or
  dropped one fails with 4003; a page holding a stored key and given a token uses mode `launch` and
  ends with the new key; `skydeck window` drops its token when its wait ends, used or not;
  `--new-secret` clears the alarm; `key` opens only with the token and both nonces; a nonce that is
  not exactly 32 bytes of base64url closes the connection;
- the runtime directory: a command run without `XDG_RUNTIME_DIR` finds the server and the keepers
  through the store's record; a server started without `XDG_RUNTIME_DIR` while keepers live in the
  recorded directory uses that directory and finds them; a record whose directory is missing or
  empty of live keepers is replaced; `uninstall --purge` sees a live keeper in any candidate
  directory;
- the waiting command: it reports success only after 2 more seconds without a second use, and
  reports the alarm when the second use comes in that time; with `window_alarm` already set it
  goes on and prints the `--new-secret` line; a page that failed once with its token never
  presents it again;
- the lock (5.2): a second server of the same installation refuses, on another port, from another
  checkout and in the foreground; a stale lock of a dead server is taken over; `--restart` waits for
  the old process, signals only a process whose identity it confirmed, and never a keeper; the
  `window_launching` lock gives one Edge start for two commands;
- the environment: `skydeck window` refuses with `CLAUDECODE` set; a program's environment lacks
  the removed variables (7.4) and the launcher's cache variable, and has `PWD`;
- logs: a malformed `hello`, `start` and `input` carrying marker text leave the marker in no log
  line (the error is logged by kind, 2);
- updating: after the checkout's `web/` and keeper file change on disk, a running server still
  serves and starts what it hashed; a migration made by a command makes the server write nothing
  more and stop;
- the unix socket: mode 600 in a directory of mode 700; a body with an unknown field is refused
  and starts nothing; a field that tries to name the program or a whole argument list (`argv`,
  `cwd`, `command` on `/resume`; `--resume`, `-c`, `-n`, `--session-id` among `/new`'s flags; a
  relative or missing directory) is refused and starts nothing; a valid `/new` starts
  `claudeCommand` with exactly `buildNewCommand`'s arguments (the stand-in records them);
- places: with `SKYDECK_HOME` set, the runtime directory is `$SKYDECK_HOME/run` whatever
  `XDG_RUNTIME_DIR` says, and the server, the keepers and the keep-alive script create and open
  nothing outside `SKYDECK_HOME` and the test's temporary directories;
- protocol: `challenge`, `hello`, `welcome`, `start`, the 5-second limit, the protocol and asset
  version decisions;
- rediscovery: a server restarted between spawning a keeper and `G` runs the guard and the lock
  check before `G`, and sends `N` when the session runs elsewhere, the lock is someone else's, or
  the deadline passed;
- screen side: exact rebuild cell by cell after a restart of the server with unparked records and
  resizes; the modes the serialise addon misses (25, 1006, cursor style) and the cursor fix; each
  query answered exactly once and none while replaying; OSC 10 and 11 from the page's theme;
- several pages on one terminal: shared order, the size owner rule, `size` in stream order;
- backpressure: a page that does not read gets `snap` after draining, and the keeper is never
  paused;
- the terminal–session mapping (7.5): resume, `/clear` emulated by the stand-in, a wrapper as
  `claudeCommand`, starting and "started, not reported";
- resume, new and restore through the window terminal: the guard, the lock, `settleFailedLaunch`,
  restore's batches and wait — the same cases as step 1's tests, with the window terminal;
- turn ends (10.3) and attention (12.4) with a fake clock and live files the test writes;
- the failures of section 14 that can happen inside Linux: server killed and restarted, keeper
  killed, python3 missing (a `PATH` without it), port taken, store locked;
- the keep-alive and Edge with a fake runner: the arguments, the profile folder derivation, the
  retry schedule, `--print-url`, a connected page preventing a second window;
- follow-up F37, moving a session of Open (`test/window/server-reorder.test.ts`; the rule in
  `test/window/view/slot-moves.test.ts`, the registry's slots with real keepers in
  `test/window/terminals-slots.test.ts`, the restore order in `test/sessions/restore-order.test.ts`):
  the numbers follow the move on every page, a reload and a stop or a crash of the server keep
  the order, a closed terminal's moved slot does not come back, a resume sent with a move never
  shares a slot;
- issue #179, dropping a session of Open (`test/window/server-reorder.test.ts`; the rule in
  `test/window/view/slot-moves-drop.test.ts`, the act's glue in `test/window/reorder.test.ts`): a
  drop, a group by its caption and a row inside its group renumber Open on every page, a page
  connected later too, the order survives a stop and a crash, the refusals change nothing, and a
  drop where the thing already is writes nothing;
- follow-up F42, moving any row of Open (`test/window/server-reorder.test.ts`; Open's order in
  `test/window/view/open-sequence.test.ts`, the move in `test/window/view/slot-moves.test.ts`, the
  kept order in `test/window/open-order.test.ts`, slots gained and lost with real keepers in
  `test/window/terminals-slots.test.ts`, the restore memory in
  `test/window/restore-memory.test.ts`): the tenth terminal moved above the ninth takes 9 on every
  page and after a stop or a crash, a kept order is drawn from the first list, a session closing or
  opening moves no other row, the new session after `/clear` keeps the old one's place, closing
  every terminal ends the kept order, a locked store delays the freeze without failing the refresh;
- follow-up F44, Parked (`test/window/server-parked.test.ts`, `server-parked-slots.test.ts`; the
  section, its order and quiet in `test/window/view/parked.test.ts`; the withheld slots with real
  keepers in `test/window/terminals-withheld.test.ts`; who sets them, with a real registry and
  scripted rows and no tick, in `test/window/parked-slots.test.ts`; the spawn's step in
  `test/window/window-terminal.test.ts`): a parking written by the command reaches every page
  within a refresh, a prompt in its transcript brings a session back, a parked session that asks
  sends no `notify` (with its control); parking frees the terminal's number in the act itself and
  the next resume takes it, back under Open it takes the lowest free one or none with nine taken;
  no two terminals share a number around a move made just before or after, a restart, `/clear`, a
  parked session resumed from its row (born with a number, withheld in the same step, no list
  carrying it), the registry's write held failing (the server's `beforeSlotsWrite` seam, a test
  option `serve` never sets) and the mark's write busy; before the first refresh nothing is
  withheld or written, and a stored set is never pruned against an empty registry;
- issue #189, a freed number to a terminal that waits (`test/window/server-freed-number.test.ts`;
  who waits and where its row goes in `test/window/freed-numbers.test.ts`, the registry's
  `giveSlots` and each moment a number becomes free with real keepers in
  `test/window/terminals-freed-numbers.test.ts`): the report's case live and at a start, on every
  page and after a restart, no list with a free number and a waiting terminal, a kept order and a
  move after, a write that fails, a slow keeper at a start keeps its number; with Parked (F44): a
  parked session's terminal never waits, a number a parking frees goes to the first that waits
  (also in a block of a kept order, which keeps its place), an un-parked one takes the lowest free
  number by F44's rule or waits, and the two writes keep each other's part;
- issue #199, a session's shell, with real keepers: the session terminal runs the stand-in
  `claude`, the shell **the stand-in shell** (`test/helpers/shell-standin.ts`): a `#!/bin/sh`
  script in the sandbox that prompts `shell-standin> `, reads a line and `eval`s it; the kernel
  runs it as `/bin/sh <script>`, not a login shell and not interactive, so no profile is read, and
  both test platforms name it as `loginShell`; in a marked sandbox (`SKYDECK_TEST_NO_WINDOWS=1`)
  the real platform never reads the account's shell but takes `SKYDECK_TEST_LOGIN_SHELL` (an
  absolute path, else none), which every helper that starts a server as a process sets to the
  stand-in (`test/helpers/window.ts`, `test/platform/helpers.test.ts`), so no test starts a real
  shell of the user's. The
  registry (`test/window/terminals-shell.test.ts`): a shell is in `shells()` and never in `list()`,
  has no slot, no session and no event, is served by id, is forgotten at its `exit` and at its
  keeper's loss, is found again after a restart, and no shell opens while a shell's keeper may
  live unheld (stopped, a connect that always fails, a `.pid` file of no form). The owner
  (`test/window/terminals-shell-owner.test.ts`): each way the session's program ends hangs the
  shell up with a background job and a foreground child of it; the end between `G` and `T`; a
  restart moves the shell; a found shell's owner by `meta.shell` and by `of`, an orphan beside
  another session's shell, an owner whose hello says exited, an owner once resolved kept, and
  nothing ended on a doubt; two shells of one terminal. Opening (`test/window/shells.test.ts`):
  the program and the login form, each refusal with its words, the server's spec, one shell per
  terminal, a folder that is gone, a shell that ends at once. The environment
  (`test/window/env.test.ts`). The switch both ways: a version 3 keeper (the file as released
  before shells, `test/fixtures/keeper-v3/`) found again by this build and endable
  (`test/window/terminals-old-keeper.test.ts`); the `.pid` pattern of the build before does not read
  a shell's keeper's line (`test/window/pidline.test.ts`). Through the server's acts and lists
  (`test/window/server-shell.test.ts`, a real test server): `act shell` opens one shell in the
  session's folder and a second opens none; each refusal in its words with nothing started; with a
  shell open and output in it the rows, counts, `needYou`, terminals and numbers are as before, no
  `notify` comes and the store's events, metas and keys are unchanged; the shell's program,
  folder and environment are the server's, and an act with one more field closes its page's
  connection (1008); `exit`, End session (marked done and parked), `/exit` and a crash of the
  session's program each end the shell with a job and a child of it; closing the ended terminal
  leaves no keeper of it; a restart of the server finds the same shell with its screen, also after
  a restart of the session (`test/window/server-restart.test.ts` keeps the shell over `act
  restart`); a `claude` started in a shell runs elsewhere. The parser's refusals and the act's
  dispatch (`protocol.test.ts`, `actions.test.ts`), and a shell's size owned as a terminal's
  (`pages-stream.test.ts`).
- issue #235, the environment compared by names: the skip list tied to `src/window/env.ts` both
  ways, by its source and by what `serverEnvironment`, `programEnvironment` and
  `shellEnvironment` remove or set (`test/window/env.test.ts`); the keyed hashes, their exact
  texts, two keys with no hash in common, no part of a value in a digest, and the comparison
  (`test/window/env-compare.test.ts`); `POST /env-digest`'s parse and each refusal with its kind
  (`test/window/protocol.test.ts`); the route through the handler and the client: the answer's
  shape, no value and no part of one in it, a bad key refused and logged by kind, nothing logged
  for a request that succeeds, 404 `route: unknown` without the dependency (`'unknown-route'` for
  the client), a dependency that throws, and every answer the client cannot read
  (`test/window/control.test.ts`); on a running server, its own copy answered, a skipped name
  left out and nothing in `server.log` (`test/window/server-env-hint.test.ts`); the fresh login
  shell as a module (`test/cli/fresh-shell.test.ts`): which shells are tried, the exact command
  text, the parse (text before and after the markers, a value with a line break or `=`, echoed
  markers), what the base gave left out, the base itself, and the run with **the stand-in's
  second form**, `loginShellStandin` (`test/helpers/shell-standin.ts`): a `#!/bin/sh` script in
  the sandbox named `bash`, `zsh` or `fish`, so no profile is read, that records each start (its
  arguments, its descriptors 0 and 2, its environment, whether it leads its session), refuses any
  other arguments than `-i -l -c <one word>` and runs a test's `before`, the command and `after`:
  started once, the base environment exactly, a startup that exports, one that prints around the
  markers, one that never ends (killed at the limit with the sleep it waits on), one that fails,
  one that prints nothing, a shell that is no file, and one named otherwise (never started); the
  module's one importer, `src/cli/window-checks.ts`, with one call; `doctor` inside the window
  (`test/cli/commands/doctor-window.test.ts`, the stand-in as the login shell): the line of a
  fresh shell, started once with its argv and the base environment, the marker with and without
  `CLAUDECODE`, text around the markers, a value with a line break, one that never ends (the one
  test that waits the real 10 s), one that fails, one that prints nothing, a shell that is not
  bash, zsh or fish and none, no shell started without a server that answers the route, no value
  in the output or the store, and no line for what the base gave; `skydeck window`
  (`test/cli/commands/window.test.ts`, a real server, the harness answering the route 404 itself
  unless a test asks for the real one): the line once per server and list, nothing inside the
  window, nothing for a run that starts or stops the server, the 1-second wait, no value in its
  output, `server.log`, the store or the database's files, and no shell started.

### 17.4 The page

The view model (`src/window/view/`) and the key table (`web/keys.js`) are pure and tested with
`node:test`, like the interactive list's `reduce` and `render`: sections, order, stacks, the chip,
attention and its order, the switcher's ranking, the filter, every key of 12.9 on a US and a Czech
layout (as `KeyboardEvent`-like objects), and which keys are cancelled (Alt+F4 never).

**A headless browser as a development dependency: for.** What breaks in a page — xterm.js
integration, that the page's terminal answers no query, the Shift+Enter and Ctrl+Shift+V mapping
reaching the server as bytes, the CSP not blocking the page's own files, reconnecting after the
server restarts, notifications asked only on a gesture — is only real in a browser, and the UI
research already drove its mockup in headless Chromium. The cost is a development dependency and
a browser download in CI, never at install time. So `playwright` (pinned exactly: 1.60.0, the
version whose Chromium is build 1223)
drives Chromium headless against a real server and keepers running the stand-in, in a small suite
(`npm run test:page`). Chromium is not Edge: what only Edge decides (keys an app window keeps,
its policy, notifications on the PC) stays a manual check.

In the browser suite, besides those:

- the content security policy: a cell written red has the computed colour red (xterm.js's own
  `<style>` elements work), and an inline script does not run;
- keys: Ctrl+Shift+P sends nothing to the terminal (xterm.js 6.0.0); a paste with Ctrl+V reaches
  the server as a bracketed paste and never as `\x16`; Ctrl+Shift+V as `\x16`; Shift+Enter as
  `\n`; Alt+F4 is not cancelled; a paste of 2 MiB arrives whole, in messages of at most 64 KiB;
- the handshake's vector (8.2.2) through Web Crypto: the page's proofs and the unwrapped key's
  proofs equal the pinned values;
- the key: the launch token leaves the address before any connection opens; after a reload the
  stored key works and its bytes cannot be exported (`exportKey` fails); the page sends nothing
  after `hello` until the server's proof checks out, and against a stand-in server with a wrong
  proof it sends nothing at all and shows the warning;
- a dropped file does not navigate the window; OSC 52 from a hidden terminal does not reach the
  clipboard;
- reload: F5, Shift+F5, Ctrl+R, Ctrl+Shift+R and Ctrl+F5 in the list zone, Ctrl+Shift+R in the
  terminal zone, BrowserRefresh in both if Playwright can send it, and F5 and Ctrl+R in the
  terminal zone while the page, not xterm.js, has the keyboard, reload only after a server's
  proof, and not at all against
  a stand-in server without one;
- a stand-in server holding the port serves a page that registers a service worker; after the real
  server is back, whether the worker still answers the next load (the 404 of 15.3) is recorded, so
  that W25 and 15.3 can be settled. Recorded in Chromium (plan task 26): it does — the worker
  answers the next loads, and an update check that gets the 404 fails and leaves it registered;
- follow-up F37 (`test-page/reorder.test.ts`): Shift+↑ and Shift+↓ send `reorder` for the selected
  session (issue #228: Shift+K and Shift+J send nothing), a refusal's line shows in the key bar, one act waits at a time, the
  moved row is scrolled into view, (follow-up F42) the last row's refusal shows its line, and against a real server the slot chords reach the rows that show
  their numbers after a move;
- issue #179 (`test-page/drag.test.ts`; the place under the pointer in
  `test/web/list-drag-place.test.ts`): with real pointer events, a row dragged up and down, a
  group by its caption open and closed, a row inside its group and out of it, the line snapping at
  another card, nothing outside Open, the refusals and a filter or a chip, a list arriving in the
  middle of a drag, the dragged row gone, Esc (held too), a blur, a dialog and a pointercancel, a
  short press, a click, a double click and a caption click as before, the click after a drag doing
  nothing, the selection, the keyboard and the scroll after a drop, the edge scroll, a pen, touch
  still scrolling the list, and against a real server the slot chords after a drop;
- follow-up F44 (`test-page/parked.test.ts`): `k` and the header's Park / Unpark against a real
  server, the toast and its Undo, where the selection goes after `k` and that the list does not
  jump, the one guard for `k`, `d` and the end dialog, the key help's line, and the number freed:
  after `k` Ctrl+Shift+2 says `no session in slot 2`, and the next session takes 2; the moment a
  list comes held still against a scripted stand-in;
- issue #228 (`test-page/hotkey.test.ts`; the split of a label in `test/web/hotkey.test.ts`): with
  the keyboard on the list each button of the header and `Carry over` has exactly one letter
  underlined, its key's, read from the computed style; none with the keyboard in the terminal or
  the filter, under a dialog or the switcher (also with the keyboard on nothing there), on
  `Shell`, on ✎ or on a disabled `Carry over`, and none in the header while a filter hides the
  selected row (`Carry over` keeps its); the text and the accessible name are the plain label,
  nothing moves, and `Undone`, `Unpark`, `Read`, `Ticket` and `Pull requests` keep their letter;
- follow-up F41 (`test-page/tour.test.ts`): the tour starts by itself after the first list, with
  sessions and on an empty list, and never where it was seen, where the storage throws or refuses a
  write, or without a key; each step's ring lies on its region and its panel beside it with the
  step's words, in a tab's and in the app window's; every control a step names is one of the page;
  its keys, the page under it taking no key and no click, `close the tour first (Esc)`; Done, Skip
  and Esc mark it seen and give the keyboard back where it was; the key help's `Take the tour`, also
  refused over a dialog; against a real server the switcher's `> tour` by Enter and by a click; a
  lost connection ends it unmarked.
- issue #192 (`test-page/list-width.test.ts`; the rule of a stored value and the early script in
  `test/web/list-width.test.ts`): with nothing stored the list is 400 px at every window width; a
  drag changes the width live within 240 … 800 and the window less 320, stores it at the release
  (also one outside the window) and not before, and a press with no move stores nothing; a slip
  of up to 3 px is no drag (also at a device scale of 2.5), and past it the width follows the
  pointer exactly; a begun drag released at the x of its press leaves the width as before it
  (nothing stored, or a kept width a narrow window holds), or as another page set it meanwhile,
  both pages agreeing; a touch drag that is cancelled ends clean and the next drag works; a
  secondary and a middle press do nothing; a double click gives 400 px and removes the value, also
  when a press slips 1 or 2 px, and presses counted 3 and 4 after it do nothing, while a second
  press that goes past 3 px is a drag; the handle lies over the border and the right
  side's first px, above the shown terminal, a wheel on it changes neither the width nor the
  terminal's scroll, a press on the list's last px starts no drag, and one 6 px into the right
  side starts none and reaches the terminal; a
  narrower window shows less and keeps the value; each kind of damaged value, and storage that
  throws, takes nothing or is missing; the stored width from the first painted frame after a
  reload, with the early script and the modules held back, and without the early script the
  control; with the keyboard in the terminal and in the list, a press, a drag over the rows and
  the terminal (whose program asked for the mouse), a double click and the other buttons' presses
  move no keyboard, select no text or row and send the program nothing (mouse mode 1003), the
  keyboard in the filter stays there, and a program that asked for focus reports gets none; a
  second page follows at the drag's end, and another key written by another page changes nothing;
  with Settings, the switcher or the tour shown nothing happens, and a dialog
  opened during a drag ends it; the tour's ring on the list and the right side at the width in
  force; at 240 and 800 px rows whose fixed parts fit give no horizontal scroll bar, no
  overlapping parts and titles in an ellipsis, and a row whose fixed parts are wider scrolls
  sideways at 240 px as it does at 400 px with nothing stored; against a
  real server the terminal's size after a drag is the one a window resize to the same width gives,
  with no other message than such a resize sends.

The fork's chat view (`test-page/chat.test.ts`, with `test/web/chat-text.test.ts` and
`test/web/chat-feed.test.ts` for the pure rules): the header's `Chat` / `Terminal` for a running, a
not running and an elsewhere session and not for an expired one or the new form; the choice kept for
each session across a reload; `chat-watch` sent on show, with the open threads, emptied on hide, and
sent again after a reconnect; a first page drawn row by row; rows that open; a delta that updates a
tool call in place, a new epoch and a reset that replace everything; frames of another session or
of an unopened thread drawn nowhere; the empty, loading and all-hidden texts; the tool calls button
and what it keeps; the working row; a subagent card with its thread inside it and the limit of 7;
hostile text in every kind of row staying inert; the Copy button and a link opened through the
window; scroll stickiness, the jump button, the last 300 rows with the earlier row and the Home /
End keys; and, against a real test server, a synthetic transcript drawn and a tool result that
arrives later updating its call in place.

Issue #199, the session's shell on the page (`test-page/shell-panel.test.ts`, real keys, a real
test server whose login shell is the stand-in shell): the second view's own members (each view
its own terminal and channel, `reset`, `drop`, `heightFor`); a list with `shells` draws nothing
until the page shows a shell; Ctrl+Shift+S in both zones opens one shell under the session's
terminal with the keyboard in it, and the key again and again never makes a second; a sentence
with an `s` typed into the list opens none and sends no act;
each toast, and an act answered `ok` whose shell no list brought opens no panel later; the key's
four cases and the click; find, copy (written once) and the raw paste on the terminal that has the
keyboard; after a reload, a cut connection and a restart of the server the panel is hidden, the
dot shows and the key shows it again with its screen; another session and back; `exit`; the
session's end with the panel shown — End session and park, `/exit`, a crash — takes the panel, the
dot and the shell's program away, and the ended terminal has the whole area; a restart (`r`, the
header's Restart) keeps the panel under the new terminal with the same shell process, and the
dialog "Restart" says nothing of it. The dialogs' line `Ending the session ends its shell too.`
with a shell of the dialog's terminal and not without one, coming and going with the lists
(`test-page/end-session.test.ts`). The split (`test-page/shell-panel-layout.test.ts`): a third of
the area at first; both programs told their sizes when the panel shows, hides and is dragged,
compared with what the page's own terminal view computes for each box (its `fits`), never with a
constant, and `stty size` in the shell says the same; a drag of 120 px, the height kept in
`localStorage`, after a reload and for a second session; a drag past either bound stops at 4 rows;
a double click gives the third back; a window too low for both shows the shell over the whole
area; the bar takes no keyboard and does nothing under a dialog. Its rules are unit-tested
(`test/web/shell-panel-split.test.ts`: the third, both bounds, the too-low boundary, the stored
values that are none, the bar's 6 px against the style sheet). The header's `Shell` and its dot
(`test-page/header.test.ts`, with the header's one height with Shell in it). The page tests'
stand-in views (`test-page/fixtures/*-view.js`) record only for `#terminal`, so that the second
view leaves their globals the first view's.

No test shows a desktop notification or asks for a permission (stage B, plan B17), whatever a
server sends: every browser context of the suite is made by `newContext` of
`test-page/helpers/browser.ts` (and `newPage` with it), which gives its pages an inert
`Notification` — its permission `denied`, `requestPermission` answers `denied` and asks nothing, a
notification made anyway shows nothing — unless a recording double is there, and in any case a
service worker's `showNotification` that refuses. The cases about notifications install one, and a double of
`document.hasFocus` (`test-page/helpers/notification.ts`); the double sets a marker, so that either
order of the two init scripts ends with it (Playwright orders a context's and a page's init scripts
in no defined way). A case pins that no context is made elsewhere under `test-page/`, and no test
grants a permission through Playwright. The same `newContext` marks the tour of the window seen in
each page's storage (follow-up F41, 12.14) unless a case asks for a context without the mark (only
`test-page/tour.test.ts` does), so that no other case meets the tour.

### 17.5 Where the tests are, and what CI runs

- `node:test` tests stay under `test/` and are what `npm test` runs (`test/**/*.test.ts`). The
  browser suite lives in `test-page/`, outside that glob, and runs with `npm run test:page`
  (`test-page/**/*.test.ts`). It is `node:test` files that use the `playwright` library
  (`chromium.launch()`), not `@playwright/test`: the repository keeps one test runner. Each of its
  files launches one headless Chromium (`test-page/helpers/browser.ts`) with a test sandbox's
  environment (another home, no display), with its and Playwright's temporary files (the
  profile, the artifacts) inside the sandbox, so that even a killed run leaves them nowhere else
  (the tests read the browser's home, temporary directory and profile from `/proc`, and a launch
  that fails leaves nothing outside its sandbox), and with its pages in the UTC time zone and the
  language `en-US` (Chromium itself runs with another zone and language, so that a page made
  otherwise shows). A page under test reaches
  nothing but `127.0.0.1`: no host name resolves, not even `localhost`, and neither `fetch`, a
  WebSocket nor WebRTC reaches another loopback address; the smoke test proves it against
  listeners on `127.0.0.2`. Its TypeScript is type-checked with the root project; the plain
  JavaScript of the pages it serves (`test-page/fixtures/`) runs in the browser and is not.
- `web/` has its own `web/tsconfig.json` (the DOM library, `checkJs`, the vendored type
  declarations); `npm run typecheck` runs `tsc` for the root project and for `web/`.
- `npm run check` runs format check, both type checks, `npm test` and `npm run test:page`. Without
  an installed Chromium the page suite fails with the one command that installs it — exactly
  `Chromium for Playwright is not installed; run: npx playwright install chromium`, which a test
  pins — so that a local check does not pass where CI would fail.
- CI, on every pull request and every push to `main`, runs the newest leg of the Node matrix
  (Node 24). The oldest leg (Node 24.12) runs only when the workflow is started by hand
  (`workflow_dispatch`: the owner's decision, to save CI minutes), and a run started by hand runs
  both legs. The work is split into three kinds of job that run side by side, so that a pull
  request waits for its slowest job (about 10 minutes) and not for the sum of them (about 32
  minutes when they ran in one job). The jobs are named `lint (node 24)`, `unit (node 24, 1/3)` and
  `page (1/3)`: the Node version is in the name of the first two because a run started by hand has
  both legs of them. `lint` runs format check, type checks,
  `python3 -m py_compile bin/skydeck-keeper` and `shellcheck` on the shell scripts by name —
  `bin/skydeck`, `bin/skydeck-hook`, `bin/skydeck-keepalive` — because today's `shellcheck
  bin/skydeck*` would also match the python keeper; it also checks the shard lists (below).
  `unit (i/n)` runs `npm test` (keeper and
  server tests included; Ubuntu runners have python3; the vendored-files check of 16.6,
  `test/vendor/vendor.test.ts`, is a test in `npm test` that needs the packages `npm ci`
  installed, so it has no step of its own). `page (i/n)` runs the page suite. CI does not run
  `npm run check` (format check, both type checks and the two suites in a row; it has neither
  `shellcheck` nor `py_compile`). A suite runs in n shards, each a job of its own (three for each
  suite; the job's `shard` list in the workflow holds `1/n` to `n/n`, each entry naming the count
  too, so a wrong list, an entry added or left out, would leave files unrun or run twice with
  every job still green; a step of `lint` therefore reads the workflow as text and fails unless
  every `shard` list is exactly `1/n` to `n/n` for one n, there are as many lists as steps that
  give Node a shard, and no line of the workflow opens a matrix `include` or `exclude`, which could
  add or drop a shard without touching a list): Node's
  `--test-shard=i/n` cuts the sorted list of test files into n parts by taking every n-th file,
  so the shards together run every file once, no file is named in the workflow, and a new test
  file needs no upkeep there. The workflow gives the option as `NODE_OPTIONS` and not as
  `npm test -- --test-shard=i/n`: npm puts that argument after the glob in `package.json`, where
  `node --test` ignores it without a word and every shard would run the whole suite. The suites'
  sandbox (`test/helpers/sandbox.ts`) builds the environment of its child processes from nothing,
  so it drops `NODE_OPTIONS` (it gives one of its own only for the stepped clock of 17, which never
  carries a shard) and the nested `node --test` runs of `test-page/smoke.test.ts` stay
  whole; a test that started `node --test` with the inherited environment would take the shard
  too and could pass with no test at all. No shard is written into the commands of `package.json`
  (they carry only the global setup of 17) or into `npm run check`. A job has a time limit of its own: 10
  minutes for `lint`, 25 for a shard; the test step of a shard has 20 minutes of its own, because a
  job that reaches its limit is only cancelled, which not every reader of the checks takes for a
  failure, while a step that reaches its limit fails its job; so a pull request is good when every
  one of its checks reads pass (a cancelled job is not a pass), not when a command's exit code is
  0. A failing shard does not stop the others (`fail-fast` is
  off), so one run shows every failure. Only the newest leg (Node 24) runs the page suite, and it
  runs on Ubuntu 24.04 while the other leg runs on the newest
  Ubuntu (26.04), because Playwright 1.60.0 has no Chromium for Ubuntu 26.04; the page job's
  runner pin, and with it the Node 24 leg's, is dropped when Playwright is upgraded. A run started by hand runs `lint` and
  `unit` on both legs (the oldest leg's `unit` is in shards too, so that the one workflow has one
  shape) and `page` on the newest leg only. Each `page` shard reads the installed Playwright's
  version and the system's (`ID-VERSION_ID` of `/etc/os-release`), restores
  `~/.cache/ms-playwright` from the cache keyed by both, runs `npx playwright install --with-deps
  chromium` (the browser is downloaded only when the cache missed; the system libraries it needs
  are installed every time) and then `npm run test:page` with its shard.
- The workflow CI checks; one other workflow writes: `Version` (`.github/workflows/version.yml`),
  the one that makes the version tags (design 8, the version line). It runs at every push to `main`
  and when the owner starts it by hand (Actions > Version > Run workflow, on `main`, with `bump`
  `minor` or `major`); never for a pull request, and never in a fork (a fork that turns Actions on
  makes no version tags of its own, which would clash with this repository's when the fork fetches
  them; the job asks whether the repository is a fork, not what it is called, so it keeps running
  when the repository is renamed or moved). One job on Ubuntu 24.04 with Node 24, the same
  pinned `actions/checkout` (the whole history and the tags) and `actions/setup-node` as CI, no
  cache, no secret but the job's own token, `permissions: contents: write` and nothing else, in a
  concurrency group of its own that cancels nothing (GitHub keeps one run waiting: a push that
  comes while one waits takes its place, and the next run's rule covers its commits). It runs
  `node scripts/next-version-tag.ts`, which prints the tag to make on the checked-out commit or
  nothing (the rule is `scripts/version-tag.ts`; versions on `main` never go backwards and a run
  never stalls in silence: none when the commit carries a version tag; the start `v0.9.0` when none
  is on its first-parent history; else after the HIGHEST version tag of that history, the next
  minor when a commit after the nearest tagged commit (first parent) adds a note's file in
  `docs/news/`, else the next patch; by hand, the next minor or major after the highest, and only
  when the commit is the head of `origin/main` as the run fetched it, else the run fails (main
  moved, or an old run was run again); on a push, none when a later commit of main's first-parent
  line already carries a version tag (this one was passed over: it could only come out above that
  commit's); every run fails when its checkout has no `origin/main` (it cannot tell, and says so:
  run it again); when the next version's tag stands already on another commit, the run fails with
  a line that names the tag and the commit and says what to do: remove a stray tag first, or step
  past it by hand with `minor` (`major` when the stray tag is the next minor; nothing but removing
  it while main has no version yet)), then — after the step checks that the name is
  exactly `v<n>.<n>.<n>` — `git tag <tag> HEAD` and `git push origin refs/tags/<tag>`, the tag
  passed through the step's output and `env:`. No text of the event stands in a `run:` line (the input reaches the script through
  `env:`, which takes only `minor`, `major` or nothing; a tag's name is numbers only), nothing is
  ever forced, deleted or written to a branch; `test/version-workflow.test.ts` holds the file
  exactly (a strict reader of its plain YAML, and the whole of it compared with what it must be:
  every key of the workflow, the job, each step, each `with:` and `env:`, every value and every
  `${{ }}`), and `test/scripts/version-tag.test.ts` the rule on real repositories.

## 18. Manual checks for step 2

What only the real Claude Code or the Windows desktop can settle: the lists of the three research
tracks (terminals, window, UI), merged. Each check names the stage that needs it (19) and the
sections it can change. They join [manual-checks.md](manual-checks.md) when their stage is built;
the research's check kit (an Edge key-test page, a lifetime script for a throwaway distribution) is
in the repository, in `docs/check-kit/` (ruled by the plan owner, stage A's plan task 30). Items
marked **real claude** use a real session in a throwaway folder, as in manual-checks.md.

| # | Check | Stage | Decides |
|---|---|---|---|
| W1 | `skydeck window` opens an Edge app window that loads the page and connects. (That Edge reaches a server on `127.0.0.1` in WSL was verified on a Windows PC on 2026-11-13; this checks the command itself: the profile folder, the start, the wait for the page.) Write down how long Edge took from the command to the page's connection, cold and warm: the token and the command's wait last 30 seconds (5.1). | A | 5, 8.2.2 |
| W2 | The chords of 12.9 that the key test of 2026-11-13 did not press reach the page and the browser does nothing: Ctrl+Shift+P, J, L, F, C, H and 1–9; and Alt+F4 still closes the window once the page is built (12.9). Whether Edge reloads on Shift+F5 and on the BrowserRefresh key (alone, with Shift, with Ctrl) when the page does not cancel them, and whether a cancelled BrowserRefresh still reloads (through `WM_APPCOMMAND`) (12.9, 15.3). In a normal tab (`--print-url`), which chords the browser keeps. | A | 12.9 |
| W3 | The window has its own taskbar button with skydeck's icon (12.12), sharp in the taskbar at the display's scaling, the same one after `skydeck window --restart` and after a WSL restart (looked at only when WSL restarts anyway: a restart ends every session; else written down as left out), and the title `(n) skydeck`; a second `skydeck window` opens no second window. Whether Edge's menu offers to install the page as an app (it has a manifest, 12.12): written down, never done. From the fork's Ember icon: Settings, Appearance, Icon set to Ember — whether the title bar and the taskbar button change at once, after a reload (F5), or only after the window is closed and opened again with `skydeck window`; then Blue again, the same. | A, B, E | 5.1, 12.1, 12.12 |
| W4 | **Real claude** in a window terminal: status line, subagent display, spinner, redraw on resize. Then `skydeck window --restart`: the screen is exactly what it was. | A | 7.2, 7.3 |
| W5 | **Real claude**, the screen side answering alone: does Claude Code use synchronized output; does the OSC 11 answer make its automatic theme right; with an XTVERSION answer `xterm.js(6.0.0)` (a one-line change), any visible effect? | A | 9.3 |
| W6 | **Real claude**: Shift+Enter inserts a newline; Ctrl+V pastes text; Ctrl+Shift+V pastes a Windows screenshot; Ctrl+Shift+C copies a selection, and a program's OSC 52 write reaches the Windows clipboard. | A | 9.1, 9.5 |
| W7 | W6's Ctrl+Shift+V again after closing the WSL terminal `skydeck window` was run from (the interop link of 6.4). | A | 6.4 |
| W8 | Czech layout in Edge: AltGr characters (`\ [ ] { } @ # ~ \|`) and dead keys (háček, čárka) in a terminal; Ctrl+Shift+digit and Ctrl+Shift+H chords; Ctrl+Shift+- reaches Claude Code (undo). | A | 9.1, 12.9 |
| W9 | Cascadia, Consolas and Windows' fallback draw Claude Code's `⏺ ⎿ ⏵` in its colours, and emoji in colour (headless Linux showed empty boxes; #154). | A | the page's font list |
| W10 | **Real claude**: rows with emoji, ZWJ and skin-tone sequences line up; `unicode-graphemes` against `unicode11`, compared with Claude Code's own layout. | A | 9.4 |
| W11 | Desktop notifications are allowed on the PC: the permission prompt, a toast, a click that selects the session; and they still come when the window has been minimised for half an hour (Chromium throttles hidden pages and Edge may put them to sleep). | B | 13 |
| W12 | Ctrl+click on a link opens it in the user's default browser, logged in; with `window.links` `"edge"` (set only if the user wants to try it) in their main Edge window; with `window.webAddresses` `"text"` (`Web addresses in replies`, `As plain text`) a session started after the change shows the address in the text's colour, still clickable. The check copies the user's `config.json` aside first and gives it back at the end, and removes no file. | A | 7.4, 9.6, 16.4 |
| W13 | `edge://policy` (any `URLBlocklist`, `BrowserSignin`, `SyncDisabled`, `WebApp*`, `Extension*` entry), `edge://extensions` in the window's profile (which extensions are forced in), and whether the window's profile is signed in and syncs its history (`edge://settings/profiles`). | A | 15.1, 15.2 |
| W14 | WSL lifetime: the lifetime script against a throwaway distribution measures the idle rule; then, with the window open and every WSL terminal closed, WSL is still running after a minute (`wsl -l -v` in PowerShell). Without the keep-alive (`"off"`) it stops. | A | 6.1 |
| W15 | Sleep: with the window open, lock or sleep the PC for a few minutes. The page recovers by itself, keys work, the terminal repaints, sessions still run. | A | 6.5 |
| W16 | WSL stop drill: `wsl --shutdown` with the window open and three throwaway sessions in it (and no real session running). The bar of 6.3 appears; after `skydeck window` the old window comes back (no second one) and says WSL restarted, and the banner offers the three; "Restore 3" brings them back into the window. Optional: with the window minimised for more than 5 minutes, whether a second window opens (5.1's named limit), and Not now survives a server restart; `resume --window` opens the window by itself; after a PC restart with the window left open, whether `skydeck window` waits. | C | 5.1, 6.3, 12.7, 11.4 |
| W17 | **Real claude**, `/tui fullscreen`: the alternate screen and the mouse mode come back after `skydeck window --restart`. | A | 7.2 |
| W18 | **Real claude**: a terminal query answered late (the server stopped for a few seconds while Claude Code starts) — does the answer leak into the prompt? | A | 7.1, 14 |
| W19 | **Real claude**: does `waitingFor` tell a permission prompt from a question? | B | 12.4 |
| W20 | Privilege management does not block or prompt for `msedge.exe`, `wsl.exe` and `rundll32.exe` (with `window.links` `"default"` the server starts it for every link) started through interop; a silent block of `rundll32.exe` shows as a link that opens nowhere with an empty key bar. | A | 2, 5.3, 6.1, 9.6 |
| W21 | **Real claude**: a turn that ends in a session that is not selected shows "finished · not seen"; selecting it for 1.5 s clears it; a permission dialog shows "asks". | B | 10.3, 12.4 |
| W22 | **Real claude**: a session started in a WSL terminal shows "running in another terminal", Resume is refused with the guard's message, and after `/exit` it resumes into the window. | A | 7.9 |
| W23 | **Real claude**: which `CLAUDE*` variables Claude Code sets for the programs it runs — print the variable names (never their values) in a session's `!env` against a plain shell's — to confirm 7.4's list. And `skydeck window` run from a session's `!` command refuses (5.1). | A | 5.1, 7.4 |
| W24 | Crash dumps: kill a stand-in keeper, and a throwaway `node` started through the launcher's `/usr/bin/python3 -I -S -c` program (soft core limit 1 byte), by SIGSEGV; does a dump appear in WSL's crash folder (`%Temp%\wsl-crashes`, or `crashDumpFolder` in `.wslconfig`)? Neither should. | A | 2 |
| W25 | A Windows program holding the port: with a small Windows program listening on `127.0.0.1:<port>` before skydeck's server starts, does the WSL server still answer from Windows on `[::1]:<port>`? If it does, a program between page and server is possible (15.3). Also: does Edge drop a service worker whose script the real server answers with 404? Answered for Chromium by the page suite (17.4, plan task 26): no, the worker keeps answering and stays registered; Edge itself is still to be checked here. | A | 15.3 |
| W26 | **Real claude**, using the alternate screen (`/tui fullscreen`, or a full-screen program it runs): `skydeck window --restart` while it is showing, compare the screen before and after, then leave the alternate screen and compare again. What a snapshot does not restore (7.2: scroll region, saved cursor, character sets) would show as a misplaced cursor or wrongly scrolled or drawn lines. | A | 7.2, 7.3 |
| W27 | With `ticketUrl` set to the user's ticket system's address and the throwaway session labelled with one of their ticket keys, the group chip shows `↗` and a click opens that ticket where links open (W12), logged in; without `ticketUrl` the chip is plain text. The check copies the user's `config.json` aside first when there is one and gives it back at the end only when the file holds no change since but the check's own line (else the user mends it by hand); when there was none, it removes the file it created; it clears the label it set. | D | 12.5, 9.6 |
| W28 | `+ PR` with a pull request of the user's own on the throwaway session: its item and its line in the pull-request dialog show its state within seconds (their `gh` login), the list's chip agrees, `skydeck show` agrees; the state agrees with what GitHub's page waits for (F32); × detaches it. | D | 12.3, 12.5 |
| W29 | **Real claude**, on two layouts (US, Czech): `l`, F2, `g`, `n`, `p` and `d` in the list; Enter saves a label, Ctrl+Enter a note, Esc twice discards a changed note; Undo in the toast brings the session back; `skydeck show <short id>` in a WSL terminal shows the same label, group and note. With changed text in the note's dialog, F5 and the keyboard's refresh key do not reload the window; if one does, the text is lost — write down which key, and report it (the reload guard of 12.9 does not hold in Edge for it). Every step uses the throwaway session and checks the header's short id or the dialog's heading first; after `d`, Undo before the next key; at the end the check clears the label, group and note it set. | D | 12.5, 12.9 |
| W30 | On the user's own sessions, without Enter: two words of a ticket in the filter, a short id's first characters, each chip, a block's card closed with ← and opened again with → (blocks are open by default from follow-up F3, drawn as cards with a selectable caption from follow-up F9), a click on a caption, the switcher opened, typed into, moved through with ↑ ↓ and closed with Esc. Whether any answer comes late enough to notice, and whether the order of the switcher is the one wanted. Then **real claude**, the throwaway session only: found in the switcher by the first characters of its short id, the highlighted item's short id checked, and Enter: it resumes into the window (its terminal shows when it runs there). Text is typed only into a field that shows its caret, and no real session is resumed, typed into or marked. | E | 12.2, 12.8 |
| W31 | Czech and US layouts in the filter's and the switcher's fields: AltGr characters and dead keys type; Ctrl+Shift+P opens and closes the switcher on both. | E | 12.8, 12.9 |
| W32 | `skydeck update` on the user's own installation, typed in a WSL terminal of the user's own with the window open: `--check` first (the list of new commits, or "up to date"; the window and the sessions stay as they are); then, only when it listed commits, the update itself: the window says for a few seconds that the server is not answering, then reloads itself; every session is there; no second window; `skydeck doctor` has no `problem` line that was not there before. It types into no session and presses no key in the window. | F8 | 16.5, 5.1 |
| W33 | **Real claude**: `skydeck install` asks whether to turn Claude Code's ← shortcut off (its section `Claude Code's ← shortcut`, the explanation, and `> Turn the shortcut off? [y/N]`); `y` sets only `leftArrowOpensAgents` to `false` in `~/.claude.json`, after a backup, and `skydeck doctor` then says the shortcut is off; in a throwaway session of the window started after it, ← on its empty prompt leaves the terminal as it is (no agent view). It changes that one key of the user's on purpose and prints neither file. | F11 | 7.9 |
| W34 | **Real claude**: the theme's Mode (Settings, Appearance; the title bar's switch before F39) in the user's Edge: `Auto`, `Light`, `Dark` — what the page and a terminal show in each, under the Windows mode of the moment and, optionally, the other one; the choice after a reload and after the window is closed and opened again, with no flash of the other theme; with Claude Code's theme "Auto (match terminal)" (looked at in `/theme`, never in its files), a new throwaway session started in each forced state picks the matching one, and whether one already running changes its theme at a switch is written down (not documented). At the end Mode, Windows' mode and Claude Code's theme are as they were. | F13, F39 | 12.1, 7.2, 9.3 |
| W35 | **Real claude**, a throwaway session started from the New form with `--model` and one more flag: the header's second line ends in those flags, in the short id's grey, after the short id, nothing else of the line moved; its tooltip says `Started with: …`; in a narrower window they are cut first; once it ended and was closed, the resume card's "Will run" has them and the header not; resumed, the header shows them again. | F16 | 12.5 |
| W36 | The new form's favourite flags on a throwaway folder: a favourite saved with the ★ is there when the form is opened again, also after `skydeck window --restart`; a session started with its chip on runs with those flags (the header's flags, F16, and `skydeck show`); removed with ×, `Undo` puts it back at its place; with a session of the user's in a group selected, the form shows that group's chip, and a click puts the name into the Group field (nothing started). It types no prompt and changes no real session. | F15, F28 | 12.6, 10.2 |
| W37 | A ticket on a throwaway session (follow-up F18): set by a whole link (`https://example.com/browse/TRY-1`, a host that opens nothing private), the header's third line starts with its chip `TRY-1 ↗`, its tooltip the address, a click opens it where links open (W12); set by a key only while `ticketUrl` is configured (else that step is skipped); removed with an empty text, the chip gone and `+ ticket` back; `skydeck show` prints `ticket:` while one is set. Every step checks the header's short id or the dialog's heading first; at the end the session has no ticket. | F18 | 12.5, 10.2 |
| W38 | A ticket's status on the throwaway session (follow-up F19), asking no real tracker: a stand-in program the owner writes in a throwaway folder (`~/skydeck-try/status`, its three lines given) answers for a `ticketStatus` rule whose `match` is `https://example.com/try/`; the ticket `https://example.com/try/TRY-1` on the throwaway session shows `TRY-1 · In Progress ↗` in blue in the header and `In Progress` in the row's small chip; the answer changed to each category and ↻ pressed in the ticket dialog: `blocked` red, `review` amber, `doing` blue, `done` green, `todo` and `closed` grey; a failure (the program made not executable) keeps the old status and its tooltip says `status not read: …`; `skydeck show` prints `ticket:` with ` · <status>`. Every step checks the header's short id or the dialog's heading first; at the end the ticket is removed, `config.json` is as it was (restored from a copy), and the stand-in is deleted. | F19 | 12.5, 12.2, 12.3, 10.2 |
| W39 | **Real claude**, a throwaway session started after the update: `d` on it while it waits shows the dialog with the keyboard on `Mark done, keep it running`, Esc changes nothing; `d`, ←, Enter ends it (`Ending the session…`, then `Ended and marked done: hidden from the list.`), the row leaves Open; with `a` it is done and not ended unexpectedly, `skydeck show` shows no such mark (so restore does not offer it); undone and resumed, its conversation is there; `d` while it works shows the warning with the keyboard on `Mark done, keep it running`, and Enter keeps it running, marked done. | F30 | 12.10, 7.7 |
| W41 | The settings screen's Advanced on the owner's own `config.json`, copied aside first: the title bar's gear opens it, `Advanced (14 more settings)` opens it, showing the file's path, `prRefreshMinutes` with its value, its default and `applies at once`, `claudeCommand` as text that `names a program`; `6` and Enter save it (`Saved: it applies at once.`, the file holds 6, `doctor` has no configuration problem, the copy `config.json.skydeck-backup` is the file as it was); `0` is refused beside the field in the file's words, the file unchanged; the old value (or `Default`) puts it back; Esc closes and the keyboard is back where it was. | F36, F39 | 12.13 |
| W42 | **Real claude**, three throwaway sessions in the window (follow-up F37): Shift+↑ and Shift+↓ move the selected one on a US and a Czech layout (issue #228: Shift+K and Shift+J move nothing), the numbers follow and Ctrl+Shift+1…3 reach the rows; Caps Lock alone moves nothing; a refusal at the top, at the last row and under a filter; follow-up F42: a fourth session of another terminal moved above a numbered one, the numbers unchanged, `/clear` in it keeps its place; `skydeck window --restart` keeps the order; follow-up F43: `/exit` in a numbered terminal gives its number up (its row under Recent without one, Ctrl+Shift+1 reaches no session), the next new session takes it, also after `Mark done, keep it running`; issue #189: with nine numbered terminals, a tenth session without a number takes the number a numbered one gives up at its `/exit`, at that number's place, also after a restart. The restore order only where W16's drill runs anyway. | F37, F42, F43, #189 | 7.6, 12.1, 12.9 |
| W43 | The update notice. First half (nothing is applied): `Check now` in the settings screen's group Updates (the gear) gives the block's line with its age and the title bar's `Update available` exactly when new commits are there; its dialog shows what is new (the notes, the folded other changes, the bottom lines; W53), with `Update now` and `Close`; `doctor`'s `update:` line; the group's choice `Check for updates` off and back; with a remote that needs a passphrase (only where the owner has one) nothing asks; with a private https remote and the Windows credential manager (only where the owner has one) no Windows dialog opens. The remote's address is put back. Second half, on the owner's own installation and only when the dialog lists commits: `Update now`, the running form, the reload, `updated to <version>`, every session still there, no second window, `skydeck doctor` as before. | F38 | 6.3, 12.1, 12.13, 16.3, 16.5 |
| W44 | The short settings screen in the owner's Edge, on the owner's own `config.json`, copied aside first: the title bar has the gear and no theme switch, and the gear looks like one (no box, no emoji) with the tooltip `Settings`; a click on it from the terminal leaves the terminal its keyboard until the screen opens; the screen shows Appearance, Links, The window and (F38) Updates with nine plain labels (from issue #184 `Copy on select` in The window; `Web addresses in replies` in Links) and `Advanced (14 more settings)` closed; Mode and Colour theme apply at once and hold after a reload; `Open links in` changed saves at once (`Saved.`, the file holds it) and is put back; a ticket address without `{key}` is refused beside the field, the text kept, the file unchanged; an unchanged ticket address left saves nothing; Advanced opens and closes by keyboard and is closed again at the next opening; Esc closes and the keyboard is back where it was. | F39 | 12.1, 12.13 |
| W45 | The tour of the window in the owner's Edge (follow-up F41): it starts by itself at the first opening after the update, over the real list; each step's region stands out and its words read well; Enter, → and ← walk it, a click on the page does nothing, Ctrl+Shift+L says `close the tour first (Esc)`; `Done` gives the keyboard back and a reload shows it no more; the key help's `Take the tour` and the switcher's `> tour` start it again and Esc ends it; an InPrivate window with `--print-url`'s address shows it by itself once, in a tab's words. | F41 | 12.9, 12.14 |
| W46 | **Real claude**, copy on select (issue #184): a drag over text in the terminal, then Ctrl+V into Notepad, gives that text; a double click a word; `Copy on select` off in Settings, a new selection leaves the clipboard with the text copied before; on again, the next selection is copied, without a reload. | #184 | 9.5, 12.13 |
| W47 | **Real claude**, follow-up F40: carry over after `/clear` in a window terminal — the bar without a click, a click on it leaves the keyboard in the prompt, `Carry over`, `×`, two clears, `c` from the list with the list changing under it, a session cleared outside the window, and an old cleared session that shows no bar (manual-checks.md, "Carry over after /clear"). | F40 | 12.6, 12.9, design 7.1 |
| W48 | The list's width in the owner's Edge (issue #192): the handle shows its cursor and tooltip on the border, a drag changes the width live and stops at 240 and 800 px and where the right side keeps 320 px; after a reload and after the window is closed and opened again the width is there with no jump; a narrower window shows less and a wider one the kept width again; a double click gives 400 px back, also one with a slight slip; the list's scroll bar right beside the border scrolls the list and leaves its width; a drag with `Focus: terminal`, over a throwaway session's terminal, leaves the keyboard in the prompt and types nothing into it; the terminal fits its new width; a browser tab (`--print-url`) keeps its own width. At the end a double click puts 400 px back. | #192 | 12.1, 12.9 |
| W49 | **Real claude**, issue #188 part 1: a throwaway session resumed from its card's `Other flags…` with another `--model` — the field filled with the flags it was started with, `f` from the list, the header showing the new flag once Claude Code has started, a plain `Resume here` keeping it (manual-checks.md, "Resuming with other flags"). | #188 | 12.6, 12.9, design 7.6 |
| W50 | **Real claude**, follow-up F44: Parked on throwaway sessions — `k`, the toast and Undo; the number freed and taken by a new session, and the lowest free one back under Open; a prompt brings it back, a key typed and not sent does not; `skydeck park` and `skydeck unpark` in W show within seconds; a parked session that asks shows its mark, sends no notification and Ctrl+Shift+J passes it; `skydeck window --restart` keeps it parked without a number; `k` on a running session asks first (the dialog "Park", the keyboard on its End button when idle, on Keep with a warning while it works), `End session and park` ends it and lists it under Parked, not running, and resumed from its row it stays parked; words with a `k` typed into the list end nothing; after `k` the selection is on the next row and the list has not moved, three `k` in a row park three sessions and nothing is typed into the session the selection moved to; `k` on a row under Parked brings it back, still selected and in view; `/clear` in a parked session; `k` on a US and a Czech layout (manual-checks.md, "Parked"). | F44 | 7.6, 12.1, 12.4, 12.9, 12.15, design 7.1 |
| W51 | **Real claude**, issue #166 with part 2 of #188: a throwaway session restarted from the header's `Restart` and with `r` — the keyboard on Cancel, `Restarting…`, the same conversation, the same number and place, not done, no notification —, then with `Other flags…` and another `--model`, the header showing it once Claude Code has started, a plain restart passing it on (manual-checks.md, "Restarting a session from the window"). | #166, #188 | 12.5, 12.10, design 7.6 |
| W52 | How often the window checks for a newer skydeck by itself (follow-up F38's choice, the owner's decision of 2026-11-24): Settings' `Check for updates` shows the setup's value and its four words in order; `Every 15 minutes` saved, and a check by the clock within 16 minutes of the last one without a click; `Every day` makes none in twenty minutes; `Off` and `Check now`; the setup's value put back (manual-checks.md, "How often updates are checked"). | F38 | 10.1, 12.13, 16.5 |
| W53 | The update dialog's notes of what is new in the owner's Edge, on the owner's own installation, at the first update after this change that brings a note (nothing is applied): the notes' titles heavier and their text under them, a code run in the terminal's font, the fold of the other changes opened and closed by a click, Enter and Space and folded again at the next open, the Tab round, the database note when there is one, the bottom lines; both schemes and the owner's colour theme read well; a window lower than the dialog scrolls its body with the heading and the buttons in view; `skydeck update --check` lists the titles under `what is new:`. | the notes of what is new | 12.1, 16.5 |
| W54 | The version number on the owner's own installation, after the workflow Version made its first tags: the tags in the checkout (`git tag --list 'v*'`); `skydeck --version` and doctor's first line `0.9.<n>[+<k>] (<id>, <date>)`, the nearest version tag of HEAD; Settings' group Updates `skydeck 0.9.<n>` above its last check; with commits listed, `skydeck update --check`'s first line and the dialog's bottom line `<version> → <version> on origin/main` with the ids, a note brought making the next minor; and, when the owner wants the update, the running form and `updated to <version>`; the workflow's run in GitHub's Actions (manual-checks.md, "The version number"). | the version number | 12.1, 12.13, 16.5, 17.5 |
| W55 | **Real claude**, the mark unread on throwaway sessions: `e` and the header's `Unread` / `Read`, the bar, the line `marked unread · <age>`, the count and `(n) skydeck`, no notification; the mark stays while the window stays on the session, loses and regains the focus and reloads, goes when the selection comes back to it after 1.5 s and at a typing; a turn that ends meanwhile shows `finished` and notifies; a session that asks and one marked done are refused in the toast; `skydeck window --restart` keeps it; `e` on a US and a Czech layout (manual-checks.md, "Marked unread"). | the mark unread | 10.2, 12.4, 12.5, 12.9, 13 |
| W56 | **Real claude** and the owner's own login shell, a session's shell on a throwaway session (issue #199): Ctrl+Shift+S in Edge's app window opens it under the terminal and Edge takes nothing of the chord; `echo $0` shows the login form and the profile was read; hidden with a command running and shown again with its output; the bar dragged, the height kept over a reload, a double click back to a third, a window too low for both, made high again with Win+↑ (the keyboard goes back to the session's terminal); a program that asks a hidden question; a `claude` started in it reads as running in another terminal; `r`, `skydeck window --restart` and `skydeck update` keep it with its screen and the same pid; End session ends it and its background and foreground jobs, in bash and in zsh, and what a `nohup` job does is written down (manual-checks.md, "A session's shell"). | #199 | 7.10, 8.2.6, 12.5, 12.6, 12.9, 12.10 |
| W58 | The owner's own login shell and its real startup files, and a real Update now (issue #234): no bar and no `doctor` line at first; a line appended to the shell's main startup file raises the bar within a minute, with that file's name, the date the environment was taken and the command, and `doctor`'s line after its environment line; closed, a new line and a new session at once bring it back before the minute, and the new session lacks the variable; closed, it stays closed over a reload, in a second window and over Update now, after which `doctor`'s environment line still gives the time the environment was taken; `skydeck window --restart` from a NEW terminal takes it away with no click, and the next session has the variable; the switch in Settings takes it away and brings it back at once. The check copies the startup file aside first and gives it back at the end. | #234 | 5.2, 12.1, 12.13, 16.3, 16.5 |
| W59 | **Real claude**, throwaway sessions (issue #236): with the older `SessionStart` entry `doctor` has its `info` line and a session in the window is told nothing; `skydeck install` asks `Replace it?`, a no keeps the entry and the install succeeds, a yes leaves one entry per event; then a session in the window is told the sentence at a first start, after a resume, after `/clear` and after a compaction, nothing new shows in its normal view, and the session and its shell have `SKYDECK_WINDOW=1`; a session in a plain terminal is told nothing; with the setting off a new session is told nothing and has `quiet`, a running one keeps `1`; `hook.log` gains no line (manual-checks.md, "What a session in the window is told"). | #236 | 7.4, 16.4; design.md 5.1, 14 |
| W60 | **Real login shell**, a throwaway session (issue #235): a server started from a terminal without a variable; a terminal that has it gets `doctor`'s `this terminal has 1 variable …` line and `skydeck window`'s line once, a second run silent; a variable added to the startup file is named inside the window by `doctor`'s `a fresh shell has …` line within 10 s, from a session and from its shell, whose terminal keeps its foreground; a startup file that waits gives the names or the "did not finish" line, never a hang, and leaves no process; `server.log` holds no value; after the startup file is restored and the server restarted, no line (manual-checks.md, "The variables the window's server lacks"). | #235 | 5.1, 5.2, 15.5, 16.3 |
| W61 | The owner's own login shell in a throwaway session's shell (9.6): a link whose text differs printed on the terminal's first row; its first Ctrl+click shows the bar over it with `Open` before the ×, in the look of the page's other buttons, and the bar no higher than before; a click on Open opens the link once where links open (W12), the bar goes and the keyboard stays in the shell; the next Ctrl+click shows the bar again; with two links, Open opens the one the bar names; the × opens nothing (manual-checks.md, "A link's bar and its Open"). | the link's Open | 9.6, 12.6 |

Checked by tests rather than by hand (17.4): that xterm.js 6.0.0 sends nothing for a
Ctrl+Shift+letter, that a paste with Ctrl+V gives a bracketed paste and no `\x16`, that the page's
terminal answers no query, and that colours survive the content security policy.

## 19. Staged delivery

Each stage is a set of pull requests (design 15) and is usable on its own: after stage A the window
is a working tool. B, C and D each add to A without depending on one another. E uses B's
attention and C's restore when they are there and works without them: its switcher then ranks
open sessions, sessions that are not running and done ones, and offers no restore.

**Stage A — the window.** The smallest slice that removes the user's pain: one place to see the
sessions and to switch between their real terminals.

- `skydeck window` with `--print-url`, `--new-window`, `--restart`, `--stop`, `--new-secret`;
  `skydeck serve`; the lock, `server.sock` and its `ping`, `status` and `shutdown`; Edge and the
  profile folder; launch tokens; the keep-alive and the interop link; the server-gone bar and
  reconnect (5, 6, 8.3).
- The keeper, the screen side, the protocols, authentication (7, 8, 15).
- The list with its three sections and rows (12.1, 12.2; design 7.3's chip; no stacks). Rows and
  the title bar show states only — `working`, `waiting`, `running`, `not-running`, "running in
  another terminal", "starting…" — and the counts per state; "needs you" and "finished" come with
  B. The read-only header (title, group, state, directory, short id, chip). The footer's "show"
  and the list key `a` show done sessions.
- Terminals in the window: attach and switch by click, Ctrl+Shift+1–9, Ctrl+Tab and Ctrl+Shift+O,
  Ctrl+Shift+L; the keys of 9.1, find (9.7), links (9.6), the clipboard (9.5); the ended bar; the
  card for sessions running in another terminal; the key help.
- Every key of 12.9 is the window's from stage A on, also those whose action comes in a later
  stage, so that a key never means Edge's action in one stage and the window's in the next:
  Ctrl+Shift+J (B), Ctrl+Shift+P (E) and, in the list, `l`, `g`, `n`, `p`, `d` and F2 (D) are
  cancelled and show `<key>: comes in a later stage` in the key bar; the key help lists them as
  coming later.
- Resume into the window (resume card, Enter, double click) and New (12.6), through the shared code
  of 11.1.
- Design 7.4's filter (`/`).
- Configuration, `doctor`, `install` and `uninstall` changes (16) — `terminal` gains `"window"`
  only in C — vendored files, CI (17.5).
- Manual checks W1–W10, W12–W15, W17, W18, W20, W22–W26.

**Stage B — attention and notifications.** Migration 2 (10.2), turn ends (10.3), seen, the three
reasons and their marks (12.4), Ctrl+Shift+J, the title bar's `needs you` count and `(n) skydeck`,
desktop notifications (13). Checks W11, W19, W21, and W3's title `(n) skydeck` on the taskbar
button.

**Stage C — restore in the window.** The restore banner (12.7) and restore run by the window's
server, one at a time (11.3); the commands' `--window`, configuration `"terminal": "window"` with
`restore`, the interactive list's `R` and `doctor`'s `terminal` line (11.4, 16.3, 16.4), and
`POST /resume`, `/new` and `/restore` (8.3, 11.4); `show`'s `(in the skydeck window)`. Also three
settlements that the plan of stage C added (its C19, C20 and C24): a renewal of a resume lock keeps
the mark of its take, so that restore in the window can renew the lock of a window terminal (7.3,
7.8; design.md 7.6); the server keeps a mark in the store while windows are connected, so that
`skydeck window` after a WSL restart, a crash or `--stop` waits for the old window instead of
opening a second one (5.1, 10.2); and a start of a session is refused while the program of its lost
terminal may still run (7.5, 7.8). Check W16.

**Stage D — header editing and pull-request detail.** Label, group, note, done and undone, `+ PR`
and removing one, in the window (12.5) with the Undo toast; the window's chip (12.3), the header's
one line for the pull requests and the pull-request dialog that lists each on a line of its own;
the list keys `l`, `g`, `n`, `p`, `d` and F2; the ticket link of
the group chip and `ticketUrl` (12.5, 16.4; the details
ruled by the lead). Also two parts of 12.5 that no stage named before (plan D's D11): ↻
in the pull-request dialog, which reads the session's pull requests now (`pr-refresh`, 8.2.3), and
the header's "opened <time> · last active <age>" with where the title comes from. Checks
W27–W29.

**Stage E — search.** Several words and the short id in the filter, done sessions while filtering,
the chips, the quick switcher Ctrl+Shift+P, the blocks of one group (12.2, 12.8; in Recent and Earlier until follow-up F3, in every section and open by default since, drawn as cards since follow-up F9). The
page's own icon (12.12). Checks W30, W31, and W3's icon on the taskbar button.

## 20. Left out of step 2 on purpose

- **A native window program.** The window research ranked: (1) the Edge app window, chosen; (2) a
  WebView2 host in C#, built on the PC with the `csc.exe` that ships with Windows — one unsigned
  program, and whether a managed PC runs it is unknown (privilege-management software
  may stop it); (3) Electron, Tauri or Wails — the same unsigned-program question with more weight
  or toolchains (the official Electron build is not signed). A native host stays a later option on
  top of the same server and page. A WebView2 window hosted through PowerShell is **not an option
  at all**: choosing it because it passes under application control that would stop the same
  program as an exe would be working around an organisation's control, not being allowed.
- **A Linux window through WSLg** (design 13: it vanishes with WSL, scales badly on mixed-DPI
  screens, and has a known input freeze after sleep).
- **Other ways to hold terminals**, as the terminal research ranked them: one Node.js holder with
  node-pty for all terminals (the same fidelity, but a crash or an update of that holder ends every
  session; Microsoft's node-pty has no Linux prebuilt binary); tmux in control mode (the program's
  terminal is tmux, a reconnect is not exact, two width models); tmux attached through a pty (no
  scrollback in the page); a bounded byte log (scrollback lost); `script` (cannot resize); Claude
  Code's own `--bg` and `claude attach` (attached sessions render fullscreen, background sessions
  move into a worktree). A node-pty keeper where python3 is missing is a later option.
- **Showing or taking over a terminal started elsewhere** (7.9), and jumping to its WezTerm tab
  (`wezterm cli activate-pane`, untested).
- **An XTVERSION answer** until W5 decides; the **kitty keyboard protocol** and `modifyOtherKeys`
  (xterm.js 6.1, re-evaluated when it is released); **WebGL rendering**.
- **A leader key.**
- **Turn hooks** (`Stop`, `UserPromptSubmit`, `Notification`): 10.3.
- **Turn ends while no server runs** (10.3).
- **A "by ticket" view, more than nine slots.** Since follow-up F37 the user reorders Open by key
  (12.9), since follow-up F42 every row of it, since issue #189 a freed number goes to a terminal
  that has none (7.6), and since issue #179 a session or a group is dragged with the mouse or a pen
  (12.9); dragging by touch (a long press), a drop that makes a session join a group, sort modes
  and reordering Recent or Earlier are left out.
- **Stopping a session from the window** (principle 6).
- **Carrying fields over after `/clear` without asking** (follow-up F40: no setting for it), an
  offer after a fork, a copy or an in-session `/resume`, and undoing a carry over (the old session
  keeps its fields, and each field is edited as before).
- **Bells and program notifications** (OSC 9, OSC 777).
- **More of a session's shell** (issue #199, 7.10): a shell without a session; several shells or
  tabs of shells per session; a shell as a row of the list, with a number or a mark of its own; a
  mark or a notification when a command in a hidden shell ends; changing the shell's height by
  keys; restoring a shell after WSL stopped; a command of the command line for it; an act that ends
  a shell (only `exit` and its session's end do); a setting for which shell runs.
- **Rotating the secret by itself** (`--new-secret` does it on request).
- **A Start-menu shortcut — proposed, needs the user's agreement.** `skydeck window --shortcut`
  would write `skydeck.lnk` into the user's Start menu, running `wsl.exe -d <distribution> --exec
  <checkout>/bin/skydeck window`, so that the window, and WSL with it, can be started from Windows
  after a restart. It is a write on the Windows side (2), so it is built only after the user agrees,
  and only as that explicit command, never by `install`. (Edge's own "install this site as an app"
  writes nothing for skydeck, but cannot start WSL.)
- **Several users, other machines, macOS** (design 16).

## 21. Facts this design relies on

Status: **verified** here with prototypes and a stand-in program (never the real `claude`);
**documentation** (page given); **inferred**; **UNVERIFIED** (a manual check settles it, 18).
"The terminal research", "the window research" and "the UI research" are the three step 2 research
tracks of 2026-11-13; their prototypes and evidence are kept with the research notes.

| Fact | Status |
|---|---|
| A busy Claude Code session's live-session file changes `status` from `busy` to `idle` when the turn ends, and is `waiting` while a dialog is open. | observed in step 1 (design 14) |
| The input of the `Stop` hook carries `last_assistant_message`, the final assistant text of the turn. | documentation (code.claude.com/docs/en/hooks, read 2026-11-13) |
| When the owner of a pty's master ends, the program gets SIGHUP and exits; for Claude Code that fires `SessionEnd` with reason `other`. | verified with a stand-in (terminal research T6); Claude Code's side observed in step 1 (design 14) |
| A python3 keeper's output equals node-pty's cell for cell; snapshot plus tail rebuilds the screen exactly (every viewport cell, colour, attribute, 119 scrollback lines, wrap flags, modes, after two resizes; after SIGKILL of the screen side with 9 unparked records including a resize, no query answered twice, exit status delivered). Keeper about 12 MB. | verified (T1, T4, T10) |
| `@xterm/addon-serialize` 0.14.0 restores modes 1, 66, 2004, 4, 6, 45, 1004, 7 and mouse modes 9/1000/1002/1003, but not cursor visibility (25), SGR mouse encoding (1006), the cursor style or OSC 8 link ids; the cursor lands one column left when the last row is full width. | verified |
| `@xterm/addon-serialize` 0.14.0's `_diffStyle` writes SGR 22 both for "bold off" and for "dim off", and 22 turns off both: a dim cell followed by a bold one serialises as `1;22` and the bold is lost; bold and dim followed by only one of them loses that one too. It serialises the alternate screen as if the pen were the default, so after a pen is set the alternate screen's cells take it; above a blank row before a wrapped one its wrap trick writes CUF 0 and CUB 0, which move one column, and leaves a stray `-`. All three unfixed on xterm.js's master on 2026-11-13 (the first patched in the vendored bundle, the other two corrected on the addon's output, 7.2). An alternate-screen line marked wrapped comes back unwrapped; with DECAWM off a wide character overwritten at the right margin is serialised one column too wide; `38;5;n` with n below 16 comes back as the 16-colour form. Nor does it restore modes 2026, 20 and 1016, mode 12, the scroll region, the saved cursor, the character sets or tab stops. Rows erased with a background colour below the last row with content come back with the default background (it serialises rows only up to the last with content or the cursor's row); an erased cell left in inverse video by overwriting half a wide character comes back without it (it writes `CSI 1 C` for it); the underline's style and colour are not kept. | verified (task 12; the last three in task 33) |
| `@xterm/xterm` 6.0.0's Linkifier forgets the link under the pointer when the pointer leaves the terminal, but not the cell it was over, and looks for a link only when that cell changes: a pointer that leaves (over a bar of the view) and comes back to the same cell finds no link, and a click there activates nothing; after a resize it keeps the cell too, so a pointer that stays in it finds no link either. Unfixed on xterm.js's master on 2026-12-04; patched in the vendored bundle (16.6). | verified (page tests: the second Ctrl+click of 9.6 after the pointer went over the bar, and after a resize under the pointer) |
| xterm.js 6.0.0's parser keeps the state that joins a character to the grapheme cluster before it (`precedingJoinState`) across writes; an executed control, a CSI, an ESC sequence and the end of an OSC or DCS reset it. | read in xterm.js 6.0.0's source, verified with the vendored bundle (task 33) |
| xterm.js 6.0.0 logs to the console (`console.error` and the rest, prefixed `xterm.js: `) at its default log level `info`: a parsing error, which a program's malformed sequence causes (a character above U+009F inside an APC, after ESC), prints the character's code, the parser's state and the parameters. With `logLevel: 'off'` it prints nothing. | verified with the vendored bundle (task 33) |
| xterm.js 6.0.0's terminal has an internal `_core.writeSync` that parses a write at once, the same chunk as `write` without its timer; it warns that it "will be removed soon". The tests of the snapshot's seam (stage A's plan, task 33) parse through it, thousands of snapshots per sweep; a test fails clearly when an upgrade removes it. | verified with the vendored bundle (task 33) |
| xterm.js 6.0.0 reports a cell or pen that carries an OSC 8 link as underlined (`isUnderline`, for its dashed link underline); `getUnderlineStyle` is non-zero only for a real SGR 4. | read in xterm.js 6.0.0's source, verified with the vendored bundle (task 33) |
| xterm.js 6.0.0's parser, where it differs from the VT500 diagram: an ESC ends an OSC or a DCS at once (its handler runs) and begins a new sequence; a C1 control inside a string leaves for the ground state or a new sequence without ending the string; a character above U+009F ends an ESC sequence, a CSI or DCS head and SOS, PM or APC; a DEL in a DCS payload reaches the handler only inside a run that began in the same write (its read-ahead loop), although its table ignores DEL there. Its UTF-8 decoder loses a character cut between two writes after a continuation byte 0x80. | read in xterm.js 6.0.0's source; the parser verified against the vendored bundle (task 33) |
| xterm.js 6.0.0 in the browser leaves synchronized output (mode 2026) by itself: a held-back refresh starts a 1-second timer that turns the mode off and renders. The headless terminal has no renderer and keeps the mode until `?2026l`, RIS or DECSTR. | read in the vendored bundles (task 12) |
| A headless terminal with 10,000 lines of 120 columns is about 25 MB; serialising it 145–166 ms (1.24 MB); the last 1,000 lines 18–41 ms; parsing about 10 MB/s. | verified |
| The headless terminal answers DA1, DA2, DECRQM 2026, CPR, DSR and DECRQSS; it cannot answer OSC 10/11; xterm.js 6.0.0 has no XTVERSION answer. Starting the program before a screen side is connected makes its first probe time out and swallow the first keys. | verified (T9) |
| xterm.js 6.0.0 sends `\r` for Shift+Enter; Ctrl+J inserts a newline in Claude Code in every terminal. | verified (xterm.js) / documentation (Claude Code terminal setup page) |
| On WSL Claude Code pastes an image on Ctrl+V and Alt+V, reading the Windows clipboard itself through a Windows program; a dead `WSL_INTEROP` breaks it. | inferred (strings in the Claude Code 2.1.323 binary) |
| `/run/WSL/1_interop` exists on a WSL machine with systemd on; a symbolic link to a live interop socket works as `WSL_INTEROP` for processes that outlive their terminal. | first part verified; second UNVERIFIED (W7) |
| Claude Code recognises xterm.js only from an XTVERSION reply starting `xterm.js` (or `TERM_PROGRAM=vscode`) and then changes wheel scrolling, glyph-atlas resets and link clicks. Under tmux it turns off synchronized output and its extended-keys path. | inferred (strings in the binary) |
| Claude Code measures widths with `Bun.stringWidth(…, {ambiguousIsNarrow: true})`; `addon-unicode-graphemes` 0.4.0 gives VS16, ZWJ and skin-tone sequences two columns. | inferred (binary) / verified (addon) |
| A hand-written RFC 6455 server on `node:http` of about 100 lines passes frames from 0 bytes to 1 MiB, fragments, ping and pong, close codes, invalid UTF-8 (1007), unmasked frames (1002), and refuses a wrong token or Origin. | verified (T7, with `ws` 8.23.0 as the client) |
| In a Chromium `--app` window no key is reserved: every key reaches the page first, and `preventDefault` cancels the browser's action. | verified in Chromium's source (window research) |
| In an Edge 157 app window with its own profile folder, every chord of the key test reached the page and was cancelled by it: Ctrl+W, N, T, Shift+T, Tab, Shift+Tab, R, P, F, L, J, H, O, B, G, D, U, K, E, Z, S, Q; F5, F10, F11, F12; Ctrl+Shift+V, N, W, I, S, E, Y, M, O; Ctrl+PageDown; Alt+Left, Alt+B, Alt+F, Alt+V; and Alt+F4, after which the window stayed open. Alt+Space did not reach the page (Windows keeps it for the window menu). The page loaded once and never reloaded (164 key presses, one load); `display-mode` was `standalone`; it was a secure context. | verified on a Windows PC, 2026-11-13 |
| In a normal tab the browser keeps Ctrl+W, Ctrl+F4, Ctrl+Shift+W, Alt+F4, Ctrl+N, Ctrl+Shift+N, Ctrl+T, Ctrl+Shift+T, Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+PgDn and Ctrl+PgUp. A page never sees Alt+Tab or Win chords. | verified in Chromium's source; not tested in Edge (W2) |
| `http://127.0.0.1:<port>` is a secure context (verified on a Windows PC, 2026-11-13): Notification and the async clipboard are allowed; notification permission is per origin and profile. Whether a managed PC lets notifications and clipboard writes through is not tested yet (W6, W11). | documentation |
| An app window's taskbar identity is made of an app name generated from the address's host and path (`GenerateApplicationNameFromURL`: host, `_`, path; no port) and the profile path. | verified in Chromium's source (review, 2026-11-13); whether Edge shows skydeck's icon is W3 |
| xterm.js 6.0.0 sends nothing for Ctrl+Shift with a letter and then does not cancel the key (it builds the control byte only without Shift); for a plain Ctrl+V it sends `\x16` and cancels the key, so the browser does not paste unless the custom key handler returns false. | verified in xterm.js 6.0.0's source (`Keyboard.ts`, `CoreBrowserTerminal`) |
| xterm.js 6.0.0's paste handler sends the pasted text and empties its hidden textarea, but does not cancel the paste event, so the browser then puts the whole text into that textarea: after a paste of 10 MiB in headless Chromium the page sent its input at about 0.4 MB/s and answered a script in seconds; with the paste cancelled after xterm.js took it (the first fix; the page now takes the paste itself, 9.1), the same paste reached the server in under a second (plan task 28). | verified (headless Chromium 1223; the bundle's `handlePasteEvent`) |
| xterm.js 6.0.0 wraps pasted text unfiltered (`ESC [ 2 0 0 ~`, the text, `ESC [ 2 0 1 ~`): a pasted text that holds `ESC [ 2 0 1 ~` ends its own bracketed paste, and what follows reaches the program as typed keys, Enter included. | verified (headless Chromium 1223; plan task 28's review 2) |
| xterm.js 6.0.0's DOM renderer writes its colours, cursor and selection rules into `<style>` elements it creates at run time: under `style-src 'self'` a red cell renders black; with `'unsafe-inline'` it renders red. | verified in headless Chromium (review, 2026-11-13) |
| In Edge 157 on Windows, xterm.js 6.0.0's DOM renderer with a font list that names "Segoe UI Symbol" draws every emoji from that font, which has a glyph of one colour for each (🔴 🟠 🟡 ⚪ grey, 🤷 👨), and a ZWJ sequence as its parts squashed into its two cells; without it Windows' fallback draws emoji in colour and ZWJ and skin-tone sequences as one picture, and `⏺ ⎿ ⏵ ✻ ✓ ⚠ ●` in the cell's colour; with "Segoe UI Emoji" ahead of "Segoe UI Symbol", `⏺ ⚠ ❤` are colour emoji. Flags (🇺🇳) are two letters on Windows either way. | verified (headless Edge 157, Windows fonts, 2026-11-21; #154) |
| On WSL a crashing process's core dump is piped to WSL's crash collector (`core_pattern` is `\|/wsl-capture-crash …`), which keeps up to `maxCrashDumpCount` (default 10) dumps in `crashDumpFolder` (default `%Temp%\wsl-crashes`). A non-dumpable process (`PR_SET_DUMPABLE` 0) produces no dump, piped or not. For a piped dump the kernel ignores a core limit of 0 and aborts only on a soft limit of exactly 1 byte (`fs/coredump.c` of Linux 6.6). | `core_pattern` verified; documentation (learn.microsoft.com/windows/wsl/wsl-config, `prctl(2)`); kernel source read for 6.6 in review; 6.18 UNVERIFIED (W24) |
| `/run/user/<uid>` outlives the user's last terminal only when the user lingers; on one machine the user does. | verified |
| The keeper's code needs python3 3.9 or newer (`os.waitstatus_to_exitcode`); it was run on 3.12 only. | inferred (3.9) / verified (3.12) |
| The Web Crypto flow of 8.2.2 works in Chromium: HKDF-SHA256 from the token, AES-256-GCM `unwrapKey` into a non-extractable HMAC key, a proof equal to Node.js's HMAC over the same bytes; `exportKey` fails; the key survives a round trip through IndexedDB and still signs; the page is a secure context. | verified in headless Chromium (review, 2026-11-13) |
| `@xterm/addon-search` 0.16.0 was published with xterm.js 6.0.0 (2025-12-22) and is its latest release. | documentation (npm registry, 2026-11-13) |
| `CLAUDECODE` is set in the environment of a command a Claude Code session runs. | verified (one machine, 2026-11-13) |
| Which `CLAUDE*` variables Claude Code sets for the programs it runs, beyond `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_CODE_SESSION_ID` and `CLAUDE_PID`. | UNVERIFIED (W23) |
| `msedge.exe` started while an Edge on the same profile folder runs hands off and exits at once. | verified in Chromium's source |
| Started through interop with stdio ignored and a Windows working directory, a Windows program shows no console window. | verified in WSL's source |
| A WSL distribution stops `instanceIdleTimeout` (default 15 s) after its last Windows client exits; Linux background processes and systemd do not count; the VM stops `vmIdleTimeout` (default 60 s) after the last distribution. `.wslconfig` `[general] instanceIdleTimeout=-1` keeps it. | verified in WSL's source; not measured (W14) |
| A `wsl.exe` started from inside WSL through interop counts as such a client. | UNVERIFIED (W14) |
| In WSL's NAT mode a port bound to `127.0.0.1` inside WSL is reachable from Windows. From an Edge app window on a Windows PC, `http://127.0.0.1:<port>` in WSL answered 132 pings of 132, in about 7 ms. | documentation; verified on a Windows PC, 2026-11-13 |
| An Edge window started through interop survives a WSL stop. | inferred (W16) |
| WSL can hang after hibernation (issue #8696); new `wsl.exe` sessions can time out on WSL 3.0.3 (#42006). | documentation (WSL issues) |
| On one Windows PC: the Edge WebView2 runtime is installed; WSL 3.0.5 with systemd, no `.wslconfig`, NAT networking, interop on; python3 3.12. Whether a managed PC runs unsigned programs from user folders is unknown. | verified (read-only look under `/mnt/c`) |
| Sessions started in another terminal cannot be shown: their pty master belongs to that terminal; `reptyr` needs ptrace (`ptrace_scope` is 1); reading `/dev/pts/N` steals input. | verified |
| `←` on the empty prompt of a session started in a terminal backgrounds it into a session with a new id, run under a `claude bg-pty-host` re-parented to init (outside the terminal's process tree), and opens agent view in the terminal; `leftArrowOpensAgents` `false` in the global config file turns that shortcut off for sessions started later; `--settings` cannot set that key (7.9; design.md 14). | documentation (code.claude.com/docs/en/agent-view and the settings reference, 2026-11-17); the process tree and the new id observed (Claude Code 2.1.311, follow-up F11) |

