// The chat view's Markdown (docs/plans/chat-view.md): the text of a message to a tree of blocks and
// inlines, as GitHub-flavoured Markdown as Claude writes it. Pure: no DOM, no clock. It never
// throws and takes time linear in the text (bounded nesting, bounded look-ahead). The tree holds
// the text as it is; web/markdown-view.js draws it with `textContent` only, never as markup. Raw
// HTML is plain text.

/**
 * @typedef {{ type: 'text', text: string }
 *   | { type: 'code', text: string }
 *   | { type: 'strong', inlines: Inline[] }
 *   | { type: 'em', inlines: Inline[] }
 *   | { type: 'del', inlines: Inline[] }
 *   | { type: 'link', href: string, inlines: Inline[] }
 *   | { type: 'br' }} Inline
 */
/** @typedef {{ checked: boolean | null, blocks: Block[] }} ListItem */
/** @typedef {'left' | 'center' | 'right' | null} Align */
/**
 * @typedef {{ type: 'heading', level: number, inlines: Inline[] }
 *   | { type: 'paragraph', inlines: Inline[] }
 *   | { type: 'code', lang: string, text: string }
 *   | { type: 'quote', blocks: Block[] }
 *   | { type: 'list', ordered: boolean, start: number, items: ListItem[] }
 *   | { type: 'table', align: Align[], head: Inline[][], rows: Inline[][][] }
 *   | { type: 'rule' }} Block
 */

/** Nesting of quotes and lists beyond this is plain paragraph text. */
const MAX_DEPTH = 16;
/** Open emphasis and bracket marks beyond this are plain text. */
const MAX_OPEN = 100;
/** How far a link's destination may reach. */
const MAX_DEST = 1000;
/** The most columns of a table; the text of the cells past it joins the last one. */
const MAX_COLUMNS = 64;
/** The most cells of a table; the lines past it are a paragraph. */
const MAX_CELLS = 20000;
const SPECIAL = /[\\`*_~[\]<\nh]/g;
const ESCAPABLE = /[!-/:-@[-`{-~]/;
const SPACE = /\s/;
const PUNCT = /[\p{P}\p{S}]/u;

/**
 * @param {string} href
 * @returns {boolean} whether `href` may become a link: http, https or mailto, no space or control
 */
export function safeHref(href) {
  return /^(?:https?:|mailto:)[^\s\u0000-\u001f\u007f]+$/i.test(href);
}

/**
 * @param {string} s
 * @returns {string} `s` without its trailing spaces
 */
function trimEndSpaces(s) {
  let end = s.length;
  while (end > 0 && s.charCodeAt(end - 1) === 32) end--;
  return end === s.length ? s : s.slice(0, end);
}

/**
 * @param {Inline[]} into
 * @param {Inline[]} nodes
 */
function append(into, nodes) {
  for (const node of nodes) {
    const last = into[into.length - 1];
    if (node.type === 'text' && last !== undefined && last.type === 'text') {
      last.text += node.text;
    } else {
      into.push(node);
    }
  }
}

/**
 * @param {string} src
 * @param {number} from
 * @param {number} k
 * @returns {number} where the next run of exactly `k` backticks starts, or -1
 */
function findTicks(src, from, k) {
  const runs = /`+/g;
  runs.lastIndex = from;
  for (let m = runs.exec(src); m !== null; m = runs.exec(src)) {
    if (m[0].length === k) return m.index;
  }
  return -1;
}

/**
 * Reads a link's `(destination "title")` from `p`, the character after the `(`.
 * @param {string} src
 * @param {number} p
 * @returns {{ href: string, end: number } | null}
 */
function parseDest(src, p) {
  const limit = Math.min(src.length, p + MAX_DEST);
  while (p < limit && SPACE.test(src.charAt(p))) p++;
  let href = '';
  if (src.charAt(p) === '<') {
    p++;
    while (p < limit && src.charAt(p) !== '>' && src.charAt(p) !== '\n') {
      if (src.charAt(p) === '\\' && ESCAPABLE.test(src.charAt(p + 1))) p++;
      href += src.charAt(p);
      p++;
    }
    if (src.charAt(p) !== '>') return null;
    p++;
  } else {
    let depth = 0;
    while (p < limit) {
      const ch = src.charAt(p);
      if (SPACE.test(ch) || ch === '[' || ch === ']') break;
      if (ch === '\\' && ESCAPABLE.test(src.charAt(p + 1))) {
        p++;
        href += src.charAt(p);
        p++;
        continue;
      }
      if (ch === '(') depth++;
      if (ch === ')') {
        if (depth === 0) break;
        depth--;
      }
      href += ch;
      p++;
    }
  }
  while (p < limit && SPACE.test(src.charAt(p))) p++;
  const open = src.charAt(p);
  if (open === '"' || open === "'" || open === '(') {
    const close = open === '(' ? ')' : open;
    p++;
    while (p < limit && src.charAt(p) !== close) {
      if (src.charAt(p) === '\\') p++;
      p++;
    }
    if (src.charAt(p) !== close) return null;
    p++;
    while (p < limit && SPACE.test(src.charAt(p))) p++;
  }
  if (src.charAt(p) !== ')') return null;
  return { href, end: p + 1 };
}

/**
 * @typedef {{ kind: 'em' | 'bracket', ch: string, n: number, dead: boolean, content: Inline[] }} Frame
 */

/**
 * The inlines of a run of text (a paragraph's lines, a heading, a table cell).
 * @param {string} src
 * @returns {Inline[]}
 */
export function parseInlines(src) {
  /** @type {Inline[]} */
  const root = [];
  /** @type {Frame[]} */
  const stack = [];
  const noCloser = new Set();
  let buf = '';

  const cur = () => {
    const top = stack[stack.length - 1];
    return top === undefined ? root : top.content;
  };
  const flush = () => {
    if (buf !== '') {
      append(cur(), [{ type: 'text', text: buf }]);
      buf = '';
    }
  };
  /** @param {Inline} node */
  const add = (node) => {
    flush();
    append(cur(), [node]);
  };
  /** @param {number} keep how many frames stay open; the others become their literal text */
  const unwind = (keep) => {
    flush();
    while (stack.length > keep) {
      const f = /** @type {Frame} */ (stack.pop());
      const literal = f.kind === 'bracket' ? '[' : f.ch.repeat(f.n);
      const parent = cur();
      append(parent, [{ type: 'text', text: literal }]);
      append(parent, f.content);
    }
  };

  const n = src.length;
  let i = 0;
  while (i < n) {
    SPECIAL.lastIndex = i;
    const m = SPECIAL.exec(src);
    if (m === null) {
      buf += src.slice(i);
      break;
    }
    const c = m[0];
    let hard = false;
    if (m.index > i) {
      let end = m.index;
      if (c === '\n') {
        while (end > i && src.charCodeAt(end - 1) === 32) end--;
        hard = m.index - end >= 2;
      }
      buf += src.slice(i, end);
    }
    i = m.index;

    if (c === '\\') {
      const next = src.charAt(i + 1);
      if (next === '\n') {
        buf = trimEndSpaces(buf);
        add({ type: 'br' });
        i += 2;
        while (src.charAt(i) === ' ') i++;
      } else if (next !== '' && ESCAPABLE.test(next)) {
        buf += next;
        i += 2;
      } else {
        buf += c;
        i++;
      }
    } else if (c === '\n') {
      if (hard) {
        add({ type: 'br' });
      } else {
        buf += '\n';
      }
      i++;
      while (src.charAt(i) === ' ') i++;
    } else if (c === '`') {
      let j = i;
      while (src.charAt(j) === '`') j++;
      const k = j - i;
      const close = noCloser.has(k) ? -1 : findTicks(src, j, k);
      if (close < 0) {
        noCloser.add(k);
        buf += src.slice(i, j);
        i = j;
      } else {
        let text = src.slice(j, close).replaceAll('\n', ' ');
        if (text.length > 1 && text.startsWith(' ') && text.endsWith(' ') && text.trim() !== '') {
          text = text.slice(1, -1);
        }
        add({ type: 'code', text });
        i = close + k;
      }
    } else if (c === '*' || c === '_' || c === '~') {
      let j = i;
      while (src.charAt(j) === c) j++;
      const run = j - i;
      const prev = i === 0 ? ' ' : src.charAt(i - 1);
      const next = j >= n ? ' ' : src.charAt(j);
      const prevWs = SPACE.test(prev);
      const nextWs = SPACE.test(next);
      const prevP = PUNCT.test(prev);
      const nextP = PUNCT.test(next);
      const left = !nextWs && (!nextP || prevWs || prevP);
      const right = !prevWs && (!prevP || nextWs || nextP);
      let canOpen = left;
      let canClose = right;
      if (c === '_') {
        canOpen = left && (!right || prevP);
        canClose = right && (!left || nextP);
      }
      let remaining = run;
      if (c === '~' && run !== 2) {
        canOpen = false;
        canClose = false;
      }
      while (canClose && remaining > 0) {
        let k = stack.length - 1;
        const floor = Math.max(0, stack.length - 50);
        while (k >= floor) {
          const f = /** @type {Frame} */ (stack[k]);
          if (f.kind === 'bracket' || f.ch === c) break;
          k--;
        }
        const target = k >= floor ? stack[k] : undefined;
        if (target === undefined || target.kind === 'bracket') break;
        unwind(k + 1);
        const take = c === '~' ? 2 : remaining >= 2 && target.n >= 2 ? 2 : 1;
        /** @type {'strong' | 'em' | 'del'} */
        const type = c === '~' ? 'del' : take === 2 ? 'strong' : 'em';
        const node = { type, inlines: target.content };
        target.n -= take;
        remaining -= take;
        if (target.n === 0) {
          stack.pop();
          append(cur(), [node]);
        } else {
          target.content = [node];
        }
      }
      if (remaining > 0) {
        if (canOpen && stack.length < MAX_OPEN) {
          flush();
          stack.push({ kind: 'em', ch: c, n: remaining, dead: false, content: [] });
        } else {
          buf += c.repeat(remaining);
        }
      }
      i = j;
    } else if (c === '[') {
      if (stack.length < MAX_OPEN) {
        flush();
        stack.push({ kind: 'bracket', ch: '[', n: 1, dead: false, content: [] });
      } else {
        buf += c;
      }
      i++;
    } else if (c === ']') {
      let k = stack.length - 1;
      const floor = Math.max(0, stack.length - 50);
      while (k >= floor && (stack[k]?.kind !== 'bracket' || stack[k]?.dead)) k--;
      let linked = false;
      if (k >= floor && src.charAt(i + 1) === '(') {
        const dest = parseDest(src, i + 2);
        if (dest !== null && safeHref(dest.href)) {
          unwind(k + 1);
          const f = /** @type {Frame} */ (stack.pop());
          for (const open of stack) {
            if (open.kind === 'bracket') open.dead = true;
          }
          append(cur(), [{ type: 'link', href: dest.href, inlines: f.content }]);
          i = dest.end;
          linked = true;
        }
      }
      if (!linked) {
        buf += c;
        i++;
      }
    } else if (c === '<') {
      const head = src.slice(i, i + 2100);
      const uri = /^<([a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s<>]*)>/.exec(head);
      const mail =
        /^<([^\s<>@\u0000-\u001f\u007f]+@[^\s<>@\u0000-\u001f\u007f]+\.[^\s<>@\u0000-\u001f\u007f]+)>/.exec(
          head,
        );
      if (uri !== null && safeHref(uri[1] ?? '')) {
        const href = uri[1] ?? '';
        add({ type: 'link', href, inlines: [{ type: 'text', text: href }] });
        i += uri[0].length;
      } else if (uri === null && mail !== null) {
        const address = mail[1] ?? '';
        add({
          type: 'link',
          href: `mailto:${address}`,
          inlines: [{ type: 'text', text: address }],
        });
        i += mail[0].length;
      } else {
        buf += c;
        i++;
      }
    } else {
      const scheme = src.startsWith('https://', i) ? 8 : src.startsWith('http://', i) ? 7 : 0;
      const before = i === 0 ? '' : src.charAt(i - 1);
      const inBracket = stack.some((f) => f.kind === 'bracket');
      if (scheme > 0 && !inBracket && !/[\p{L}\p{N}]/u.test(before)) {
        const stop = /[\s<\u0000-\u001f\u007f]/g;
        stop.lastIndex = i + scheme;
        const found = stop.exec(src);
        let end = found === null ? n : found.index;
        let opens = 0;
        let closes = 0;
        for (let p = i; p < end; p++) {
          const ch = src.charAt(p);
          if (ch === '(') opens++;
          if (ch === ')') closes++;
        }
        while (end > i + scheme) {
          const last = src.charAt(end - 1);
          if (/[.,:;!?'"*_~]/.test(last)) {
            end--;
          } else if (last === ')' && closes > opens) {
            closes--;
            end--;
          } else {
            break;
          }
        }
        const href = src.slice(i, end);
        if (end > i + scheme && safeHref(href)) {
          add({ type: 'link', href, inlines: [{ type: 'text', text: href }] });
          i = end;
          continue;
        }
      }
      buf += c;
      i++;
    }
  }
  unwind(0);
  return root;
}

/**
 * @param {string} raw the text after the opening hashes of an ATX heading
 * @returns {string} the text without its closing run of hashes
 */
function headingText(raw) {
  const text = raw.trim();
  let end = text.length;
  while (end > 0 && text.charAt(end - 1) === '#') end--;
  if (end === text.length) return text;
  if (end === 0) return '';
  const before = text.charAt(end - 1);
  return before === ' ' || before === '\t' ? text.slice(0, end).trimEnd() : text;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*(.*)$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}> ?/;
const ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])(?:( +)(.*))?$/;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const DELIM_CELL = /^[ \t]*(:?)-+(:?)[ \t]*$/;

/**
 * @param {string} line
 * @returns {number} the width of the line's leading spaces
 */
function indentOf(line) {
  let k = 0;
  while (line.charCodeAt(k) === 32) k++;
  return k;
}

/**
 * @param {string} line
 * @returns {boolean} whether the line starts a block that ends a paragraph
 */
function startsBlock(line) {
  if (FENCE.test(line) || HEADING.test(line) || QUOTE.test(line) || RULE.test(line)) return true;
  const item = ITEM.exec(line);
  return item !== null && (item[4] ?? '') !== '';
}

/**
 * @param {string} row
 * @returns {string[]} the cells of a table row; `\|` is a pipe in a cell
 */
function splitRow(row) {
  let text = row.trim();
  if (text.startsWith('|')) text = text.slice(1);
  const cells = [];
  let cell = '';
  for (let k = 0; k < text.length; k++) {
    const ch = text.charAt(k);
    if (ch === '\\' && text.charAt(k + 1) === '|') {
      cell += '|';
      k++;
    } else if (ch === '|') {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.trim() !== '' || !text.endsWith('|')) cells.push(cell.trim());
  return cells;
}

/**
 * @param {string[]} cells
 * @returns {string[]} at most MAX_COLUMNS cells
 */
function capCells(cells) {
  if (cells.length <= MAX_COLUMNS) return cells;
  const last = cells.slice(MAX_COLUMNS - 1).join(' | ');
  return [...cells.slice(0, MAX_COLUMNS - 1), last];
}

/**
 * @param {string} header
 * @param {string} delim
 * @returns {Align[] | null} the columns' alignment when the two lines open a table
 */
function tableAlign(header, delim) {
  if (!header.includes('|') || !delim.includes('-') || !/^[ |:\t-]+$/.test(delim)) return null;
  const cells = splitRow(delim);
  if (cells.length !== splitRow(header).length) return null;
  /** @type {Align[]} */
  const align = [];
  for (const cell of cells) {
    const m = DELIM_CELL.exec(cell);
    if (m === null) return null;
    align.push(m[1] && m[2] ? 'center' : m[2] ? 'right' : m[1] ? 'left' : null);
  }
  return align.slice(0, MAX_COLUMNS);
}

/**
 * @param {string[]} lines
 * @returns {Inline[]}
 */
function paragraphInlines(lines) {
  return parseInlines(
    lines
      .map((line) => line.trimStart())
      .join('\n')
      .trimEnd(),
  );
}

/**
 * @param {string[]} lines
 * @param {number} depth
 * @returns {Block[]}
 */
function parseBlocks(lines, depth) {
  if (depth > MAX_DEPTH) {
    const text = lines.join('\n').trim();
    return text === '' ? [] : [{ type: 'paragraph', inlines: [{ type: 'text', text }] }];
  }
  /** @type {Block[]} */
  const blocks = [];
  /** @type {string[]} */
  let para = [];
  const flush = () => {
    if (para.length > 0) blocks.push({ type: 'paragraph', inlines: paragraphInlines(para) });
    para = [];
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (line.trim() === '') {
      flush();
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence !== null && !((fence[1] ?? '').startsWith('`') && (fence[2] ?? '').includes('`'))) {
      flush();
      const mark = fence[1] ?? '';
      const indent = indentOf(line);
      const lang = (fence[2] ?? '').trim().split(/\s+/)[0] ?? '';
      const body = [];
      i++;
      while (i < lines.length) {
        const text = lines[i] ?? '';
        const close = /^ {0,3}(`+|~+)[ \t]*$/.exec(text);
        if (
          close !== null &&
          (close[1] ?? '').startsWith(mark.charAt(0)) &&
          (close[1] ?? '').length >= mark.length
        ) {
          i++;
          break;
        }
        body.push(text.slice(Math.min(indent, indentOf(text))));
        i++;
      }
      blocks.push({ type: 'code', lang, text: body.join('\n') });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading !== null) {
      flush();
      const text = headingText(heading[2] ?? '');
      blocks.push({
        type: 'heading',
        level: (heading[1] ?? '#').length,
        inlines: parseInlines(text),
      });
      i++;
      continue;
    }
    const setext = para.length > 0 ? SETEXT.exec(line) : null;
    if (setext !== null) {
      blocks.push({
        type: 'heading',
        level: (setext[1] ?? '').startsWith('=') ? 1 : 2,
        inlines: paragraphInlines(para),
      });
      para = [];
      i++;
      continue;
    }
    if (RULE.test(line)) {
      flush();
      blocks.push({ type: 'rule' });
      i++;
      continue;
    }
    const align = tableAlign(line, lines[i + 1] ?? '');
    if (align !== null) {
      flush();
      const head = capCells(splitRow(line)).map(parseInlines);
      const rows = [];
      const room = Math.floor(MAX_CELLS / align.length) - 1;
      i += 2;
      while (i < lines.length && rows.length < room) {
        const text = lines[i] ?? '';
        if (text.trim() === '' || startsBlock(text)) break;
        const cells = capCells(splitRow(text));
        rows.push(align.map((_, c) => parseInlines(cells[c] ?? '')));
        i++;
      }
      blocks.push({ type: 'table', align, head, rows });
      const rest = [];
      while (i < lines.length) {
        const text = lines[i] ?? '';
        if (text.trim() === '' || startsBlock(text)) break;
        rest.push(text);
        i++;
      }
      if (rest.length > 0) blocks.push({ type: 'paragraph', inlines: paragraphInlines(rest) });
      continue;
    }
    if (QUOTE.test(line)) {
      flush();
      const inner = [];
      while (i < lines.length) {
        const text = lines[i] ?? '';
        if (QUOTE.test(text)) {
          inner.push(text.replace(QUOTE, ''));
        } else if (
          text.trim() !== '' &&
          (inner[inner.length - 1] ?? '').trim() !== '' &&
          !startsBlock(text)
        ) {
          inner.push(text);
        } else {
          break;
        }
        i++;
      }
      blocks.push({ type: 'quote', blocks: parseBlocks(inner, depth + 1) });
      continue;
    }
    const item = ITEM.exec(line);
    if (item !== null && listMayStart(item, para.length > 0)) {
      flush();
      i = parseList(lines, i, depth, blocks);
      continue;
    }
    para.push(line);
    i++;
  }
  flush();
  return blocks;
}

/**
 * @param {RegExpExecArray} item
 * @param {boolean} interrupts whether a paragraph is open
 * @returns {boolean}
 */
function listMayStart(item, interrupts) {
  if (!interrupts) return true;
  const marker = item[2] ?? '';
  if ((item[4] ?? '') === '') return false;
  return /^[-*+]$/.test(marker) || parseInt(marker, 10) === 1;
}

/**
 * Reads the list that starts at `lines[start]` into `blocks`.
 * @param {string[]} lines
 * @param {number} start
 * @param {number} depth
 * @param {Block[]} blocks
 * @returns {number} the index of the first line after the list
 */
function parseList(lines, start, depth, blocks) {
  const first = /** @type {RegExpExecArray} */ (ITEM.exec(lines[start] ?? ''));
  const firstMarker = first[2] ?? '';
  const ordered = /^\d/.test(firstMarker);
  const delim = ordered ? firstMarker.slice(-1) : firstMarker;
  /** @type {ListItem[]} */
  const items = [];
  let i = start;
  while (i < lines.length) {
    const head = ITEM.exec(lines[i] ?? '');
    if (head === null) break;
    const marker = head[2] ?? '';
    const sameKind = ordered ? /^\d/.test(marker) && marker.slice(-1) === delim : marker === delim;
    if (!sameKind) break;
    const markerIndent = (head[1] ?? '').length;
    const spaces = (head[3] ?? '').length;
    const text = head[4] ?? '';
    const width = markerIndent + marker.length + (text === '' ? 1 : spaces > 4 ? 1 : spaces);
    const body = [spaces > 4 ? ' '.repeat(spaces - 1) + text : text];
    i++;
    let pending = 0;
    while (i < lines.length) {
      const next = lines[i] ?? '';
      if (next.trim() === '') {
        pending++;
        i++;
        continue;
      }
      const indent = indentOf(next);
      const nested = ITEM.exec(next);
      const lazy =
        pending === 0 && (body[body.length - 1] ?? '').trim() !== '' && !startsBlock(next);
      if (indent >= width || (nested !== null && indent > markerIndent && indent >= 2)) {
        for (let b = 0; b < pending; b++) body.push('');
        pending = 0;
        body.push(next.slice(Math.min(indent, width)));
      } else if (lazy) {
        body.push(next.trimStart());
      } else {
        break;
      }
      i++;
    }
    let checked = null;
    const task = /^\[([ xX])\](?: +|$)/.exec(body[0] ?? '');
    if (task !== null) {
      checked = task[1] !== ' ';
      body[0] = (body[0] ?? '').slice(task[0].length);
    }
    items.push({ checked, blocks: parseBlocks(body, depth + 1) });
    const after = ITEM.exec(lines[i] ?? '');
    if (after === null) {
      i -= pending;
      break;
    }
  }
  blocks.push({
    type: 'list',
    ordered,
    start: ordered ? parseInt(firstMarker, 10) : 1,
    items,
  });
  return i;
}

/**
 * The blocks of a message's Markdown. Never throws.
 * @param {string} text
 * @returns {Block[]}
 */
export function parseMarkdown(text) {
  try {
    const lines = String(text)
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => line.replace(/^\t+/, (tabs) => '    '.repeat(tabs.length)));
    return parseBlocks(lines, 0);
  } catch {
    const plain = String(text);
    return plain === '' ? [] : [{ type: 'paragraph', inlines: [{ type: 'text', text: plain }] }];
  }
}
