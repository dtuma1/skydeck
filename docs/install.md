# Installing and using skydeck

New to skydeck? Start with [quick-start.md](quick-start.md): from nothing to using it in about ten
minutes. This guide is the complete reference: the prerequisites, the install, what the install
changes, the configuration, the window, updating and uninstalling. The design is in
[design.md](design.md) (the window: [design-step-2.md](design-step-2.md)).
[manual-checks.md](manual-checks.md) is the maintainer's checklist, not a guide.

Commands are shown as typed. Paths such as `/home/you/...` are examples: skydeck prints yours.

## Is skydeck tied to WezTerm?

No. skydeck works in any terminal. Only one thing needs a terminal program: starting a session in a
**new tab**.

| What you do | Needs terminal support? |
|---|---|
| Recording sessions (the hook) | No. It is a Claude Code hook. It records a session whatever terminal `claude` runs in. |
| `skydeck`, `ls`, `show`, `label`, `group`, `note`, `done`, `undone`, `park`, `unpark`, `pr ...` | No. They read and write skydeck's own database and call `gh`. |
| `install`, `uninstall`, `doctor` | No. (`doctor` runs a WezTerm check only when the configuration says `"terminal": "wezterm"`.) |
| `resume`, `new`, `restore`, and `R` in the interactive list | They start `claude`. By default they do it in the terminal you are in: skydeck ends and `claude` takes its place. That works in any terminal. With `--window` (`resume`, `new`) or `"terminal": "window"` the window's server starts it in the skydeck window instead ("Starting sessions in the window from a terminal (stage C)"). |
| Starting a session in a **new tab** (`--tab`, or `"terminal": "wezterm"`) | Yes. WezTerm is the only terminal skydeck can open tabs in. There are two adapters, `here` and `wezterm`, in `src/terminals/`. |

What WezTerm adds is tabs: `resume --tab`, `new --tab`, `R` in the list, and `restore`, which brings
back several sessions at once in tabs (three at a time).

What happens without WezTerm, with the default `"terminal": "here"`:

- `skydeck resume <ref>` and `skydeck new` run `claude` in this terminal. `--here` does the same
  whatever the configuration says.
- `skydeck restore` resumes the first selected session in this terminal. For each of the others
  it prints a line that names the session and, under it, `skydeck resume <full session id> --here`,
  to run in another terminal (`--dry-run` shows the real `cd ... && claude --resume ...` lines
  instead). After the hand-off the exit status is `claude`'s own; when some session could not be
  resumed, one line `skydeck: <n> of <m> selected sessions could not be resumed; see above` says
  so before `claude` takes over.
- `--tab` opens nothing. It prints the command to run by hand, and exits 1.

What happens when WezTerm is configured but cannot open the tab (no WezTerm window is open,
`wezterm` is not found, or it exits with an error): `resume` and `new` print the command to run by
hand and exit 1. `restore` reports that session as failed. If WezTerm does not answer within 10
seconds, a tab may have opened anyway; skydeck then prints no command (running it could resume the
session a second time) and tells you to run `skydeck` again to see whether the session is running.
The commands skydeck prints are quoted for `sh`, `bash` and `zsh`; `fish` is not covered.

See "WezTerm on WSL" below for the configuration.

The window of step 2 needs no terminal program either: it is an Edge window on the Windows side,
and every session started in it — also by `resume --window`, `new --window` and, with `"terminal":
"window"`, by `restore` and `R` — runs in a terminal of skydeck's own (see "The window (step 2)").

## Prerequisites

- **Linux, or Windows with WSL2 (Ubuntu).** skydeck reads `/proc`. Native Windows and macOS are not
  supported. On Windows, run everything below inside the WSL distribution.
  `skydeck install` refuses on a system skydeck cannot work on (one without
  `/proc/sys/kernel/random/boot_id`), macOS included for now, and changes nothing there.
- **Node.js 24.12 or newer.** Check with `node --version`. If there is none, or the default `node` is
  older, see "On a fresh WSL" below, and "Install", step 2, for a newer one beside an older default.
  skydeck has no runtime dependencies.
- **Claude Code, installed on this Linux side and started at least once**, so that `~/.claude`
  exists. skydeck relies on the file formats of Claude Code 2.1.3xx (design section 14).
- **`git`** to clone the repository.
- **`gh`, the GitHub command line, logged in** (`gh auth login`; check with `gh auth status`), only
  for the status of pull requests and GitHub issues; the clone does not need it. Without it
  everything else works; pull requests stay "not fetched" or show "can't read", and `skydeck doctor`
  reports a problem.
- **WezTerm, optional.** Only for tabs; see above.
- **For the window only: python3 3.9 or newer and Microsoft Edge.** python3 from the distribution
  (Ubuntu ships it) inside WSL, and Edge on the Windows side. The commands do not need either. See
  "The window (step 2)".

The hook uses `sh`, `date`, `cat`, `base64`, `mkdir` and `mv`, which a standard Ubuntu has.

## On a fresh WSL

Skip what you already have. Do this before the first `bin/skydeck` command, which needs Node.js.

`git` and `curl`, from Ubuntu's own packages, and `python3` for the window:

```sh
sudo apt update
sudo apt install git curl python3
```

Node.js 24 with nvm (the version number in the URL is nvm's latest release as of this writing; see
github.com/nvm-sh/nvm for the current one). Open a new terminal when the script has finished, so
that `nvm` is loaded:

```sh
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.41.0/install.sh | bash
```

Then, in the new terminal:

```sh
nvm install 24
node --version
```

`node --version` should print `v24.12.0` or newer. The first version nvm installs becomes the default
of new terminals; when you already had another default, `nvm alias default 24` changes it. With a
default of 24.12 or newer you never need `SKYDECK_NODE`.

`gh` (only for the status of pull requests and GitHub issues), from GitHub's own apt repository
(the commands of cli.github.com's Linux instructions), and then the login:

```sh
(type -p wget >/dev/null || (sudo apt update && sudo apt install wget -y)) \
	&& sudo mkdir -p -m 755 /etc/apt/keyrings \
	&& out=$(mktemp) && wget -nv -O$out https://cli.github.com/packages/githubcli-archive-keyring.gpg \
	&& cat $out | sudo tee /etc/apt/keyrings/githubcli-archive-keyring.gpg > /dev/null \
	&& sudo chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg \
	&& sudo mkdir -p -m 755 /etc/apt/sources.list.d \
	&& echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" | sudo tee /etc/apt/sources.list.d/github-cli.list > /dev/null \
	&& sudo apt update \
	&& sudo apt install gh -y
```

```sh
gh auth login
```

`gh` asks a few questions; skydeck needs only that `gh auth status` says it is logged in.

Claude Code itself: install it as Anthropic's setup page describes (code.claude.com/docs/en/setup;
for Linux and WSL it gives `curl -fsSL https://claude.ai/install.sh | bash`), and run `claude` once.

## Install

**1. Clone the repository.** Keep it where it can stay: the links that install makes point into it.
The clone needs no login.

```sh
git clone https://github.com/vojtahavranek/skydeck.git ~/skydeck
cd ~/skydeck
```

**2. Check that skydeck starts.**

```sh
bin/skydeck --version
```

It prints one line: the version, the commit the checkout is at and the date of that commit, such as
`0.9.16 (f1fce49, 2026-11-25)`. `, modified` follows the date when files git tracks in the checkout
were changed since that commit (a new file of your own does not count), and
`unversioned (commit unknown)` means git could not tell (git is missing, or the folder is not a
git checkout). The version is a tag of the repository's `main`, made at every change that is
merged: a change you can see (one that brings a note of what is new) raises the second number
(`0.10.0`), a fix the third (`0.9.17`); `0.9.16+2` means two commits past `0.9.16` whose own tag
your checkout has not fetched yet. `unversioned` in place of a version means that git finds no
version tag behind the commit (a clone made before the first tag, or one that fetches no tags);
"The version" under "Updating" says more. Give this line when you report a problem. With a `node` older than 24.12 it prints one
line and exits 1:

```
skydeck needs Node.js 24.12 or newer but found 20.20.2; set SKYDECK_NODE to the path of a newer node binary.
```

Then name the newer binary (adjust the path) and try again:

```sh
SKYDECK_NODE="$HOME/.nvm/versions/node/v24.19.0/bin/node" bin/skydeck --version
```

Put the same `SKYDECK_NODE=...` in front of `bin/skydeck install` in the next step. `install` links
that binary as `<dataDir>/node`. You do not need the variable again: whenever `SKYDECK_NODE` is not
set, the launcher runs the node that link points at (and `skydeck doctor` prints which one that is),
and only when the link is gone does it fall back to `node` on `PATH`.

**3. Install.**

```sh
bin/skydeck install
```

It prints in sections, each a heading and its explanation, and each question on a line of its own
that starts with `> `. First the exact change to Claude Code's settings file, one line per hook
entry (the event, the whole command as it is written to the file, and its timeout), and the
question (on stderr):

```
Hooks
  skydeck adds these hook entries to /home/you/.claude/settings.json
  (the file is backed up first):

    SessionStart  '/home/you/.local/share/skydeck/skydeck-hook' SessionStart 2>/dev/null || true    timeout 5 s
    SessionEnd    '/home/you/.local/share/skydeck/skydeck-hook' SessionEnd >/dev/null 2>&1 || true  timeout 5 s

> Add them? [y/N]
```

(An entry whose command holds a character a terminal would act on is shown as JSON instead, with
that character escaped, so that what you see is what is written.) Answer `y` (or `yes`). Anything
else, or the end of input, is a no: install prints `settings not changed`, exits 1 and leaves no
skydeck folder, database or link behind (the launcher's compile cache, `~/.cache/skydeck`, is made
by every run). After a yes, with an existing settings file, the results follow the question (on
stdout), and the end of the install lists what it changed and what to do next:

```
> Add them? [y/N] y
  linked  /home/you/.local/share/skydeck/skydeck-hook -> /home/you/skydeck/bin/skydeck-hook
  linked  /home/you/.local/bin/skydeck -> /home/you/skydeck/bin/skydeck
  linked  /home/you/.local/share/skydeck/node -> /home/you/.nvm/versions/node/v24.19.0/bin/node
  added   the hook entries to /home/you/.claude/settings.json
  backup  /home/you/.claude/settings.json.skydeck-backup-20261113T090105Z

Claude Code's ← shortcut
  It is off.

Changed
  database      /home/you/.local/share/skydeck/skydeck.db (new)
  link          /home/you/.local/share/skydeck/skydeck-hook
  link          /home/you/.local/bin/skydeck
  link          /home/you/.local/share/skydeck/node
  hook entries  /home/you/.claude/settings.json
  backup        /home/you/.claude/settings.json.skydeck-backup-20261113T090105Z

skydeck is installed

Next
  1. Open a new terminal: skydeck is found there (if not, add ~/.local/bin to your PATH).
  2. skydeck doctor checks the installation.
  3. skydeck ls lists the sessions: those Claude Code already has, and new ones as they start.
  4. skydeck window opens the window, from a terminal of your own, not from inside Claude Code.
  The guide: /home/you/skydeck/README.md
```

`Changed` names every file this install changed and the backup of each one it changed rather than
created: Claude Code's files, the links it made or pointed anew, and the database when this install
created it. Next comes last, after every other line, also from an install that finds everything in
place (its last line names the README of your checkout). On a terminal the headings and questions
are bold and the backup and link lines dim; with `NO_COLOR` set, `TERM=dumb`, or the output going
to a file or a pipe there is no colour.

When there is no settings file yet (only Claude Code's folder, as can be the case on a fresh
machine), the explanation says `(a new file):` instead, no backup is made, and the result reads
`added   the hook entries to /home/you/.claude/settings.json (a new file)`. Uninstall later removes
that file again, as long as nobody changed it since: `removed /home/you/.claude/settings.json: there
was none before skydeck install`.

Install adds no other hook. The answer panel of the window's chat uses a permission hook that the
window gives each session it starts or resumes, through `--settings`, and never writes to Claude
Code's settings file. A session started outside the window does not have it.

When Claude Code already has sessions with old transcripts, install asks one more question,
**once** (a later install never asks again, whatever you answered), in a section that says what
"done" does (on stderr; a yes adds `marked  3 sessions as done (skydeck ls --all shows them)`):

```
Old sessions
  "Done" only hides a session from skydeck's list: nothing is deleted,
  it can still be resumed, and skydeck ls --all shows it.

> Mark 3 sessions older than 7 days as done? [y/N]
```

"Done" only hides a session from the list. `skydeck ls --all` still shows it, `skydeck undone <ref>`
brings it back, and a session with new activity shows again by itself. Nothing is stopped or deleted.

The first run also reads all existing transcripts once, which takes some seconds; on a terminal it
shows `reading transcripts n/m`.

Last, install looks at **Claude Code's ← shortcut**. In a Claude Code session, ← on an empty prompt
sends the session to the background and opens Claude Code's agent view. In skydeck's window ← also
closes a group in the list, so a ← meant for the list but typed into a terminal sends that
terminal's session away: the conversation goes on in a background session that the window lists as
"running in Claude Code's background" once it has a message (before that `a` in the list shows it,
marked `empty copy`: "Using the window"), the session the terminal had stays in the list, and what
you type in the terminal then goes to a background session. Claude Code keeps the switch,
`leftArrowOpensAgents`, in its global config file (not in `settings.json`): `~/.claude.json`, or the
`.claude.json` inside `CLAUDE_CONFIG_DIR` when that is set (inside `claudeHome` when `config.json`
sets it to anything but the default `~/.claude`). When the shortcut is on, install says so and asks
(on stderr):

```
Claude Code's ← shortcut
  It is on: ← on an empty prompt sends the session to the background and opens
  agent view. ← also closes a group in skydeck's list, so a ← meant for the list
  can send a window terminal's session away. Turning it off sets only
  leftArrowOpensAgents in /home/you/.claude.json, after a backup;
  agent view itself stays (claude agents, /bg).

> Turn the shortcut off? [y/N]
```

`y` (or `yes`) turns off only the shortcut. Agent view stays: `claude agents` opens it, `/bg` sends
a session there, and in a session you attached to from agent view ← on an empty prompt still
detaches. After the `y`:

```
> Turn the shortcut off? [y/N] y
  turned off  the ← shortcut in /home/you/.claude.json
  backup      /home/you/.claude.json.skydeck-backup-20261113T090105Z
  note        only for sessions started from now on; a session already running keeps it until it is started again
```

Claude Code reads that file when a session starts, so a session that already runs keeps the shortcut
until you start it again (`/exit`, then resume it). Whether a running session reads a changed file
again, or writes its own older copy back when you change a setting in its `/config`, Claude Code's
documentation does not say: `skydeck doctor` tells you which state the file is in. The file holds
your account details and the MCP servers' settings, so install never prints anything of it; the
new file and the backup are readable by you only (mode 600). Only that one key changes: every other
key keeps its place and its value, the indentation and the final newline stay. install writes the
new file beside the old one, reads it back, and renames it over the old one; when another session
saved the file in the meantime, install reads it again, and after the third time it gives up (the
file then stays as the other session left it):

```
  note        /home/you/.claude.json kept changing while skydeck wrote it, so skydeck left it as it is; to turn the ← shortcut off: /config in Claude Code ("← opens agents")
```

Any other answer, or none (a run without a terminal), leaves the file alone:

```
  note        the ← shortcut stays on; to turn it off later: /config in Claude Code ("← opens agents"), or skydeck install again
```

When the shortcut is off already, the section says `It is off.` and asks nothing. When install
cannot tell, it asks nothing, changes nothing and says why:

```
Claude Code's ← shortcut
  left /home/you/.claude.json alone (it does not exist); to turn it off: /config in Claude Code ("← opens agents")
```

The reason in brackets is one of `it does not exist` (Claude Code has not run yet, or keeps the file
somewhere else), `it cannot be read: <code>` (such as `EACCES`), `it is not UTF-8 text` (a byte
that is not UTF-8, which skydeck could not keep as it is), `it is not JSON`, `it is not a JSON
object`, `leftArrowOpensAgents is neither true nor false`, `it is a symbolic link` (skydeck does not
write through a link, into a dotfiles folder say), `it is not a regular file`, `it belongs to
another user` and `it is read-only` (the shortcut is on and the file's owner write bit is off,
mode 400 say: skydeck does not overrule that; a read-only file whose shortcut is off reads off);
after the `y` also `leftArrowOpensAgents is in it more than once` and `skydeck cannot
edit its text safely`. When the write fails, install says so on stderr, still ends with `skydeck is
installed` and the next steps, and exits 0:

```
  note        could not turn Claude Code's ← shortcut off: cannot write /home/you/.claude.json (EACCES); it was not changed; to turn it off: /config in Claude Code ("← opens agents")
```

(After `off:` there can also be `cannot write a backup of … (<code>); it was not changed`, `cannot
find a free name for a backup of …; it was not changed`, `what skydeck wrote for … did not read
back as written; it was not changed`, or, for a failure that did not come from the write itself,
`an unexpected error (<name>); skydeck doctor says whether it is off`.) This step runs only after
everything else install does has succeeded, and its outcome never changes install's exit code.

The file is whole at every moment, the old text before the rename and the new one after it. An
install that is killed in between (Ctrl+C at that moment, a crash) can leave
`..claude.json.<12 hex digits>.tmp` beside it (two dots: the temporary file of the new text, mode
600, a whole copy with your account details) and the backup; remove that temporary file when no
install runs. A file with a second name (a hard link) loses it: the renamed file is a new one, and
the other name keeps the old text.

To turn the shortcut back on: in Claude Code, `/config`, the option "← opens agents"; or set
`leftArrowOpensAgents` to `true` in the file (or remove the key) and start your sessions again. Do
not copy the backup back: it would also undo whatever Claude Code saved in the file since.
`skydeck uninstall` leaves the key as it is.

Running `install` again changes nothing: its Hooks section says `hook entries already present in
/home/you/.claude/settings.json`, it makes no backup, and in place of `Changed` it says `nothing was
changed`. While the ← shortcut is on, it asks that question again. When python3 3.9 or newer is
missing, a section `Window` says that the window needs it and the commands do not.

**An installation from before the start hook could speak.** Until this change, install wrote the
`SessionStart` entry with `>/dev/null 2>&1 || true`, which drops everything the hook prints, so a
session in the window is told nothing ("What a session in the window is told", under the window).
An update brings the new hook but never changes Claude Code's settings file. Install then finds
that older entry, which is still skydeck's, and asks first (on stderr):

```
Hooks
  skydeck replaces its SessionStart hook entry in /home/you/.claude/settings.json
  (the file is backed up first):

    as it is       '/home/you/.local/share/skydeck/skydeck-hook' SessionStart >/dev/null 2>&1 || true  timeout 5 s
    as it will be  '/home/you/.local/share/skydeck/skydeck-hook' SessionStart 2>/dev/null || true      timeout 5 s

  With the new entry the hook can tell a session that starts in a skydeck window terminal,
  in one line of context, that skydeck doctor says why a command fails only there.

> Replace it? [y/N]
```

A `y` makes a backup and changes only that entry's command, where it is (a timeout you set stays):
`set     the new command of the SessionStart hook entry in /home/you/.claude/settings.json` and
`backup  ...`. A no, or the end of input, keeps the file as it is, says `kept    the SessionStart
hook entry as it is: a session in the window is not told about skydeck doctor (skydeck install asks
again)`, and the install goes on and succeeds; the next install asks again. When an entry is
missing as well, the section shows both, what is added and what is replaced, under the one
question `Add them? [y/N]`, and its no ends the install as above. `skydeck uninstall` removes the
entry in either form.

**4. Put `~/.local/bin` on `PATH`.** Install creates the folder and the link `~/.local/bin/skydeck`.

```sh
command -v skydeck
```

If that prints nothing, open a new login shell (the default Ubuntu profile adds `~/.local/bin` when
the folder exists) or add this line to `~/.bashrc` (or `~/.zshrc`):

```sh
export PATH="$HOME/.local/bin:$PATH"
```

**5. Check the installation.**

```sh
skydeck doctor
```

It prints its checks in groups, one line per check under the group's heading, and ends with a
verdict. On a healthy machine every line is `ok` or `info`, the verdict is `no problems`, and the
exit code is 0 (the window's own lines, under Window after the terminal's, are left out here):

```
Versions
info     skydeck 0.9.16 (f1fce49, 2026-11-25)
info     Claude Code 2.1.0
info     system: Ubuntu 24.04.1 LTS, Linux 6.6.87.2-microsoft-standard-WSL2

Recording
ok       hook entries present in /home/you/.claude/settings.json
ok       /home/you/.local/share/skydeck/skydeck-hook -> /home/you/skydeck/bin/skydeck-hook
ok       Node.js 24.19.0 (/home/you/.nvm/versions/node/v24.19.0/bin/node)
ok       database /home/you/.local/share/skydeck/skydeck.db is writable
info     spool: 0 events waiting to be read
info     no events yet
ok       /home/you/.local/state/skydeck/spool/bad: no files that could not be read
info     hook.log is empty
info     scripted runs dropped: 0
ok       the last refresh skipped nothing

Claude Code
ok       /home/you/.claude/sessions can be read
ok       transcripts: 12 files under /home/you/.claude/projects
ok       Claude Code's ← shortcut is off (/home/you/.claude.json)

GitHub
ok       gh version 2.69.0 (2025-03-19)
ok       gh is logged in

Window
ok       terminal: here (sessions start in the terminal skydeck runs in)
ok       python3 3.12.3 for the window's terminals
…

no problems
```

`doctor` exits 1 when any line starts with `problem`; the verdict then says how many there are
(`1 problem`, `3 problems`) and repeats each problem line under it. A group with no line to show
(its checks need a configuration that cannot be read) has no heading. On a terminal the headings
are bold, `ok` green and `problem` red; with `NO_COLOR` set, `TERM=dumb` or the output going to a
file or a pipe there is no colour. "Checking" below says what each check means. A `gh` that is
not logged in is not healthy either: `doctor` prints
`problem  gh is not logged in, or GitHub cannot be reached (gh auth status: exit 1); run gh auth status to see why`
and exits 1. That happens, for example, after a clone with an SSH key and no `gh auth login`.

**6. Look at it work.** Start `claude` in some project folder, then, in another terminal:

```sh
skydeck ls
```

What to do next, the window included, is in [quick-start.md](quick-start.md).
[manual-checks.md](manual-checks.md) is the maintainer's checklist, not a guide: do not follow it to
learn skydeck (some of its items uninstall skydeck or stop WSL).

**7. Optional: check that this machine can run the tests.** `npm ci` is needed for development only:
it installs TypeScript, Prettier, `@types/node`, `ws`, Playwright and the `@xterm/*` packages,
which `npm run check` (format check, type check, tests, the page tests) uses. skydeck itself, the
window included, has no runtime dependencies and runs without it (the window's xterm.js files are
committed under `vendor/`). `npm` runs the tests with the `node` on your `PATH`, which therefore
must be 24.12 or newer here (`SKYDECK_NODE` is not used). The page tests need Playwright's
Chromium in `~/.cache/ms-playwright`; when they say it is missing, `npx playwright install
chromium` downloads it (no `sudo`).

```sh
npm ci
npm run check
```

## What install changes

| Where | What |
|---|---|
| `<claudeHome>/settings.json` (default `~/.claude/settings.json`) | Two hook entries are added, each with a timeout of 5 seconds: `SessionStart` running `'<dataDir>/skydeck-hook' SessionStart 2>/dev/null \|\| true`, and `SessionEnd` running `'<dataDir>/skydeck-hook' SessionEnd >/dev/null 2>&1 \|\| true`. The hook prints nothing, but at the start of a session in a terminal of the window one line of context for that session ("What a session in the window is told"); the `SessionStart` command lets that line through, both drop the hook's errors. A `SessionStart` entry of the older form, `... SessionStart >/dev/null 2>&1 \|\| true`, is replaced after a question ("An installation from before the start hook could speak"). Everything else in the file keeps its key order, and its content except a number that cannot be written back exactly (the question names it; the backup has it). The file is parsed and written back in skydeck's formatting (two-space indentation, a newline at the end); when that changes more than the entries, the question has one more line (below). If the file does not exist but the folder does, install creates it. Hook entries that belong to something else are never touched. |
| `<claudeHome>/settings.json.skydeck-backup-<YYYYMMDDTHHMMSSZ>` | The file as it was before, readable by you only. The time is UTC; a second backup in the same second gets `-2`, and so on. Every install that changes the settings makes a new one. skydeck never removes one, not even with `uninstall --purge`. |
| Claude Code's global config file, `~/.claude.json` (or `.claude.json` in a named `claudeHome`, see "Places") | Only after your `y` to the ← question: `leftArrowOpensAgents` is set to `false` (added after the last key, or its `true` replaced where it is). Nothing else in the file changes; it is mode 600 afterwards (a file you made read-only is never written). `uninstall` leaves it. |
| `~/.claude.json.skydeck-backup-<YYYYMMDDTHHMMSSZ>` | That file as it was before the change, readable by you only, named as the settings backups are. skydeck never removes it, and `uninstall` does not name it: it holds your account details, so remove it yourself once you no longer need it. |
| `<dataDir>/skydeck-hook` | Symbolic link to `<checkout>/bin/skydeck-hook`. |
| `~/.local/bin/skydeck` | Symbolic link to `<checkout>/bin/skydeck`. The folder is created when missing. |
| `<dataDir>/node` | Symbolic link to the Node.js binary that ran `install`. |
| `<dataDir>/skydeck.db` | The database, mode 600. |
| `<stateDir>/spool/`, `<stateDir>/locks/`, `<configDir>/` | Empty folders (mode 700). The hook writes to the spool; `locks/` is unused; `config.json` is yours to write, by hand or in the window's Settings (see "Configuration"). |

The defaults of `<dataDir>`, `<stateDir>`, `<configDir>` and `<claudeHome>` are in "Configuration".

Install **refuses**, before it creates anything, when:

- a path it wants to link already holds something that is not a symbolic link
  (`... exists and is not a symbolic link; move it away and run skydeck install again`);
- the settings file cannot be read or is not JSON (`settings.json is not valid JSON: ...`);
- the settings path is a symbolic link to nothing
  (`<path> is a symbolic link to <target>, which does not exist; create that file or remove the link,
  then run skydeck install again`);
- there is no settings file and Claude Code's folder does not exist either
  (`Claude Code's directory ... does not exist; run claude once, or set claudeHome`). It never
  creates Claude Code's folder.

When the settings file is not already in skydeck's formatting (indented with four spaces, no newline
at the end, a number written another way), install does not refuse: it adds one line to the question,
which names the backup it is going to keep. A number that could not be written back exactly, such as
an integer above 2^53, is named by its key:

```
the rest of the file will be rewritten in skydeck's formatting and big would lose digits; the file as it is now is kept in /home/you/.claude/settings.json.skydeck-backup-20261113T120727Z
```

After your `y` it stops, and writes nothing, when the settings file is no longer what it showed
(you or Claude Code saved it while the question was open): `... changed while the question was open,
so skydeck left it as it is; run skydeck install again`.

skydeck never writes to transcripts or to Claude Code's live-session files. The settings file is the
only thing of Claude Code's that it changes on its own account; the one other change is the key
`leftArrowOpensAgents` in the global config file, made only after your `y`. A settings file that is
a symbolic link (into a dotfiles folder, say) stays a link; the file it points to is changed. A
global config file that is a symbolic link is never written.

## Configuration

### Places

| Name | Default | Holds |
|---|---|---|
| `dataDir` | `${XDG_DATA_HOME:-~/.local/share}/skydeck` | `skydeck.db` and its copies from before its upgrades ("Going back"), the links `node` and `skydeck-hook`. |
| `stateDir` | `${XDG_STATE_HOME:-~/.local/state}/skydeck` | `spool/`, `hook.log`, `locks/` (unused), a note while it is being edited, and `note-<session id>.md` after an editor that failed having changed it (`editor exited <n>; your text is in <path>`). With the window also its logs and `theme`, the window's light or dark ("Colours"). |
| `configDir` | `${XDG_CONFIG_HOME:-~/.config}/skydeck` | `config.json`. |
| `claudeHome` | the key `claudeHome` of `config.json`, else `$CLAUDE_CONFIG_DIR`, else `~/.claude` | Claude Code's own files, including the settings file and the backups. |
| Claude Code's global config file | `~/.claude.json`, beside the default `claudeHome`; `<claudeHome>/.claude.json` when `config.json` or `CLAUDE_CONFIG_DIR` names `claudeHome` (a `claudeHome` in `config.json` that is the default `~/.claude` written out still means `~/.claude.json`, unless `CLAUDE_CONFIG_DIR` names that same `~/.claude`: then `~/.claude/.claude.json`) | Claude Code's global settings, among them `leftArrowOpensAgents` (the ← shortcut), which install offers to turn off and doctor reports. Claude Code keeps the file in the home directory, and inside `CLAUDE_CONFIG_DIR` when that is set; a `claudeHome` in `config.json` stands for the `CLAUDE_CONFIG_DIR` your sessions run with. |

### `config.json`

The file is `<configDir>/config.json` (default `~/.config/skydeck/config.json`). It does not exist
until you write it (by hand, or with a change in the window's Settings, below), and every key is
optional. Unknown keys are an error, so a typo is not silently ignored.

**In the window: Settings.** The gear in the window's title bar (or `> settings` in the quick
switcher, Ctrl+Shift+P) opens Settings. It shows first what is easy to change, each saved the moment
you pick it: **Appearance** (the window's colours, "Colours" below, and its `Icon`,
`window.icon`, "The icon" below), **Links** — `Open links in`
(`window.links`), `Web addresses in replies` (`window.webAddresses`: `As links` or `As plain text`,
for the sessions started after the change) and `Ticket address` (`ticketUrl`; saved on Enter, or
when you leave the field, if you changed it; Esc closes Settings without saving it) — and **The
window** — `Keep WSL running` (`window.keepAlive`; it counts `after a restart`,
`skydeck window --restart`), `Typed commands start sessions in` (`terminal`), `Copy on select` (`window.copyOnSelect`, "Keys" in "Using
the window"), `Shell startup file hint` (`window.envHint`, "When a shell startup file changed"
below), `Tell sessions about skydeck doctor` (`window.sessionHint`) and `New sessions start in`
(`window.newDir`; saved as `Ticket address` is, empty is none; it also takes `~/…` and a `\\wsl.localhost\…` path, and saves the full path), `New sessions’ permission mode`
(`window.newMode`) and `New sessions’ model` (`window.newModel`), both `Claude’s default` unless
you pick one — and **Updates** —
`Check for updates` (`window.updateCheck`: `Off`, `Every 15
minutes`, `Every hour`, `Every day`), with the last check and `Check now` under it ("The window says when there
is one", in "Updating"). A value the file's rules refuse is refused beside it in their words
(`"ticketUrl" must be null or an http or https address with {key} once, after its host`), and the
file stays as it was.

Every other key is under **Advanced (14 more settings)**, closed until you open it: there each key
shows its value, its default and whether the file sets it. The keys marked `change` below are
changed there (those marked `change, first` in the first part instead, as above), one at a time:
`Save` (or Enter in its field), or `Default` to remove the key from the file. A key marked `shown`
names a program, a folder or the port: the window shows it, and you change it in the file. A value
the file's rules refuse is refused there in the same words (`"prRefreshMinutes" must be a positive
integer`), and the file stays as it was; a text longer than 4,096 bytes (the file takes a longer
`groupPattern`) is changed in the file by hand; a file that cannot be read is never written
(Settings says at its top what `doctor` says: mend it by hand), and neither is one you may not write
(mode 444) or another user's. Only that key changes; every other key of the file stays, in its
order, with its indentation and line ends. The first time the window writes over the file after its
server started, it keeps a copy of it first, beside it, as `config.json.skydeck-backup` (one copy,
replaced at the next start's first such write; a change that creates the file makes none). `Save`
with nothing changed saves nothing; a value with a line break or a control character, which a
one-line field cannot hold, is shown as text, to be changed in the file. **Applies** says when a
change takes effect in the window: `at once` (from its next use: the next list, link, refresh or
restore), `after the window restarts` (`skydeck window --restart`; Advanced says `applies after the
window restarts` beside such a value, and beside a hand edit it does not use yet, which the short
part marks `after a restart`), or that only the commands read it, at each run (or only `skydeck
install`). A change in the window restarts, starts and stops nothing; the commands always read the
file as it is.

| Key | Default | In the window | Applies | What it does |
|---|---|---|---|---|
| `terminal` | `"here"` | change, first | the commands, at their next run | Where `resume`, `new`, `restore` and `R` start `claude` when you give none of `--here`, `--tab` and `--window`: `"here"` (this terminal), `"wezterm"` (a new WezTerm tab) or `"window"` (the skydeck window, through its server; `--tab` then means the window too, and `--here` this terminal: "Starting sessions in the window from a terminal (stage C)"). |
| `wezterm.domain` | `null` | change | the commands, at their next run | The WezTerm domain a tab opens in (`--domain-name`). `null` passes no domain. |
| `groupPattern` | `"^[A-Z][A-Z0-9]+-[0-9]+"` | change | at once | A JavaScript regular expression (the source, no flags). When a session has no group, the text it matches in the session's title is the group. The default takes a ticket key such as `ABC-123` at the start of the title. It runs on every session's title at every list: a pattern that takes very long makes the window hang ("If something goes wrong" says how to get back). |
| `firstRunDoneAfterDays` | `7` | change | `skydeck install` only | install's one-time offer to mark sessions as done: those not running whose last activity is older than this many days. |
| `prRefreshMinutes` | `5` | change | at once | The least time between two automatic attempts to read a pull request's status. |
| `restoreBatch` | `3` | change | at once | How many sessions `restore` opens at a time. |
| `restoreMinFreeMb` | `4096` | change | at once | `restore` stops (exit 5) before a batch when less memory than this (MiB, `MemAvailable`) is free. |
| `restoreStartTimeoutSeconds` | `120` | change | at once | How long `restore` waits for the sessions of a batch to report their start. |
| `claudeHome` | `null` | shown | after the window restarts | Claude Code's folder. `null` means `$CLAUDE_CONFIG_DIR`, else `~/.claude`. Must be an absolute path (no `~`). |
| `claudeCommand` | `"claude"` | shown | after the window restarts | The program `resume`, `new` and `restore` (and `R` in the list) run. One word: a name on `PATH` or an absolute path. It is not split into arguments. The window runs it too. |
| `ticketUrl` | `null` | change, first | at once | A ticket's address with `{key}` where the ticket key goes, for Jira `"https://example.atlassian.net/browse/{key}"`. The group chip of the window's header then opens the session's ticket, and `skydeck show` prints its address as a `ticket:` line (while the session has no ticket of its own); a bare key then also sets a session's ticket ("The ticket link", "The ticket of a session"). `null`: no link. What it accepts, and its line when it is refused: "The ticket link", in "The window (step 2)". |
| `ticketStatus` | `[]` | shown | after the window restarts | The programs that read a ticket's status, for the trackers `gh` does not know (a GitHub issue's status needs only `gh`): a list of at most 8 rules `{ "match": "<the start of an address>", "command": ["<program>", "<argument>", …] }`; the first rule whose `match` starts a ticket's address takes it. The program is run without a shell, with `{url}` and `{key}` filled into its arguments, and prints the status on one line and its category on the next. The rule, the answer and a complete example: "A ticket's status", in "The window (step 2)". `[]`: only GitHub issues have a status. A program never gets a secret from here: it reads its own from a file you keep. |
| `ticketRefreshMinutes` | `10` | change | at once | The least time between two automatic reads of a ticket's status, in whole minutes from 1 to 1440, counted from the last attempt; a status that is `done` or `closed` is read again after 12 hours instead. The window's server reads both ticket keys when it starts: `skydeck window --restart` after a change by hand (a change of this one in Settings applies at once). |
| `window` | see the window's section | — | — | The window's keys `window.port`, `window.edge`, `window.profileDir` and `window.keepAlive`: "The window (step 2)", "The `window` keys". |

The numbers must be positive integers. An example that uses WezTerm tabs and a lower-case ticket key:

```json
{
  "terminal": "wezterm",
  "wezterm": { "domain": "WSL:Ubuntu" },
  "groupPattern": "^[a-z]+-[0-9]+",
  "restoreBatch": 2,
  "restoreMinFreeMb": 2048
}
```

A mistake in the file makes every command fail with exit 1 and a line that names the file and the key:

```
skydeck: /home/you/.config/skydeck/config.json: unknown key "terminall"
skydeck: /home/you/.config/skydeck/config.json: "claudeHome" must be an absolute path
```

(`doctor` reports it as one problem line and still runs the checks that do not need the file.)

### Environment variables

| Variable | Effect |
|---|---|
| `SKYDECK_NODE` | The `node` binary the launcher runs. It wins over the link `<dataDir>/node`, which wins over `node` on `PATH`. |
| `SKYDECK_HOME` | Replaces the three skydeck folders with `$SKYDECK_HOME/data`, `/state` and `/config`. Meant for tests. It moves skydeck's own folders only. To try skydeck out without touching your real setup, point all three of `SKYDECK_HOME`, `HOME` (the link `~/.local/bin/skydeck`, the compile cache) and `CLAUDE_CONFIG_DIR` (the settings file and its backups) into a scratch folder. |
| `XDG_DATA_HOME`, `XDG_STATE_HOME`, `XDG_CONFIG_HOME` | Move the folders of the same names (to `.../skydeck`), unless `SKYDECK_HOME` is set. |
| `CLAUDE_CONFIG_DIR` | Claude Code's folder, when `config.json` has no `claudeHome`. |
| `NODE_COMPILE_CACHE`, `XDG_CACHE_HOME` | Where the cache of compiled modules is kept: `$NODE_COMPILE_CACHE`, else `$XDG_CACHE_HOME/skydeck/compile-cache`, else `~/.cache/skydeck/compile-cache`. |
| `TMPDIR` | Where the launcher puts the short-lived file it uses to hand `claude` the terminal (`--here`). `/tmp` when it is not an existing absolute path. |
| `VISUAL`, `EDITOR` | The editor of `skydeck note <ref>`: `$VISUAL`, else `$EDITOR`, else `vi`. |
| `XDG_RUNTIME_DIR` | Where the window's server keeps its sockets (`$XDG_RUNTIME_DIR/skydeck-<id>`), when it is yours, not readable by others, and kept while you have no login session (you linger); else `<stateDir>/run-<id>`, and with `SKYDECK_HOME` set always `$SKYDECK_HOME/run`. `skydeck doctor` names the one in use. |
| `SKYDECK_TEST_*` | The tests' own. Do not set them. |

`SKYDECK_HOME`, the `XDG_*` variables and `CLAUDE_CONFIG_DIR` count only when they are non-empty and
an absolute path; otherwise they are treated as unset. The hook is started by Claude Code and reads
`SKYDECK_HOME` and `XDG_STATE_HOME` from Claude Code's environment, so set them (if you set them at
all) in your shell's startup file, where Claude Code is started from. skydeck asks `gh` about
`github.com` only; `GH_HOST` is ignored.

## WezTerm on WSL

Skip this if you do not use tabs. In `config.json`:

```json
{ "terminal": "wezterm", "wezterm": { "domain": "WSL:Ubuntu" } }
```

With it, `resume`, `new` and `R` open a new tab, and `restore` opens its sessions in tabs. What
skydeck runs for each one is:

```
wezterm cli --no-auto-start spawn --domain-name <domain> --cwd <session directory> -- claude --resume <id> ...
```

- `--domain-name` is left out when `wezterm.domain` is `null`, which is the place to start: WezTerm
  then uses the domain of the pane skydeck runs in. skydeck passes the value as it is, so it must
  be a domain name WezTerm knows. For a WSL distribution WezTerm's own documentation names the
  domains it makes `WSL:` followed by the distribution's name (its example is `WSL:Ubuntu-18.04`).
  The distribution's name is in `$WSL_DISTRO_NAME` (and in `wsl -l -v` on Windows), so
  `echo "WSL:$WSL_DISTRO_NAME"` prints the usual value. If your WezTerm configuration defines its
  own `wsl_domains`, use the names it gives them. This has not been checked on a live WezTerm; if the
  tab does not open, try without `wezterm.domain`.
- `--no-auto-start` is deliberate. With no WezTerm window open the call fails, and skydeck takes its
  fallback (it prints the command). Without the flag WezTerm would start a hidden server, and the
  session would run where nobody can see it. So open a WezTerm window first, and run skydeck from it.
- In WSL, when `wezterm` is not found and `$WSL_DISTRO_NAME` is set (WSL sets it), skydeck runs the
  same call with `wezterm.exe`. WSL normally appends the Windows `PATH` to yours; check with
  `command -v wezterm.exe`.
- The call has 10 seconds. When it times out, skydeck assumes that the tab may have opened (see the
  top of this guide).
- `skydeck doctor` runs `wezterm cli --no-auto-start list` and prints `terminal: wezterm answers`,
  or a `problem` line with the reason.

What WezTerm does with the call (which domain, how it reads a Linux `--cwd` handed to `wezterm.exe`)
is WezTerm's business and depends on your WezTerm configuration. Whether a tab opens on your setup is
what item 5 of [manual-checks.md](manual-checks.md) tests. When it does not, leave `terminal` at
`"here"`: nothing else in skydeck depends on it.

## The window (step 2)

`skydeck window` opens **the window**: an Edge app window on the Windows side, showing a page that
skydeck's own server serves from inside WSL. The session list is on the left, the selected
session's real terminal on the right. Sessions are resumed and started in the window, and they keep
running when the window or skydeck's server is closed or restarted: each terminal is held by a small
python3 process of its own, its **keeper**. A session ends when you end it inside `claude`, or
when you ask the window to end it in its dialog `Mark done` ("Done." below); the window never ends
one by itself.

This is stages A, D, B, C and E of step 2 ([design-step-2.md](design-step-2.md), section 19):
the list, the terminals, resume and new (A); editing in the window — the label, group, note, done
mark and pull requests, and the ticket link (D); which sessions need you, with desktop
notifications (B); restore in the window after a restart, with `--window` and `"terminal":
"window"` for the commands (C); and search — several words and the short id in the filter, the
chips, the blocks of one group and the quick switcher — with the page's own icon (E). The commands of step 1 stay
as they are, also while the window runs: `skydeck resume`, `new` and `restore` start `claude` in
the terminal you type them in, not in the window — unless you give `resume` or `new` the option
`--window`, or set `"terminal": "window"` ("Starting sessions in the window from a terminal (stage
C)" below).

### Before you rely on it

**Try it first with a session you can lose**, started in a throwaway folder ("A new session" in
"Using the window" below). Once that one works in the window, resume real sessions into it.

**WSL stops 15 seconds after its last Windows client ends**, and with it every session in the
window. By default, while the window's server or any of its terminals runs, skydeck keeps WSL
running with a hidden `wsl.exe`, the keep-alive ("Keeping WSL running" below). WSL's own setting,
`instanceIdleTimeout=-1`, is the alternative that does not depend on skydeck. `skydeck doctor` says
which of the two is in effect, and has a `problem` line when a server or a terminal runs and neither
is.

### What it needs

- **python3 3.9 or newer**, the distribution's (Ubuntu ships it): it runs the keepers. Check with
  `python3 --version`; when it is missing, `sudo apt install python3`. The commands do not need it.
  Without it the window still lists the sessions, but no terminal opens (the resume card says
  `python3 3.9 or newer is needed to open terminals in the window (sudo apt install python3)`),
  and `skydeck install` prints `the window (skydeck window) needs python3 3.9 or newer; the
  commands do not`. The server itself is started through `/usr/bin/python3`, which keeps it from
  writing crash dumps (a dump would hold every screen); without that file it starts all the same,
  and `skydeck doctor` says so.
- **Microsoft Edge** on the Windows side, at `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`
  (`window.edge` names another place). Without Edge, `skydeck window --print-url` gives an address
  for any browser.
- **WSL with the C: drive at `/mnt/c` and interop on**, as WSL sets it up by default: skydeck starts
  three Windows programs, and only these, through interop: `msedge.exe` (the window),
  `rundll32.exe` (the links the window opens: it hands them to your default browser; with
  `window.links` `"edge"` they open with `msedge.exe` instead) and `wsl.exe` (the keep-alive). It
  writes nothing on the Windows side; Edge writes its profile folder (below).

Nothing is fetched or installed for the window. xterm.js, the terminal in the page, and its addons
are committed in the repository under `vendor/`, with their licences and a list of their hashes
(`vendor/MANIFEST.json`, which `doctor` checks). `npm ci` is still for development only. An
installation of step 1 needs no `skydeck install` again for the window to work; run it once so
that sessions in the window are told about `skydeck doctor` ("What a session in the window is
told" below): it replaces the older `SessionStart` entry after asking.

### Starting it: `skydeck window`

In a WSL terminal of your own:

```sh
skydeck window
```

Not as a `!` command inside a Claude Code session: every session in the window would inherit that
session's environment, so the command refuses there (exit 1):

```
skydeck: the window's server is not started from inside a Claude Code session: every session in the window would inherit that session's environment; run skydeck window in a terminal of your own
```

What it does:

1. It starts the window's server when none runs (`skydeck serve`, in the background; its log is
   `<stateDir>/server.log`), or uses the one that runs.
2. When no window is open, it starts Edge with a launch address that works once, and waits up to 30
   seconds for the window's page to connect. A cold Edge on a managed PC can take several of them.
   Before that, when the server expects a window back — a window was open when the server before
   it ended: a WSL restart, a crash of the server, `--stop` — it waits up to 7 seconds for that
   window to connect again, and says so (`skydeck: waiting up to 7 s for the open window to come
   back; --new-window opens one now`); when it comes, Edge is not started ("Restore after a
   restart (stage C)" below).
3. It prints one line and exits 0:

   ```
   skydeck window: http://127.0.0.1:47613/ (server pid 12345)
   ```

   When a window is already open, it starts nothing: `skydeck window: a window is already open`.
   Edge cannot be asked to bring an open window to the front; `--new-window` opens another one.

**The server's environment becomes every session's.** The server gets the environment of the shell
you ran `skydeck window` in, and every program started in the window inherits it: a shell with a
project's `direnv`, a Python virtual environment or an `AWS_PROFILE` gives them to every session.
Run it from a plain shell. `skydeck doctor` says where the environment came from
(`environment of skydeck window run in <directory> at <time>`). A change reaches new sessions only
after `skydeck window --restart`, which says so:

```
skydeck: restarting the window's server for the new build; new sessions in the window get the environment of this shell (/home/you)
```

(the same line comes after an update, below). Sessions that run keep their environment.

**When a shell startup file changed.** If you edit a startup file of your login shell after the
window's server took its environment (an `export` added to `~/.bashrc`, say), a new terminal has
the change but the window's new sessions do not. The window then shows a bar under its title bar:
`~/.bashrc changed after this window's server took its environment (12 Nov at 18:02). New
sessions here do not have the change yet. To apply it, open a new terminal and run skydeck window
--restart, then restart the sessions that need it.` The files it looks at, by your login shell:
bash, `~/.bashrc`, `~/.bash_profile`, `~/.bash_login` and `~/.profile`; zsh, `.zshenv`,
`.zprofile`, `.zshrc` and `.zlogin` in your home, or in `$ZDOTDIR` and also `~/.zshenv` when you
set `ZDOTDIR`; fish, `~/.config/fish/config.fish` (or under `$XDG_CONFIG_HOME`); any other shell,
`~/.profile`. It looks at their dates only, never at what they hold, and runs no shell: within a
minute, and at once when you start, resume, restart or restore a session or open a shell from the
window. Its × closes it in every window, and it stays closed (also over Update now) until a file
changes again; a server started from a new terminal (`skydeck window --restart`) has a fresh
environment, and the bar goes by itself. `skydeck doctor` says the same in a line after its
environment line, whether the bar is closed or not. `Shell startup file hint` in Settings
(`window.envHint`) turns the bar off. What it does not see: files a startup file reads in, anything
under `/etc`, `direnv`, variables you exported by hand, a deleted startup file; it shows for any
edit, also one that changes no variable; a startup file replaced by one with an older date shows
nothing; a `ZDOTDIR` you set but do not export never reaches the window's server, so the files in
it are not looked at. The first Update now into a skydeck that has this bar cannot carry the time
the environment was taken: the time `doctor` gives is then the new server's start. `skydeck window
--restart` typed in a terminal opened
before the change copies the old environment and makes it look new (a shell under a session in the
window is such a terminal). A file dated later than now is not counted until its date has passed,
and a clock that steps back can take a shown bar away for a moment (it is back within the minute).
With bash all four files are looked at, though a login shell reads only the first of
`.bash_profile`, `.bash_login`, `.profile` that exists, so an edit of one it does not read shows the
bar too; and with bash as your login shell, a zsh you start from its startup file has its zsh files
not looked at.

**What a session in the window is told.** When a command works in your own terminal and fails in
a session of the window, the one who meets the failure is usually the agent in that session, and it
does not know that the session's environment is a copy. So a session that starts in a terminal of
the window is told, in one line of context that skydeck's start hook gives Claude Code:

```text
This session runs in a skydeck window terminal. Its environment is a copy taken when the window's server started. If a command works in the user's own terminal but fails here (a missing variable, certificate or PATH entry), run `skydeck doctor`.
```

It is told at every start Claude Code reports to the hook: a first start, a resume, after `/clear`,
after a compaction. The line goes into the session's context, not into the conversation you type.
A session in any other terminal is told nothing. skydeck starts the programs and shells of the
window with `SKYDECK_WINDOW=1` for it; `Tell sessions about skydeck doctor` in Settings
(`window.sessionHint`) turns it off: they then get `SKYDECK_WINDOW=quiet`, and the hook says
nothing. A change counts for sessions and shells started after it; one that runs keeps what it got.
A program started from a session of the window or from its shell has the variable too, so a
`claude` started there is told the same (its environment is the same copy). The line needs the
`SessionStart` entry that `skydeck install` writes now: with the older entry ("An installation from
before the start hook could speak") nothing gets through, and `skydeck doctor` says so in an `info`
line until `skydeck install` replaces it.

**When a session lacks a variable your terminal has.** The bar above sees a startup file's date,
not what the window's copy of the environment lacks: a startup file that stopped halfway in the
terminal that started the server, a variable you exported by hand, or a `skydeck window --restart`
typed in an old terminal leave sessions without variables no date shows. `skydeck doctor` names
them, in one `info` line after its environment line:

```text
info     this terminal has 2 variables the window's server lacks or has with another value: AWS_PROFILE, PATH; sessions started from the window do not get them; to apply: run skydeck window --restart here or in a new terminal, then restart the sessions that need it
```

It names the variables your side has that the copy lacks, and the ones both have with different
values; one only the copy has is not named. `PATH` is compared entry by entry (order and repeats do
not count) and named when your side has an entry the copy lacks. Variables that differ in every
terminal anyway are not looked at (`TERM`, `PWD`, `SHLVL`, a terminal program's own, Claude Code's,
skydeck's own); `SSH_AUTH_SOCK` and `SSH_AGENT_PID` are, on purpose: a dead agent in the copy is
what sessions trip on. Only names are shown, never a value: no value leaves either side, the
comparison is made with hashes under a random key that `doctor` makes for that one run, and
nothing of it is stored or logged. With no server running, one that does not answer, one of
another checkout or build, one still starting or one from before this comparison, nothing is
compared and nothing is added.

Where you run it decides what is compared:

- **in a terminal of your own**: that terminal's environment;
- **in a session of the window, or its shell**: the session's environment is the copy itself, so
  `doctor` starts your login shell once (bash, zsh or fish only), as a new terminal would, with
  its startup files, for at most 10 seconds, from a small environment of its own (`HOME`, `USER`,
  `LOGNAME`, `SHELL`, `TERM`, the system's `PATH`, your language settings), with no input and
  its error output dropped; the line then starts `a fresh shell has …` and says to open a new
  terminal and run `skydeck window --restart`. Its startup files do once more what they do in
  every new terminal, so run it once, not in a loop. A shell that does not finish in time (it is
  stopped, with what it started), ends with a failure or prints nothing gives one line that says
  so instead (`a fresh login shell (/bin/bash) did not finish within 10 s and was stopped, so the
  environment was not compared: a shell startup file may stop halfway; …`), and another shell is
  not started (`the login shell is /bin/ksh, not bash, zsh or fish: …`);
- **in a Claude Code session outside the window**: nothing is compared (Claude Code gives its
  commands variables of its own that no restart would bring): `the environment is not compared
  from inside Claude Code: …; run skydeck doctor in a terminal of your own to compare that
  terminal`.

`skydeck window`, when it finds its server already running, says the same on standard error
(`skydeck: this terminal has …`), once for each server and list of names: a second run with the
same list is silent. It starts no shell for it, says nothing inside the window, and its result and
exit code do not change.

Limits:

- it only speaks when you run a command in that terminal (`doctor`, or `skydeck window`): nothing
  compares in the background;
- a variable you set on purpose in one terminal (a virtual environment, `direnv`) shows too;
- a tool that exports a fresh value in every shell shows as "another value" every time until
  skydeck's list of such names has it;
- the fresh shell starts from a small environment, so what your terminal program gives its shells
  is not seen there;
- a startup file that stops at a prompt either goes on (there is no input to wait for) or does not
  finish: you get the names, or the line that it did not finish;
- a startup file that hands over to another shell (`exec zsh` at the end of a bash profile) gives
  `printed no environment`, and the line says that a startup file may hand over to another shell;
- a variable whose name is not a plain name (an exported bash function, a name with a dot) is not
  seen in the fresh shell;
- a variable a startup file builds from what the terminal already gave it
  (`export XDG_DATA_DIRS="${XDG_DATA_DIRS:-/usr/share}:/more"`, as some do for `XDG_DATA_DIRS` or
  `MANPATH`) comes out otherwise in the fresh shell, which starts without the terminal's value:
  `doctor` inside the window names it every time, and a restart does not change that;
- in a Claude Code session outside the window nothing is compared (above);
- a Claude Code session of the window started before this update gets that same line; a shell of
  the window opened before it compares as a terminal (it read your startup files over the copy, so
  `doctor` there names what they add); start them again for the fresh shell.

| Option | What it does |
|---|---|
| (none) | As above. |
| `--print-url` | Makes sure the server runs and prints an address for any browser, `http://127.0.0.1:<port>/#t=<token>`, valid once and for 10 minutes; starts nothing on Windows. Paste it into a browser on this PC. In a normal browser tab the browser keeps Ctrl+W, Ctrl+T, Ctrl+N, Ctrl+Tab and their Shift forms, so the page names Ctrl+Shift+O for the previous session and shows a `+ New` button. |
| `--new-window` | Opens another window, also when one is open. Several windows can be open at once. |
| `--restart` | Stops the server and starts a new one; also a server of another checkout, or one that does not answer. Sessions keep running, and open windows reconnect by themselves: `skydeck's server restarted; your sessions kept running`. |
| `--stop` | Stops the server and starts nothing: `stopped skydeck's window server; 2 terminals in the window keep running` (or `the window's server is not running`). Sessions keep running in their keepers; open windows say that the server is not answering. |
| `--new-secret` | Replaces skydeck's key, then opens a window as without options. Windows opened before cannot connect any more and say so: close them. For when skydeck says that its key may be known to another program (below). |

`--stop` goes with no other option, and `--print-url` not with `--new-window`: either is a usage
error (exit 2). Exit codes: 0, 1 (a failure; the line says what), 2 (usage). Standard output carries
only the one result line; every other line goes to standard error, with the `skydeck: ` prefix.

Closing the window (its ×, Alt+F4) ends nothing: the server and every session keep running, and
`skydeck window` opens a new window onto them. The server runs until `skydeck window --stop` or
`--restart`, `skydeck uninstall`, or WSL stopping. When it is gone, an open window says

```
skydeck's server is not answering (since 14:02:11). Sessions in the window keep running unless WSL has stopped. To get back, open a WSL terminal and run: skydeck window
```

and connects again by itself once a server runs.

### The profile folder

Edge runs the window with a profile folder of its own, so that your extensions do not run on the
page and the window has its own taskbar button. It is a Windows folder, by default
`C:\Users\<you>\AppData\Local\skydeck\edge-profile`, where `<you>` is the one Windows user under
`/mnt/c/Users` that has an Edge folder (`AppData/Local/Microsoft/Edge`). skydeck finds it without
starting a Windows program. With none or several such users, `skydeck window` and `doctor` say so
and name `window.profileDir`: set it (below). A folder with a `"`, a control character or a
backslash at its end cannot be passed to Edge and is refused with a line that names
`window.profileDir`.

Edge creates the folder at the window's first start and writes it; skydeck never creates, writes
or removes it, also not on `uninstall` (which names it). The window keeps its key there, as a key
that cannot be read out. `skydeck doctor` prints the folder:

```
ok       the window's Edge profile folder: C:\Users\you\AppData\Local\skydeck\edge-profile (derived)
```

### The `window` keys

In `config.json` ("Configuration" above), all optional; "In the window" and "Applies" as there:

| Key | Default | In the window | Applies | What it does |
|---|---|---|---|---|
| `window.port` | `47613` | shown | after the window restarts | The server's port on `127.0.0.1`: a whole number from 1 to 65535. Keep it unchanged once windows were opened: a window keeps its key per port, so after a change the old windows cannot connect (close them) and `skydeck window` opens a new one. |
| `window.edge` | `"/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"` | shown | after the window restarts | The Edge program: an absolute path in WSL. With `window.links` `"edge"` the links the window opens open with it too, in your own Edge profile. |
| `window.profileDir` | `null` | shown | `skydeck window`, at its next run | The window's Edge profile folder: an absolute Windows path (`C:\…`, every backslash doubled in JSON). `null`: found as above. |
| `window.keepAlive` | `"wsl"` | change, first | after the window restarts | `"wsl"`: the server keeps WSL running while the window has anything running (below). `"off"`: it does not; for use with `instanceIdleTimeout=-1`: without it, WSL stops 15 seconds after its last Windows terminal closes, ending every session in the window. |
| `window.links` | `"default"` | change, first | at once | Where the links the window opens go — a Ctrl+click on an address in a terminal, a pull request in the list or the header, the ticket chip. `"default"`: your Windows default browser, where you are logged in (skydeck runs `rundll32.exe url.dll,FileProtocolHandler <address>`). `"edge"`: your own Edge profile (`window.edge`). Anything else: `<file>: "window.links" must be "default" or "edge"`. When `rundll32.exe` cannot be started from WSL at all (the file is missing, interop is off), the key bar says `the link could not be opened: the default browser could not be started (window.links "edge" opens links in Edge)`; when Windows stops it afterwards (privilege management), nothing opens and nothing is said: then set `"edge"`. With `"default"` each link is one start of `rundll32.exe url.dll,FileProtocolHandler`, which a managed PC's security monitoring may record; with `"edge"` skydeck starts Edge itself and does not use that program. |
| `window.updateCheck` | `"hourly"` | change, first | at once | How often the window's server looks for a newer skydeck by itself, with a `git fetch` of skydeck's own checkout; the title bar says `Update available` while one is known ("Updating" below), and nothing is applied without a click. `"hourly"`: when it starts, then an hour after its last check; `"15min"`: every 15 minutes; `"daily"`: once a day (each also an hour after a check that failed, 15 minutes with `"15min"`). `"off"`: it does not look by itself; Check now in Settings still does. A file that says `"daily"` or `"off"` keeps it. Anything else: `<file>: "window.updateCheck" must be "off", "15min", "hourly" or "daily"`. |
| `window.copyOnSelect` | `true` | change, first | at once | `true`: a selection you make with the mouse in the window's terminal is copied to the clipboard as you let go of the button, the same text Ctrl+Shift+C copies ("Keys" in "Using the window"); every open window uses the new value from its next selection. `false`: only Ctrl+Shift+C copies. `true` or `false` without quotes; anything else: `<file>: "window.copyOnSelect" must be true or false`. |
| `window.webAddresses` | `"links"` | change, first | at the next session started in the window; a running session keeps its way | How Claude Code shows a web address in the window's terminals. `"links"`: skydeck starts Claude Code with `FORCE_HYPERLINK=1`, so an address is drawn in blue as a link (Ctrl+click opens it) and a link with its own text shows that text alone; after a reattach such a link keeps its text, not its address. `"text"`: skydeck leaves `FORCE_HYPERLINK` alone, and addresses are plain text, as in a terminal Claude Code does not know. Also the way out when a command Claude Code runs writes its links with their address hidden (some Node tools follow `FORCE_HYPERLINK` even into a pipe). A `FORCE_HYPERLINK` you set yourself, in the environment you start the window from, wins either way. `"links"` or `"text"`; anything else: `<file>: "window.webAddresses" must be "links" or "text"`. |
| `window.envHint` | `"on"` | change, first | at once | `"on"`: the window shows a bar when a startup file of your login shell changed after the window's server took its environment, and says how to apply the change ("When a shell startup file changed" above). `"off"`: no bar, and the window does not look. `skydeck doctor`'s line does not follow it. `"on"` or `"off"`; anything else: `<file>: "window.envHint" must be "on" or "off"`. |
| `window.sessionHint` | `"on"` | change, first | at the next session or shell started in the window; a running one keeps what it got | `"on"`: a session that starts in a terminal of the window (a first start, a resume, after `/clear`, after a compaction) is told, in one line of context, that its environment is a copy taken when the window's server started and that `skydeck doctor` says why a command fails only there. skydeck starts the window's programs and shells with `SKYDECK_WINDOW=1` for it. `"off"`: they get `SKYDECK_WINDOW=quiet`, and a session is told nothing. A session in any other terminal is never told. It needs the hook entry `skydeck install` writes now. `"on"` or `"off"`; anything else: `<file>: "window.sessionHint" must be "on" or "off"`. |
| `window.newDir` | `null` | change, first | at once, from the next new form | The directory the window's new form (Ctrl+Shift+N, `+ New`) always starts with, whichever session is selected; you can still pick or type another there. `null`: the selected session's directory, else the most recent one. In the file, an absolute path (`~/` is not expanded); anything else: `<file>: "window.newDir" must be an absolute path or null`. In Settings you can also type `~/projects/app`, or a path as Windows shows it, such as `\\wsl.localhost\Ubuntu\home\you\projects\app` (only the distribution skydeck runs in) or `C:\work` (`/mnt/c/work`); Settings saves the absolute path, and the field then shows it. Settings also refuses a directory that does not exist (`the directory <dir> does not exist`); one removed later is still put into the form, and Start says it does not exist. |
| `window.newMode` | `null` | change, first | at once, from the next new form | The permission mode the window's new form (Ctrl+Shift+N, `+ New`, `> new` in the quick switcher) starts with; you can pick another there for one session. Start then runs `claude --permission-mode <mode>`, unless the form's flags field holds `--permission-mode` or `--dangerously-skip-permissions`: the field wins. `null`: `Claude’s default`, no flag. `"manual"` (ask before each action), `"acceptEdits"`, `"plan"`, `"auto"`, `"dontAsk"` or `"bypassPermissions"` (Allow everything: every tool runs without asking you, and the answer panel shows no permission prompts; use it with care, and Claude Code asks you once to accept it). Anything else: `<file>: "window.newMode" must be null, "manual", "acceptEdits", "plan", "auto", "dontAsk" or "bypassPermissions"`. `skydeck new` in a terminal does not use it. |
| `window.newModel` | `null` | change, first | at once, from the next new form | The model the window's new form (Ctrl+Shift+N, `+ New`, `> new` in the quick switcher) starts with, as `--model <alias>`; the form's own `--model` flag wins. `null`: `Claude’s default`, no flag. `"fable"`, `"opus"`, `"sonnet"`, `"haiku"` or `"opusplan"` (Opus in plan mode, Sonnet otherwise); anything else: `<file>: "window.newModel" must be null, "fable", "opus", "sonnet", "haiku" or "opusplan"`. `skydeck new` in a terminal does not use it. |
| `window.icon` | `"blue"` | change, first | at once in the window; the taskbar button may need the window opened anew | The window's icon, in its title bar and taskbar button: `"blue"`, the blue-to-violet cloud, or `"ember"`, the same drawing in orange. `"blue"` or `"ember"`; anything else: `<file>: "window.icon" must be "blue" or "ember"`. |

With `"terminal": "window"` (stage C) the commands start their sessions in the window too:
"Starting sessions in the window from a terminal (stage C)" below. An example, for a PC with two
Windows users that have Edge (so the profile folder cannot be found by itself) and another program
on port 47613:

```json
{
  "window": {
    "port": 47614,
    "profileDir": "C:\\Users\\me\\AppData\\Local\\skydeck\\edge-profile"
  }
}
```

A key inside `window` that skydeck does not know is an error, as everywhere in the file
(`skydeck: /home/you/.config/skydeck/config.json: unknown key "window.prot"`). The server reads the
file when it starts: after a change by hand, run `skydeck window --restart`. A change in the
window's Settings ("Configuration" above) of a key that applies at once needs none (turning
`window.updateCheck` on, or to a shorter wait, checks at once when the server's last check is
older than the new wait, or than its wait after a check that failed); one of
`window.keepAlive` applies after the restart (a keep-alive that runs keeps running until then).

### Keeping WSL running

WSL stops a distribution 15 seconds (`instanceIdleTimeout`) after its last Windows client has
ended, the last WSL terminal or other `wsl.exe`; processes inside WSL do not count, systemd
included. When it stops, every process in it ends: the window's server, every keeper and every
`claude` in the window. The window itself, an Edge window, stays and says what happened.

So with `window.keepAlive` `"wsl"` (the default) the server starts one hidden `wsl.exe` through
interop, the **keep-alive**: it runs a small script of skydeck's (`bin/skydeck-keepalive`) as long
as the server or any terminal of the window runs, also after `skydeck window --stop`, and ends by
itself when nothing is left. It shows in the Task Manager as `wsl.exe`. When it ends while the
server runs, the server starts it again after 5 seconds, 30 seconds, then every 5 minutes, and the
window says `WSL is not kept running: <reason>; skydeck tries again` (its title bar shows `WSL is
not kept running` meanwhile).

The alternative does not depend on skydeck: WSL's own setting, which skydeck never writes. In
`%USERPROFILE%\.wslconfig` on Windows (`C:\Users\<you>\.wslconfig`; create the file when there is
none):

```ini
[general]
instanceIdleTimeout=-1
```

It takes effect at the next WSL restart by itself (a restart of the PC). `wsl --shutdown` in
PowerShell restarts WSL at once, but it ends EVERY session and terminal in WSL: run it only when
nothing is running that you want to keep. With the setting in effect `window.keepAlive` can be
`"off"`. `skydeck doctor` says which protection is in effect:

```
ok       .wslconfig has instanceIdleTimeout=-1 (WSL does not stop by itself)
info     keep-alive wsl.exe running (pid 4242, since 2026-11-14T09:12:03.000Z)
```

and a `problem` line that names the setting while a server or a terminal runs and neither is in
effect.

### Using the window

- **The list**, on the left, has four sections: **Open** (running or starting, in the window or
  in another terminal; the window's terminals carry the slots 1–9, read top to bottom; Shift+↑ and
  Shift+↓ in the list (`Focus: list`) move the selected one, any session of Open, and so does
  dragging it, or a group by its caption, with the mouse; see Keys),
  **Parked** (the sessions you set aside with `k`, running or not, however old, the most recently
  parked first, each with `parked 6d` and no number; see "Parked" below), **Recent** (not running,
  last active in the last 7 days) and **Earlier** (folded; a click on its header unfolds it). Done sessions are hidden: the footer's `show`, or `a` in the list, shows them.
  While there is no session at all (none yet, or the last one done or gone), the list says so under
  Open and names the two ways to get one: start `claude` in any terminal (it shows in the list as
  soon as it starts), or start one in the window with Ctrl+Shift+N (`+ New` in a browser tab); the
  right side then says `The selected session shows here.`
- **The list's width**: drag the border between the list and the right side (the pointer shows a
  column-resize arrow on it) to make the list wider or narrower, from 240 to 800 px. Once you have
  set a width, the right side keeps at least 320 px in a window of 560 px or more (in a narrower
  one the list is 240 px): a narrower window shows the list narrower, and it comes back to your
  width when the window is wide again. Until then the list is 400 px as before, in any window. The
  browser keeps the width, as it keeps the theme: it
  is there after a reload and the next `skydeck window` (the app window and a browser tab of
  another profile each keep their own), and other windows of the same profile take it at once. A
  double click on the border puts the list back at 400 px. A drag starts only once the pointer has
  moved more than 3 px from where you pressed, so a click or a double click that slips a little
  changes nothing (the double click still resets). Dragging moves no keyboard: it stays in
  the list or the terminal, and nothing reaches the program in the terminal.
- **A session that is not running**: one click selects it and shows its resume card, with the
  exact command it will run. Enter in the list, a double click or `Resume here` resumes it into the
  window. **Other flags…** beside it (or `f` in the list; on a session that just ended, the ended
  bar's own Other flags…) resumes it with other flags for `claude`
  instead, such as another `--model` or one more `--mcp-config`: the New form's `Flags for claude`
  field, with your favourite flags under it, opens filled with the flags it was started with, and
  Start resumes it with exactly the flags in the field (an empty field: none). The rules are the
  New form's (no flag that picks or names a session), and a flag that only says where a new
  session starts (`--worktree`, `--tmux`, `--bg`, the cloud flags) is refused too: the session
  exists already. A refusal shows under Start; Esc goes back to the card. Nothing is saved for the
  session: its start is recorded as every start is, so the header shows the new flags, and every
  later Resume uses them. A start that fails before the session reports keeps the old ones.
- **A running session** of the window: a click shows its terminal; `r` in the list (or `Restart`
  in the header) ends `claude` and resumes it in its place, with the same flags or other ones
  ("Restarting a session" below). A session that runs in another
  terminal shows a card instead: it cannot be shown in the window. Once you `/exit` it there, it
  can be resumed here. A session in Claude Code's background has no terminal at all. For one sent
  there with ←, its row (once it is listed: an empty copy is not, see the next point) says
  `running in Claude Code's background`, and its card says to run `claude agents` in a terminal to
  see it or end it. The same is expected for the other ways into the background (`/bg`, `claude
  --bg`, `/fork`); one that Claude Code does not mark as a background session reads as `running in
  another terminal`. Once it has ended it can be resumed here too.
- **A copy made by Claude Code's background feature.** Agent view and `/bg` can start a copy of a
  session (`claude --fork-session --resume …`): a new session that holds only the title of the one
  it copies, running in Claude Code's background. While it has no message and sits idle the list
  does not show it as a second row of that session: `a` in the list shows it, as it shows done
  sessions, marked `empty copy` (its tooltip names the session it copies), and so does `skydeck ls
  --all`; restore never offers it. Once you give it a prompt (in agent view) it is listed by itself,
  without a reload, marked `continued`, its tooltip naming the session it began as a copy of. One
  that is working or asks you something is listed at once too, and so is one you gave a label, a
  group, a note, a ticket or a pull request you attached yourself (marked `empty copy` while it has
  no message; a pull request skydeck attached by itself, from a link Claude Code may have copied
  with the title, does not count). A copy that a terminal of the window shows is always listed. A
  copy you start yourself with `--fork-session` in a terminal of your own is the same to skydeck: it
  shows once it has a first message, and `a` in the list shows it before. skydeck does not stop a
  copy: it runs in Claude Code's background as before.
- **A new session**: Ctrl+Shift+N (in a browser tab the browser keeps Ctrl+Shift+N for itself:
  use the `+ New` button there; or `new` in the quick switcher, Ctrl+Shift+P), with its directory
  (the one `New sessions start in` names in Settings, when it is set; else the selected session's),
  label, group, permission mode and model (both start with what Settings names, else `Claude’s
  default`; a line warns while `Allow everything` or `Deny what would ask` is picked; Enter on
  either is Start) and `claude` flags. A `--permission-mode` (or `--dangerously-skip-permissions`)
  or `--model` in the flags field wins over the choice of the same kind, and a line under the
  choice says so (the warning then follows the field's mode). A resume passes the mode and model a session started with on
  again, as its other flags. Flags you use often can be favourites: the ★ at the end of the
  flags field saves what you typed there, and each favourite is a chip under the field — a click
  adds its flags to the field, a second click takes them out, and its × (on hover) removes it, with
  `Undo` in the form's line next to Start. skydeck keeps them in its database, so every window and
  every restart sees the same ones (at most 12, each at most 200 characters); the field always
  starts empty. When the selected session is in a group, a chip with that group's name stands
  right after the Group field: a click on it (or Tab to it, then Enter) puts the name into the
  field, so that the new session joins that group. Without the click the field stays empty. The
  Group field also offers the groups of your list as you type.
- **A session that ended** keeps its last screen, dimmed, under a bar with Resume and Close, and
  between them **Other flags…** (or `f` in the list): it closes the terminal, as Close does, and
  shows the session's resume card with its Other flags… already open, the keyboard in the field.
  For a session the list hides (a filter) or whose transcript is gone, it closes nothing and says
  why on the bar.
- **The tour**: the first time a browser shows the window, a tour of seven steps starts by itself
  once the list is drawn: each step makes one part of the window stand out (the list, the right
  side, the key bar, `Switch…`, the gear) and says in two to four lines what is there, above all
  where the keyboard is; it also names Shift+↑ and Shift+↓ (move a session in Open; dragging it
  with the mouse does the same), Ctrl+Shift+J
  (the next session that needs you) and, in its step 6, what to do after a restart of the PC or of
  WSL (`skydeck window`, then `Restore`, or `> restore` in `Switch…` after `Not now`). Enter or →
  goes on, ← goes back, Esc or `Skip the tour` ends it; while it shows, the window under it takes no
  key and no click. Once ended it does not come back by itself (the browser keeps that, as it keeps
  the theme; the app window and a browser tab each show it once; a browser that saw the first,
  six-step version sees this one once more, and a later update shows it again only when the tour was
  changed enough to say so): `Take the tour` at the top of the key help (Ctrl+Shift+H), or `> tour`
  in the quick switcher (Ctrl+Shift+P; `>t` is enough), starts it again. A browser that keeps no
  storage (some private modes) never starts it by itself.
- **Keys**: **Ctrl+Shift+H shows every key of the window**. The window takes only Ctrl+Shift
  chords with a letter or a digit, and Ctrl+Tab, besides the list's own keys while the list has the
  keyboard; every other key goes to Claude Code (Alt chords, Ctrl with a letter, function keys, Esc
  in the terminal). Three to know from the start: Ctrl+Shift+L moves the keyboard between list and
  terminal, Ctrl+Shift+C copies from the terminal (plain Ctrl+C interrupts the program), and
  Ctrl+Shift+V is Claude Code's own image paste (it reads the Windows clipboard itself; Ctrl+V
  pastes text). **Text you select with the mouse in the terminal is copied as you let go of the
  button**: a drag (also one that goes past the terminal's edge, which scrolls), a double click (a
  word), a triple click (a line), Shift+click to extend; while the program takes the mouse
  itself, hold Shift as you drag. A click that only clears a selection copies nothing, and a
  selection of blank cells is not copied. Ctrl+Shift+C
  still copies the selection, and `Copy on select` in Settings (`window.copyOnSelect`) turns the
  copy at the release off. The key bar at the bottom says where the keyboard is (`Focus: list`,
  `Focus: terminal`). In the list, **Shift+↑ moves the selected session of Open one place up,
  Shift+↓ one place down** (↑ and ↓ alone move the selection; no letter moves anything) — any session of Open: one in a numbered terminal,
  the tenth terminal and later ones, one running in another terminal or in Claude Code's
  background. The slot numbers follow the order: they are handed out again from the top among the
  window's terminals, so the tenth terminal moved above the ninth takes 9 and the ninth loses its
  number, and a session that does not run in the window never has one. Ctrl+Shift+1…9 go to the
  row that shows that number, every open window shows the new order, and it stays after a reload
  and `skydeck window --restart`. A session whose program ends gives its number up at once — also
  one marked done that you let keep running, and with its ended terminal still on screen; a row
  under Recent or Earlier never shows a number, and Ctrl+Shift+1…9 never go to an ended session.
  A session you park gives its number up at once too, whether it goes on running or you end it
  as you park it ("Parked" below). **A session of Open can also be dragged with the mouse**: press
  it and move; a line shows where it will land and the session is dimmed; let go there.
  A group moves whole by its caption (its name line), open or closed; a session of a group dropped
  inside its group moves among its sessions, and dropped anywhere else takes its whole group with
  it. Over another group the line jumps to that group's nearer edge, and the list scrolls while you
  hold the pointer near its top or bottom. The numbers follow as after Shift+↑ and Shift+↓, and
  the same lines in the key bar say why when nothing moves (with a filter or a chip set no line
  shows). Esc while you drag, or letting go outside Open, moves nothing, and the keyboard goes back
  where it was. After a drop the session is selected and the list keeps the keyboard. A short
  press is still a click, and touch scrolls the list.
  A terminal of the window that has no number (the tenth and later ones) takes a number as soon as
  one is free, a parked session's terminal never: the first such row under Open takes the lowest
  free number, and its row goes to that number's place, as a new terminal with that number would;
  the other terminals keep their numbers. Once you moved something, a row in a block keeps its
  place and only takes the number, so the block's numbers can read out of order until the next
  move. So with more than nine terminals an ended or parked session's number is taken at once, and
  a later resume or un-park of that session gets another free number, or none. Without such a
  terminal the free number leaves a gap (nothing is renumbered), and a new terminal takes the
  lowest free number, at that number's place: after the terminals with lower numbers, before the
  next one with a higher number, also when a block shows a terminal out of its number's order; once
  you moved something, a session that opens or ends moves no other row (but the row that takes a
  freed number, when no block holds it). A block moves as one, and inside a block a session
  trades places with its neighbour; when a block puts a terminal without a number above numbered
  ones, the next move — also of another session — gives that terminal a number and takes one from
  the last numbered terminal. After `/clear`, or a `/resume` inside a session, the new session keeps
  the old one's place. A session under Recent or Earlier, and any session while a filter or a chip
  is set, do not move: the key bar says why. Caps Lock alone moves nothing (Shift must be held).
  `c` in the list gives the keyboard to the carry-over bar after `/clear` ("After `/clear`: carry
  over" below). **Ctrl+Shift+S** opens a shell under the selected session's
  terminal, in its folder; again it hides it ("A shell under a session" below).
- **A shell under a session**: when Claude Code asks you to run something yourself — open an SSH
  tunnel, log in somewhere, run a few commands —, press **Ctrl+Shift+S** (in the list or in the
  terminal) or `Shell` in the header: a shell opens under the session's terminal,
  in the session's folder, with the keyboard in it, so that you read the instruction above while you
  type below. It is your account's login shell (`/bin/sh` when none is known), started as a login
  shell, with the environment the window's terminals get: the window's server's copy, so it counts
  as a terminal opened before a change of a startup file — run `skydeck window --restart` in a new
  terminal, not there ("When a shell startup file changed" above). One per session. Press the key again
  with the keyboard in the shell and it hides: what runs in it keeps running, and a dot beside
  `Shell` in the header says that a shell is open. With the shell hidden the key shows it again;
  with it shown and the keyboard in the session's terminal (or the list) the key moves the keyboard
  to the shell, and a click moves it between the two. Ctrl+Shift+F, Ctrl+Shift+C, Ctrl+V and
  Ctrl+Shift+V act on the one that has the keyboard. The shell starts at a third of the terminal
  area; drag the bar between the two to change its height (the pointer shows a double arrow over
  it). The height is kept for the window, one height for every session and for the next load of
  the page, and a double click on the bar gives the third back. Each of the two keeps at least 4
  rows; in a window too low for both, the shell takes the whole terminal area while it is shown.
  Each program is told its new size when the shell shows, hides or is dragged. The bar takes no
  keyboard: a click on it leaves the keyboard where it was. Shown or hidden is each window's own: after a reload, a lost connection or a
  restart of skydeck's server (every `skydeck update`) every shell is hidden, still running, and the
  key shows it again with its screen. A shell opens only for a session that runs in a terminal of
  this window: for any other the key says why and opens nothing. The shell is never a row of the
  list, takes no number and never needs you: nothing marks or notifies anything of it but the
  header's dot. `exit` closes it; it is ended when its session's program ends (End session, `/exit`,
  a crash) and when you close the session's terminal: the panel closes and the session's terminal
  takes the whole area again. The dialogs "Mark done" and "Park" say `Ending the session ends its
  shell too.` when the session has one. A restart of the session (`r`) keeps it, under the
  session's new terminal, and so does a restart of skydeck's server (every `skydeck update`), with
  what runs in it. A `claude` you start inside it is a session of its own that runs in another
  terminal, not in the window's. Limits: ending a shell is a hang-up, as closing any terminal's
  window is, so a job started in it with `nohup`, `setsid` or `disown` goes on running after its
  shell and its session ended. A shell does not survive a stop of WSL or a restart of the PC, and
  is not restored. After going back to a skydeck from before the shell ("Going back" below), a
  shell that still runs is not seen by it: it is not shown, and it runs on until its program ends
  or WSL stops; back on this version it is found again.

#### Editing a session (stage D)

The label, group, note, ticket, done mark and pull requests of the selected session are edited in
the window, by step 1's rules: what `skydeck label`, `group`, `note`, `ticket set`, `done` and `pr
add` refuse is refused with the same message, and every open window shows the change within a second. Each edit
has a key in the list (while the list has the keyboard: `Focus: list`) and a control in the
header:

| Edit | In the list | In the header |
|---|---|---|
| the label | `l` or F2 | a click on the title |
| the group | `g` | ✎ beside the group chip, or `+ group` while there is none |
| the note | `n` | `Note`, or a click on the note's line |
| the ticket | `t` | `Ticket` (`+ ticket` while none is set), beside `Pull requests` |
| the pull requests | `p` | `Pull requests` (`+ PR` while none is attached) |
| done, undone | `d` | `Done` (`Undone` for a session marked done) |
| park, unpark | `k` | `Park` (`Unpark` for a parked session) |
| unread, read ("Which sessions need you") | `e` | `Unread` (`Read` for a session marked unread, finished or ended) |
| restart (below) | `r` | `Restart` |

With no session selected, a key says `no session selected`. While the list has the keyboard
(`Focus: list`, no dialog open, not in the filter), the key's letter is underlined in the label of
its button in the header — the N of `Note`, the d of `Undone`, the k of `Park`, the e of `Unread`
— and in `Carry over` (the C); with the keyboard in the terminal no letter is. The header's
letters also need the list to show the selected session: while a filter hides it, its keys say
`no session selected` and its header shows no underline (`Carry over` keeps its C).

**The header** has four lines, the same height for every session and every window width; each
is one line, cut with an ellipsis when it is long:

1. the title, the group chip with its ✎ (or `+ group`), the state, `Note`, `Restart` (only for a
   session running in a terminal of the window that is not marked done; see below), `Done`,
   `Park` and `Unread` (or `Read`). In a narrow right side the buttons give way rather than being
   cut: with the list 400 px wide, a window up to about 878 px wide shows no `Restart`, one up to
   about 810 px no `Unread` or `Read`, and one up to about 718 px no `Park` or `Unpark`; `r`, `e`,
   `k` and `skydeck park` still work;
2. the directory (whole in its tooltip), `opened today at 14:02 · last active 3m` (`opened` while
   the window shows the session's terminal), where the title comes from (`title: your label`,
   `title: Claude Code's name`, `title: Claude Code's summary` or `title: start time and
   folder`), and the short id, which a click copies whole (`id copied`); last, in the short id's
   grey, the flags the session was started with, such as `--model opus --permission-mode plan`:
   the ones skydeck recorded at its start, which a resume passes on again, then any it does not
   know (by their names). A prompt and the flags skydeck drops when it records a start are never
   shown: the ones that pick or name the session (`--resume`, `--continue`, `--session-id`,
   `-n`/`--name`) and the ones that move or place it (`--worktree`, `--tmux`, `--bg`, …); nor is
   a model you change later with `/model`. They are cut at 40 characters, all of them in their
   tooltip (`Started with: …`), they are the first thing cut when the line is short of room, and
   while the resume card shows its command ("Will run") they are left out of the header;
3. the session's ticket, when you set one ("The ticket link" below): its name with ` ↗`,
   such as `ABC-123 ↗` or `repo #5 ↗`, its address as its tooltip, a click opens it — with ` ·
   In Progress` after the name, in the state's colour, when its status is read ("A ticket's
   status" below); for a session without a ticket of its own whose group's link has a status,
   that status alone, in its colour, the group chip naming the ticket —; then the pull
   requests: the window's chip (below), the open ones side by side as far as they fit
   (`acme/web #7 · failing`; a click opens one in your default browser), and at the right end
   `+ ticket` (`Ticket` while one is set) and `Pull requests`; while none is attached, `no pull
   request` and `+ PR`. When the line is short of room the pull requests give way before the
   ticket;
4. the note's first line, with ` …` after it when there is more, or `no note`.

The title, the group chip, the ticket, a pull request and the note's line act on a click that
selected no text: a drag over them selects their text to copy, as anywhere in the header. A click on a button
leaves the keyboard where it was.

**The dialogs** lie over the page, which takes no click and no key while one is open. Their
heading names the session (`Label — <title>`, `Group — …`, `Note — …`, `Ticket — …`, `Pull
requests — …`): look at it before you save.

- The label's field holds your label; it is empty, with the title as its hint, while you have set
  none. An empty label clears yours. The label is also the session's name for Claude
  Code at its next start or resume.
- The group's field holds the group you set; it is empty, with the title's ticket key as its
  hint, while the group comes from the title. An empty group gives the session the ticket key at
  the start of its title again.
- The note's box holds the whole note. An empty note removes it.
- The ticket's field holds the ticket's address, empty while there is none; its hint is `a link`,
  and `a link, or a key like ABC-123` while `ticketUrl` is set. An empty field removes the ticket.
  While a status is read for the session's ticket, a line above the field says it (`In Progress ·
  checked 3m ago`), and a `↻` at its right end reads it now ("A ticket's status" below).
- **Enter** saves (`Save`); in the note Enter is a line break and **Ctrl+Enter** saves. A refused
  save keeps the dialog open with your text and says why under the field: for a label that
  `skydeck label` refuses, the same line; for a note that another window or `skydeck note`
  changed since the dialog opened, `the note was changed elsewhere while you edited it; your text
  is still in the box`; for a ticket that is no link and no key, or a key without `ticketUrl`,
  the words `skydeck ticket set` prints ("The ticket link" below); for a session started
  in the window that has not started yet, `this session has not started yet; edit it once it
  runs`.
- **Esc** or `Cancel` closes without saving. A note whose text you changed takes Esc twice: the
  first says `Esc again discards your text`.
- While a dialog is open, every window chord but Ctrl+Shift+H says `close the edit first (Esc)`
  in the key bar and does nothing else. The reload keys (F5, Ctrl+R, …) reload as anywhere while
  you have changed nothing, and say `save or cancel the edit first` once you have. Closing the
  window, or Edge's own reload, with changed text asks first (Edge's own prompt). Ctrl+V and
  Ctrl+Shift+V paste into the field.
- Right after this window saved a label, group, note or ticket of a session, its dialogs wait for
  the list that holds the new text (within a second). Until it has come, whichever of the four was
  saved, each of these keys in the list on that session only says so: `l` `the label is not here
  yet; press l again`, F2 `the label is not here yet; press F2 again`, `g` `the group is not here
  yet; press g again`, `n` `the note is not here yet; press n again`, `t` `the ticket is not here
  yet; press t again`; the header's controls say the same with the list's key (`press l again`, …).
  `p` never waits. Right after you select a session, `n` and `t` can also say so. A refusal that
  comes after you closed its dialog shows in the toast as `not saved: <why>`.

**Parked.** Some sessions are alive but not yours to move right now: the work went to review, or
waits for a person or for another part of the work. `k` in the list (the last letter of Park) or `Park` in the
header parks the selected session: it moves under **Parked** and keeps its group. A session that
runs in a terminal of the window, which skydeck can end, is not parked yet: a dialog `Park: <title>`
asks whether to end it too, since a parked session need not hold its resources. **End session and
park** (where the keyboard starts when the session waits for your next prompt) ends it and parks it: the toast
says `Ending the session…`, then `Ended and parked: listed under Parked.` (or, when it has not ended
within 10 seconds, `Parked. It has not ended yet: end it inside claude if it stays open.`); it is
listed under Parked, not running, and you resume it from its row as any other. **Park, keep it
running** (where the keyboard starts in every other state, with a line that says why: it is
working, it is asking you something, or skydeck cannot tell whether it is working; → or Tab takes
it there) parks it and leaves it running; **Cancel** or Esc does nothing. On the button where the
dialog put the keyboard, only Enter presses it: Space does not. Once you press any other key while
the dialog asks — a letter (or any character, that Space too), Backspace, ↑ or ↓, Home, End, a
function key, a character with AltGr, a chord with Ctrl or Alt — the keyboard stays on `Cancel`
until it closes: the arrows and Tab move nothing, and Enter or Space cancel; a click still presses
any button. Shift, Control, Alt or CapsLock pressed alone change nothing, and the window's chords
and reload keys do what they do under any dialog. So `k` and then Enter, with no other key between
them, end an idle session and park it — the quick way, on purpose: resume it from its row if you
did not mean it — but a word with a `k` typed into the list by mistake (`kick`, `ok `, `kook a
kook `), or `k`, ↓, Enter, ends and parks nothing. A `k` held a little
long does nothing more than `k`. After you move the keyboard yourself (Tab, an arrow), Enter and
Space press the button it is on. skydeck learns that a session
started working a moment after it did, so `k` and Enter in that moment can still end it. Every other session is parked at once: one that does not
run, and one that runs where skydeck cannot end it, whose toast says so (`Parked. skydeck cannot end
this one: end it in its terminal.`). The toast says `Parked: listed under Parked. It comes back when
you send it a prompt.` (`…, and it keeps running. …` for one kept running), with `Undo` for 5
seconds; the `Undo` of an ended one un-parks it, and does not start it again.
After `k` in the list the selection goes to the row after it in the section it left, else the one
before it, else none (the list does not move; Ctrl+Tab goes back to the parked session); the
keyboard stays in the list, so `k` again parks the next one. `Park` in the header keeps the session
selected and the list follows it under Parked. A parked session is quiet: its marks (asks,
finished, ended, marked unread) still show in its row, but it sends no desktop notification, the title bar's `need
you` count leaves it out and Ctrl+Shift+J skips it. Running in the window, it gives its number up
at once: its row and terminal show none, Ctrl+Shift+1…9 never go to it, and a terminal of the
window that waits for a number takes it at once (else the next session you start or resume does);
it keeps running, and its terminal shows when you select its row. Back under Open it takes the
lowest free number, which need not be its old one (none while all nine are in use: then it waits
for the next number freed, and is moved like any session without one). A restore never starts it; resume it from its row (Enter), and it stays parked. It comes back under
Open by itself once you send it a prompt (in the window or in any terminal; starting or resuming it
alone, or a key typed and not sent, does not), or with `k` on its row or `Unpark` (no toast; it stays
selected and the list follows it). Marking a parked session done ends its parking, and its `Undo`
parks it again. A session you leave with `/clear` stays parked; the session `claude` goes on with is
not. `skydeck park <ref>` and `skydeck unpark <ref>` do the same in a terminal.

**Done.** `d` in the list or `Done` marks the session done and shows a toast with `Undo` for 5
seconds: `Marked done: hidden from the list. It comes back on new activity.`, or for a session that
runs in another terminal, or in a terminal of the window that skydeck cannot end (one started before
skydeck was updated to a version that can end sessions, or one whose terminal is not connected),
`Marked done. skydeck cannot end this one: end it in its terminal. Hidden once it stops.`, and for
one that runs in Claude Code's background `Marked done. It runs in Claude Code's background: end it
in claude agents. Hidden once it stops.` — such a row stays under Open with a `done` mark until the
session stops. `Undo` marks it undone again: a click presses it, or Tab until it has the keyboard
and then Enter.

For a session that runs in a terminal of the window, `d` in the list or `Done` first asks, in a
dialog over the window: `Mark done: <its title>` and `This session is still running.`, with `End
session and mark done`, `Mark done, keep it running` and `Cancel`; while it is working the dialog
also says `It is working: ending it now stops the current turn.` The keyboard is always on `Mark
done, keep it running` when it opens, so that a `d` and an Enter typed by mistake never end a
session; it comes to `End session and mark done` only when you move it there, and moves off it again
when the session starts working. Esc is Cancel; Tab and → move to the next button, Shift+Tab and ←
to the one before, staying among the three; Enter or Space press the one with the keyboard (a held
key presses nothing). So `d`, ←, Enter ends the selected session. `Mark done, keep it running` marks
it done as above (`Marked done. Stays under Open while it runs; hidden once it stops.`). `End
session and mark done` marks it done and ends its `claude` as closing its terminal would; the toast
says `Ending the session…`, then `Ended and marked done: hidden from the list.` with `Undo` (it then
shows under Recent and can be resumed; Undo does not bring the program back), or after 10 seconds
`Marked done. It has not ended yet: end it inside claude if it stays open.` with `Undo` (when it
ends later, it is hidden then); when skydeck refuses (the session stopped or was marked done
meanwhile, its terminal is no longer connected, …), `End session: <why>`, and nothing was done. Such
a session counts as ended the normal way: it is not shown as ended unexpectedly, and restore never
offers it (unless skydeck's server was restarted while it was ending). When the session stops by
itself, is marked done in another window or leaves the list while the dialog is open, the dialog
closes and the toast says so; nothing is marked or ended. The key help (Ctrl+Shift+H) is not shown
over this dialog. After `d` in the list, once the row is gone, the row after it in the same section
is selected, else the one before it, else none; never a row of Open. That row is another session,
and the next key acts on it: to take the `d` back, click `Undo` first. `Undo` selects the session
again, unless you moved the selection meanwhile. `Done` in the header selects nothing in its place.
`d` on a session marked done (shown with `a`), and `Undone`, mark it undone, without a toast. A held
`d` acts once, and so does a double click on a button of the header.

**Restarting a session** that runs in a terminal of the window — when `claude` must start again to
pick something up: another `--mcp-config`, another model, changed settings, an update of Claude
Code —: `r` in the list or `Restart` in the header asks first, in a dialog over the window:
`Restart: <its title>` and `It ends claude and resumes this session here, with the same flags.`,
with `Restart`, `Other flags…` and `Cancel`; while it is working the dialog also says `It is
working: ending it now stops the current turn.` The keyboard is always on `Cancel` when it opens,
so that an `r` and an Enter typed by mistake never restart a session. Shift+Tab and ← move towards
`Restart` and stop there, Tab and → towards `Cancel` and stop there, so `r`, ←, ←, Enter restarts
it (and `r`, ←, Enter opens `Other flags…`). Esc is Cancel. Once you type a letter (or any
character) while the dialog asks, the keyboard stays on `Cancel` until it closes: the arrows and
Tab move nothing, and Enter or Space cancel; so a command typed into the list by mistake and then
corrected with the arrows never restarts anything. A click still presses any button. `Other flags…` puts the `Flags for claude` field in the dialog,
with your favourite flags under it, filled with the flags a plain resume would pass on; its
`Restart` (or Enter in the field) restarts the session with exactly the flags in the field, checked
as `Other flags…` on a resume card checks them, and Esc goes back with nothing changed. skydeck
checks everything it can before it ends anything: a refusal (a flag a resume cannot take, a session
marked done — mark it undone first —, one that also runs in another terminal, a directory that is
gone) shows in the dialog, and nothing was ended. Then it ends `claude` as `End session and mark
done` ends it, but marks nothing done, and resumes the session at once: the same number before its
row, the same place in Open, the same terminal size; the dialog says `Restarting…` until then and
the toast `Restarted.` Esc meanwhile closes the dialog: the restart goes on, and nothing moves your
selection or the keyboard when it is done. If `claude` has not ended within 10 seconds, nothing is
restarted (`Not restarted: it has not ended within 10 seconds; if it ends later, resume it from its
bar.`): when it ends later, its terminal shows the ordinary bar with Resume, Other flags… and Close;
an end within a minute of the restart counts as yours, a later one as an end you did not ask for
(ended unexpectedly, and it asks for your attention).
If it ended but could not be resumed, its terminal shows that bar, and the bar's line and the toast
say why (`Restart: it ended, but was not resumed: …`). The dialog warns, as the resume card does,
of flags it was started with that skydeck does not know: a restart does not pass them on. A
restart is not shown as ended unexpectedly and makes no notification. If skydeck's server stops
meanwhile, the toast says so; once the window is back, the session's terminal shows where it got
to: ended with its bar, or running again. A server stopped while `claude` was still ending did not
record that end, so the session then reads as ended unexpectedly, as after any end the server did
not see, and asks for your attention. A parked session that runs in the window can be restarted
too: it stays parked and without a number (only a prompt brings a parked session back, not a
start). `r` on any other session says in a toast why it cannot be restarted
(not running in this window, marked done, a terminal skydeck cannot end). There is no `skydeck
restart` command: in a terminal of your own, end `claude` and run `skydeck resume`.

**The pull-request dialog** (`p` in the list, `Pull requests` or `+ PR`) lists every attached pull
request on a line of its own: `acme/web #7 · approved, green · checked 4m ago` (or `checks failing`,
`changes requested`, `checks pending`, `review required`, `unresolved comments`, `draft`, `blocked`,
`checks passing`, `open`; `not fetched` until it is first read). They say what GitHub waits for
before it merges, also when the repository asks for it through rulesets: `review required` until it
has the approvals its rules ask for (from people who can write to the repository), `checks pending`
while checks run, `unresolved comments` while a conversation its rules ask to resolve is open, then
`draft`; a required check that has not reported says `checks pending` only after these (it can wait
for days, and the review is what you can act on); `blocked` means GitHub will not let you merge it
now for a reason skydeck does not read (code owners, a rule on who may merge, a deployment). Where
GitHub gives its own review decision, that decision counts, not the number of approvals. `approved,
green` needs an approval, unless GitHub's answer does not say what it waits for (a pull request
whose base branch is gone, say), and it does not promise that nothing else is in the way: conflicts
and a branch behind its base are not shown, and right after the base branch moved GitHub may not
have worked out yet whether it blocks the merge (a `blocked` it showed before stays; the next `↻`
can turn `approved, green` into `blocked`). With no review asked for it is `checks passing`, or
`open` without any checks. When GitHub refuses the full question or does not answer it in time (a
field it no longer knows, a scope your token lacks, a timeout, HTTP 502 or 504), skydeck asks once
more with its question of before, and for that refresh the lines show the states of before:
`approved, green` for a pull request no classic branch protection asks a review for, and no
`unresolved comments`, `blocked`, `checks passing` or `open`. A pull request read by an older
skydeck keeps its old words until it is read again. One that cannot be read shows when it was last
read and its error, `acme/web #7 · can't read · last read 3h ago · gh: HTTP 502` (`never read` when
it never was; a long error is cut, and the line's tooltip has it whole, after the pull request's
title). The merged and closed ones are folded into `30 merged, 2 closed ▸`; a click unfolds them
(they show no age: they are never read again). On a line:

- a click that selected no text opens the pull request in your default browser (`window.links`);
- `×` detaches it and shows the toast `Detached acme/web #7` with `Undo`, which attaches it again.

`↻`, under the open ones, reads the status of the session's pull requests that are not merged or
closed from GitHub now, in the background; the lines follow. The field takes a pull request's
address (`https://github.com/owner/repo/pull/123`): Enter or `Attach` attaches it, as `skydeck pr
add` does, empties the field and keeps the dialog open, where the new line shows `not fetched`
(or its last state, when skydeck has read that pull request before), then within seconds its
state read now, through your `gh`; an address that is not a pull request's is
refused (`not a GitHub pull-request URL: <the text>`). `Close` or Esc closes the dialog. With
none attached it says `no pull request attached`. Pull requests a session touched are still
attached by themselves (design.md 7.3).

**The window's chip**, in the list and on the header's third line, counts the open pull requests
and the merged ones apart: `PR · failing` for one open pull request, `3 PRs · failing` for three,
named by the one that most needs you (in this order: `can't read`, `not fetched`, `failing`,
`changes`, `pending`, `review`, `comments`, `draft`, `pending` for a required check that has not
reported, `blocked`, `open`, `green` for checks passing, `approved`), with `+30` after it for 30
merged ones;
with none open, `3 merged`, or a dim `closed`. It is dotted while it says `can't read`, and its
tooltip lists each open one with its state. `skydeck ls` and the interactive list keep the command
line's chip (design.md 7.3).

The chip has a quiet colour for its state, in both colour schemes: red for `failing` and
`changes`, amber for `pending`, blue for `review`, `comments` and `blocked`, green for `approved`
and `green`, purple for `3 merged`; `draft`, `open`, `closed`, `not fetched` and `can't read` stay
grey. Its `+30` has the chip's colour (dim
on a grey chip). The header's open pull requests, the state on a line of the pull-request dialog
and the quick switcher's chip show the state's words in the same colour. Sessions that need you
stay the strongest in the list: only they have a coloured bar at the left and their reason's line
in its colour, and their titles are the boldest (a running session's title is semibold, any other
row's regular); no chip's text is brighter than an ordinary row's title.

#### After `/clear`: carry over (follow-up F40)

After `/clear` the work usually goes on under the same label, group and ticket, but the new
session starts with none of them. The window asks, on the new session, which of the old session's
fields to carry over, and nothing is copied without that answer. The commands (`skydeck ls`,
`show`, `label` and the others) and the interactive list neither ask nor copy.

- **Where.** A bar under the header of the new session, above its terminal when it runs in a
  terminal of the window, and above its card when it runs elsewhere or not at all. It takes no
  keyboard and blocks nothing: the terminal keeps the keys, also when you click on the bar. The
  page that showed the terminal in which you typed `/clear` keeps showing it, now on the new
  session's row, so the bar is there without a click; Ctrl+Tab still goes back to the session you
  came from. Every window shows the bar, and a reload shows it again, until it is answered.
- **What it says.** `Cleared from "<the old session's title>"` (and its ticket), then one checkbox
  for each field the old session has: `label`, `group <group>`, `ticket <name>`, `note`, `<n> pull
  requests`; then `mark the old one done` (while the old session is not running and not done),
  `Carry over` and `×`. Label, group, ticket and `mark the old one done` are ticked at first, note
  and pull requests are not; from then on the ticks of your last `Carry over` are the starting
  ones.
- **Never overwritten.** A field the new session already has (a label, a group you set, a ticket,
  a note, the same pull request) is not offered: the bar names it after `already set here:`. A
  group the new session has only from its title counts as not set, and a carried group replaces
  it.
- **`Carry over`** copies the ticked fields in one go, all or nothing, and marks the old session
  done when that is ticked. The old session keeps all its fields, its pull requests too (they are
  attached to both, as by hand). When something changed meanwhile (another window edited one of
  the two sessions), nothing is copied and the bar says so; look at it again and press once more.
  **`×`** closes the offer for good, in every window; nothing is copied.
- **Twice in a row.** After two `/clear`s with the first offer unanswered, the bar of the newest
  session names the nearest session up the chain that has a field you set. A pull request Claude
  Code attached by itself does not make a session "the old one".
- **By keyboard.** `c` in the list (`Focus: list`) gives the bar's first checkbox the keyboard,
  also when a filter hides the new session's row. There Tab and Shift+Tab stay inside the bar,
  Space ticks, Enter presses a button and Esc gives the keyboard back to the list; the keyboard
  never lands in the terminal from the bar, so an Enter meant for `Carry over` never reaches
  Claude Code's prompt. Ctrl+Shift+L goes to the terminal as everywhere.
- **Only a `/clear` from now on.** The bar shows only for a `/clear` made after the window first
  ran with this feature: the sessions you cleared before it never show it.
- **Known limits.** No bar when the hook recorded no process for the session or its record was
  lost; none while the machine's clock is set back behind that first start; a resume of a session
  whose offer waits resizes its terminal once, when the bar comes.

#### The ticket link

With `ticketUrl` in `config.json` ("Configuration" above), the group chip opens the session's
ticket. For Jira, a file with only this key (in a file with others, add the key beside them):

```json
{
  "ticketUrl": "https://example.atlassian.net/browse/{key}"
}
```

When the session's group holds a ticket key — the text `groupPattern` matches in it, made of
letters, digits, `-`, `_` and `.` and starting with a letter or a digit; with the default pattern a
key such as `ABC-123` at its start — the chip shows the group with `↗` after it (`ABC-123 ↗`,
`ABC-123 cleanup ↗`), underlined, with the ticket's address as its tooltip, and a click on it that
selected no text opens the ticket in your default browser (`window.links`). Without such a key, or
without `ticketUrl`, the chip is plain text. The chip never edits: ✎ and `g` in the list edit the
group. skydeck itself reads nothing from the ticket system (a status comes through `gh` or a program
you name: "A ticket's status" below).

`ticketUrl` must be an `http` or `https` address with `{key}` exactly once, after its host, with
no user name or password, no white space, control character, `"` or backslash, no `%` (or `%` and
one hex digit) right before `{key}`, and at most 2,048 characters. Anything else is a mistake in
the file, as for every key: every command fails with exit 1 and

```
skydeck: /home/you/.config/skydeck/config.json: "ticketUrl" must be null or an http or https address with {key} once, after its host
```

The window's server reads the file when it starts: after you set or change `ticketUrl` by hand,
run `skydeck window --restart`; set in the window's Settings ("Configuration"), it applies at
once. `skydeck show <ref>` reads it at once and prints the address after the
group (`--json` does not hold it), while the session has no ticket of its own (next):

```
group:     ABC-123
ticket:    https://example.atlassian.net/browse/ABC-123
```

**The ticket of a session.** Beside the group chip's link, a session can have **one ticket of its
own**, which you set: a Jira issue, a GitHub issue, any tracker's ticket with an `http` or `https`
address. It stands beside the group chip's link and changes nothing of it: the group chip still
opens the ticket of its group's key, and the ticket's chip, first on the header's third line, opens
the one you set. Set it with `t` in the list or `+ ticket` in the header (`Ticket` once one is
set), with `skydeck ticket set <ref> <link-or-key>`, or with `t` in the interactive list; one
text, either

- a whole link, such as `https://github.com/owner/repo/issues/5`: it is stored as the window
  would open it (the host lower-cased, a default port dropped, a space encoded), when the window may open
  it — `http` or `https`, at most 2,048 characters, no control character, no user name or
  password —; or
- a key, such as `ABC-123`: it needs `ticketUrl` (above), which turns it into
  its link. **The address is what is stored**: a later change of `ticketUrl` does not move it.
  Without `ticketUrl` a key is refused with `a ticket key needs ticketUrl in config.json: set
  ticketUrl, or give the whole link`.

An empty text removes the ticket (`skydeck ticket clear <ref>` too), and setting one replaces the
one before. Anything else is refused with the reason: `a ticket link must start with http:// or
https://`, `a ticket must be one line`, `a ticket cannot contain control characters`, `a ticket
link is at most 2,048 characters`, `a ticket link cannot hold a user name or a password`, `the
window does not open this link: …`, `ticketUrl makes no link the window may open from this key;
give the whole link`, `not a ticket: give an http or https link, or a key like ABC-123`. In a
shell, quote a link that holds `?`, `&` or `#`: `skydeck ticket set <ref>
'https://example.com/issue?id=7&tab=1'` (unquoted, the shell cuts it at `&`).

The chip shows a short name worked out from the address: the key when the address is your
`ticketUrl` with a key filled in, `KEY` for an address ending in `/browse/KEY`, `repo #5` for a
GitHub issue or pull request, else the last part of the address's path (at most 24 characters),
else its host. Its tooltip is the whole address; a click that selected no text opens it in your
default browser (`window.links`). The filter and the quick switcher find a session by its ticket's
name and address (and by its status' text, next). `skydeck show <ref>` prints it as `ticket:` (in
place of the group's link) and in `--json` as `"ticket": { "url": …, "text": … }` (and its status,
next). skydeck itself reads nothing from the ticket's system; what stands beside the ticket, its
status, is read through `gh` or a program you name, in "A ticket's status" next. The ticket is kept
in the database (migration 3, below).

#### A ticket's status

A ticket can show **where it stands**: `TRY-1 · In Progress ↗` on the header's third line, `In
Progress` in a small chip of the row, in a colour that says which of six kinds of state it is
(follow-up F19). It is optional: a ticket with no status is exactly what "The ticket link"
above describes. It is read for the ticket you set and, for a session that has none, for the
address its group gives ("The ticket link"); an address is read once, however many sessions have
it. Two kinds of address have a status:

- **A GitHub issue**, `https://github.com/<owner>/<repo>/issues/<n>`, needs nothing but `gh`,
  logged in as it is for the pull requests (`gh auth login`). Its status is `open` (blue), `closed`
  (green, for an issue closed as completed), `not planned` or `duplicate` (grey). The address of a
  pull request (`/pull/<n>`) has no status.
- **A ticket of any other tracker** needs a rule in `ticketStatus` ("Configuration" above) and a
  program of yours that prints its status. skydeck holds no tracker's own code and no password or
  token, and none belongs in `config.json`: **a real program reads its secret from a file that you
  keep, with mode 600**, never from skydeck's configuration.

A rule names the start of the addresses it takes and the program, with its arguments:

```json
{
  "ticketStatus": [
    {
      "match": "https://tickets.example.com/browse/",
      "command": ["/home/you/bin/tickets-status", "{key}"]
    }
  ]
}
```

`ticketStatus` is a list of at most 8 rules, each exactly `match` and `command`; the first whose
`match` is the start of a ticket's address takes it, before skydeck's own reading of a GitHub
issue. `match` is an `http` or `https` address in printable ASCII with no white space, at most
2,048 characters and with no user name or password, and it starts with `<scheme>://<host>/` as
skydeck keeps addresses: the scheme and the host in lower case, a default port left out. That is
why `https://tickets.example.com/` never takes `https://tickets.example.com.other.net/…`, and why a
rule whose scheme or host could never match a kept address is refused instead of silently doing
nothing (the rest of the path is not checked: write it as the addresses are written).
`command` is 1 to 16 non-empty strings without control characters: the program first — a name on
`PATH`, or a path, a relative one being relative to your home directory —, then its arguments. A
mistake is one of the file's lines as for every key (each after the file's path and `: `):

```
"ticketStatus" must be a list of at most 8 rules
"ticketStatus[0]" must be an object with "match" and "command"
unknown key "ticketStatus[0].url"
"ticketStatus[0].match" must be the start of an http or https address, its scheme and host in lower case and followed by "/", at most 2,048 characters
"ticketStatus[0].command" must be a list of 1 to 16 non-empty strings without control characters
"ticketRefreshMinutes" must be a whole number from 1 to 1440
```

**What the program is given.** The words of `command`; in the arguments, never in the program,
every `{url}` becomes the ticket's address and every `{key}` the ticket's **key**, both in one pass,
so that what was put in is not read again. The key is never the chip's name: it is the part the
address holds where your `ticketUrl` has `{key}`, else the `KEY` of an address ending in
`/browse/KEY`, else the last part of the address's path as it is written (not decoded) — whole,
never cut, when it is a key: letters, digits, `.`, `_` and `-`, starting with a letter or a digit
(so never an option such as `--help`), at most 128 characters. An address that gives no key is not
handed to a rule whose command uses `{key}`: the program is not run, and the read fails with `the
ticket's address gives no key for {key}; use {url} in the rule`, the status it had kept. A program
still checks what it is given. **There is never a shell.** skydeck starts the program itself, with
the words as a list: an address with spaces, quotes, `;` or `$(…)` in it arrives as one argument,
unchanged, and nothing in it is run. Its standard input is closed (`/dev/null`); it runs in the
server's environment (in the command's own for `skydeck ticket refresh`) with your home directory
as its working directory, for at most 10 seconds; of its standard output and of its standard error
the first 4 KiB (4,096 bytes) are kept, and the rest is read and dropped. **skydeck stops only the
program it started** — after 10 seconds, and when the window's server stops — **not what that
program started**: a script bounds what it runs (`curl --max-time 8 …`, `timeout 8 …`), or runs
its last command with `exec`, so that nothing is left behind by a tracker that never answers. What
the program prints on standard error is kept and shown (the line of a failure): it must never
print its secret.

**What the program must print, and its exit code.** Exit code 0 and, on standard output, up to two
lines:

```
In Progress
doing
```

Line 1 is the status' text: a carriage return at its end dropped, escape sequences and control
characters dropped (a tab becomes a space), trimmed, its first 40 characters kept. Line 2, if
there is one, is the category, one of six words, trimmed and compared in lower case, that gives the
colour; the pull requests' colours, no new ones ("The window's chip" above):

| Category | Colour |
|---|---|
| `todo` | grey |
| `doing` | blue |
| `review` | amber |
| `blocked` | red |
| `done` | green |
| `closed` | grey |

Any other second line means no category, which is grey too; the lines after it are ignored. A
program that fails — a timeout, a missing program, an exit other than 0, an empty first line — does
not lose the status you had: it stays, with its age, and the failure's words are shown beside it
(the chip's tooltip, the dialog's line, `skydeck show`):

- `the status command timed out after 10 s`;
- `the status command <name> is not installed`, with the last part of the program's path;
- for an exit other than 0, the first line of its standard error that has anything on it (at most
  200 characters, a cut one ending in `…`), else `the status command exited <n>`, or `the status
  command was killed by a signal`;
- `the status command printed no status`, for an exit 0 with an empty first line;
- `the status command could not be run: <why>`, for a program that cannot be started: for one
  that is not executable, `the status command could not be run: spawn /home/you/bin/tickets-status
  EACCES`.

For a GitHub issue the failures have the pull requests' words: `gh timed out after 10 s`, `gh is
not installed`, the first line of `gh`'s own message (not logged in: `To get started with GitHub
CLI, please run:  gh auth login`), `gh exited <n>`, and `not found` or GitHub's message for an
issue it does not find. `gh` is called as for the pull requests (`gh api graphql --hostname
github.com`, 10 seconds, no `GH_HOST`), in batches of 50 (the pull requests' hold 10).

**An example**, for a made-up tracker at `https://tickets.example.com/`, whose API answers
`{"state": "In Progress"}` for `GET /api/tickets/<key>` to a bearer token. Save it as
`/home/you/bin/tickets-status`, make it executable (`chmod +x`), put the token alone in a file that
only you can read (`chmod 600 ~/.config/tickets-token`), and try it by hand (`tickets-status
ABC-123; echo $?`) before the rule above points at it:

```python
#!/usr/bin/env python3
import json, os, sys, urllib.parse, urllib.request

CATEGORIES = {"new": "todo", "in progress": "doing", "in review": "review",
              "on hold": "blocked", "resolved": "done", "cancelled": "closed"}
try:
    with open(os.path.expanduser("~/.config/tickets-token")) as secret:
        token = secret.read().strip()
    url = "https://tickets.example.com/api/tickets/" + urllib.parse.quote(sys.argv[1], safe="")
    request = urllib.request.Request(url, headers={"Authorization": "Bearer " + token})
    with urllib.request.urlopen(request, timeout=8) as reply:
        state = json.load(reply)["state"]
    print(state)                                  # line 1: the status' text
    print(CATEGORIES.get(state.lower(), ""))      # line 2: its category, or nothing
except Exception as error:
    print("tickets.example.com: %s" % error, file=sys.stderr)
    sys.exit(1)                                   # one line on stderr: the failure's words
```

**When it is read.** At once, in the background, when you set or change a ticket in the window
(`skydeck ticket set` reads nothing: the window reads the status of a session it lists at its next
round, or run `skydeck ticket refresh <ref>`); then by the window's server,
for the sessions its pages list: when the address was never tried, or its last attempt is older than
`ticketRefreshMinutes` (10 by default; 1 to 1440), and, for a status whose category is `done` or
`closed`, when it is older than 12 hours instead. The server reads one ticket at a time, so one
status program runs at a time, and starts at most 5 programs in one round, the rest in the next.
Nothing is read for a session the window does not list, and nothing at all for an address no
provider takes. **Now, whatever its age:** `↻` in the ticket's dialog, or `skydeck ticket refresh
[<ref>]` — for one session's ticket (the one you set, else its group's), printing `<short id>
ticket: <address> · <status>` (after a failure ` (status not read: <why>)`), or `<short id>: no
status is read for this session's ticket`; without `<ref>` for the ticket of every session, done
ones included (as `skydeck pr refresh` reads every session's pull requests), each address once,
printing `fetched 3, failed 0` at its end, one program after the other. A result the window's
server read reaches every open window within a second; one that a command read, at the server's
next refresh (within 2 seconds). The window's server reads `ticketStatus` and `ticketRefreshMinutes` when it
starts: after you change either by hand, run `skydeck window --restart`. `ticketRefreshMinutes`
changed in the window's Settings applies at once; `ticketStatus` is changed in the file only.

**Where it shows.** The ticket's chip becomes `<name> · <status> ↗`, in the category's colour (the
name still underlined); its tooltip holds the address, then `In Progress, checked 3m ago`, or, after
a failure, `status not read: <why>` and under it the last status and its age. A ticket that is only
the group's link has the chip once a status is known or was tried, and that chip is the status
alone — `In Progress`, in its colour, with no name and no ` ↗`, since the group chip beside the
title names the ticket and stays its link; `status not read` in grey while its reads all failed —,
its tooltip the ticket's name, the address and the age; a click on it opens the ticket. The button
stays `+ ticket`, since it names the ticket you set. The row of the list gets a second small chip after the
pull-request chip: the status cut at 14 characters (`…` when cut), in the same colour, `<name> ·
<status>` in its tooltip, and nothing at all while no status is known. The ticket's dialog has a
line above its field, `In Progress · checked 3m ago` (`status not read: <why> · last In Progress,
checked 3m ago` after a failure, `status not read yet` before the first attempt; one line, whole
in its tooltip), and the `↻`. The
filter and the quick switcher find a session by its status' text too. `skydeck show <ref>` prints
`ticket:` with ` · <status>` after the address and, after a failure, a line `status not read:
<why>` under it; its `--json` `ticket` gains `status`, `category`, `okAt`, `triedAt` and `error`
(each null when not known). The statuses are kept in the database (migration 4, below).


#### Which sessions need you (stage B)

A session **needs you** for one of four reasons. Its row then has a coloured bar at its left, a
bold title and the reason on its second line, in the reason's colour, with how long ago it began;
an ended row that is not running has the two lines too:

| The second line | Why | It goes |
|---|---|---|
| `needs you · <detail> · 3m` (`needs you · 3m` without a detail), in the waiting colour | Claude Code asks: a permission prompt or a question is open in the session. The detail is what Claude Code says it waits for, cut at 120 characters with `…`. | when the prompt or the question is closed, wherever you answer it |
| `finished · not seen · 2m`, in green | its turn ended while you were not looking at it, and it is idle | when you have seen it (below), when its next turn starts, or when it stops running |
| `ended unexpectedly · not seen · 2m`, in the crash colour | the program of its terminal in the window ended, but not the normal way (as `/exit` ends it): `claude` crashed or was killed, or the terminal's keeper died | when you have seen it |
| `marked unread · 2m`, in blue | you marked it unread (`e` or `Unread`, below), running or not | when you come back to it (below), or with `e` or `Read` |

The age is left out while skydeck does not know when the reason began. A session with several
reasons shows the first of them in this order.

**Marked unread.** You looked at a session but want to come back to it later: press `e` in the
list (`Focus: list`) or `Unread` in the header. The toast says `Marked unread: it needs you until
you come back to it.`, and the session needs you as for any other reason, in every window and
after a restart of the window, until you **come back to it**: select it again from another row (a
click, the keys, the quick switcher or Ctrl+Shift+J) and stay 1.5 seconds in a window that has the
focus, or type into its terminal. Staying on it after marking it, the window losing and getting
back the focus, reloading the window or opening a second one with it selected do not read it. `e`
again, or `Read` in the header, takes the mark away (`Marked read.`); on a session that finished
or ended unexpectedly, `e` marks it read as if you had looked at it. A session that asks keeps
asking (the toast says `it asks something: it needs you until it is answered`), and a session
marked done cannot be marked (done takes the mark away). A turn that ends on a session marked
unread shows `finished`; coming back clears both. Marking a session unread sends no desktop
notification. A parked session can be marked too: its row shows the mark, and it stays quiet.

**Seen.** You have seen a session once it has been the selected one for 1.5 seconds in a skydeck
window that has the focus (in front: the one you work in), or at once when you type into its
terminal. Selecting it is enough, also for a session that runs in another terminal (its card
shows). A turn that ends while you look at its session never shows `finished`, and a terminal
that ends while you look at its session never shows `ended unexpectedly`: both are seen as they
happen. Selecting another session, or the window losing the focus, ends the looking; when the
window comes back to the front, the session selected in it is seen after 1.5 seconds or a little
more.

Asks and finished turns come from the files Claude Code itself keeps for every running session,
so they show for the sessions that run in another terminal too; `ended unexpectedly` is only for
the window's own terminals.

**The title bar** starts with the count, `3 need you` (`1 needs you`), after a dot in the waiting
colour, before the counts per state: `3 need you · 2 working · 1 waiting · 14 not running`, with `1
in another terminal` and `1 in the background` (a session Claude Code runs in its background) before
`not running` when there are such sessions. A session that needs you is counted there and in no
other count. The count takes in every session the list lists, also those the filter or the folded
Earlier hides; a done session that has stopped is counted only while done sessions are shown
(`show`, or `a` in the list). The window's title, which the taskbar button shows, is `(3) skydeck`,
and `skydeck` while none needs you.

**Ctrl+Shift+J** selects the next session that needs you: first those that ask, the one that has
waited longest first; then those that ended unexpectedly; then those that finished, the oldest
first; then those marked unread, the one marked first first. Pressed again it goes on, and after the last it starts over. As with Ctrl+Shift+1…9, the
session's terminal takes the keyboard, or the list when it has none. The key bar says `no session
needs you` when none does, and `no other session needs you` when only the selected one does (it
stays selected). It goes only through the rows the list shows: when the filter or the folded Earlier
hides some, the key bar says how many, `2 more that need you are hidden by the filter or the fold`
(`1 more that needs you is hidden by the filter or the fold`), or with none shown `2 that need you
are hidden by the filter or the fold`; clear the filter (Esc in the list) or unfold Earlier. While a
dialog is open it says `close the edit first (Esc)` and selects nothing.

**Several windows** show the same marks, the same count and the same title, but for what each
lists (the done sessions it shows); Ctrl+Shift+J follows each window's own filter and fold. A
session seen in one window is seen in all of them.

**Desktop notifications.** At the right of the title bar, `Turn on notifications` shows until Edge
has your answer. Click it once: Edge asks whether the page may show notifications (its own
prompt). Allow, or Block: either way the button goes, and it comes back only when that answer is
reset in Edge's settings for the site. Closed without an answer, the prompt leaves the button
there. When Edge or the company's policy refuses (the button is not there at all, or it goes at
once without a prompt), or you chose Block, nothing else changes: the count in the title bar and
`(3) skydeck` on the taskbar still show what needs you.

The window's own Edge profile (its profile folder, above) keeps the answer, not your own Edge's,
and keeps it per address: after a change of `window.port` the button shows again. To see or
change it, open a normal Edge window on that profile folder, as manual check W13 does, in
PowerShell (with the folder `skydeck doctor` names):

```powershell
& "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --user-data-dir="C:\Users\<you>\AppData\Local\skydeck\edge-profile"
```

and in its address bar `edge://settings/content/notifications`; close that window afterwards, the
skydeck window stays. Windows' own Settings › System › Notifications › Microsoft Edge turns
notifications off for every Edge window, yours too.

With notifications allowed, a session that **starts** to need you while no skydeck window has the
focus shows one desktop notification: its title is the session's title, its text `asks: <detail>`
(`asks` without a detail), `finished` or `ended unexpectedly`. It goes to one window, the one that
had the focus last. None comes while you work in a skydeck window (the marks and the count say it
there), none when its reason only changes (it asked, then finished), and none for what already
needed you when the window's server started. A newer notification of a session replaces the older
one, and the page closes a session's notification once that session no longer needs you. A click
on one brings the window to the front and selects the session. While a dialog is open it only
brings the window to the front, and the key bar says `close the edit first (Esc)`. A session the
list does not show (the filter, the folded Earlier) and that has no terminal in the window is not
selected: the key bar says `that session is hidden by the filter, the fold or a closed block`. A
session that a closed block hides is selected, terminal or not, and its block opens — but not one
that no longer needs you, has no terminal in the window and sits in a closed block (the window
cannot know a closed block's sessions): that click is refused with the same line; open the block
to see it. Whether a
notification pops up is also Windows' own business (its Do not disturb, its settings for Edge),
which skydeck does not touch.

Nothing is installed for any of this: turn ends are read from Claude Code's own files, so the hook
entries stay as they were, `skydeck install` is not run again, and `skydeck doctor` says what it
said before.

#### Restore after a restart (stage C)

When WSL stops — `wsl --shutdown`, a restart of the PC, or WSL's own stop after its last client
("Keeping WSL running" above) — every `claude` of the window ends with it. The window, an Edge
window, stays (not after a PC restart) and says `skydeck's server is not answering (since …)`. In
a WSL terminal of your own, run `skydeck window`:

- It starts the window's server. When the server before it ended while a window was open, the new
  server expects that window back: the command says `skydeck: waiting up to 7 s for the open
  window to come back; --new-window opens one now`, and once the old window has connected again,
  `skydeck window: a window is already open`; it opens no second one. When none comes, it opens a
  window after the wait. After a PC restart with the window left open it can wait those 7 seconds
  for a window that cannot come, then it opens one.
- The old window says `WSL has restarted since <time>: the sessions that were running have ended.`
  (`<time>`: when it lost the old server).
- **The banner**, at the top of the list, offers the sessions that `skydeck restore` offers
  (design.md 7.8): every session of the last boot before this one that ended unexpectedly, not done
  — those still open when WSL stopped, and those that had ended unexpectedly earlier in that boot.
  `Before the restart (last activity today at 18:02) 3 sessions were open`, then a checkbox per
  session, `<short id>  <title> · no exit recorded` (or `· ended 17:58`, with `· was working` after
  it when a turn was cut off), ticked as `skydeck restore` preselects them (those still open, and
  those that ended within two minutes of that boot's last event; the others are listed unticked),
  and the buttons `Restore 3` (the number counts the ticked ones) and `Not now`. The time reads
  `today at 18:02`, `yesterday at 18:02`, `on 12 Nov at 18:02` or `on 12 Nov 2025 at 18:02`, in the
  page's (Windows') time zone, and follows the clock: `today` becomes `yesterday` at midnight. The
  sessions are listed, and restored, in the order they last had under Open (numbered or not), so
  they come back in the same order under Open, each taking the lowest free number in that order;
  the others follow. `skydeck
  restore` uses the same order.
- **`Restore 3`** starts the ticked sessions as `skydeck restore` does — each through the same
  checks, `restoreBatch` at a time, the memory check before each batch — but in the window: they
  show under Open as `starting…`, then run, each in the next free slot. Nothing is selected and the
  keyboard stays where it is, in every window. A double click acts once.
- **The report**, under the banner's place, shows the lines of the run as they come, those that
  `skydeck restore` prints: `started <short id> <title>`, `timed out <short id> <title>`, `failed
  <short id>: <why>`, `not started <short id> <title>`, a `stopped: …` line when the run stopped,
  and last one line `restore finished: 3 started` (the counts of `started`, `timed out`, `failed`
  and `not started` that are not 0; `restore finished: nothing was started` when all are). While
  the run goes, the banner shows `A restore is running.` in place of its buttons, and its
  checkboxes are disabled. The report keeps the last 200 lines; once it has ended, its × removes
  it. Every open window shows it, also for a restore that `skydeck restore` asked for. When a run's
  last line never reaches the page (the connection dropped, the server stopped), the report ends at
  the next list with `the end of this report did not arrive; the list shows what started`. The
  banner and the report take at most 40 % of the list's height and scroll inside it; they resize no
  terminal.
- **One restore runs at a time**, whoever asked: another one, from a window or a command, is
  refused with `a restore is already running; wait until it has finished`.
- **What stops a run**: too little memory before a batch (`stopped: only <n> MiB of memory
  available, less than restoreMinFreeMb (<m> MiB)`, as in step 1); a batch in which no session
  started while sessions are left (`stopped: no session of this batch started`: a `claudeCommand`
  that the server cannot start would otherwise open a terminal for every session); a busy database
  (`stopped: skydeck's database is busy; press Restore again (or run skydeck restore) for the
  rest`). After the first two, the sessions it did not open are reported `not started`. A session
  whose terminal in the window ended before its start was reported is `failed` at once.
- **A restore started from the banner cannot be stopped in the window**: `skydeck window --stop`
  ends it (`stopped: the window's server is stopping`); the sessions it already opened go on
  starting, the rest are `not started`. One that `skydeck restore` asked for stops with Ctrl+C in
  its terminal, as in step 1.
- **`Not now`** hides the banner for this restart, also across `skydeck window --restart`;
  `skydeck restore` still offers the sessions, and so does the quick switcher (stage E: `>restore`,
  "The quick switcher (stage E)" below); the banner comes back after the next restart.
  When the offer changed meanwhile, it says `this offer to restore is no longer shown`.
- **The settings are the server's.** A restore in the window uses the `restoreBatch`,
  `restoreMinFreeMb`, `restoreStartTimeoutSeconds` and `claudeCommand` that the server read when it
  started, and its sessions get the server's environment ("Starting it" above): after a change of
  `config.json` by hand, run `skydeck window --restart`. The three restore keys changed in the
  window's Settings ("Configuration") apply from the next restore; `claudeCommand` is changed in
  the file only.

#### Starting sessions in the window from a terminal (stage C)

`skydeck resume <ref> --window` and `skydeck new --window` (with `--label`, `--group` and `--
<claude flags>` as always; `resume` takes `-- <claude flags>` too, its flags in place of the ones
it was started with) ask the window's server to start the session in the window, as the
window's own Resume and New do: through the same checks, with the same refusals and exit codes
(`skydeck: <short id> is running (pid <n>)` or `skydeck: this session is already open in the
window`: exit 4; what `skydeck new` refuses, and what a resume's flags may not hold: exit 2). The
command prints on stderr the lines
`skydeck resume` or `new` would print (such as `skydeck: original flags unknown; resuming with
defaults`), and exits with its code. `--here`, `--tab` and `--window` exclude each other: two of
them are a usage error, exit 2 (`skydeck: --here and --window cannot be used together`).

- **It never starts the window's server**: run `skydeck window` first (the lines when it is not
  running are below). A server of this checkout is used also when it runs an older build; one from
  before stage C cannot take the request (below).
- **A session started so gets the server's environment, not your shell's**: that of the shell
  `skydeck window` ran in ("Starting it" above; `skydeck doctor` names it). To change it, run
  `skydeck window --restart` from the shell you want.
- In the window the session is listed under Open, in the next free slot. Nothing selects it, and
  the keyboard stays where it is.
- **When no window is open**, the command opens one after the server's answer, as `skydeck window`
  does (the 7-second wait above included) — not after a usage or reference error (exit 2 or 3),
  which started nothing. A window that cannot be opened is one line, `skydeck: the window could not
  be opened: <reason>; run skydeck window`, and the exit code stays the answer's.
- **Inside a Claude Code session** (a `!` command, or Claude Code's own tools) it never opens a
  window, as `skydeck window` does not run there either. It can still start the session in your
  window while the server runs, and with no window open it says `skydeck: no window is open; run
  skydeck window in a terminal of your own`. So an agent's shell can start a session in your
  window.

**`"terminal": "window"`** in `config.json` (create the file as `{ "terminal": "window" }` when
there is none) makes the window the place for every command:

- `resume` and `new` with no option, and with `--tab`, go to the window; `--here` still starts
  `claude` in this terminal. With `"here"` or `"wezterm"`, only `--window` goes to the window.
- `restore` looks for the window's server before anything else, so that `skydeck: the window is
  not running; run skydeck window first` comes before its list and its question. It then lists and
  asks as in step 1, opens a window first when none is open (so that the sessions start at the
  window's size, and a question Claude Code asks at its start can be answered there; a window that
  cannot be opened is its one line, and the restore goes on), and hands the chosen sessions to the
  server, which runs them as the banner's Restore does. It prints each line
  of the run on stdout as it comes, and `waiting for <n> sessions` when nothing else came for 10
  seconds; after 30 seconds without a line, `skydeck: the window's server stopped answering; run
  skydeck to see what started`, exit 1. The exit code is the run's (design.md 7.8): 0; 1 when a
  session failed, timed out or was no longer offered, or the run could not go on (a busy database);
  5 when it was stopped (for memory, after a batch in which no session started while others were
  left, by the server's stop); with 5 its last line is `skydeck: restore stopped before it
  finished; see above`. Ctrl+C ends the command at once, and the server then stops the run that it
  asked for: the window's report says `stopped: the command that asked for it stopped`, and the
  sessions already opened go on starting. `--dry-run` asks the server nothing.
- `R` in the interactive list asks the server to resume the session: `opened <short id> in the
  window`, with `; no window is open; run skydeck window` after it when no window is open (`R` opens
  none); a refusal is the message line; a start that failed says `starting <short id> in the window
  failed; the details are printed when the list ends`.
- `skydeck doctor` says `ok       terminal: window (sessions start in the skydeck window; resume,
  new and restore need skydeck window to run)`.
- A value other than the three is refused as every mistake in the file: `skydeck:
  /home/you/.config/skydeck/config.json: "terminal" must be "here", "wezterm" or "window"`.

**When the window cannot take it**, the command starts nothing itself and exits 1 with one line
(`restore` and `R` leave out the ending `, or use --here`, and `; use --here`):

| When | The line |
|---|---|
| No server runs | `skydeck: the window is not running; run skydeck window first, or use --here` |
| The server does not answer | `skydeck: the window's server (pid <n>) does not answer; skydeck window --restart stops it` |
| It is still starting after 5 seconds | `skydeck: the window's server (pid <n>) is starting and did not finish within 5 s; run skydeck window again, or skydeck window --restart to replace it` |
| It runs from another checkout | `skydeck: the window's server runs from <checkout>, not from this checkout; skydeck window --restart here replaces it, or use --here` |
| It is of a build before stage C | `skydeck: the window's server is older than this command and cannot start sessions for it; run skydeck window to restart it, or use --here` |
| It is stopping | `skydeck: the window's server is stopping; run skydeck window, or use --here` |
| It is still starting after 30 seconds | `skydeck: the window's server did not finish its start within 30 s; it started nothing: run skydeck window again, or use --here` |
| No answer within 30 seconds | `skydeck: the window's server did not answer within 30 s; it may have started the session: run skydeck to see whether it runs` |
| It failed while it answered | `skydeck: the window's server failed while it answered the request (500: failed); it may have started the session: run skydeck to see whether it runs` |
| The connection broke after the request reached it | `skydeck: the window's server cannot be asked on <socket> (<code>); it may have started the session: run skydeck to see whether it runs` |
| A label or group over 1,024 bytes, or a request over 64 KiB (a long prompt after `--`) | `skydeck: the window's server refused the request (<kind>); use --here` |

For `restore`, 30 seconds without a line is the `stopped answering` line above, a failure while
the server answered ends `(500: failed); run skydeck to see what started`, and a connection that
broke before the first line ends `it may have started the restore: run skydeck to see what
started`.

**`skydeck show <ref>`** marks a holder that is the program of a terminal of the window, or runs
under it: `holder:    pid 4242 since 2026-11-12T08:58:00.000Z (in the skydeck window)`, and a
holder that Claude Code runs in its background with `(in Claude Code's background)`. It needs no
running server and asks it nothing; `--json` is unchanged.

#### Search, the chips and blocks (stage E)

**The filter** is the field at the top of the list, `Filter: title, group, note, PR, ticket,
directory, short id   /` while it is empty. A click into it, or `/` while the list has the keyboard
(`Focus: list`), gives it the keyboard: its border takes the selection's colour and the caret
blinks in it. What you type there is text, and the list follows each keystroke; but Enter ends
the entry and gives the keyboard back to the list, Esc does the same and clears the field, Tab
goes on to the chips below, and the window's keys (its Ctrl+Shift chords and Ctrl+Tab) and the
reload keys act as anywhere, but Ctrl+Shift+V, which pastes into the field as the browser does. With the keyboard on the list, Esc clears the filter, and the next Esc goes to the
terminal.

- **Words.** The text is split at white space into words, and a session is listed when every
  word, in any order and in either case, is found in one of its fields: the title, the group, the
  note, the directory, or an attached pull request (`owner/repo`, its number, or
  `owner/repo#number`). `orb login` lists a session titled `ORB-2107 fix login`, and `web#7` one
  with `acme/web #7` attached. A word is never found across two fields.
- **The short id.** A word of at least 4 characters also lists the session whose id starts with
  it: the first characters of the short id in the header (or in `skydeck ls`'s last column), or
  the whole id. A shorter word is looked for in the fields only, so that `fix 2` does not list
  nearly every session through the digits of its id.
- **While a word is typed**, done sessions are listed too, with their `done` mark; every section
  is unfolded and every block flat (below); the footer `17 done hidden · show` is not shown; and
  nothing folds: ← and → in the list do nothing, nor does a click on Earlier's header. The chips
  below do none of that. A filter — a word or a chip — that leaves no session says `No session
  matches the filter.`; chips that match only done sessions while `Show done` is off say `Only done
  sessions match the filter.`, with the footer `2 done hidden · show` under it. A text of white
  space only is no filter. The title bar's counts, the `need you` count and `(3) skydeck` do not
  change with the filter or the chips: they count what the list lists without them.

**The chips**, under the field: `Running` (the sessions under Open), `Open PR` (those with a pull
request that is not merged or closed: open, draft, `not fetched` or `can't read`), `Has note`, and
`Done` (only the sessions marked done). A click turns one on or off, drawn pressed while it is on,
and leaves the keyboard where it was. Every chip that is on must hold, with every word: `Running`
with `Has note` lists the running sessions that have a note. A chip narrows the list as you see it
without one: it lists no done session — nor an empty copy ("A copy made by Claude Code's background
feature") — unless `Show done` is on or a word is typed. So `Has note` alone lists the sessions with
a note that are not done (a done one that still runs stays under Open, as without a chip), and the
footer says how many done ones it leaves out, `2 done hidden · show`, whose `show` lists them;
`Done` lists the done ones by itself, and then there is no footer. With chips alone the sections
stay as they are — Earlier folded or unfolded as it was, ← and → in the list and a click on its
header fold and unfold it — and so do the cards, each counting the sessions the chips leave in it;
setting or clearing a chip folds, unfolds, opens and closes nothing by itself (a card you close
while the chip hides the selected session in it opens again when the chip is cleared, as any card
that holds the selected session does). Esc clears the words, not the chips: a chip stays on until it
is clicked again, the page reloads, or the switcher (below) clears it to show a session it hides.

**Show done**, at the right end of the chips' row, is a switch: a small box, with a ✓ while it is
on. It adds the done sessions to the list, each with its `done` mark, and it is the same switch as
the list key `a` and the footer's `show` (`done sessions shown · hide`): each turns the others on
and off. While `Done` is on it is drawn dimmed and keeps its state (its tooltip says `the Done
filter lists done sessions by itself`); a click still turns it on or off, for when `Done` is off
again. The chips and the switch are buttons: Tab from the field reaches the four chips and then
`Show done`, Enter or Space presses the one that has the keyboard, and while one has it no list
key acts.

**Blocks.** In every section — Open, Recent and Earlier —, each on its own, the sessions of one
group sit together as a block when there are at least two: under Open only running ones, under
Recent only recent ones (not running, last active in the last 7 days), so a group with sessions in
two sections is two blocks. Every session of the group is in its block, one that has a terminal of
the window and one that needs you too. A block sits where its first session sits in the section's
order (under Open: by slot until you move a session, then the order you gave it), and the others
follow it in that order, so the slot numbers under Open can run `1 3 2` — until you move a session
(Shift+↑ or Shift+↓ in the list, "Using the window"), which gives the numbers out again top to
bottom. A new session of a group joins its block, also a block you moved. A group is its exact text:
`ORB-1` and `orb-1` are two. A session whose group no other session of its section has, or that has
no group, is listed as before. A section's count counts every session in it, those of a closed block
too.

A block is drawn as a card: a box with a thin edge and rounded corners, a little off the colour of
the list, with room around it. Its first line is its caption: an arrow (▾ while the block is open, ▸
while it is closed), the group's name (cut with `…` when it is long) and, small and dim, the number
of its sessions. An open block holds all its sessions inside the card as ordinary rows: none is
indented, none is marked `×4`, and the ticket key or group is not repeated on them, since the
caption says it. A block is open until you close it. Closed, it is its caption alone: no session is
shown, the first one hidden like the others. When sessions it hides need you the caption says so, `▸
ORB-2107 4 · 1 needs you`, that part in the colour of the title bar's `need you` count; the title
bar counts the same whether a block is open or closed. While a word is in the filter there are no
cards: every session is a flat row with its group. With chips alone the cards stay, each counting
the sessions the chips leave in it, and a closed one stays closed.

- A click on the caption line closes or opens the block (the whole line is the control). It
  selects nothing and leaves the keyboard where it was, with one exception: on a closed caption that
  is itself selected (below) it opens the block and selects its first session, as → in the list
  does. While a session of the block is selected, a click does not close it: the selection, the
  keyboard and the right side stay, and the key bar says `this block holds the selected session; it
  stays open` (← on a session of the card closes it). A double click acts once.
- In the list (`Focus: list`): ← on any session of an open block closes the block and selects its
  caption. → on a session of a block unfolds Earlier, as on any session. A group the server would
  refuse (below): nothing.
- The caption of a closed block can be selected, like a row, but the caption of an open block
  cannot: ↑ ↓ (and Home, End, PgUp, PgDn) move through the sessions and the closed captions
  in the list's order, and pass over the captions of open blocks. A selected caption is drawn like a
  selected row. It stands for the block and selects no session, so nothing is marked seen, no
  notification is held back and no session is acted on. The right side shows a small card of the
  group — its name, `3 sessions`, ` · 1 needs you` when any of them needs you, and `→ or Enter opens
  the group` — and no terminal. → or Enter opens the block and selects its first session, a real
  one, and the keyboard stays on the list; ← folds Earlier, as on a session in no block (a held ←
  does it once, and inside Earlier it selects the line above, a session or a closed caption). `d`,
  `l`, F2, `g`, `n` and `p` do nothing there, and the key bar says `no session selected`. When the
  block opens by itself while its caption is selected (below), or its group has fewer than two
  sessions in the section any more, nothing is selected: ↑ ↓ start again from the first line.
- A block you closed stays closed until you open it or reload the page, also when its sessions leave
  and the block forms again later.
- A closed block opens by itself while one of its sessions, the first too, has a terminal of the
  window whose program has not reported its session yet (a start, or a program that ended before it
  reported, until you close its terminal), so that its row shows — while it starts, under Open,
  with its slot number, which its slot chord reaches; one that ended has no number —; it then
  stays open. While such a session holds it open, ← and a click on the
  caption do nothing, and the key bar says why: `this block holds a session that is still starting;
  it stays open` while its terminal may still start (wait, and the block can be closed once the
  session is known), or `this block holds a terminal that ended at its start; close it first` when
  its program ended before its session was known (select that session and press Close on its ended
  bar).
- Whatever selects a session that a closed block hides, its first one too, opens the block, and it
  stays open when the selection leaves, until you close it again: Ctrl+Shift+1–9 on its slot,
  Ctrl+Shift+J when it needs you, a click on its notification, a pick in the switcher, a resume that
  brings it, → or Enter on its caption, or a newer session of its group that makes the selected one
  a hidden member. Ctrl+Tab skips a session a closed block hides when no terminal of the window
  holds it (the page does not know a closed block's sessions), as it skips a session that the filter
  or the folded Earlier hides and that no terminal of the window holds; one that a terminal of the
  window holds it selects, and its block opens.
- `d` in the list on a session of an open block marks that session only: the others stay a card,
  or the last one stands alone as a plain row, and the selection goes to the row after it (stage D's
  rule). With done sessions shown the session stays listed and stays selected.
- While a word is typed, every session stands alone; under chips alone the cards stay.

(Until 2026-11-16 only Recent and Earlier stacked, closed by default, and running sessions never
did; the owner asked for blocks in every section, open by default. Until 2026-11-17 the first
session of a block was its head with `×4` after its key, the others were indented under it, and a
closed block showed its head and a line `+3 more in ORB-2107`; the owner found it hard to see what
belongs where, and asked for the groups to be more visible: the cards.)

Each window has its own filter, chips, closed blocks, folded Earlier and done shown. A reload (F5)
forgets all of them: the page starts again with an empty filter, no chip on, Earlier folded, done
sessions hidden and every block open. What a window shows of a session is the same in every
window.

#### The quick switcher (stage E)

**Ctrl+Shift+P**, or `Switch…` at the right of the title bar (the key bar's hint is `Ctrl+Shift+P
switch`), opens the quick switcher over the window: a field with the keyboard in it, `Switch to a
session…  (title, group, note, PR, ticket, directory, short id)` while it is empty, and under it every
session the list lists with done ones shown — also those that the filter, the chips, the folded
Earlier or a closed block leave out of the list — under those of four headings that have a
session: `Needs you` (in Ctrl+Shift+J's order), `Open` (in Open's order, the slots first), `Not
running` (the most recent first) and `Done` (the done sessions that are not running, the most
recent first). Each session
shows its title, its state (`not running · 3h` for one that is not running) and its directory,
its pull-request chip, its slot and, at the right, its short id. Type to narrow it: the words
are the filter's (each must be found in a field, or, with at least 4 characters, start the id),
and the words found are marked in each title. At most 50 sessions are listed; the footer then
says how many more match: `… · 3 more: type to narrow`.

In its field ↑ ↓ move the highlight, PgUp and PgDn by a page; Enter acts on the highlighted
entry (after `new`, the New line comes first and ↓ reaches the sessions); Esc, or Ctrl+Shift+P again, closes the switcher, and the keyboard goes back where it
was; Tab and Shift+Tab do nothing; every other key is text (Ctrl+Shift+V too, which pastes as
the browser does). The footer names the keys and what
Enter does to the highlighted session: `↑ ↓ move · Enter switch · Esc close` for a session that
has a terminal of the window or runs in another terminal, `↑ ↓ move · Enter resume here · Esc
close` for one that has neither — a session that is not running, or one whose program runs
without skydeck knowing where (step 1's resume then refuses it). A click on a session does what
Enter does (a double click acts once); a click outside the panel closes the switcher.

**Enter** closes the switcher, selects the session and does what Enter on its row in the list
does:

- a session with a terminal of the window: its terminal shows and takes the keyboard (an ended
  one under its bar);
- a session that runs in another terminal: its card, and the list has the keyboard;
- every other session (`Enter resume here`): it is resumed into the window, the list has the
  keyboard until its terminal comes and takes it. A refusal (an expired session's, for one) shows
  on its card, or in the key bar when the list does not show the session.

When the list does not show that session, the list first changes so that it does, by what hides
it: the filter's field and the chips are cleared (the key bar says `the filter was cleared to
show <short id>`), done sessions are shown, Earlier is unfolded; a closed block opens by itself
for its selected session. A done session a chip matches only needs done sessions shown: the chip
stays on.

Enter acts only on the answer to what you typed: pressed right after a keystroke, it waits for that
answer (usually a fraction of a second) and then acts on the highlighted entry of it, the first
one — the highlight goes to the first entry of each new answer (the New line for `new` … `new
session`), and stays on its entry while a list only moves the sessions. Typing on, closing the switcher or a lost connection drops a waiting
Enter. While the page is not connected the switcher says `skydeck's server is not connected` in
place of its sessions, and Enter does nothing. When no session matches it says `No session matches.`

While the switcher is shown the window under it takes no click and no key. Every window chord but
Ctrl+Shift+P (and Ctrl+Shift+V, the field's paste) says `close the switcher first (Esc)` in the key
bar and does nothing else, Ctrl+Shift+H too (opening the switcher hides the key help); the reload
keys reload. While one of stage D's dialogs is open, Ctrl+Shift+P and `Switch…` say `close the edit
first (Esc)`. Each window has its own switcher.

**The restore offer** (stage C). After `Not now` on the restore banner, the switcher still offers
that restore until WSL restarts, in command form only: type `>restore` (or `>r`, `> rest`, `>
RESTORE`: a text whose first character is `>`, and after it at least the first letter of
`restore`; `>` alone lists nothing), and the
entry `Restore 3 sessions from yesterday at 18:02` is listed (the time as the banner says it),
while no restore runs. Enter on it, not a click (a click on it does nothing), restores the
sessions the banner had preselected, and the run's report shows where the banner's report shows;
the footer then says `↑ ↓ move · Enter restore · Esc close`. A text
that starts with `>` lists no session; without the offer it says `No command matches. > settings
opens the settings; > tour starts the tour of the window; > new starts a new session; > restore is
listed after Not now on the restore banner, until WSL restarts.` (`> settings`, `> tour` and `> new`
are the switcher's other three commands; `> new` opens the New session form, as Ctrl+Shift+N
does.) Every other text but `new` (below) lists
sessions only (` >restore`, with a space first, looks for the word `>restore`), so the offer is
never one Enter away. One text more offers New without `>`: `new` (or `new s`, up to `new
session`, any case) puts `New: start a new session in a project directory` first, highlighted, and
the sessions that match `new` under it; Enter or a click opens the New session form, ↓ goes to the
sessions.

#### A selected session the list does not show (stage E)

When the list stops showing the selected session — the filter or a chip hides it, done sessions
are hidden again, or a filter is cleared while Earlier is folded and the session is in it (← and
a click on Earlier's header select the row above it before they fold) — no row is selected and
the list's keys act on none: `l`, F2, `g`, `n`, `p`, `d` and `k` say `no session selected`. When a
terminal of the window holds the session, the right side keeps it: the terminal with its header,
whose controls edit that session as usual (a click on the title, ✎, `Note`, `Done`, `Pull
requests`), and once its program has ended, the ended bar with Resume and Close (and Other
flags…, which closes nothing here, since no card would show the session). A session
without a terminal of the window shows nothing on the right then, no card (only the line `The
selected session shows here.` while the list holds no session at all). `Done` in the header
of such a session asks first while it runs in a terminal of the window that can end it (as `d`
does, "Done." above); for another one that runs or starts it says `Marked done. skydeck cannot end
this one: end it in its terminal. Hidden once it stops.` (for one in Claude Code's background
`Marked done. It runs in Claude Code's background: end it in claude agents. Hidden once it
stops.`), else `Marked done: hidden from the list. It comes back on new activity.` The new form (Ctrl+Shift+N) starts in its directory while a terminal of the window
holds it. When the list shows the session again (the filter cleared), it is selected again.

#### The icon (stage E)

The page has an icon of its own: a blue-to-violet cloud drawn as a line, with a terminal box in
front of it and a white prompt (`>_`) in the box, on a transparent background (the taskbar's own
colour shows around it). Its `favicon.ico` holds the picture drawn for every size the window's
taskbar button and its title bar show at a scaling of 100 % to 250 % in steps of 25 % (16 to 64
pixels), the lines bolder at the two smallest; manual check W3 says whether Edge shows it there and
whether it is sharp.
Settings, Appearance, `Icon` picks it: `Blue`, the icon above, or `Ember`, the same drawing in
orange (`window.icon` in `config.json`). The window's title bar takes the new icon at once. The
taskbar button may keep the old one until you close the window and open it again
(`skydeck window`).
The page also has a manifest, for the icon: Edge's menu may offer to install the page as an app.
Do not: the window is opened by `skydeck window`, and the page is built not to be installable (its
manifest names no start address).

#### Colours

The gear at the right end of the title bar opens Settings; its first group, **Appearance**, chooses
the window's colours, and a choice applies at once. Every window of the same Edge profile follows a
change at once, and the choice holds across restarts (it is kept in the window's Edge profile, not
in `config.json`).

- **Mode**: `Auto`, `Light`, `Dark`: light or dark as Windows is (Auto), or always light or dark.
- **Colour theme**: the colour theme of the light or dark the window shows now, for the list and
  the terminals alike. Light and dark each keep their own: light has Default, Iris, Fomalhaut and
  Gruvbox Material Light, dark has Default, Iris, Pleiades (after VS Code's Andromeda theme),
  Fomalhaut, Mistral Dark and Gruvbox Material Dark.

**Claude Code's own theme.** Claude Code draws parts of its screen in the colours of its own theme
(`/theme`), whatever the window shows. Set it to **Auto (match terminal)**, so that it picks its
light or dark theme to match the window's. A Claude Code that runs does not follow a later change
of the window between light and dark: after one, start or resume the session again. Settings says
it too, under `Mode`.

**The window's light or dark, for a status line.** A status line or a script runs without a
terminal to ask, so it cannot tell whether the window is light or dark. The window writes it into
a file instead, `~/.local/state/skydeck/theme` (`$XDG_STATE_HOME/skydeck/theme` when you set
`XDG_STATE_HOME`): one word, `light` or `dark`, and a newline. It follows the window that had the
focus last, as you change Mode or Colour theme, and as Windows changes between light and dark
while Mode is Auto. While no window is open, the file keeps the last word the window wrote; until a
window has been open once there is no file. In a status line script, for black text on a light
window and white on a dark one (`printf '\033[%sm…' "$colour"`):

```sh
theme=$(cat "${XDG_STATE_HOME:-$HOME/.local/state}/skydeck/theme" 2>/dev/null || echo dark)
if [ "$theme" = light ]; then colour=30; else colour=37; fi
```

The word is about skydeck's window, not about the terminal a session runs in: the status line of a
session started in another terminal still reads the window's last word.

The place of the file and its two words are what you can rely on; nothing else about it is
promised.

### Known limits of stage A

- **A second window** could open when `skydeck window` started a server while an old window was
  still open: after the server died or was stopped (`--stop`), or after a WSL restart. Since stage C
  the new server expects that window back and the command waits for it ("Restore after a restart
  (stage C)"); the cases that are left are in "Known limits of stage C". (After `--restart`, or an
  update that does not upgrade the database, the command waits for the open windows, so none opens
  then. An update by hand that upgrades the database can open one: close every skydeck window and
  tab before it, as "Updating by hand" says; `skydeck update` stops the old server first and needs
  no closing.)
- **Ctrl+C on a waiting `skydeck window`** leaves its launch address usable until its 30 seconds
  are over.
- **Another program on skydeck's port.** A program that listens on `127.0.0.1:<port>` on the Windows
  side, or inside WSL while no server runs, gets the window's page loads instead of skydeck's server
  (design-step-2.md, 15.3). An open window sends it nothing and says `something answers on port
  <n> that is not skydeck's server; nothing was sent to it`; a window opened meanwhile shows that
  program's page. Such a page can leave a service worker in the window's profile that keeps
  answering later loads: Chromium keeps it even when skydeck's server answers its script with 404
  (the page tests show it); whether Edge drops it is not known (W25). The way out: close every
  skydeck window, **delete the window's profile folder**, and run `skydeck window --new-secret`.
  `--new-secret` alone does not remove a worker.
- **A rebuilt screen.** After a server restart, or when a terminal is shown again after the page
  let it go (it keeps at most 8 attached), the screen is rebuilt from a snapshot. Not rebuilt: the
  scroll region, the saved cursor, the character sets and the tab stops; links written before the
  snapshot are not clickable after it (the rest of a link that was open comes out as plain text);
  underline styles and colours; and a few rarer cases (design-step-2.md, 7.2), among them a
  character cut off from the emoji it modifies at the moment of the snapshot, which takes a cell of
  its own. Most of it heals when the program draws that part again (W26).
- **Keys.** Ctrl+C with text selected in the terminal interrupts the program; Ctrl+Shift+C copies
  (and the selection was copied already when the mouse let go of it, unless `Copy on select` is
  off).
  On a keyboard layout whose letters are not Latin (Russian, Greek) the Ctrl+Shift letter chords,
  Ctrl+R and Ctrl+V are not recognised; US and Czech are not affected. A key pressed while the
  keyboard was outside the terminal never reaches the program, also when it brings the keyboard
  into the terminal (Enter on a row, Esc from the list) and is held: press it again.
- **Sizes.** A session started in the window (a card, the ended bar, the new form) starts at the
  size it keeps, with one exception: in a window that has not shown a session's header yet, the
  first terminal is asked for without the header's room, and it is resized once when it is shown.
  With several windows open, clicking into a window can give it the terminal's size while the
  program has asked for focus reports.
- **The list.** An expiring session says `expires soon`, without the number of days. From an empty
  filter field it is two Escs to the terminal. A resume card's warnings about flags (`original
  flags unknown; resuming with defaults`, flags not passed on) show until the terminal replaces
  the card, not after a successful resume. In one rare case
  (a click outside the list and, within a double click's time, a click on a row a list update has
  just moved under the pointer) that row is resumed as by a double click.
- **A flood of output.** When a program writes faster than skydeck can show (megabytes at once), a
  key pressed in that moment can be lost: press it again, Ctrl+C included.
- **A paste larger than the program takes.** While a program does not read its input, skydeck keeps
  only a few MiB of it waiting; what comes beyond that is not delivered, and the window says
  `this terminal is not taking input at the moment: not all of what you typed or pasted reached the
  program`. After a paste the program can then be
  left inside a bracketed paste (it takes what follows as pasted text, Enter included). skydeck
  cannot close the open paste. A new paste sends a new end marker, which a program that follows the
  bracketed-paste convention takes as the end; whether Claude Code does is not checked (W6).
- **A resume here of a session the window is starting.** A `skydeck resume` that starts `claude` in
  your terminal or a tab (not `--window`) of a session whose window terminal still shows
  `starting…` is not refused because of it: wait until it runs. (`--window` and `"terminal":
  "window"`, stage C, are refused then: `this session is already open in the window`.)

### Known limits of stage D

- **Two windows.** Label, group and done are last-write-wins between two windows, and between a
  window and a command, as between two commands. Only the note is guarded: a save over a note that
  changed meanwhile is refused, with your text kept in the box.
- **The toast's Undo has no key of its own.** It is a button: a click presses it, or Tab until it
  has the keyboard and then Enter. The toast is shown for 5 seconds, and the next toast replaces it.
  Once it is gone: `a` in the list (`Focus: list`) shows done sessions, then `d` on the session.
- **A long note** (over 64 KiB, 65,536 bytes of UTF-8) is edited with `skydeck note <short id>`
  only: its dialog says `this note is longer than the window edits; use skydeck note <short id>`.
  A label or group over 1,024 bytes is refused before it is sent (`the label is longer than skydeck
  takes: at most 1,024 bytes of UTF-8`).
- **Line breaks.** A note whose line breaks are CR or CRLF (another program wrote it) is saved
  with LF ones after an edit in the window.
- **Text in a dialog and a reload.** While a dialog holds changed text, closing the window, Edge's
  reload and the page's own reload when it reconnects to a server of another build (after an
  update) ask first, with Edge's own prompt; leaving loses the text. Staying after an update keeps
  the dialog and its text, but the page stays not connected (a save says `skydeck's server is not
  connected; try again`): copy the text, close the dialog (Esc; twice for a changed note), then
  press F5. Text typed between an F5 on an unchanged
  dialog and the reload is held back only by that prompt.
- **A busy database.** When the database was busy right after a save, a dialog opened then can
  start from the text before the save; a note saved from there is refused as changed elsewhere.
  Close the dialog and open it again.

### Known limits of stage B

- **Turns while no server runs.** A turn that ends while the window's server is not running, and
  every turn that ended before the update to stage B, is not recorded and never shows `finished`;
  neither does a turn so short that it starts and ends between two of the server's looks at Claude
  Code's files (it looks once a second).
- **Seen needs the window in front.** A session selected in a window that does not have the focus
  (behind another window, or on a second screen while you work elsewhere) is not seen, however long
  it shows there.
- **One notification, to one window**, the one that had the focus last, and only while no skydeck
  window has the focus. With no window open none comes, and none comes later for what happened
  meanwhile: the marks and the count are there when you open one. A browser tab of a
  `--print-url` address counts as a window: when it had the focus last, the notification goes to
  it, and it shows nothing unless that browser allows the page's notifications.
- **A notification keeps its first words** when its session's reason changes (it asked, then
  finished): only a start notifies. One that was shown before the page reloaded (after an update, or
  F5) is not closed by the new page; a session the filter or the folded Earlier hides keeps its
  notification until the list shows its row without a mark, or nothing needs you any more. A done
  session that has stopped never notifies, also when a window that shows done sessions marks it.
  What Windows does with a notification the page closes is manual check W11's.
- **What a notification shows**: the session's title and, for an ask, its detail, which may name a
  command or a path (W19). On a shared screen others can read it; judge for yourself whether to
  allow notifications there.
- **The first start of a stage B server.** A terminal of the window whose program ended
  unexpectedly while no server ran (its keeper waits up to 10 minutes for one) is marked `ended
  unexpectedly · not seen` by the next server, without a notification. At the first start of a
  server of stage B, which has no marks yet, that can be a session that ended before the update:
  its row shows `ended unexpectedly · not seen` once; select it, and it goes.

### Known limits of stage C

- **A window that connects during a restore** (opened or reloaded meanwhile) shows that one runs,
  and its report lines from then on, not the earlier ones.
- **A restore started from the banner has no Stop** in the window: `skydeck window --stop` ends it,
  and the sessions it opened go on starting.
- **`R` opens no window.** While it waits for the server's answer (up to 30 seconds while the
  server is still starting) the list draws nothing and takes your keys only after the answer. A
  line longer than the terminal is cut in the list's message line; `skydeck resume --window`
  prints it whole.
- **The waiting line names `--new-window`** also when `resume --window`, `new --window` or
  `restore` wait for the open window: that is an option of `skydeck window`.
- **The 7-second wait.** After a PC restart with the window left open, the first `skydeck window`
  can wait 7 seconds for a window that cannot come. A window that was minimised or hidden for more
  than 5 minutes is woken by Edge only once a minute (design-step-2.md 6.3), so it can come back
  after the command has opened a new one: close one of them. A server replaced within its own 7
  seconds (another `--restart`, a crash, another `wsl --shutdown`) no longer expects the window, and
  the next `skydeck window` opens a second one; so does a server that died within about 2 seconds
  of its first window's connect. When the server's start hangs, the waits add up (about half a
  minute before Edge is started).
- **The first update from stage A or B** can still open a second window once: their server keeps no
  mark of its open windows. Close every skydeck window first, as "Updating by hand" says.
- **A terminal whose keeper ended unexpectedly** (its bar says `the terminal's keeper ended
  unexpectedly; claude ended with it`): while its `claude` may still be running, for at most 60
  seconds, the window refuses to start the session again — Resume, `--window`, restore — with
  `<short id> is running (pid <n>)`. A `claude` that still runs after those 60 seconds and has not
  reported its start is no longer seen, and a start of its session then starts a second one.
  Closing the terminal, or restarting the server, ends the window's refusal sooner; then only the
  session's resume lock refuses, until 60 seconds after the launch. Wait a minute before you start
  such a session again.

### Known limits of stage E

- **How far search reads.** A word counts in its first 64 characters, and only the first 16 words
  of a text count: a longer filter is cut after its 16th word (the key bar says `the filter is
  cut to its first 16 words`), and the switcher's footer says `only the first 16 words are
  searched` (`only the first 1,024 bytes are searched` for a text over 1,024 bytes). Each field
  is searched in its first 16,384 characters (a long note in the first 16,384 characters of its
  text). Characters are counted as JavaScript counts them, in UTF-16 units: most emoji count as
  two.
- **The switcher lists at most 50 sessions**: type more to narrow it.
- **A title whose lower case is longer** than the title itself (a few letters such as `İ`) shows
  no marked words in the switcher.
- **A character you cannot see**, a zero-width space or a control character pasted into the field,
  is part of a word: a filter that looks empty, or like a plain word, can then list nothing. Clear
  the field (Esc) and type it again.
- **The `need you` count and a filter.** A done session that needs you and that a filter lists
  shows its mark, and Ctrl+Shift+J reaches it, but the title bar's count leaves it out (without
  the filter it is not listed), so the key bar's `… hidden by the filter or the fold` counts one
  too few for each such session.
- **`d` in the list (`Focus: list`) while a word is typed.** The toast says `Marked done: hidden
  from the list. It comes back on new activity.` while the filter still lists the session, with its
  `done` mark.
- **`d` in the list under `Done`.** It takes a session's mark away, so the session leaves the list
  (`Done` lists done ones only) as any session a filter stops matching ("A selected session the list
  does not show" above): no row is selected, and ↑ and ↓ start again from the first line.
- **Blocks the window cannot close.** A block whose group is over 1,024 bytes (of UTF-8) cannot be
  closed: ← in the list on a session of it and a click on its caption do nothing, and it stays open.
  A window remembers at most 64 closed blocks: closing another opens the one closed first again (and
  when its caption was selected, nothing is selected).
- **The automatic pull-request refresh** (design.md 7.3) follows the sessions the list's
  sections show, and a selected session the list does not show while a terminal of the window
  holds it (its header shows its pull requests). So the sessions a closed block hides — under
  Open too, and its first session too, since a closed block shows no session at all — get no
  automatic refresh until you open the block, nor do the switcher's, as those of a folded Earlier
  never did: open the block, or use `↻` in the session's pull-request dialog.
- **A session that a terminal of the window went on in, and that ended before its first
  prompt**, has no transcript, so the list does not list it once its program has ended — for
  one, `/clear` in a resumed terminal (Claude Code goes on in a new session there), then `/exit`
  before any prompt. Selected, its ended terminal keeps stage A's bar, without Resume, and with
  Close only once the end is known. (A session started with Ctrl+Shift+N keeps its row while its
  terminal is there, with Resume on its ended bar.)

### What `doctor` says about the window

After the lines of step 1, `skydeck doctor` prints the window's. It starts no program for them but
`python3 --version` and, only inside the window and only when the window's server answers the
comparison of the environment, your login shell once (above, "When a session lacks a variable your
terminal has"); nothing on Windows; it signals nothing but that shell's group at its 10-second
limit, never connects to a keeper and creates nothing. Until the window's server has run once
(skydeck's key is made then), every one of these lines that would be a `problem` is `info`, so that
an installation that uses only the commands is judged as before.

| Check | A `problem` means |
|---|---|
| python3 | `python3` on `PATH` is missing, older than 3.9, or gives no version: the window opens no terminal. |
| `/usr/bin/python3` | It is missing or not executable: the server would run without the core limit that keeps it from writing crash dumps. |
| the window's server | Normally `info`: whether one runs, its pid, checkout, build, up time, pages, terminals, and where its environment came from. A problem when it runs another build of this checkout (`skydeck window --restart`), runs from another checkout, is alive but does not answer, answers its ping but not its status, or is starting and did not finish within 5 seconds. When a startup file of your login shell changed after the server took its environment, an `info` line follows it: `~/.bashrc changed at <time>, after the window's server took its environment: new sessions in the window do not have the change yet; open a new terminal and run skydeck window --restart, then restart the sessions that need it` (whether the window's bar is closed or turned off). Then, when the copy lacks variables (or has them with another value), one `info` line names them: `this terminal has <n> variables the window's server lacks or has with another value: <names>; …` in a terminal of your own, `a fresh shell has <n> variables …` inside the window (12 names at most, then `and <n> more`); none when there is no difference. Instead of it: `the environment is not compared from inside Claude Code: …` in a Claude Code session outside the window; inside the window, when the fresh shell gives nothing to compare, `a fresh login shell (<path>) did not finish within 10 s and was stopped` (or `ended with a failure`, `printed no environment`, `could not be started`) `, so the environment was not compared: …`, or `the login shell is <path>, not bash, zsh or fish: …`; and `the environment was not compared: <why>` when the comparison itself fails. None of these is a problem. |
| port | Something that is not this installation's server listens on `127.0.0.1:<window.port>` inside WSL (`doctor` only reads `/proc/net/tcp`; a program on the Windows side cannot be seen from WSL). Stop it, or set `window.port`. |
| launch alarm | A launch address was used twice, so another program may have skydeck's key: run `skydeck window --new-secret`. |
| update | Never a problem: what the window's last check for a newer skydeck found ("Updating" below) — `update: 3 new commits on origin/main (fetched 2h ago); skydeck update applies them`, `update: skydeck is up to date (…) (fetched 2h ago)`, or `update: never checked …` —, and, when its last fetch failed, when and why. `doctor` itself uses no network: it reads what the window's server stored. |
| keep-alive | A server or a terminal runs and neither the keep-alive nor `instanceIdleTimeout=-1` is in effect (above). |
| interop | `WSL_INTEROP` is not set in this shell (it cannot start Windows programs), or `<runtimeDir>/interop`, the link the sessions' Windows programs (an image paste) go through, points at nothing that answers: `skydeck window --restart`. |
| the C: drive | It is not mounted at `/mnt/c`. |
| Edge | `window.edge` does not exist or is not a file. |
| profile folder | It cannot be found and `window.profileDir` is not set. |
| runtime directory | The directory of the server's and the keepers' sockets is not yours or not mode 700, or a socket path in it would be 108 bytes or longer. `info` when `XDG_RUNTIME_DIR` is passed over because you do not linger (`loginctl enable-linger <you>` makes it usable). |
| vendored files | A file of `vendor/MANIFEST.json` is missing or changed: a broken checkout (`git status`). |
| keepers | Never a problem: how many terminals run, and one line each. A shell opened under a session's terminal is held the same way and counted with them; its line says `a session's shell` after its keeper version. |

### Updating while the window runs

In a WSL terminal of your own:

```sh
skydeck update --check
skydeck update
```

`--check` only looks: it lists what is new and changes nothing else; the window and the sessions
stay as they are. `skydeck update` brings the checkout up to date and restarts the window's server
for the new code, and the window stays open: it says for a few seconds that the server is not
answering, then reloads itself for the new page and connects again, and the command waits up to 7
seconds for it, so it opens no second window. Sessions keep running, and so does a session's
shell; every terminal's screen is rebuilt (see "Known limits"). Keepers that run keep the code they started with; new terminals get
the new keeper. No `npm ci`, no `skydeck install`. "Updating" below says what each line means,
when the command refuses and what to do then. The window also says by itself when there is a newer
skydeck ("The window says when there is one" below): `Update available` in its title bar, whose
dialog's `Update now` does the same as `skydeck update` without a terminal ("Update now in the
window" below).

By hand — for a checkout that does not have `skydeck update` yet, or when it refuses —:

```sh
cd ~/skydeck
git pull
skydeck window
```

The commands run the new code at once, as before. The server keeps running the code it started
with until `skydeck window` finds that it is of another build and restarts it, with the line of
"Starting it" above, and waits up to 7 seconds for the open windows in the same way.

The update that brings stage D resizes every terminal of the window once, when a window first
shows it after the update: the header is two lines taller than stage A's (one for the pull
requests, one for the note), so the terminal under it gets a little less room, and Claude Code
redraws its screen, as at any resize. From then on the header has one height for every session,
and editing never resizes a terminal.

An update that upgrades the database is different when you update by hand: close every skydeck
window and tab first ("Updating by hand" below). A command of the new code that upgrades the database while
the old server still runs makes that server stop by itself (its windows say that it is not
answering), and the `skydeck window` that follows can open a second window beside the old one.
`skydeck update` needs no closing for it: it stops the old server before any code of the new
commit opens the database, and it says when an update may upgrade the database.

The update that brings stage B is one of them: close every skydeck window and tab, then `git
pull`, then `skydeck window` ("Updating by hand" below). Nothing is to be installed again: stage B adds no
hook entry (turn ends are read from the files Claude Code keeps), so `skydeck install` is not run
again and `skydeck doctor` says what it said before. It resizes no terminal: the header keeps its
height. Then click `Turn on notifications` once ("Which sessions need you (stage B)" above).

The update that brings stage C installs nothing either and resizes no terminal. From it on, the
server keeps a mark of its open windows, so that `skydeck window` after a WSL restart waits for the
old window instead of opening a second one; the server it replaces keeps none, so close every
skydeck window and tab first for this update too, as for stage B. The banner shows only after WSL
or the PC restarted; to have every command start in the window, set `"terminal": "window"`
("Starting sessions in the window from a terminal (stage C)" above).

The update that brings the terminal's frame (softer lines around the terminal, and a margin
between the terminal's text and the list, the header and the key bar) resizes every terminal of
the window once, when a window first shows it after the update: the margin takes a little room (at
a window of 1400 × 900, about two columns and one row), and Claude Code redraws its screen, as at any
resize. It installs nothing; from then on the terminal's size changes only with the window's.

## Checking: `skydeck doctor`

`doctor` prints one line per check, `ok`, `info` or `problem`, under the heading of its group
(Versions, Recording, Claude Code, GitHub, Window; a group with no line has no heading), then a
blank line and the verdict: `no problems`, or `1 problem` / `<n> problems` with each problem line
again. It exits 1 when any line is a problem. It does not read new sessions in and creates nothing (but the copy of the database, when
it is the first command to open one that an update upgrades: "Going back"), so it can run on a
broken installation.

| Check | A `problem` means |
|---|---|
| skydeck, Claude Code, system | Never a problem: the three lines under Versions, first of all, say what runs, so that a report of a problem can say it too. `skydeck` is the line `skydeck --version` prints. `Claude Code` is the first line that `<claudeCommand> --version` prints, without the ` (Claude Code)` at its end (at most 60 characters), or `Claude Code: version not read (<why>)`: `not installed`, `timed out after 5 s`, `exited <n>`, `ended by a signal`, `printed no version`, `could not be started: <code>` (such as `EACCES`), or `the configuration cannot be read` (then nothing is started). `system` is the distribution's name (`PRETTY_NAME` in `/etc/os-release`) and the kernel's release (on WSL it ends in `WSL2`), `unknown` for what cannot be read. |
| hook entries | `SessionStart` or `SessionEnd` has no entry in the settings file that is exactly what install writes, or wrote before, for `<dataDir>/skydeck-hook`. Run `skydeck install`. An entry of the older form (the `SessionStart` command ending in `>/dev/null 2>&1 \|\| true`) is no problem, but one `info` line says so: `info     the SessionStart hook entry in <file> is of an older form: a session in a window terminal is not told about skydeck doctor; run skydeck install to replace it` (it shows whatever `window.sessionHint` says; see "What a session in the window is told"). |
| the hook link | `<dataDir>/skydeck-hook` does not resolve to a file. Run `bin/skydeck install` from the checkout. |
| Node.js | The Node.js that runs `doctor` is older than 24.12. |
| database | The database does not exist (run `skydeck install`), cannot be opened, or is not writable. |
| spool, last event | `info`: how many hook events wait to be read, and how long ago the last one came. A problem only above 1000 waiting files. `no events yet` is normal until the first session starts after the install. |
| `spool/bad` | Hook files that could not be read are kept there for seven days, then removed. The line gives their count and age. |
| `hook.log` | `info`: its last five lines. The hook writes there when it had to drop an event. |
| scripted runs dropped | `info`: how many events of scripted runs (print mode, SDK hosts, editor extensions) were dropped; they are not sessions a person works in. A scripted run that holds a session skydeck knows is not dropped (see "If something goes wrong"). |
| last refresh | Something was skipped at the last command: a hook file, a process, or a transcript folder or file that could not be read. The line says what and why. |
| Claude Code's folders | `<claudeHome>/sessions` or something under `<claudeHome>/projects` cannot be read. A folder that does not exist yet is only `info`. |
| Claude Code's ← shortcut | Never a problem: it is your choice. `ok       Claude Code's ← shortcut is off (<file>)`; while it is on, `info     Claude Code's ← shortcut is on: ← on an empty prompt sends a window terminal's session to the background, and the list then shows it running in Claude Code's background once it has a message (before that, a in the window shows it); to turn it off: skydeck install asks, or /config in Claude Code ("← opens agents")`; when the file cannot tell, `info     Claude Code's ← shortcut: cannot tell from <file> (<reason>); skydeck leaves it alone; to turn it off: /config in Claude Code ("← opens agents")`, with the reasons of install's line (Install, step 3). It shows nothing else of the file. After you turned the shortcut off, an `on` here means the key is `true` or gone again: you turned it on in `/config`, or a session that was running wrote its older copy of the file back (then turn it off again once that session has ended). |
| `gh` | `gh` is not installed, or not logged in, or GitHub cannot be reached. Run `gh auth status`. |
| terminal | With `"terminal": "wezterm"`: `wezterm cli --no-auto-start list` failed. Is a WezTerm window open? With `"here"` the line is `ok`, and with `"window"` too: `terminal: window (sessions start in the skydeck window; resume, new and restore need skydeck window to run)`; whether the server runs is the window's server line. |

## Updating

In a WSL terminal of your own (not a `!` command inside Claude Code):

```sh
skydeck update --check
skydeck update
```

`skydeck update` brings the checkout it runs from up to date with the branch of a remote that its
branch follows, and restarts the window's server for the new code. In this order:

1. **It looks.** The checkout must be a git checkout of its own, on a branch that follows a branch
   of a remote (`origin/main`), with no change to a tracked file that is not committed (files git
   does not track do not count). Then `git fetch` from that remote, in your terminal: a passphrase
   prompt works, and Ctrl+C ends it with nothing changed. Then what is new, newest first, at most
   20 commits (then `… and <n> more`):

   ```
   3 new commits on origin/main (0.9.16 → 0.9.19, 1a2b3c4..5d6e7f8):
     5d6e7f8  the newest commit's subject
     4c5d6e7  the one before
     3b4c5d6  the oldest new one
   what is new:
     Parked: set a session aside
   ```

   `0.9.16 → 0.9.19` are the versions of the commit the checkout is at and of the newest one (the
   nearest version tag of each, as `--version` reads it; the new one's before anything is applied); the ids are the first 7
   digits of each commit's id, for reading only; the update itself uses the whole id. `what is new:` and the titles under it come only when the update brings notes of
   what is new (the files of `docs/news/`, newest first); the window's dialog shows their text. When the new commits change `src/store/migrations.ts`, one more line says so:
   `this update changes the database's upgrade steps: it may upgrade the database, which an older
   checkout cannot open; a copy of the database as it was is kept first, and docs/install.md
   ("Going back") says how to return to 1a2b3c4`, with the commit the checkout is at (see "Going
   back" below). With nothing new it says `skydeck is up to date (main at 0.9.16, 1a2b3c4, as origin/main)` and does nothing
   else: no server is looked at, stopped or started.
2. **`--check` ends here**, with `run skydeck update to apply it`. Its fetch has changed what a
   `git fetch` changes — the remote-tracking refs (`origin/main`), the tags it follows, and what
   your own git configuration asks of a fetch (`fetch.prune`, say) — and nothing else: not your
   files, not the index, not your branch or HEAD, not the window or the sessions. It also works
   inside Claude Code.
3. **It stops the window's server** of this checkout (`skydeck: stopped skydeck's window server; 2
   terminals in the window keep running`), then **moves the branch forward** to the commit it
   listed (a fast-forward, never a merge commit), then, when a window was open, **runs the new
   checkout's `skydeck window`**: that upgrades the database when the new code brings a new
   version of it (after a copy of it, and says where the copy is: "Going back"), starts the server
   of the new code and waits up to 7 seconds for the open window
   (`skydeck: waiting up to 7 s for the open window to come back; …`), which reloads itself and
   connects again (`skydeck window: a window is already open`). When no window was open it starts
   nothing and says `skydeck: the window's server was stopped for the update; skydeck window starts
   it again`. Last, `updated to 0.9.19`, the version it brought.

The look and the fetch can be ended with Ctrl+C: nothing is changed. **Once the stop of the
window's server has begun — or the fast-forward, when there is no server of this checkout to stop —
Ctrl+C (and a `kill`) no longer end the command**, so that it never leaves the server stopped or
the checkout being written without a word. One that comes during the
stop ends it there: no fast-forward, the window brought back on the code it had (when it was open),
and `skydeck: interrupted before the update was applied; the checkout was not changed` (exit 1).
One that comes later changes nothing: the fast-forward runs to its end (git runs it, and every look
at the checkout after it, in a session of its own, which Ctrl+C does not reach), and so does the
rest. (After a Ctrl+C the shell shows exit status 130 whatever the command printed: the launcher,
`bin/skydeck`, ends with 130 on Ctrl+C once node has ended. Its lines say what happened.) A
terminal closed in the middle ends the command (there is no one left to read what it would say),
but never cuts the fast-forward, which ends by itself: what is left is at worst a stopped server.
In a new terminal, in the checkout, `git status`: no changed file (files git does not track do not
count) and `Your branch is behind '<upstream>' by <n> commits`, the update was not applied —
`skydeck window`, then `skydeck update` again; no changed file and `Your branch is up to date with
'<upstream>'`, it was — `skydeck window`; otherwise see "the checkout may not be as it was"
below.

Each commit's line shows its subject's first 200 characters (a longer one ends with `…`).

An update brings the checkout's files, the hook among them, and never changes Claude Code's
settings file. After the update that brings the line a session in the window is told ("What a
session in the window is told"), run `skydeck install` once, in a terminal of your own, and answer
`y` to `Replace it? [y/N]`. Until then the older `SessionStart` entry lets nothing through: the
sessions in the window are told nothing, which does no harm, and `skydeck doctor` says so in an
`info` line.

The window may stay open, also for an update that upgrades the database: the old server is stopped
before any code of the new commit opens the database, so no old server is left to stop by itself
under it, and the window that was open is the one that comes back. A window whose key could not be
stored (Edge's storage for the page off) cannot reload itself: it says `this window's page is not
the one skydeck's server serves, and its key could not be stored, so it cannot reload itself; run
skydeck window again`. The `skydeck window` the update runs is that run: after its 7 seconds it
opens a new window; close the old one (its ×). The new server gets the environment of the shell you typed
`skydeck update` in, as with `skydeck window` ("Starting it" above): run it from a plain shell.
With `skydeck update` typed in a terminal, a window that was not open is never opened (an update
started from the window, "Update now in the window" below, always brings it back); one that does
not come back within the 7 seconds is replaced by a new one, as `skydeck window` does.

A server of another checkout is left as it is (`skydeck: the window's server runs from another
checkout (<path>); it is left as it is`), and so is the server when the database was written by a
newer skydeck (`skydeck: the database was written by a newer skydeck, so the window's server is not
looked at; it is left as it is`): the update goes on, and no server is stopped or started.

When it refuses, it says why in one line and changes nothing (exit 1):

| It says | What to do |
|---|---|
| `skydeck update is not run from inside a Claude Code session: …` | Run it in a WSL terminal of your own. `skydeck update --check` works anywhere. |
| `git was not found on PATH; skydeck update needs it` | Install git (`sudo apt install git`), or update the way you installed. |
| `<path> is not a git checkout; update it the way it was installed` | The checkout is not a clone of its own (a copy, a download, a folder inside another repository): update it the way you got it. |
| `this checkout is not on a branch (detached HEAD); update it with git yourself` | `git switch main`, then `skydeck update` again; or by hand. |
| `the branch <name> follows no branch of a remote; update it with git yourself` | `git branch --set-upstream-to=origin/<name>`, then again; or by hand. |
| `this checkout has changes that are not committed (<n> files, the first: <path>); commit or undo them first` | `git status` shows them: commit them, or undo them (`git restore <path>`), then again. |
| `git fetch from <remote> failed (git's own message is above); nothing was changed` | git's own message above it says why (the network, a login). Then again. |
| `this checkout changed while git fetch ran (<branch> at <id>); run skydeck update again` | The branch was switched, or a commit made, while the fetch waited (at a passphrase prompt, say): `skydeck update` again. |
| `this checkout has <n> commits that <upstream> does not have; update it with git yourself` | Commits of your own: push, rebase or drop them with git, then again. |
| `this checkout's git index is locked (<path>): another git command runs in it, or one was cut off and left the file; nothing was changed` | When a git command of yours runs there (an editor's git too), let it end, then again. When none runs, the file was left by one that was cut off: remove it (`rm <path>`), then again. |
| `the window's server (pid <n>) does not answer; skydeck window --restart stops it; nothing was changed` (or the line for a server that is starting) | `skydeck window --restart`, or wait for its start, then again. |
| `git <command> failed: <git's line>; nothing was changed` | git's line says why; `git status`. |
| a line of the window's server or of the database, then `; nothing was changed` | As that line says, then again. |
| `<upstream> is at <id>, not at <id>, the commit the window listed; check again in the window; nothing was changed` | Only after `Update now` (the window's bar shows it): the remote moved on since the dialog looked. Open the dialog again. |
| `<why>, so the update started from the window was not applied; nothing was changed` | Only after `Update now` (the window's bar shows it): the window's server of this checkout was not running when the update began (`no window server of this checkout runs`), or the one that runs is another checkout's, or the database was written by a newer skydeck, so nothing was stopped and nothing merged. `skydeck window`, then `Update now` again; or `skydeck update` in a terminal of your own. |
| `nothing was applied: this checkout is already at <id>; run skydeck window in a terminal of your own to restart the window for it` | Only after `Update now` (the window's bar shows it): the checkout was updated by hand meanwhile, and the window still runs the old code: in a WSL terminal of your own, `skydeck window` (it restarts a server of another build). |

More ends, each with exit 1:

- `<why the server could not be stopped>; the checkout was not changed`: the server was asked to
  stop, or sent a signal, and did not end. `skydeck window --restart`, then `skydeck update` again.
- `interrupted before the update was applied; the checkout was not changed`: Ctrl+C (or a `kill`)
  came while the server was being stopped (above). `skydeck update` again when you want it.
- `the update could not be applied: <git's line>; the checkout is as it was`: git refused the
  fast-forward and changed nothing — most often a file git does not track is where the new commit
  puts one of its own — and the window was brought back as it was. Move the file away, then
  `skydeck update` again.
- Either of the two lines above can go on with `, but skydeck window ended with exit <n>; run
  skydeck window` (or `, but skydeck window could not be started or was ended by a signal; run
  skydeck window`): the window was to be brought back, and its `skydeck window` did not do it (its
  own lines above say why). The checkout is as the line says; run `skydeck window`.
- `the update could not be applied: <why>; the checkout may not be as it was: set it right as
  docs/install.md says ("Updating"), then run skydeck window`: the command could not tell that the
  checkout is as it was, and the window is not brought back on it. **Read `<why>` first, before you
  run any command that writes**, in a WSL terminal of your own, in the checkout:
  - **`<why>` is one of the command's own three** — `git merge timed out` (after 60 seconds), `git
    merge was ended by a signal`, `git merge ended, but HEAD is not at <id>` — **or git's line says
    that it could not write, create or remove a file or folder**, whatever its first word
    (`error: unable to write …`, `warning: unable to unlink …: Permission denied`, `fatal: cannot
    create directory at …`): git was cut off or failed while it wrote, and the files may be half
    new. Only then these four steps:
    1. Make sure no git command runs in the checkout (one of yours in another terminal, an
       editor's).
    2. When `.git/index.lock` is there, remove it (`rm .git/index.lock`): a git that was cut off
       leaves it, and while it is there every git command that writes refuses.
    3. `git reset --hard <upstream>`, with the upstream the command named in its first line (`…
       new commits on origin/main (…)`: `git reset --hard origin/main`): it puts the branch, the
       index and every tracked file at the new commit.
    4. `skydeck window`.

    In this case nothing of yours is lost by step 3, as long as you put nothing into the checkout
    while the command ran. `git reset --hard` discards changes to tracked files and staged files —
    you had none when you typed `skydeck update` (it refuses then, and looks again after the
    fetch) — and it replaces any file that lies where a file of the new commit goes. After a
    fast-forward that was cut off or failed while it wrote, every untracked file in such a place is
    the new commit's own: a file of yours there would have made git refuse before it wrote
    anything. So a file you put into
    the checkout while the command ran is the one thing at risk: move it away before step 3. Files
    git does not track elsewhere, and files it ignores, stay as they are.
  - **Any other `<why>`** — any other line of git's, such as `error: The following untracked
    working tree files would be overwritten by merge:`, `error: Updating the following directories
    would lose untracked files in them:` or `hint: Diverging branches can't be fast-forwarded, you
    need to either:` (a commit made in the checkout meanwhile) — means
    git refused and wrote nothing that matters; only the look after it could not tell (a file came
    into the checkout meanwhile, or the look took too long). `git status`, move away (or commit)
    what git names — it is yours —, `skydeck window`, then `skydeck update` again. No reset.
- `updated to <version>, but skydeck window ended with exit <n>; run skydeck window`: the update is in,
  but the new `skydeck window` failed (its own lines above say why); run `skydeck window`.
- `updated to <version>, but skydeck window could not be started or was ended by a signal; run skydeck
  window`: the update is in, but the new `skydeck window` did not run to its end; run
  `skydeck window`.

### The window says when there is one

The window's server looks for a newer skydeck when it starts and then every hour (or every 15
minutes, or once a day, as Settings says below), and an hour after a check that failed (no
network, say; 15 minutes with `Every 15 minutes`): a `git fetch` of skydeck's own checkout from the remote its
branch follows, which writes what `skydeck update --check`'s fetch writes — the remote-tracking
refs (`origin/main`), the tags it follows, and what your git configuration asks of a fetch —,
never your files, the index or HEAD. The check applies nothing; `Update now` in its dialog does,
after your second click (below).

- **The title bar.** While a newer version is known, every window shows `Update available` right
  before `Switch…` and the gear. A click opens a dialog that looks at the checkout again (without the network)
  and says what is new in plain words: the notes the update brings, each a title and a few
  sentences, newest first. The other changes are folded under one line, `▸ 3 other changes`: a
  click (or Enter or Space) opens the list of their subjects; when the update brings no note, the
  line reads `3 changes` and the list is open. When the update may upgrade the database, a marked
  note says so and which commit to go back to (see "Going back" below). Small at the bottom: the
  version the checkout is at and the new one, then their commits (`0.9.16 → 0.9.19 on origin/main
  (1546b37 → c75af0e)`), and `In a terminal instead: skydeck update`. When the checkout cannot be updated as it is — a change to a
  tracked file that is not committed, commits of your own that the remote does not have — the
  dialog says why and `Once that is set right, in a WSL terminal of your own: skydeck update`;
  when the branch follows no branch of a remote any more, `skydeck cannot tell here whether there
  is an update: …` and the same. Esc or `Close` closes it; `Update now` stands beside `Close` when
  the update can be applied as the checkout is.
- **Settings** (the gear). The group **Updates**, after The window: the choice `Check for
  updates` (`window.updateCheck`): `Off` (`"off"`, which stops the checks at the start and by the
  clock), `Every 15 minutes` (`"15min"`), `Every hour` (`"hourly"`, the default) or `Every day`
  (`"daily"`), saved as you pick it and used at once; then the version that runs (`skydeck
  0.9.16`), a line that says when the last check ended and what it found (`Last check: 2h ago — 3 new commits on origin/main`), or, when it
  failed, when and why (`The last check failed 5m ago: git fetch from origin failed: …`) and what
  is known from the last fetch that worked (`Known from 2h ago: …`); and `Check now`, which checks
  at once, also with `Off`.
- **`skydeck doctor`** prints the same in one `info` line: `update: 3 new commits on origin/main
  (fetched 2h ago); skydeck update applies them`, or `update: skydeck is up to date (…)`, and a
  failed last check beside it. doctor itself uses no network.
- **It never asks.** The check runs with no terminal, no askpass program and no credential
  manager's dialog (`GCM_INTERACTIVE=never`), so a remote that needs a passphrase or a login is a
  check that fails (the block and doctor say so), never a prompt; it gives up after 60 seconds and
  is tried again an hour later (15 minutes later with `"15min"`). A fetch that fails hides nothing: an update an earlier check found
  stays shown. A git call that fails, or a check that cannot run git at all, shows no notice:
  Settings and doctor say why.

### Update now in the window

The dialog's `Update now` does what `skydeck update` does, in the same order, without your
terminal: the window's server starts `skydeck update` of its own checkout in the background, which
stops the server, fast-forwards the checkout to the commit the dialog listed (by its id — it does
not fetch again, so nothing can ask for a passphrase), and starts the new server with the
environment the old one had: the time `doctor` gives for it stays the time that environment was
taken, a bar of a changed shell startup file that you closed stays closed, and a change of a
startup file made before the update still shows it. Every window shows `skydeck is being updated to 0.9.19. The window comes
back by itself.`, closes any other dialog it showed (a text half typed in it is dropped) and takes
no keys or clicks meanwhile; the sessions keep running. Two clicks are always
needed: `Update available`, then `Update now`. Once the update has stopped the window's server, the
window is always brought back, also when the window that clicked was closed meanwhile (unlike
`skydeck update` typed in a terminal, which opens no window that was not open).

- **It worked.** The window reloads itself and a bar says `updated to 0.9.19` (the new version; the
  first update into a skydeck that has versions names its commit instead); its × dismisses it in
  every window.
- **git refused the merge** (a file of yours where the new commit puts one, say). The checkout is
  as it was and the window comes back on the old code; the bar gives git's line (`the update could
  not be applied: …; the checkout is as it was`).
- **Refused before anything was stopped** (an index lock, a change made since the dialog
  opened, the remote moved on): the window stays, and the bar or the dialog says why.
- **The window does not come back.** While the server is away the bar reads `skydeck is being
  updated (since …): … If it is not back within two minutes, the update's log says why:
  <stateDir>/update.log — read it first; then, in a WSL terminal: skydeck window`. Read the log
  first: when it says that the checkout may not be as it was, set it right as "Updating" above
  says before you run `skydeck window`.
- **It is not offered** when the checkout has a change that is not committed, has commits of
  your own that the remote does not have, or follows no branch of a remote: the dialog says why
  and gives `skydeck update` to run in a terminal of your own once that is set right. A second
  window cannot start a second update (`an update is already running`), no update starts while a
  check or a restore runs, and no check starts while an update runs. When the window's server
  cannot be found running from this checkout as the update begins, nothing is changed and the bar
  says why.
- **A window that comes back late.** If the window is not back within `skydeck window`'s waits
  and the terminal the server was started from is long closed, no second window opens, and the
  log's last line says `…, but skydeck window ended with exit 1; run skydeck window` although the
  server runs; the window that comes back later shows `updated to <version>`. Running `skydeck window`
  then is harmless: it says that a window is already open.

The log, `<stateDir>/update.log`, holds the update's own lines, as the terminal would have shown
them; `skydeck uninstall --purge` removes it with the server's logs.

### The version

skydeck's version, `0.9.16`, is a tag of the repository, `v0.9.16`, made on `main` by one GitHub
workflow, Version (`.github/workflows/version.yml`), at every change that is merged: the next
minor version (`0.10.0`) when the change brings a note of what is new (`docs/news/`), else the next
patch version (`0.9.17`). Nobody writes a version in a change; `package.json`'s `"version"` is
`0.0.0` and means nothing. The tags reach your checkout with the fetches skydeck already makes
(`skydeck update`, the window's check): git brings the tags that point at the commits it has.
`skydeck --version` and doctor's first line, Settings' group Updates (`skydeck 0.9.16`), the
update dialog's bottom line (`0.9.16 → 0.9.19 on origin/main`, with the commits after it), and
`skydeck update` name it. A commit past the nearest version tag reads `0.9.16+2` (two commits past
it: a change whose tag has not been fetched yet, or commits of your own). Without a version tag
behind the commit (a clone that fetches no tags, `remote.origin.tagOpt=--no-tags`; a shallow clone
that does not reach one) there is no version: `skydeck --version` says `unversioned`, and every
other place shows the commits' ids as before. With `fetch.prune` and `fetch.pruneTags` set, a
fetch also removes a tag only your checkout has.

For the repository's owner, the first two numbers by hand: on GitHub, Actions > Version > Run
workflow, on `main`, with `bump` `minor` (`0.10.0`) or `major` (`1.0.0`): it tags the head of
`main` (it refuses when `main` moved since the run was started: start it again). Or tag the head of
`main` yourself (`git fetch`, `git tag v1.0.0 origin/main`, `git push origin v1.0.0`): the
workflow goes on from it. Versions never go backwards: the next one always follows the highest
version tag of `main`'s history, wherever it stands, so a tag on an older commit of `main` takes
effect from the next change on. The workflow never moves or deletes a tag; when the tag it would
make stands already on another commit (a stray tag), its run fails and says which tag and commit.
Remove that tag first (`git push --delete origin <tag>`) and push again or run the workflow by
hand; or step past it by hand, with `minor` (with `major` when the stray tag is the next minor).
While `main` has no version yet, only removing the stray tag helps. A commit pushed while a later
one was tagged first gets no tag of its own (it reads as `+<n>` of the tag before it).

### Updating by hand

For a checkout that does not have `skydeck update` yet, and when it refuses, update in this order.
It is the one that is certain:

1. Close every skydeck window (its ×, or Alt+F4 while it is in front), also those opened with
   `--new-window`, and every browser tab of a `--print-url` address: one page left open is enough
   for the second window below. Your sessions keep running in their keepers.
2. In a WSL terminal of your own (not a `!` command inside Claude Code):

   ```sh
   cd ~/skydeck
   git pull
   skydeck window
   ```

   `skydeck window` upgrades the database when the new code brings a new version of it (after a
   copy of it, and says where the copy is: "Going back"), restarts the window's server for the new
   code and opens the window again: every session is there. Then `skydeck doctor`, if you want.

Without the window, `git pull` is all. The links point into the checkout, so the command and the
hook are the new code at once, and the database upgrades itself the next time a command runs.
`npm ci` is needed only for development (`npm run check`); skip it otherwise. Then `skydeck doctor`.

Why the windows are closed first: an update can upgrade the database (the one that brings stage B
does: it adds a table), and the first command of the new code that opens it upgrades it — `skydeck
ls` or `doctor` as much as `skydeck window`. The window's server, still the old code, then stops by
itself at its next write, and the next `skydeck window` finds no server: it starts one and a new
window, and an old window or tab that is still open connects to the new server a moment later. Two
windows (close one). Even `skydeck window` run first is not certain: the old server can stop before
the command has asked it about its open windows. With every page closed there is none to come back.
`skydeck update` has no such order to keep: it stops the old server first.

**An older checkout does not open an upgraded database.** A database that a newer skydeck has
upgraded is not opened by an older one: every command of an older checkout — a second clone, or
this one moved back with `git checkout` — refuses it with exit 1 and changes nothing:

```
skydeck: the database /home/you/.local/share/skydeck/skydeck.db was written by a newer skydeck (schema version 2, this one knows 1); update skydeck
```

and its `doctor` shows the same as a `problem` line of its report (`database … cannot be opened
(the database … was written by a newer skydeck …); the checks that need it are skipped`).

From the update that brings stage B's database (schema version 2) on, this is what every checkout
from before it says. The update that brings a session's ticket (follow-up F18) upgrades it once
more, to schema version 3: it adds one empty column for the ticket to the table of labels, groups
and notes, and keeps every label, group, note, done mark and pull request as it was; from then on
every checkout from before it refuses the database the same way (`schema version 3, this one knows
2`), and nothing takes the column away again. The update that brings a ticket's status (follow-up
F19) upgrades it once more, to schema version 4: it adds one table for the statuses read so far,
by address, and keeps everything else as it was; from then on every checkout from before it —
the one of follow-up F18 included — refuses the database the same way (`schema version 4, this one
knows 3`), and nothing takes the table away again. The update that brings Parked (follow-up F44)
upgrades it once more, to schema version 5: it adds one empty column for the time a session was
parked to the table of labels, groups and notes, and keeps everything else as it was; from then on
every checkout from before it refuses the database the same way (`schema version 5, this one knows
4`), and nothing takes the column away again. The way forward is its `update skydeck`:
`skydeck update` in a checkout that has the command (from the update that brings it on), and
`git pull` in an older one (which prints the same `update skydeck` and has no `skydeck update`).
`skydeck update` runs on such a database, although no other command does: it says `skydeck: the
database was written by a newer skydeck, so the window's server is not looked at; it is left as it
is`, brings the checkout up to date and starts no server. An upgrade only adds to the database; it
changes nothing that is in it. The way back is the copy that skydeck keeps before it upgrades the
database: "Going back", next.

### Going back

Before skydeck upgrades the database, it keeps a copy of it as it was, beside it, and says where:

```
skydeck: the database was brought to schema version 5; a copy of it as it was is at /home/you/.local/share/skydeck/skydeck.db.schema4-20261120T081500Z
```

The command that upgraded it says this line on standard error (in `skydeck update`, the `skydeck
window` it runs when a window was open; otherwise the next command you run); when the window's
server upgraded it, the line is in `<stateDir>/server.log`.
The copy's name holds the schema version that is in it (`schema4`, which the checkout before the
update knows) and the UTC time it was taken. SQLite writes it, whole, also while the window's
server has the database open, with mode 600 like the database (it holds the window's key). Of the
copies, the newest three stay: a fourth removes the oldest. A database that needs no upgrade is
never copied. When the copy cannot be written (no room on the disk, a folder that is not writable,
something of its name already there), the database is not upgraded, the command — or the window's
server, which then does not start — ends with exit 1, and the database is as it was:

```
skydeck: the database /home/you/.local/share/skydeck/skydeck.db was not upgraded: its copy /home/you/.local/share/skydeck/skydeck.db.schema4-20261120T081500Z could not be written (database or disk is full)
```

Make room, or move away what is in the way, then run the command again.

To go back to the code from before an update, and to the database as it was then, in a WSL
terminal of your own:

1. Close every skydeck window (its ×) and every browser tab of a `--print-url` address, then stop
   the window's server:

   ```sh
   skydeck window --stop
   ```

   It says `stopped skydeck's window server; 2 terminals in the window keep running` (or `the
   window's server is not running`); your sessions keep running in their keepers. A session's
   shell counts as one of those terminals; a skydeck from before the shell does not see a shell
   that still runs ("A shell under a session" above), so type `exit` in it first if you want it
   gone. Quit the
   interactive list (`skydeck` with no command) in any other terminal too: from here on no skydeck
   may have the database open.
2. Put the checkout back at the commit the update left. `skydeck update` named it: the first id of
   its first line (`3 new commits on origin/main (0.9.16 → 0.9.19, 1a2b3c4..5d6e7f8):`, so `1a2b3c4`), and the line
   about the database's upgrade steps (`… says how to return to 1a2b3c4`); `git pull` shows it as
   `Updating 1a2b3c4..5d6e7f8`.

   ```sh
   cd ~/skydeck
   git reset --keep 1a2b3c4
   ```

   It prints nothing; `git status` then says `Your branch is behind 'origin/main' by 3 commits, and
   can be fast-forwarded.` (`--keep` refuses, and changes nothing, when a file you changed in the
   checkout is one that the reset would change.)
3. Move the database aside, and put the copy in its place (the folder is `<dataDir>`, "Where things
   are": another one when `SKYDECK_HOME` or `XDG_DATA_HOME` is set):

   ```sh
   cd ~/.local/share/skydeck
   ls skydeck.db*
   mv skydeck.db ~/skydeck.db.newer
   cp skydeck.db.schema4-20261120T081500Z skydeck.db
   ```

   `ls` lists the database and its copies; take the copy the line named (without the line: the one
   whose name has the newest time). When `ls` also lists `skydeck.db-wal` or `skydeck.db-shm`, a
   skydeck still has the database open — end it, and `ls` again — or one that was cut off left
   them: then move them with the database before the `cp` (`mv skydeck.db-wal
   ~/skydeck.db.newer-wal` and `mv skydeck.db-shm ~/skydeck.db.newer-shm`). Left beside the copy,
   they would be read as part of it.
4. Start again: `skydeck window`. The checkout's code opens the copy, whose schema version it
   knows, and every session is in the window.

What skydeck recorded after the copy was taken is lost: the labels, notes, groups and done marks
set since, the pull requests and tickets attached since, and what it noted of the sessions since.
The window's key comes back as the copy holds it: when you replaced the key since (`skydeck window
--new-secret`), the old one is valid again, so run `skydeck window --new-secret` once more. The
sessions themselves are not touched: their transcripts are Claude Code's own files, which
skydeck only reads, and it reads them again. Neither are Claude Code's other files, its settings
and the hook entries in them, nor skydeck's links. The database you moved aside (`~/skydeck.db.newer`)
is the newer one: this checkout cannot open it; keep it until you update again, or delete it. The
next `skydeck update` (once the mistake is fixed) upgrades the database again, and keeps a copy of
it first.

## When the checkout or Node.js changes

The links point at the checkout and at one Node.js binary. If you move the checkout, or delete it and
clone it somewhere else, the links dangle: the `skydeck` command is not found, and the hook records nothing (it
is silent, and never disturbs a session). If you remove the Node.js version that `<dataDir>/node`
points at, the launcher falls back to `node` on `PATH`, and stops with the message above when that
one is older than 24.12.

In both cases, run install again from where the checkout now is (with `SKYDECK_NODE` set if the
default `node` is older than 24.12):

```sh
cd ~/skydeck
bin/skydeck install
```

It re-points the links and says so (`linked ... -> ...`). The settings file is already right, so it
prints `hook entries already present` and changes nothing there (an entry of the older form is the
one exception: it asks `Replace it? [y/N]`, "An installation from before the start hook could
speak").

## Uninstalling

```sh
skydeck uninstall
```

First the window: when the window's server runs, `uninstall` stops it as `skydeck window --stop`
does and says `stopped skydeck's window server; <n> terminals in the window keep running` (the
sessions in the window and their keepers are never stopped), and when the window's Edge profile
folder exists it names it: `the window's Edge profile is in
C:\Users\you\AppData\Local\skydeck\edge-profile; Edge wrote it and skydeck leaves it (delete it
yourself)`. Then it undoes the install, in this order:

1. **Settings.** When the settings file is still exactly what install wrote, and the backup install
   made still exists and holds no hook entry of skydeck's, the file is replaced by that backup
   (`restored ... from ...`). After a yes to `Replace it?` there can be two backups: when nobody
   changed the file since, the one that comes back is the first install's (the file as it was before
   skydeck), not the one the replace named, which holds skydeck's older entry and is never restored.
   Otherwise (you or Claude Code changed the file since) it removes only the two hook entries that
   are exactly what install writes, or wrote before (the older `SessionStart` entry), and leaves
   everything else (`removed the hook entries from ...`). A hook that merely mentions
   `<dataDir>/skydeck-hook`, or an entry of an install with another hook path, is not skydeck's and
   stays. This path writes the file in skydeck's formatting too: when that changes more than the
   removed entries, it first keeps the file as it is in a new backup and says so (`the rest of the
   file was rewritten in skydeck's formatting; the file as it was is kept in ...`, naming any number
   that lost digits). When there was no settings file before the install, and nobody changed it
   since, it removes the file.
2. **Links.** It removes `<dataDir>/skydeck-hook`, `~/.local/bin/skydeck` and `<dataDir>/node`, each
   only when it still points where install pointed it. One that points elsewhere (another checkout,
   or another Node.js) is left alone and named: `left ... alone: it points at ...`.
3. **Backups.** It names every backup of the settings file (`kept the backup ...`). It never removes
   one.

It leaves Claude Code's ← shortcut as it is: that is your choice in Claude Code, and skydeck cannot
tell who set the key. To turn the shortcut back on, use `/config` in Claude Code (the option "← opens
agents"), or set `leftArrowOpensAgents` to `true` in `~/.claude.json` (or remove the key) and start
your sessions again. The backup install made of that file stays, and is not named; it holds your
account details, so remove it yourself when you no longer need it.

The database, its copies (`skydeck.db.schema<V>-<time>`, "Going back"), the spool, the window's
logs and `theme` file and `config.json` (with the window's copy of it,
`config.json.skydeck-backup`) stay. Sessions that are running keep running: skydeck never stops a process by
itself.
`uninstall` creates nothing, except that one backup when it needs it (and, when it is the first
command to open a database an update upgrades, the copy kept before the upgrade).

```sh
skydeck uninstall --purge
```

does the same and then removes the data, state and configuration folders (`<dataDir>`, `<stateDir>`,
`<configDir>`): from each only what skydeck writes there — the database and its copies, the spool, `hook.log`,
`config.json` and its copy, the window's logs, its `theme` file and runtime folder, a link inside them that `uninstall` left alone —
and then the folder. It cannot be undone. A folder that holds anything else (a file of yours, an
editor's backup), is a symbolic link, is another user's or cannot be read is left alone, whole; the
others are still purged, and the last line says which folder stayed and why (`skydeck is
uninstalled, but --purge did not remove …`, exit 1). It refuses, changing nothing, while `HOME`,
`SKYDECK_HOME` or one of `XDG_DATA_HOME`, `XDG_STATE_HOME`, `XDG_CONFIG_HOME`, `XDG_RUNTIME_DIR` is
set but empty or not an absolute path: skydeck ignores such a value (see "Environment variables"),
or for `HOME` takes it as it is, and would purge the installation it then finds. It also refuses,
before anything is undone, while a terminal of the window may still run (`uninstall --purge removed
nothing: terminals of the window may still run: …; end those sessions first`): purging would remove
their keepers' sockets, and their screens could not be shown again. End those sessions in `claude`
first. It leaves the backups (they are in Claude
Code's folder) and the compile cache (`~/.cache/skydeck`, see "Environment variables"). To remove
skydeck altogether, delete the checkout last.

An example of the output:

```
restored /home/you/.claude/settings.json from /home/you/.claude/settings.json.skydeck-backup-20261113T090105Z
removed /home/you/.local/share/skydeck/skydeck-hook
removed /home/you/.local/bin/skydeck
removed /home/you/.local/share/skydeck/node
kept the backup /home/you/.claude/settings.json.skydeck-backup-20261113T090105Z
```

## Where things are

| What | Where |
|---|---|
| The code, and what the links point to | The checkout (`~/skydeck` above). |
| Labels, groups, notes, done marks, pull requests, what was recorded | The database, `<dataDir>/skydeck.db`. |
| The database as it was before its last upgrades (the newest three) | `<dataDir>/skydeck.db.schema<V>-<time>` (see "Going back") |
| What the hook recorded and the next command has not read yet | `<stateDir>/spool/`; files that could not be read go to `<stateDir>/spool/bad/`. |
| The hook's own errors | `<stateDir>/hook.log` |
| The settings file and its backups | `<claudeHome>/settings.json`, `<claudeHome>/settings.json.skydeck-backup-*` |
| Claude Code's global config file and the backup of it | `~/.claude.json`, `~/.claude.json.skydeck-backup-*` (inside a named `claudeHome`, see "Places") |
| The compile cache | `~/.cache/skydeck/compile-cache` (see "Environment variables") |
| The window's server and keepers: their own diagnostics, never conversation content | `<stateDir>/server.log`, `<stateDir>/keepers.log` (at 1 MiB copied to `.1` and emptied) |
| What an update started from the window printed (`Update now`) | `<stateDir>/update.log` (at 1 MiB copied to `.1` and emptied) |
| The window's light or dark, for a status line or a script ("Colours") | `<stateDir>/theme` |
| The window's sockets and `.pid` files (`server.json`, `server.sock`, `terms/`, the keep-alive's files, the `interop` link) | The runtime directory, which `skydeck doctor` names (see `XDG_RUNTIME_DIR` under "Environment variables") |
| The window's Edge profile | The profile folder on Windows ("The profile folder"); Edge's, not skydeck's |
| The window's xterm.js | `vendor/` in the checkout |

Sessions and transcripts live in Claude Code's folder, and skydeck only reads them. The screens of
the window's terminals live only in memory (the server's, the keepers', the page's), never in a
file.

## If something goes wrong

| You see | Do |
|---|---|
| `skydeck: the database … was not upgraded: its copy … could not be written (<reason>)` | Before an upgrade skydeck keeps a copy of the database, and this one could not be written: make room on the disk, or move away what is in the way (the reason says which), then run the command again. The database is as it was ("Going back"). |
| Settings' group `Updates` or `doctor` says `the last check failed …: git fetch from origin failed: <git's line>` | The window's check for a newer skydeck could not fetch: git's line says why (no network, a remote that needs a login or a passphrase, which the check never asks for). Nothing else is affected, and it tries again an hour later (15 minutes later with `"15min"`); `skydeck update --check` in a terminal of your own fetches with your login. `window.updateCheck` `"off"` stops the checks by the clock. |
| The window's bar says `an update started from the window at <time> did not record how it ended; its log says: <stateDir>/update.log` | The update ran but could not write its outcome where the window reads it (its database was busy, say). Read the log's last lines: `updated to <id>` means it worked; otherwise they say why not. `skydeck doctor`'s first line names the commit the checkout is at. |
| After `Update now` the window does not come back (the bar says `skydeck is being updated (since …)` for more than two minutes) | Read `<stateDir>/update.log` first: its last line says what happened. When it says that the checkout may not be as it was, set it right as "Updating" says; then, in a WSL terminal of your own, `skydeck window`. |
| `git fetch` (yours, the window's, `skydeck update`'s) says `cannot lock ref 'refs/remotes/origin/main': Unable to create '…/.git/refs/remotes/origin/main.lock': File exists` | A git that was cut off left that file: the window's check is ended with SIGTERM first (git then removes its locks) and killed only 2 seconds later, but a machine that went down in the middle of a fetch can leave one. When no git runs in the checkout, remove the file git names (`rm <path>`), then again. A `git pull` of yours at the very moment of a check can meet the check's lock once: run it again. |
| `skydeck needs Node.js 24.12 or newer but found ...` | Set `SKYDECK_NODE` to a newer `node` (Install, step 2), then run `bin/skydeck install` so that the link `<dataDir>/node` points at it. |
| `skydeck: cannot run 'node'; install Node.js or set SKYDECK_NODE ...` (exit 127) | There is no `node` on `PATH` and no working link. Install Node.js 24.12 or newer, or set `SKYDECK_NODE`. |
| `skydeck: not started through bin/skydeck` | A `--here` start needs the launcher. Run skydeck as `~/.local/bin/skydeck` or `bin/skydeck`, not as `node bin/bootstrap.mjs`. |
| `doctor`: `no SessionStart hook entry ...` | Run `skydeck install`. Claude Code may have rewritten its settings file. |
| A session you expect is not in `skydeck ls` | A session that is not running and never received a prompt has no transcript and is not listed. One marked done needs `--all`, and so does a copy Claude Code's background feature made that has no message yet ("Using the window", "A copy made by Claude Code's background feature"). A scripted run (print mode, an SDK host, an editor extension) is not a session of its own and is not listed (`doctor` counts what it drops), and neither is a session whose transcript says it was not started by the interactive `claude` (its entry point is not `cli`). Run `skydeck doctor`. |
| `skydeck: <id> is running (pid <n>)` when you resume | The session runs in another terminal, or in Claude Code's background (`skydeck show <ref>` then says `(in Claude Code's background)` next to the holder; `claude agents` shows it). skydeck never resumes a session twice (exit 4). |
| What you type into a window terminal shows up on another row, "running in Claude Code's background" | ← on the terminal's empty prompt sent its session to the background (Claude Code's agent view). That row shows once the background session has a message (`a` in the list shows it before, marked `empty copy`); the session the terminal had stays in the list. `skydeck doctor` says whether that shortcut is on; `skydeck install` offers to turn it off (Install, step 3). |
| The same, but you see no such terminal | A scripted run (print mode such as `claude -p --resume <id>`, an SDK host, an editor extension) holds that session. skydeck shows it as `running`, `skydeck show <ref>` says `(scripted run)` next to the holder, and `resume` is refused until that process ends. |
| `skydeck: <id> is being resumed (<n> s ago); try again in <m> s` | A resume of that session started less than a minute ago. When skydeck printed a command for you to run, the same hold applies for that minute. |
| A command works in your own terminal and fails in a session of the window (a missing variable, certificate or `PATH` entry) | The window's sessions have the environment its server took when it started. Run `skydeck doctor` in that terminal (or in the session): its `info` line names the variables the server lacks or has with another value ("When a session lacks a variable your terminal has"). To apply, open a new terminal and run `skydeck window --restart`, then restart the sessions that need it. |
| `skydeck doctor` in the window says `a fresh login shell (<path>) did not finish within 10 s and was stopped, …` (or `printed no environment`) | A startup file of your login shell waits for something, stops halfway, or hands over to another shell (`exec zsh`) when it runs with no input. Run `skydeck doctor` in a terminal of your own to compare that terminal instead. |
| `skydeck: the window's server is not started from inside a Claude Code session: …` | `skydeck window` was run as a `!` command of a Claude Code session, or from a shell that inherited `CLAUDECODE`. Run it in a WSL terminal of your own. |
| `skydeck: Edge was not found at <path>; set window.edge in <config path>, or open the window in any browser with skydeck window --print-url` | Edge is not at the default place: set `window.edge`. The server keeps running. |
| `skydeck: Edge was started, but no window connected within 30 seconds; open the window in any browser with skydeck window --print-url` | Edge did not open the page in time (a slow cold start, a blocked start: write down what Windows showed, manual check W20). Run `skydeck window` again, or use `--print-url`. |
| `skydeck: port <n> on 127.0.0.1 is used by another program; set window.port in <config path>` | Another program inside WSL holds the port: stop it, or set `window.port`. |
| `skydeck: the window's server runs from <checkout>; run skydeck window there, or skydeck window --restart here to replace it` | A server of another checkout runs. |
| `skydeck: the window's server (pid <n>) does not answer; skydeck window --restart stops it` | The server hangs. `--restart` stops it (only that process, after checking it is the server); the sessions keep running. `<stateDir>/server.log` may say why. |
| The window stops answering (`skydeck's server is not answering`) soon after `groupPattern` was changed, in Settings or by hand; `skydeck ls` may hang too (Ctrl+C) | The pattern is a regular expression run on every session's title at every list, and some patterns take very long on some titles. Take it back: `cp ~/.config/skydeck/config.json.skydeck-backup ~/.config/skydeck/config.json` puts back the file as it was before the window first wrote over it since its server started (a later change of yours goes with it), or take the `groupPattern` line out of `config.json` by hand. Then `skydeck window --restart`; the sessions keep running. |
| `skydeck: the window's server did not start (exit <n> / no answer in 10 s); see <stateDir>/server.log` | Read the log; `skydeck doctor`. |
| `skydeck: the runtime directory <dir> cannot be used: <reason>; see skydeck doctor` | The sockets' directory is not yours or not mode 700, or its paths are too long (a long `SKYDECK_HOME`). |
| `skydeck: this window's launch address was used by another program, which may now have skydeck's key; run skydeck window --new-secret` (also in the window, and as `doctor`'s launch alarm) | A launch address was presented twice. Run `skydeck window --new-secret`, which replaces the key; close the windows opened before. |
| The window says `this window's key is not valid; run skydeck window again` | Its key was replaced (`--new-secret`), or a launch address was used too late. Close it and run `skydeck window`. |
| The window says `something answers on port <n> that is not skydeck's server; nothing was sent to it` | Another program holds the port (see "Known limits"). Find and stop it; if a window was opened while it held the port, close every window, delete the window's profile folder and run `skydeck window --new-secret`. |
| The window says `WSL has restarted since <time>: the sessions that were running have ended.` | WSL stopped (all its processes ended) and a new server answered. Resume the sessions in the window, or run `skydeck restore` in a terminal. Then see "Keeping WSL running". |
| A resume card says `python3 3.9 or newer is needed to open terminals in the window (sudo apt install python3)` | Install python3 (`sudo apt install python3`); the next terminal opens with it. |
| A hotkey of another program (a dictation tool, say) that works everywhere else does nothing while the window has the focus | The window's Edge runs elevated (as administrator), and a program that listens for keys system-wide without being elevated itself does not hear them while an elevated window has the focus. Task Manager's "Elevated" column says `Yes` for the window's Edge and `No` for the program. Open the page in an ordinary browser instead (`skydeck window --print-url`, the address pasted into a browser on this PC: that tab is not elevated, so the hotkey should work there; not tried here), or run the program elevated too (it then listens to every key with administrator rights). Where the program offers a hotkey registered with the system, that may reach the window (not tried here); Windows still does not let the program paste into it. |
