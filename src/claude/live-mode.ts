/**
 * The permission mode Claude Code shows in the footer under its input box, and the modes its
 * Shift+Tab cycle reaches (S2 12.6, the composer's mode control). Pure. Seen on Claude Code
 * 2.1.357's screens (test/fixtures/claude/screens/2.1.357-mode-*.ans).
 */
import { launchAllowsBypass, launchPermissionMode } from './launch.ts';
import type { PermissionMode } from './new-choices.ts';
import type { ScreenRow } from './prompt-screen.ts';

/** The bytes of Shift+Tab, which moves Claude Code to the next mode of its cycle. */
export const SHIFT_TAB = '\x1b[Z';

/** The cycle's order (2.1.357); bypassPermissions only for a session started with it allowed. */
export const CYCLE: readonly PermissionMode[] = [
  'manual',
  'acceptEdits',
  'plan',
  'bypassPermissions',
  'auto',
];

/** The name of each mode as its footer says it (`⏵⏵ bypass permissions on`). */
export const FOOTER_NAMES: Readonly<Record<PermissionMode, string>> = {
  manual: 'manual',
  acceptEdits: 'accept edits',
  plan: 'plan',
  auto: 'auto',
  dontAsk: "don't ask",
  bypassPermissions: 'bypass permissions',
};

const FOOTER_RULE = /^─{20,}$/;

const WORDS: readonly (readonly [RegExp, PermissionMode])[] = [
  [/^[⏸⏵]+ manual mode on\b/, 'manual'],
  [/^[⏸⏵]+ accept edits on\b/, 'acceptEdits'],
  [/^[⏸⏵]+ plan mode on\b/, 'plan'],
  [/^[⏸⏵]+ auto mode on\b/, 'auto'],
  [/^[⏸⏵]+ bypass permissions on\b/, 'bypassPermissions'],
  [/^[⏸⏵]+ don't ask on\b/, 'dontAsk'],
];

const textOf = (row: ScreenRow): string => row.map((cell) => cell.chars || ' ').join('');

/**
 * The mode the first row under the last full rule names, as `⏵⏵ auto mode on`; null when that row
 * names none (a draft's hint, the shortcuts panel, no box). Read it only from a screen that
 * `readPromptScreen` finds an input box on.
 * @param rows the visible rows, top to bottom
 */
export function readLiveMode(rows: readonly ScreenRow[]): PermissionMode | null {
  const texts = rows.map(textOf);
  const rule = texts.findLastIndex((text) => FOOTER_RULE.test(text.trim()));
  if (rule < 0) return null;
  const footer = texts.slice(rule + 1).find((text) => text.trim() !== '');
  const line = footer?.trim() ?? '';
  return WORDS.find(([words]) => words.test(line))?.[1] ?? null;
}

/**
 * The modes Shift+Tab reaches from `current`, in the cycle's order: bypassPermissions only when the
 * launch allows it or it is on now, dontAsk only while it is on (the cycle leaves it for good). A
 * mode that this Claude Code leaves out of its cycle (auto for some accounts) is found only when a
 * change goes round the cycle without it.
 * @param launch the session's recorded launch flags; null: none recorded
 * @param current the mode on now; null: not known
 */
export function cycleModes(
  launch: readonly string[] | null,
  current: PermissionMode | null,
): PermissionMode[] {
  const bypass = current === 'bypassPermissions' || launchAllowsBypass(launch);
  const cycle = CYCLE.filter((mode) => mode !== 'bypassPermissions' || bypass);
  return current === 'dontAsk' ? ['dontAsk', ...cycle] : cycle;
}

/**
 * Whether a mode the footer shows is one this launch can be in: a mode of its cycle, or dontAsk
 * when the launch started in it. A restart writes only such a mode as its `--permission-mode`.
 * @param launch the session's recorded launch command; null: none recorded
 * @param mode the mode the footer shows
 */
export function launchReaches(launch: readonly string[] | null, mode: PermissionMode): boolean {
  if (mode === 'dontAsk') return launchPermissionMode(launch) === 'dontAsk';
  return cycleModes(launch, null).includes(mode);
}
