/** @import { ModelAlias, PermissionMode } from '../src/claude/new-choices.ts' */
import { flagWords } from './favourite-text.js';

/**
 * S2 12.6: the words of the new form's permission modes, which Settings shows too: '' (no flag),
 * then src/claude/new-choices.ts's list in its order.
 * @type {Readonly<Record<string, string>>}
 */
export const MODE_WORDS = {
  '': 'Claude’s default',
  manual: 'Ask before each action (manual)',
  acceptEdits: 'Accept edits',
  plan: 'Plan first',
  auto: 'Auto, with safety checks',
  dontAsk: 'Deny what would ask (dontAsk)',
  bypassPermissions: 'Allow everything (bypass permissions)',
};

/**
 * The words of the new form's models, as MODE_WORDS.
 * @type {Readonly<Record<string, string>>}
 */
export const MODEL_WORDS = {
  '': 'Claude’s default',
  fable: 'Fable',
  opus: 'Opus',
  sonnet: 'Sonnet',
  haiku: 'Haiku',
  opusplan: 'Opus to plan, Sonnet to work (opusplan)',
};

/**
 * The line the form shows under the Permission mode choice while the mode that counts is one of
 * these: neither shows the answer panel a permission prompt.
 * @type {Readonly<Record<string, string>>}
 */
export const MODE_WARNINGS = {
  bypassPermissions:
    'Allow everything: Claude runs every tool without asking you, and the answer panel shows no permission prompts.',
  dontAsk:
    'Deny what would ask: Claude refuses every action that would ask you, and the answer panel shows no permission prompts.',
};

/**
 * What the flags field's own flags set of the two choices, the server's rule of `withNewChoices`
 * (src/claude/launch.ts; test/web/new-choices.test.ts holds the two together). `mode`: the mode
 * they set, `bypassPermissions` for `--dangerously-skip-permissions`, else the last
 * `--permission-mode`'s value ('' without one); null: no such flag. `model`: whether `--model` is
 * there. A flag counts alone or as `--flag=value`, before a lone `--`; a text that cannot be split
 * sets nothing (the server refuses it). Not read here: a cluster of short flags (`-p-model`) and
 * the word after another flag that takes a value, which the server reads as that value.
 * @param {string} text
 * @returns {{ mode: string | null, model: boolean }}
 */
export function flagsChoices(text) {
  const split = flagWords(text);
  const words = split.ok ? split.words.map((word) => word.text) : [];
  /** @type {string | null} */
  let given = null;
  let skip = false;
  let model = false;
  for (let i = 0; i < words.length && words[i] !== '--'; i++) {
    const word = /** @type {string} */ (words[i]);
    const at = word.startsWith('--') ? word.indexOf('=') : -1;
    const name = at > 2 ? word.slice(0, at) : word;
    const glued = at > 2 ? word.slice(at + 1) : null;
    if (name === '--dangerously-skip-permissions') {
      skip = true;
    } else if (name === '--model') {
      model = true;
      i += glued === null ? 1 : 0;
    } else if (name === '--permission-mode') {
      given = glued ?? words[i + 1] ?? '';
      i += glued === null ? 1 : 0;
    }
  }
  return { mode: skip ? 'bypassPermissions' : given, model };
}

/**
 * What `act new` carries for the mode choice: null for '', else the value (the server checks it).
 * @param {string} value
 * @returns {PermissionMode | null}
 */
export function modeOf(value) {
  return value === '' ? null : /** @type {PermissionMode} */ (value);
}

/**
 * What `act new` carries for the model choice, as modeOf.
 * @param {string} value
 * @returns {ModelAlias | null}
 */
export function modelOf(value) {
  return value === '' ? null : /** @type {ModelAlias} */ (value);
}
