# Quick start

This takes you from nothing to working in skydeck's window, in about ten minutes. Every command
below runs inside WSL. The complete guide is [install.md](install.md).

## What you need

- Windows with WSL2 (Ubuntu), and Microsoft Edge on the Windows side.
- Inside WSL: Node.js 24.12 or newer (`node --version`), `git`, and python3 3.9 or newer
  (`python3 --version`) for the window's terminals.
- Claude Code, installed inside WSL and started once, so that `~/.claude` exists: skydeck sees
  only the sessions of the Claude Code inside WSL.
- `gh`, logged in (`gh auth status`), only for the status of pull requests and GitHub issues.

Missing one? [On a fresh WSL](install.md#on-a-fresh-wsl), in the guide, has the commands.

## Install

```sh
git clone https://github.com/vojtahavranek/skydeck.git ~/skydeck
cd ~/skydeck
bin/skydeck install
```

Leave the folder where it is: the install links to it. If `bin/skydeck` says that it needs a newer
Node.js, put the path of a newer `node` in front: `SKYDECK_NODE=/path/to/node bin/skydeck install`.

The install adds two hooks to Claude Code's settings file, `~/.claude/settings.json`, which tell
skydeck when a session starts and when it ends; the start hook also gives a session that starts in a
terminal of skydeck's window one line of context: that its environment is a copy, and that `skydeck
doctor` says why a command fails only there. It shows you the exact entries first, and keeps a copy
of the file as it was. It asks up to three questions, each in a section of its own and on a line
that starts with `> `; Enter alone answers no, and a no to the first one ends the install with
nothing changed. At the end it lists every file it changed, with its backup, under `Changed`, and
what to do next under `Next`.

1. **Add them?** Yes adds the two hooks, so that skydeck records every session that starts.
2. **Mark … sessions older than 7 days as done?** (asked once, when there are such sessions) Yes
   hides them from the list, without stopping or deleting anything.
3. **Turn the shortcut off?** (asked while it is on) Yes turns off, in `~/.claude.json`, Claude
   Code's ← shortcut (← on an empty prompt sends the session to the background), so that a ← meant
   for skydeck's list cannot send a session away.

To undo the install, run `skydeck uninstall`: it takes the two hooks out again, removes its links
and stops the window's server. Your database stays, sessions that run keep running, and the ←
shortcut stays as you set it.

## Check the install

Open a new terminal, so that `skydeck` is found (the install links it into `~/.local/bin`; when a
new terminal does not find it, add `export PATH="$HOME/.local/bin:$PATH"` to `~/.bashrc` and open
one more), and run:

```sh
skydeck doctor
```

It prints its checks in groups (Versions, Recording, Claude Code, GitHub, Window), one line per
check, each starting with `ok`, `info` or `problem`, and ends with a verdict: `no problems`, or how
many there are with each `problem` line again. Most `problem` lines say what to do. Two things are normal on a new machine: `doctor` has seen no events yet (that
changes once a session starts), and without `gh` logged in, its `gh` line is a `problem`.
`skydeck ls` prints your sessions, also those Claude Code had before the install; one that never
had a prompt shows only while it runs.

## Open the window

In a WSL terminal of your own (not with `!` inside Claude Code, where it refuses):

```sh
skydeck window
```

It starts skydeck's server in the background and opens an Edge window. Run it from a plain shell:
every session in the window gets the environment of the shell that started the server (a Python
virtual environment, `direnv` or an `AWS_PROFILE` included). Change a startup file of your shell
later (`~/.bashrc`, say) and a bar in the window says that new sessions there do not have the
change yet, and how to bring it in: `skydeck window --restart` in a new terminal (install.md,
"When a shell startup file changed"). You can close the terminal: the
server runs on its own. Closing the window ends nothing either: the sessions keep running, and
`skydeck window` opens it again. Try it first with a new session in a scratch folder, before you
resume real work into it.

![The skydeck window: sessions under Open, Recent and a folded Earlier on the left; the selected session's header and terminal on the right.](img/window.png)

## Your first ten minutes in the window

The keyboard is either in the list or in the terminal. The key bar at the bottom says which
(`Focus: list` or `Focus: terminal`), and **Ctrl+Shift+L** moves it. The list's own keys, such as
`l` or `d`, work while it says `Focus: list`; then the buttons of the session's header show
theirs, underlined in the label: the D of **Done**, the k of **Park**, the e of **Unread**. **Ctrl+Shift+H** shows every key. While there is no
session at all yet, the list says so and names the two ways to get one: start `claude` in any
terminal, or press Ctrl+Shift+N in the window.

The first time the window opens, a short tour points at each part of it; take it again with `Take
the tour` in the key help (Ctrl+Shift+H), or `> tour` in the quick switcher (Ctrl+Shift+P).

### Read the list

The list has four sections:

- **Open**: the sessions that run, in the window or in another terminal. The small number 1–9 of a
  session in the window is its slot: Ctrl+Shift+1…9 jumps to it.
- **Parked**: the sessions you set aside (below), running or not.
- **Recent**: the sessions that do not run and were active in the last 7 days.
- **Earlier**: the older ones, folded. Click its band to unfold it.

A running session's second line says what it does: `working` (Claude Code is busy), `waiting` (it
waits for you, at its prompt or on a question such as a permission) or `running` (it runs and
reports nothing more); one that runs in another terminal says `running in another terminal`, and
one that Claude Code runs in its background says `running in Claude Code's background`. A hollow
ring marks a session that does not run; a red diamond and the mark `crashed` (or `crashed
mid-turn`), one that ended unexpectedly. Point at a mark to read what it means. Two or more
sessions of one group sit together in a block: click the group's name to close or open it. The
title bar counts the sessions in each state.

### Open a session's terminal

Click a session under Open. Its terminal shows on the right, and what you type goes to Claude
Code. Text you select there with the mouse is copied when you let go of the button, and
Ctrl+Shift+C copies too (Ctrl+C interrupts Claude Code, as always); Ctrl+V pastes text. A session
that runs in another terminal cannot be shown here: once you `/exit` it there, you can resume it in
the window.

### Run a command beside a session

When Claude Code asks you to run something yourself (an SSH tunnel, a login), press
**Ctrl+Shift+S**, or **Shell** in the session's header: a shell opens under its terminal, in its
folder, so you read the instruction above and type below. A click moves the keyboard between the
two. **Ctrl+Shift+S** with the keyboard in the shell hides it, and what runs in it goes on; a dot
beside **Shell** says it is there, and the key shows it again. Drag the bar between the two to
change its height. `exit` closes it, and it ends when its session ends.

### Start a new session

Press **Ctrl+Shift+N**. The form "New session" asks for a Directory (a full path such as
`/home/you/work/shop`; it starts with the folder of the selected session, or with the one set in
Settings under `New sessions start in`), an optional Label and
Group, a Permission mode and a Model (they start with what Settings names under `New sessions’
permission mode` and `New sessions’ model`), and Flags for claude. **Start** opens it in the window.

### Bring an old session back

Click a session under Recent (or under Earlier, once unfolded). The right side shows the command it
will run. **Resume here**, Enter in the list (`Focus: list`) or a double click resumes it in the
window, in its own folder and with the flags it was started with (for a session that began before
you installed skydeck, they are not known, and the right side says so). A single click never resumes
anything.

### Give it a label, a group and a note

Select the session. With the keyboard in the list, press `l` for its label, `g` for its group and
`n` for its note. Or use the session's header, at the top of the right side: click the title, the
✎ beside the group (**+ group** when it has none), or **Note**. Enter saves (in a note,
Ctrl+Enter), Esc closes; an empty field clears the label or the group.

The label is shown as the session's title, and Claude Code gets it as the session's name at its
next start. The group is, by default, the ticket key at the start of the title, such as `ABC-123`.

![The header of one session: its title, group, state, folder and short id, a ticket status and a pull-request chip, the first line of its note, and the buttons Note, Done, + ticket and Pull requests.](img/header.png)

### Mark it done, and find it again

Press `d` in the list (`Focus: list`), or **Done** in the header. The session leaves the list (a
running one stays under Open until it ends), and a message with **Undo** shows for 5 seconds. Done
deletes nothing. For a session running in the window it asks first: **End session and mark done**
ends that `claude` as closing its terminal would, **Mark done, keep it running** (where the keyboard
starts) only marks it done. The list's footer counts the hidden ones (`2 done hidden · show`):
**show**, `a` in the list or the switch **Show done** lists them again, and `d` in the list (or
**Undone** in the header) on one of them takes the mark away. A done session that gets new activity
comes back by itself.

### Park a session that waits

A session whose work went to review, or that waits for someone, need not crowd Open: press `k` in
the list (`Focus: list`), or **Park** in the header. It moves under **Parked** (its number 1-9 is
free for the next session) and stays quiet (no notification, not counted as needing you). If it runs
in a terminal of the window, a dialog asks first: **End session and park** (Enter, when it waits
for your next prompt) ends it too, so that it holds nothing while it waits; **Park, keep it
running** (where the keyboard starts while it works or asks you something; else →, then Enter)
leaves it running. Space, or a letter typed while the dialog asks, presses nothing and puts the
keyboard on Cancel. A message with **Undo** shows
for 5 seconds. Send it a prompt and it comes back under Open by itself; `k` on its row (or
**Unpark**) brings it back at once.

### Attach a pull request and a ticket

The pull requests a session touched are attached by themselves. To attach one yourself, press `p` in
the list (`Focus: list`; or **+ PR**, or **Pull requests**, in the header), paste its whole link,
such as `https://github.com/example/shop/pull/42`, and press **Attach**. The chip shows the status,
read with `gh`: `PR · failing`, `PR · review`, `PR · approved` and so on.

For the ticket, press `t` in the list (or **+ ticket** in the header) and paste its link. A key
alone, such as `ABC-123`, works once skydeck knows how a key becomes a link: open **Settings** with
the gear at the right end of the title bar, type `https://tickets.example.com/browse/{key}` into
**Ticket address** and press Enter (it applies at once). Settings shows the settings worth changing
first, and every other setting of `~/.config/skydeck/config.json` under **Advanced**; those that
name a program, a folder or the port you change in the file itself (and then run `skydeck window
--restart`). The ticket's status shows as a chip when the ticket is a GitHub issue, or when you name
a program that reads it (the guide's [A ticket's status](install.md#a-tickets-status)).

Settings also shows the window's light or dark (**Mode**). Claude Code draws its diffs and prompts
in its own theme, which follows the window only when it is Auto: type `/theme` in a session and pick
**Auto (match terminal)** (install.md's [Claude Code's own theme](install.md#colours)).

### Find a session

Press `/` (with the keyboard in the list) or click the filter at the top of the list, and type.
Every word must match: the title, the group, the note, the folder, a pull request, the ticket, or
the start of the short id (at least 4 characters). The chips under it narrow the list: **Running**,
**Open PR**, **Has note**, **Done**. The first three list no done session unless **Show done**,
the switch at the end of their row, is on; **Done** lists only the done ones; typed words find done
sessions too. Esc clears the words.

**Ctrl+Shift+P**, or **Switch…** in the title bar, opens the quick switcher over every session,
done ones too. Type a few letters, move with ↑ ↓ and press Enter: it switches to a running session,
and resumes one that does not run.

![The quick switcher: typing retr lists the matching sessions under Needs you, Open and Not running.](img/switcher.png)

### Go to the session that needs you

A session needs you when Claude Code asks you something (a permission, a question), when its turn
finished while you were not looking, or when its terminal in the window ended unexpectedly. Its row
gets a coloured bar and a line that says why, and the title bar and the taskbar count them.
**Ctrl+Shift+J** goes to the next one; press it again for the one after. **Turn on notifications**
in the title bar (it shows until you have answered Edge's question) lets Edge show a desktop
notification when a session starts to need you while no skydeck window has the focus.

Looked at a session but want to come back to it later? Press `e` in the list (`Focus: list`), or
**Unread** in the header: it needs you again (`marked unread`) until you select it again from
another row for 1.5 seconds or type into it. Staying on it, or reloading the window, keeps the
mark. `e` again (or **Read**) takes it away; on a session that finished or ended unexpectedly, `e`
marks it read.

## After a restart of the PC or of WSL

A restart ends every session that was running. Afterwards, open a WSL terminal and run
`skydeck window`. At the top of the list the window offers the sessions that were open ("Before the
restart … sessions were open"), with a check box each; the ones the restart cut off are ticked.
**Restore 3** (its number counts the ticked ones) resumes them in the window, a few at a time.
**Not now** hides the offer; until the next restart, typing `>restore` in the quick switcher still
offers it. Without the window, `skydeck restore` in a terminal resumes the first session there and
prints a command for each of the others (with `terminal` set to `wezterm` in Settings or in
`config.json`, it opens a WezTerm tab for each).

![The offer after a restart: four sessions with check boxes, three of them ticked, and the buttons Restore 3 and Not now.](img/restore.png)

## Keeping WSL running

WSL stops by itself 15 seconds after its last terminal (or other `wsl.exe`) has ended, and every
session in the window ends with it. While the window's server or a session in it runs, skydeck
keeps WSL running with a hidden `wsl.exe`, and `skydeck doctor` says whether it runs. WSL's own
setting `instanceIdleTimeout=-1` does the same without skydeck: see the guide's
[Keeping WSL running](install.md#keeping-wsl-running).

## Updating

In a WSL terminal of your own, `skydeck update --check` lists what is new, and `skydeck update`
brings `~/skydeck` up to date. When the window is open, it restarts the window's server and the
window reloads itself; otherwise run `skydeck window` afterwards. Your sessions keep running. It
needs a checkout without changes of your own, and it refuses inside Claude Code (`--check` works
there).

## The words skydeck uses

- **session**: one Claude Code conversation, with its id and its transcript.
- **state**: what a session's program does now: working, waiting, running, or not running.
- **needs you**: the session asks you something, finished a turn you have not seen, its terminal
  in the window ended unexpectedly, or you marked it unread.
- **label**: your name for a session, shown as its title.
- **group**: a ticket key or a topic, by default the ticket key at the start of the title.
- **note**: free text on one session, kept on this machine.
- **done**: a mark that hides a session from the list; it stops nothing (unless you choose **End
  session and mark done** for a session running in the window).
- **ticket**: one link per session, to its ticket, which can show the ticket's status.
- **pull-request chip**: the status of a session's open pull requests, read with `gh`.
- **restore**: bringing back, after a restart, the sessions that were open before it.

## When something looks wrong

1. Run `skydeck doctor` in a WSL terminal. Most `problem` lines say what to do.
2. Look at skydeck's logs in `~/.local/state/skydeck/`: `hook.log` (the hook's errors),
   `server.log` and `keepers.log` (the window's). They hold no conversation content.
3. The guide's last section, [If something goes wrong](install.md#if-something-goes-wrong), lists
   messages and what to do about each.
4. A command works in your own terminal and fails in a session of the window: the window's
   sessions have the environment its server took when it started. Run `skydeck doctor` in a
   terminal of your own (or in the session): it names the variables the server lacks (names only).
   To apply, open a new terminal and run `skydeck window --restart`, then restart the sessions that
   need it. More in the guide, under
   [Starting it: `skydeck window`](install.md#starting-it-skydeck-window): "When a session lacks a
   variable your terminal has".
