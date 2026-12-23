/**
 * S2 12.6: Claude Code's permission modes and model aliases the new form offers. Imports nothing:
 * `src/platform/config.ts` and `src/window/protocol.ts` check with it (design 2, principle 9's
 * exception; design 11).
 */
/** S2 12.6: the values of `--permission-mode` the new form offers, as `claude --help` lists them (2.1.355). */
export const PERMISSION_MODES = [
  'manual',
  'acceptEdits',
  'plan',
  'auto',
  'dontAsk',
  'bypassPermissions',
] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];

/** S2 12.6: the model aliases of `--model` the new form offers. */
export const MODEL_ALIASES = ['fable', 'opus', 'sonnet', 'haiku', 'opusplan'] as const;
export type ModelAlias = (typeof MODEL_ALIASES)[number];

/** Whether `value` is one of `PERMISSION_MODES`. */
export function isPermissionMode(value: unknown): value is PermissionMode {
  return PERMISSION_MODES.some((one) => one === value);
}

/** Whether `value` is one of `MODEL_ALIASES`. */
export function isModelAlias(value: unknown): value is ModelAlias {
  return MODEL_ALIASES.some((one) => one === value);
}
