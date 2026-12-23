/**
 * What Claude Code's screen shows at its bottom (fork plan unit 3, S2 12.6), read from a terminal's
 * visible rows: its prompt's input box, a menu, a dialog, or something else. Pure. The layout is
 * Claude Code 2.1.352's, seen on real screens (test/fixtures/claude/screens/).
 */

/** One cell of a screen row, as the reader needs it; a wide character's second cell is left out. */
export interface ScreenCell {
  chars: string;
  dim: boolean;
  inverse: boolean;
}

export type ScreenRow = readonly ScreenCell[];

/** The prompt's input box: its mode (`❯` prompt, `!` shell), its text, and whether it is empty. */
export interface InputBox {
  mode: 'prompt' | 'shell';
  text: string;
  empty: boolean;
}

export type PromptScreen =
  | { kind: 'input'; box: InputBox }
  /** `box` and `pick` (the highlighted entry's first word) only for a popup over the input box. */
  | { kind: 'menu'; box: InputBox | null; pick: string | null }
  | { kind: 'dialog' }
  | { kind: 'unknown' };

const GLYPHS: Readonly<Record<string, InputBox['mode']>> = { '❯': 'prompt', '!': 'shell' };
const NBSP = '\u00a0';
const RULE = /^─{20,}$/;
/** A named session's top rule: its name at the end, cut with `…` when long. */
const NAMED_RULE = /^(?:─+ )?\S(?:.*\S)? ─$/;
/** The rule over the box: a full one, or a named one that reaches the row's last cell. */
const isTopRule = (text: string): boolean =>
  RULE.test(text.trim()) || (text.endsWith('─') && NAMED_RULE.test(text.trimStart()));
/** The rows under the input box: its footer, at most the shortcuts' panel. */
const MAX_FOOTER = 9;
/** The rows of a popup over the box: Claude Code shows a few entries there. */
const MAX_POPUP = 12;
const HIGHLIGHT = /^ {2}❯ (\S+)/;
/** A dialog's highlighted choice; a transcript's own prompts start at the first column. */
const CHOICE = /^ +❯ /;
const DIALOG_FOOTER =
  /esc to cancel|enter to (?:confirm|select|continue|use|save|submit|approve)\b/i;
const MENU_FOOTER = /to navigate/;
const isSearch = (text: string): boolean => text.trimStart().startsWith('⌕');
/** A row under a box that only a dialog or a menu has: then the box is text the dialog shows. */
const foreign = (text: string): boolean =>
  CHOICE.test(text) || DIALOG_FOOTER.test(text) || MENU_FOOTER.test(text) || isSearch(text);

const isBlank = (cell: ScreenCell): boolean => cell.chars.trim() === '';
const textOf = (row: ScreenRow): string => row.map((cell) => cell.chars || ' ').join('');

/**
 * Whether the box's cells after the glyph are empty: none but Claude Code's dim placeholder and
 * the cursor (an inverse cell, on the placeholder's first letter or blank).
 */
function isEmpty(cells: ScreenRow): boolean {
  const shown = cells.filter((cell) => !isBlank(cell));
  const [first, ...rest] = shown;
  if (first === undefined) return true;
  if (!rest.every((cell) => cell.dim)) return false;
  return first.dim || (first.inverse && rest.length > 0);
}

/** The box between the two rules, its first row starting with a glyph and a no-break space. */
function boxOf(rows: readonly ScreenRow[]): InputBox | null {
  const [first, ...more] = rows;
  if (first === undefined) return null;
  const mode = GLYPHS[first[0]?.chars ?? ''];
  if (mode === undefined || first[1]?.chars !== NBSP) return null;
  const after = first.slice(2);
  const empty = more.length === 0 && isEmpty(after);
  const lines = [textOf(after), ...more.map((row) => textOf(row).replace(/^ {2}/, ''))];
  return { mode, text: empty ? '' : lines.map((line) => line.trimEnd()).join('\n'), empty };
}

/** The highlighted entry of a popup in the rows right over the box; null: no popup. */
function popupPick(rows: readonly ScreenRow[], top: number): string | null | undefined {
  for (let at = top - 1; at >= Math.max(0, top - MAX_POPUP); at--) {
    const text = textOf(rows[at] ?? []);
    if (text.trim() === '') return undefined;
    const hit = HIGHLIGHT.exec(text);
    if (hit !== null) return hit[1] ?? null;
  }
  return undefined;
}

/**
 * Whether the rows over the top rule, up to the nearest blank row, have a dialog's choice or
 * footer. A popup's highlighted entry (`  ❯ /model`, not a numbered choice) is not one.
 */
function dialogAbove(texts: readonly string[], top: number, popup: boolean): boolean {
  for (let at = top - 1; at >= 0; at--) {
    const text = texts[at] ?? '';
    if (text.trim() === '') return false;
    const pick = popup ? HIGHLIGHT.exec(text) : null;
    if (pick !== null && !/^\d+\.?$/.test(pick[1] ?? '')) continue;
    if (CHOICE.test(text) || DIALOG_FOOTER.test(text)) return true;
  }
  return false;
}

/**
 * The screen without an input box: a menu (it says how to navigate, or it searches), a dialog (it
 * says how to cancel, confirm or select, or has a choice), else unknown. AskUserQuestion's footer
 * says both `enter to select` and how to navigate: a dialog.
 */
function withoutBox(texts: readonly string[]): PromptScreen {
  const footer = texts.findLast((text) => text.trim() !== '') ?? '';
  if (texts.some(isSearch) || (MENU_FOOTER.test(footer) && !/enter to select/i.test(footer))) {
    return { kind: 'menu', box: null, pick: null };
  }
  if (DIALOG_FOOTER.test(footer) || texts.some((text) => CHOICE.test(text))) {
    return { kind: 'dialog' };
  }
  return { kind: 'unknown' };
}

/**
 * Reads the bottom of Claude Code's screen. Its input box is under the last full rule (`─`) and
 * the rule over it, which may end in the session's name; its first row starts with `❯` or `!`
 * and a no-break space. At most a footer follows it, without a dialog's or a menu's footer or choice (else the box is one a dialog shows), and no choice or
 * footer of a dialog in the rows over it up to a blank row. A row of
 * `  ❯ ` right over the box is a popup's highlighted entry (slash commands, files). Without a box,
 * a footer of `to navigate` or a `⌕` search row is a menu, one of `esc to cancel`, `enter to
 * confirm` or an indented `❯` choice a dialog.
 * @param rows the visible rows, top to bottom
 */
export function readPromptScreen(rows: readonly ScreenRow[]): PromptScreen {
  const texts = rows.map(textOf);
  const bottom = texts.findLastIndex((text) => RULE.test(text.trim()));
  const top = texts.slice(0, Math.max(bottom, 0)).findLastIndex(isTopRule);
  if (bottom < 0 || top < 0 || bottom - top < 2) return withoutBox(texts);
  const footer = texts.slice(bottom + 1).filter((text) => text.trim() !== '');
  const own = footer.length <= MAX_FOOTER && !footer.some(foreign);
  const box = own ? boxOf(rows.slice(top + 1, bottom)) : null;
  if (box === null) return withoutBox(texts);
  const pick = popupPick(rows, top);
  if (dialogAbove(texts, top, pick !== undefined)) return { kind: 'dialog' };
  return pick === undefined ? { kind: 'input', box } : { kind: 'menu', box, pick };
}
