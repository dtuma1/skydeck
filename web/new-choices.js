/** @import { ModelAlias, PermissionMode } from '../src/platform/new-choices.ts' */

/**
 * S2 12.6: the words of the new form's permission modes, which Settings shows too: '' (no flag),
 * then src/platform/new-choices.ts's list in its order.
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

/** The mode that runs every tool without asking: the form warns while it is picked. */
export const BYPASS = 'bypassPermissions';

/** The line the form shows while BYPASS is picked. */
export const BYPASS_WARNING =
  'Allow everything: Claude runs every tool without asking you, and the answer panel shows no permission prompts.';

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
