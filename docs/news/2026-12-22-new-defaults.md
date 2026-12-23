# Pick the permission mode and model new sessions start with

Settings has two new choices under The window: `New sessions’ permission mode` and `New
sessions’ model`. The New session form (Ctrl+Shift+N or `+ New`) starts with them, and you can
change them there for one session. `Allow everything` runs every tool without asking you, so the
form shows a warning while it is picked; `Deny what would ask` gets one too. A `--permission-mode`
or `--model` in the form's flags field wins over the choice, and the form says so. Claude Code may
ask you to accept `Allow everything` the first time. Keep `Claude’s default` to start sessions as
before.
