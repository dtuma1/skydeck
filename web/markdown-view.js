// The chat view's Markdown on the page: the blocks of web/markdown.js as DOM, built with
// createElement and textContent only — a message's text is never markup, and no link leaves the
// page but with an http, https or mailto address.

/** @import { Block, Inline } from './markdown.js' */
import { safeHref } from './markdown.js';

/** The most characters of a code block's language shown. */
const MAX_LANG = 32;

/**
 * @param {Document} doc
 * @param {string} tag
 * @param {string} className
 * @returns {HTMLElement}
 */
function make(doc, tag, className) {
  const el = doc.createElement(tag);
  el.className = className;
  return el;
}

/**
 * @param {Document} doc
 * @param {Node} into
 * @param {Inline[]} inlines
 */
function drawInlines(doc, into, inlines) {
  for (const node of inlines) {
    switch (node.type) {
      case 'text':
        into.appendChild(doc.createTextNode(node.text));
        break;
      case 'code': {
        const el = make(doc, 'code', 'md-inline-code');
        el.textContent = node.text;
        into.appendChild(el);
        break;
      }
      case 'strong':
      case 'em':
      case 'del': {
        const tag = { strong: 'strong', em: 'em', del: 'del' }[node.type];
        const el = make(doc, tag, `md-${node.type}`);
        drawInlines(doc, el, node.inlines);
        into.appendChild(el);
        break;
      }
      case 'link': {
        if (!safeHref(node.href)) {
          drawInlines(doc, into, node.inlines);
          break;
        }
        const el = /** @type {HTMLAnchorElement} */ (make(doc, 'a', 'md-link'));
        el.setAttribute('href', node.href);
        if (/^https?:/i.test(node.href)) {
          el.target = '_blank';
        }
        el.rel = 'noopener noreferrer';
        drawInlines(doc, el, node.inlines);
        into.appendChild(el);
        break;
      }
      case 'br':
        into.appendChild(doc.createElement('br'));
        break;
    }
  }
}

/**
 * @param {Document} doc
 * @param {Node} into
 * @param {Block[]} blocks
 */
function drawBlocks(doc, into, blocks) {
  for (const block of blocks) {
    switch (block.type) {
      case 'heading': {
        const el = make(doc, `h${block.level}`, `md-h md-h${block.level}`);
        drawInlines(doc, el, block.inlines);
        into.appendChild(el);
        break;
      }
      case 'paragraph': {
        const el = make(doc, 'p', 'md-p');
        drawInlines(doc, el, block.inlines);
        into.appendChild(el);
        break;
      }
      case 'code': {
        const el = make(doc, 'div', 'md-code');
        if (block.lang !== '') el.dataset.lang = block.lang.slice(0, MAX_LANG);
        const copy = /** @type {HTMLButtonElement} */ (make(doc, 'button', 'md-copy'));
        copy.type = 'button';
        copy.textContent = 'Copy';
        const pre = make(doc, 'pre', 'md-pre');
        const code = make(doc, 'code', 'md-code-text');
        code.textContent = block.text;
        pre.appendChild(code);
        el.append(copy, pre);
        into.appendChild(el);
        break;
      }
      case 'quote': {
        const el = make(doc, 'blockquote', 'md-quote');
        drawBlocks(doc, el, block.blocks);
        into.appendChild(el);
        break;
      }
      case 'list': {
        const el = make(doc, block.ordered ? 'ol' : 'ul', 'md-list');
        if (block.ordered && block.start !== 1) el.setAttribute('start', String(block.start));
        for (const item of block.items) {
          const li = make(doc, 'li', item.checked === null ? 'md-li' : 'md-li md-task');
          if (item.checked !== null) {
            const box = /** @type {HTMLInputElement} */ (make(doc, 'input', 'md-check'));
            box.type = 'checkbox';
            box.checked = item.checked;
            box.disabled = true;
            li.appendChild(box);
          }
          drawBlocks(doc, li, item.blocks);
          el.appendChild(li);
        }
        into.appendChild(el);
        break;
      }
      case 'table': {
        const wrap = make(doc, 'div', 'md-table-wrap');
        const table = make(doc, 'table', 'md-table');
        /**
         * @param {HTMLElement} row
         * @param {string} tag
         * @param {Inline[][]} cells
         */
        const fill = (row, tag, cells) => {
          cells.forEach((cell, c) => {
            const align = block.align[c];
            const el = make(doc, tag, align ? `md-cell md-${align}` : 'md-cell');
            drawInlines(doc, el, cell);
            row.appendChild(el);
          });
        };
        const head = make(doc, 'thead', 'md-thead');
        const headRow = make(doc, 'tr', 'md-tr');
        fill(headRow, 'th', block.head);
        head.appendChild(headRow);
        const body = make(doc, 'tbody', 'md-tbody');
        for (const cells of block.rows) {
          const row = make(doc, 'tr', 'md-tr');
          fill(row, 'td', cells);
          body.appendChild(row);
        }
        table.append(head, body);
        wrap.appendChild(table);
        into.appendChild(wrap);
        break;
      }
      case 'rule':
        into.appendChild(make(doc, 'hr', 'md-rule'));
        break;
    }
  }
}

/**
 * The blocks as DOM: semantic elements with `md-` classes; a code block is `.md-code` with its
 * language in `data-lang` and a `.md-copy` button that does nothing until the caller wires it.
 * @param {Document} doc
 * @param {Block[]} blocks
 * @returns {DocumentFragment}
 */
export function renderMarkdown(doc, blocks) {
  const fragment = doc.createDocumentFragment();
  drawBlocks(doc, fragment, blocks);
  return fragment;
}
