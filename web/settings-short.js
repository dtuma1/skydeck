// Follow-up F39 (S2 12.13): the short settings screen's one table, pure (no DOM): its groups in
// order, each with its settings — a choice of the page's own (`local`: the theme, web/theme.js),
// or a key of config.json, named as in the server's table (src/window/settings.ts), with its plain
// label, a hint only where the label alone would mislead, and its control. A new setting, or a new
// group, joins the screen by one entry here; web/settings.js draws whatever this table holds, and
// the screen's Advanced holds every key of the server's table that this one does not name.
// The page decides no rule (S2 4.3): a key's value is still checked and saved by the server, and
// a choice's words name exactly the values the server's table takes, a switch's two values two of
// them — or, for a key that is true or false (the server's control `switch`), the texts `true` and
// `false`, which the page sends as the values themselves (settings-text.js `valueToSend`)
// (test/web/settings-short.test.ts holds the two tables together).

import { MODE_WORDS, MODEL_WORDS } from './new-choices.js';

/**
 * A choice of the page's own: the theme's mode, or the colour theme of the scheme shown.
 * @typedef {object} LocalEntry
 * @property {'mode' | 'palette'} local
 * @property {string} label
 * @property {string | null} hint
 */

/**
 * A key of config.json: a choice (`words`: each of the server's values in plain words, in its
 * order, after '' for null when the key may be null), a switch (`on` and `off`: the value each side saves, as the control's text: `true` and
 * `false` for a key that is true or false) or a one-line text.
 * @typedef {{ key: string, label: string, hint: string | null } & (
 *   | { control: 'choice', words: Readonly<Record<string, string>> }
 *   | { control: 'switch', on: string, off: string }
 *   | { control: 'text' }
 * )} KeyEntry
 */

/**
 * A group of the short screen.
 * @typedef {object} ShortGroup
 * @property {string} id  stable, for the page's elements (`data-group`)
 * @property {string} title
 * @property {readonly (LocalEntry | KeyEntry)[]} entries
 */

/** @type {readonly ShortGroup[]} */
export const SHORT = [
  {
    id: 'appearance',
    title: 'Appearance',
    entries: [
      // Issue #204: Claude Code draws its own colours (diffs, prompts) in its own theme, which
      // follows the window's light or dark only when it is Auto (match terminal).
      {
        local: 'mode',
        label: 'Mode',
        hint: 'Claude Code follows it only with /theme set to Auto.',
      },
      { local: 'palette', label: 'Colour theme', hint: 'Light and dark each keep their own.' },
      {
        key: 'window.icon',
        label: 'Icon',
        hint: 'The taskbar may keep the old one until the window reopens.',
        control: 'choice',
        words: { blue: 'Blue', ember: 'Ember' },
      },
    ],
  },
  {
    id: 'links',
    title: 'Links',
    entries: [
      {
        key: 'window.links',
        label: 'Open links in',
        hint: null,
        control: 'choice',
        words: { default: 'The default browser', edge: 'Edge' },
      },
      {
        // S2 7.4: how Claude Code prints a web address; the hint, because a session already
        // running keeps the way it was started with.
        key: 'window.webAddresses',
        label: 'Web addresses in replies',
        hint: 'In sessions started after a change.',
        control: 'choice',
        words: { links: 'As links', text: 'As plain text' },
      },
      {
        key: 'ticketUrl',
        label: 'Ticket address',
        hint: 'With {key} where the ticket key goes. Empty: no link.',
        control: 'text',
      },
    ],
  },
  {
    id: 'window',
    title: 'The window',
    entries: [
      {
        key: 'window.keepAlive',
        label: 'Keep WSL running',
        hint: null,
        control: 'switch',
        on: 'wsl',
        off: 'off',
      },
      {
        key: 'terminal',
        label: 'Typed commands start sessions in',
        hint: 'skydeck resume, new and restore, typed in a terminal.',
        control: 'choice',
        words: { here: 'That terminal', wezterm: 'A WezTerm tab', window: 'The window' },
      },
      {
        // Issue #184: the window's terminal copies a mouse selection at once (web/terminal-view.js);
        // the hint, because the list's and the header's text is not copied so, and Ctrl+Shift+C
        // copies with it on or off.
        key: 'window.copyOnSelect',
        label: 'Copy on select',
        hint: 'In a session’s terminal; Ctrl+Shift+C copies either way.',
        control: 'switch',
        on: 'true',
        off: 'false',
      },
      {
        // S2 5.2: the bar that says a shell startup file changed after the server's environment
        // was taken; "the window's environment", never "the server's start", because after
        // Update now the server is younger than its environment.
        key: 'window.envHint',
        label: 'Shell startup file hint',
        hint: "A bar when one is newer than the window's environment.",
        control: 'switch',
        on: 'on',
        off: 'off',
      },
      {
        // S2 7.4 (issue #236): the hook's one line of context at the start of a session in the
        // window (design 5.1), through SKYDECK_WINDOW; read when a session or shell starts.
        key: 'window.sessionHint',
        label: 'Tell sessions about skydeck doctor',
        hint: 'One line of context when a session starts in the window.',
        control: 'switch',
        on: 'on',
        off: 'off',
      },
      {
        key: 'window.newDir',
        label: 'New sessions start in',
        hint: '~/…, /… or \\\\wsl.localhost\\…. Empty: the selected session’s.',
        control: 'text',
      },
      {
        key: 'window.newMode',
        label: 'New sessions’ permission mode',
        hint: 'Allow everything skips every permission prompt.',
        control: 'choice',
        words: MODE_WORDS,
      },
      {
        key: 'window.newModel',
        label: 'New sessions’ model',
        hint: null,
        control: 'choice',
        words: MODEL_WORDS,
      },
    ],
  },
  {
    // F38: the check for a newer skydeck, how often (the wait is the server's, S2 16.5);
    // web/settings.js puts its extra block (the last check, `Check now`) after the choice.
    id: 'updates',
    title: 'Updates',
    entries: [
      {
        key: 'window.updateCheck',
        label: 'Check for updates',
        hint: null,
        control: 'choice',
        words: {
          off: 'Off',
          '15min': 'Every 15 minutes',
          hourly: 'Every hour',
          daily: 'Every day',
        },
      },
    ],
  },
];

/** The keys of config.json the short screen shows; the screen's Advanced holds every other one. */
export const SHORT_KEYS = new Set(
  SHORT.flatMap((group) => group.entries.flatMap((entry) => ('key' in entry ? [entry.key] : []))),
);
