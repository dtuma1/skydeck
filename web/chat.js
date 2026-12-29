/** @import { ChatMessage, ToolMessage } from '../src/claude/chat-types.ts' */
/** @import { ChatFeedMessage } from '../src/window/protocol.ts' */
/** @import { ChatItem } from './chat-text.js' */
import { applyChat, chatKey, EMPTY_CHAT } from './chat-feed.js';
import {
  atEnd,
  CHAT_TEXTS,
  CHOSEN_KEY,
  commandParts,
  compactText,
  FIRST_ROWS,
  firstLine,
  groupChat,
  imageLabel,
  lastRows,
  MAX_THREADS,
  messageTime,
  modelName,
  MORE_ROWS,
  moreText,
  parseChosen,
  parseTools,
  runningTool,
  systemOpens,
  threadState,
  TOOLS_KEY,
  toolLabel,
  toolName,
  toolState,
  watchList,
} from './chat-text.js';
import { IDLE_GRACE_MS, splitFiles, stillPending } from './composer-text.js';
import { parseMarkdown } from './markdown.js';
import { renderMarkdown } from './markdown-view.js';

const COPIED_MS = 1500;
const REDRAW_MS = 16;

/** @returns {string[]} the sessions stored as shown in chat; storage that throws gives none */
export function loadChosen() {
  try {
    return parseChosen(localStorage.getItem(CHOSEN_KEY));
  } catch {
    return [];
  }
}

/** @param {readonly string[]} chosen */
export function saveChosen(chosen) {
  try {
    localStorage.setItem(CHOSEN_KEY, JSON.stringify(chosen));
  } catch {}
}

/** @returns {boolean} */
function loadTools() {
  try {
    return parseTools(localStorage.getItem(TOOLS_KEY));
  } catch {
    return true;
  }
}

/** @param {boolean} shown */
function saveTools(shown) {
  try {
    localStorage.setItem(TOOLS_KEY, shown ? '1' : '0');
  } catch {}
}

/**
 * @param {string} tag
 * @param {string} className
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function element(tag, className, text) {
  const made = document.createElement(tag);
  made.className = className;
  if (text !== undefined) {
    made.textContent = text;
  }
  return made;
}

/**
 * @param {string} className
 * @param {string} label
 * @param {boolean} open
 * @param {() => void} toggle
 * @param {string} id stays the same when the row is built again, so focus can come back to it
 * @returns {HTMLButtonElement}
 */
function opener(className, label, open, toggle, id) {
  const button = /** @type {HTMLButtonElement} */ (element('button', className));
  button.type = 'button';
  button.dataset.id = id;
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-expanded', String(open));
  button.addEventListener('click', toggle);
  return button;
}

/**
 * @param {boolean} open
 * @returns {HTMLElement}
 */
function chevron(open) {
  const mark = element('span', 'chat-chevron', open ? '▾' : '▸');
  mark.setAttribute('aria-hidden', 'true');
  return mark;
}

/**
 * A code block of the Markdown view's markup, its Copy button wired by the chat's one handler.
 * @param {string} text
 * @param {number} [cut] the characters the server did not send
 * @returns {HTMLElement}
 */
function codeBlock(text, cut = 0) {
  const block = element('div', 'md-code');
  const copy = /** @type {HTMLButtonElement} */ (element('button', 'md-copy', CHAT_TEXTS.copy));
  copy.type = 'button';
  const pre = element('pre', 'md-pre');
  const code = element('code', 'md-code-text', text);
  pre.appendChild(code);
  block.append(copy, pre);
  if (cut > 0) {
    block.appendChild(element('div', 'chat-more', moreText(cut)));
  }
  return block;
}

/**
 * @typedef {object} ChatDeps
 * @property {(chats: { session: string, agent: string | null }[]) => void} watch the chats the
 *   page shows now (app.js sends `chat-watch` with it)
 * @property {(url: string) => void} openLink an http or https link of a message
 */

/**
 * @typedef {object} Rows
 * @property {(items: readonly ChatItem[]) => void} update
 * @property {() => void} clear
 */

/**
 * The rows of a list of items in `host`: a row is built again only when its signature changes, and
 * the rows are put in the order of the items.
 * @param {HTMLElement} host
 * @param {(item: ChatItem) => string} signature
 * @param {(item: ChatItem) => HTMLElement} build
 * @returns {Rows}
 */
function createRows(host, signature, build) {
  /** @type {Map<string, { sig: string, el: HTMLElement }>} */
  let cache = new Map();
  return {
    update(items) {
      /** @type {Map<string, { sig: string, el: HTMLElement }>} */
      const next = new Map();
      let cursor = host.firstChild;
      for (const item of items) {
        const sig = signature(item);
        const held = cache.get(item.id);
        const entry = held !== undefined && held.sig === sig ? held : { sig, el: build(item) };
        next.set(item.id, entry);
        if (entry.el === cursor) {
          cursor = cursor.nextSibling;
        } else {
          host.insertBefore(entry.el, cursor);
        }
      }
      while (cursor !== null) {
        const gone = cursor;
        cursor = cursor.nextSibling;
        host.removeChild(gone);
      }
      cache = next;
    },
    clear() {
      cache = new Map();
      host.replaceChildren();
    },
  };
}

/**
 * @param {HTMLElement} root `#chat`
 * @param {ChatDeps} deps
 */
export function createChat(root, deps) {
  const bar = element('div', 'chat-bar');
  const toolsButton = /** @type {HTMLButtonElement} */ (element('button', 'chat-tools'));
  toolsButton.type = 'button';
  bar.appendChild(toolsButton);
  const scroll = element('div', 'chat-scroll');
  scroll.tabIndex = 0;
  scroll.setAttribute('role', 'log');
  scroll.setAttribute('aria-label', CHAT_TEXTS.chat);
  const inner = element('div', 'chat-inner');
  const status = element('div', 'chat-status');
  const earlierButton = /** @type {HTMLButtonElement} */ (element('button', 'chat-earlier'));
  earlierButton.type = 'button';
  const list = element('div', 'chat-rows');
  const pendingHost = element('div', 'chat-pending-rows');
  inner.append(status, earlierButton, list, pendingHost);
  scroll.appendChild(inner);
  const jump = /** @type {HTMLButtonElement} */ (element('button', 'chat-jump'));
  jump.type = 'button';
  jump.setAttribute('aria-label', CHAT_TEXTS.jump);
  jump.hidden = true;
  root.append(bar, scroll, jump);

  let session = /** @type {string | null} */ (null);
  let busy = false;
  let showTools = loadTools();
  let limit = FIRST_ROWS;
  let stuck = true;
  let seen = 0;
  let lastWatch = '[]';
  let redraw = /** @type {ReturnType<typeof setTimeout> | null} */ (null);
  /** @type {Map<string, import('./chat-feed.js').ChatState>} */
  let feeds = new Map();
  /** @type {Set<string>} */
  const threads = new Set();
  /** @type {Map<string, Set<string>>} */
  const openedBy = new Map();
  /** The ids of the rows opened in the session shown. @type {Set<string>} */
  let opened = new Set();
  /** @type {Map<string, { host: HTMLElement, rows: Rows, note: HTMLElement }>} */
  const views = new Map();
  /** @type {Map<HTMLElement, ReturnType<typeof setTimeout>>} */
  const flashes = new Map();
  /** The prompts sent from the composer that the transcript does not show yet, by session. @type {Map<string, import('./composer-text.js').Pending[]>} */
  const pendingBy = new Map();
  let nextPending = 0;
  let expiry = /** @type {ReturnType<typeof setTimeout> | null} */ (null);

  const mainRows = createRows(list, signatureOf, build);

  /**
   * @param {ChatItem} item
   * @returns {string}
   */
  function signatureOf(item) {
    switch (item.kind) {
      case 'header':
        return `${item.model ?? ''}|${item.ts ?? ''}|${item.gap}`;
      case 'message': {
        const m = item.message;
        const waits = m.role === 'tool' && m.result === null;
        return `${m.v}|${waits ? busy : ''}|${opened.has(item.id)}|${item.gap}`;
      }
      case 'thread': {
        const waits = item.call.result === null;
        return `${item.call.v}|${waits ? busy : ''}|${threads.has(item.agent)}|${threads.size >= MAX_THREADS}|${item.gap}`;
      }
      case 'working':
        return `${item.tool?.id ?? ''}|${item.tool?.summary ?? ''}|${item.gap}`;
    }
  }

  /**
   * @param {ChatItem} item
   * @returns {HTMLElement}
   */
  function build(item) {
    const row =
      item.kind === 'header'
        ? header(item)
        : item.kind === 'message'
          ? message(item.message)
          : item.kind === 'thread'
            ? thread(item.call, item.agent)
            : working(item.tool);
    row.classList.add('chat-row');
    if (item.gap === 0) {
      row.classList.add('chat-first');
    } else if (item.gap > 4) {
      row.classList.add('chat-group-start');
    }
    const gutter =
      item.kind === 'thread' ||
      item.kind === 'working' ||
      (item.kind === 'message' && item.message.role !== 'user' && item.message.role !== 'system');
    if (gutter) {
      row.classList.add('chat-gutter');
    }
    return row;
  }

  /**
   * @param {Extract<ChatItem, { kind: 'header' }>} item
   * @returns {HTMLElement}
   */
  function header(item) {
    const row = element('div', 'chat-header');
    row.appendChild(element('span', 'chat-who', 'Claude'));
    if (item.model !== null) {
      row.appendChild(element('span', 'chat-model', modelName(item.model)));
    }
    const time = messageTime(item.ts);
    if (time !== null) {
      row.appendChild(element('span', 'chat-time', time));
    }
    return row;
  }

  /**
   * @param {string} id
   * @returns {() => void}
   */
  function toggler(id) {
    return () => {
      if (opened.has(id)) {
        opened.delete(id);
      } else {
        opened.add(id);
      }
      draw(true);
    };
  }

  /**
   * A prompt of yours: a line per file the composer attached, then its text.
   * @param {string} prompt
   * @returns {HTMLElement[]}
   */
  function promptParts(prompt) {
    const { text, files } = splitFiles(prompt);
    const parts = files.map((name) => element('div', 'chat-image', `file: ${name}`));
    if (text !== '') {
      parts.push(element('div', 'chat-text', text));
    }
    return parts;
  }

  /**
   * @param {ChatMessage} m
   * @returns {HTMLElement}
   */
  function message(m) {
    switch (m.role) {
      case 'user': {
        const row = element('div', 'chat-user');
        const bubble = element('div', 'chat-bubble-user');
        const images = m.images ?? [];
        images.forEach((image, index) => {
          bubble.appendChild(
            element('div', 'chat-image', imageLabel(image, index + 1, images.length)),
          );
        });
        bubble.append(...promptParts(m.text));
        row.appendChild(bubble);
        return row;
      }
      case 'agent': {
        const row = element('div', 'chat-agent');
        const bubble = element('div', 'chat-bubble-agent');
        bubble.appendChild(renderMarkdown(document, parseMarkdown(m.text)));
        row.appendChild(bubble);
        return row;
      }
      case 'thinking':
        return thinking(m);
      case 'tool':
        return tool(m);
      case 'system':
        return systemLine(m);
    }
  }

  /**
   * @param {Extract<ChatMessage, { role: 'thinking' }>} m
   * @returns {HTMLElement}
   */
  function thinking(m) {
    const open = opened.has(m.id);
    const row = element('div', 'chat-quiet chat-thinking');
    const line = opener('chat-line', `Thinking: ${firstLine(m.text)}`, open, toggler(m.id), m.id);
    line.append(chevron(open), element('span', 'chat-quiet-text', firstLine(m.text)));
    row.appendChild(line);
    if (open) {
      const body = element('div', 'chat-body');
      body.appendChild(element('div', 'chat-thinking-text', m.text));
      if (m.more > 0) {
        body.appendChild(element('div', 'chat-more', moreText(m.more)));
      }
      row.appendChild(body);
    }
    return row;
  }

  /**
   * @param {ToolMessage} m
   * @returns {HTMLElement}
   */
  function tool(m) {
    const open = opened.has(m.id);
    const row = element('div', 'chat-tool');
    if (m.isError === true) {
      row.dataset.error = 'true';
    }
    const line = opener('chat-line', toolLabel(m, busy), open, toggler(m.id), m.id);
    line.append(
      chevron(open),
      element('span', 'chat-tool-name', toolName(m.name)),
      element('span', 'chat-tool-summary', m.summary),
    );
    const state = toolState(m, busy);
    if (state !== null) {
      const mark = element('span', 'chat-tool-state', state.text);
      mark.dataset.kind = state.kind;
      line.appendChild(mark);
    }
    row.appendChild(line);
    if (open) {
      const body = element('div', 'chat-body');
      body.append(element('div', 'chat-label', CHAT_TEXTS.input), codeBlock(m.input, m.inputMore));
      if (m.result !== null) {
        body.append(
          element('div', 'chat-label', CHAT_TEXTS.result),
          codeBlock(m.result === '' ? CHAT_TEXTS.noOutput : m.result, m.resultMore ?? 0),
        );
      }
      row.appendChild(body);
    }
    return row;
  }

  /**
   * @param {Extract<ChatMessage, { role: 'system' }>} m
   * @returns {HTMLElement}
   */
  function systemLine(m) {
    if (m.kind === 'compact') {
      const row = element('div', 'chat-compact');
      row.append(
        element('span', 'chat-compact-line'),
        element('span', 'chat-compact-text', compactText(m)),
        element('span', 'chat-compact-line'),
      );
      return row;
    }
    if (m.kind === 'command') {
      const parts = commandParts(m.text);
      const row = element('div', 'chat-quiet chat-command');
      row.setAttribute('role', 'note');
      row.setAttribute('aria-label', `Command ${m.text}`);
      row.append(
        element('span', 'chat-command-name', parts.name),
        document.createTextNode(' '),
        element('span', 'chat-command-args', parts.args),
      );
      return row;
    }
    const text =
      m.kind === 'interrupted' ? 'Interrupted' : m.kind === 'output' ? firstLine(m.text) : m.text;
    const row = element('div', `chat-quiet chat-system chat-${m.kind}`);
    if (!systemOpens(m)) {
      row.setAttribute('role', 'note');
      row.appendChild(element('span', 'chat-quiet-text', text));
      return row;
    }
    const open = opened.has(m.id);
    const line = opener('chat-line', text, open, toggler(m.id), m.id);
    line.append(chevron(open), element('span', 'chat-quiet-text', text));
    row.appendChild(line);
    if (open) {
      const body = element('div', 'chat-body');
      body.appendChild(
        m.kind === 'output'
          ? codeBlock(m.text)
          : element('div', 'chat-thinking-text', m.detail ?? ''),
      );
      row.appendChild(body);
    }
    return row;
  }

  /**
   * @param {ToolMessage} call
   * @param {string} agent
   * @returns {HTMLElement}
   */
  function thread(call, agent) {
    const open = threads.has(agent);
    const state = threadState(call, busy);
    const card = element('div', 'chat-thread');
    card.dataset.agent = agent;
    card.dataset.state = state.kind;
    const full = !open && threads.size >= MAX_THREADS;
    const head = opener(
      'chat-thread-head',
      `Subagent ${call.summary}, ${state.text}`,
      open,
      () => toggleThread(agent),
      `thread:${agent}`,
    );
    head.title = full
      ? CHAT_TEXTS.threadLimit
      : open
        ? CHAT_TEXTS.threadClose
        : CHAT_TEXTS.threadOpen;
    head.disabled = full;
    head.append(
      chevron(open),
      element('span', 'chat-thread-kind', 'Subagent'),
      element('span', 'chat-thread-summary', firstLine(call.summary)),
      element('span', 'chat-thread-state', state.text),
    );
    card.appendChild(head);
    if (open) {
      card.appendChild(viewOf(agent).host);
    }
    return card;
  }

  /**
   * @param {string} agent
   * @returns {{ host: HTMLElement, rows: Rows, note: HTMLElement }}
   */
  function viewOf(agent) {
    let view = views.get(agent);
    if (view === undefined) {
      const host = element('div', 'chat-thread-body');
      const note = element('div', 'chat-status');
      const rowsHost = element('div', 'chat-rows');
      host.append(note, rowsHost);
      view = { host, rows: createRows(rowsHost, signatureOf, build), note };
      views.set(agent, view);
    }
    return view;
  }

  /**
   * @param {ToolMessage | null} shown the tool that runs, while tool calls are hidden
   * @returns {HTMLElement}
   */
  function working(shown) {
    const row = element('div', 'chat-working');
    row.setAttribute('role', 'status');
    row.setAttribute(
      'aria-label',
      shown === null
        ? 'Claude is working'
        : `Claude is working: ${toolName(shown.name)} ${shown.summary}`,
    );
    row.appendChild(element('span', 'chat-working-text', CHAT_TEXTS.working));
    const dots = element('span', 'chat-dots');
    dots.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 3; i++) {
      dots.appendChild(element('span', 'chat-dot', '.'));
    }
    row.appendChild(dots);
    if (shown !== null) {
      row.append(
        element('span', 'chat-tool-name', toolName(shown.name)),
        element('span', 'chat-tool-summary', shown.summary),
      );
    }
    return row;
  }

  /** @param {string} agent */
  function toggleThread(agent) {
    if (threads.has(agent)) {
      threads.delete(agent);
    } else if (threads.size < MAX_THREADS) {
      threads.add(agent);
    } else {
      return;
    }
    watch();
    draw(true);
  }

  function watch() {
    const chats = watchList(session, threads);
    const text = JSON.stringify(chats);
    const wanted = new Set(chats.map((one) => chatKey(one.session, one.agent)));
    for (const key of [...feeds.keys()]) {
      if (!wanted.has(key)) {
        feeds.delete(key);
      }
    }
    for (const agent of [...views.keys()]) {
      if (!threads.has(agent)) {
        views.delete(agent);
      }
    }
    if (text !== lastWatch) {
      lastWatch = text;
      deps.watch(chats);
    }
  }

  /**
   * Draws the chat; `keep` leaves the scroll position where it is (a row was opened).
   * @param {boolean} [keep]
   */
  function draw(keep = false) {
    if (redraw !== null) {
      clearTimeout(redraw);
      redraw = null;
    }
    if (session === null) {
      return;
    }
    const active = document.activeElement;
    const held = root.contains(active) && active instanceof HTMLElement ? active : null;
    const heldId = held === null ? undefined : openerIdOf(held);
    const pinned = stuck && !keep;
    const top = scroll.scrollTop;
    const main = feeds.get(chatKey(session, null));
    const messages = main?.messages ?? [];
    const live = busy ? (showTools ? true : (runningTool(messages) ?? true)) : false;
    const items = main === undefined ? [] : groupChat(messages, { showTools, working: live });
    const cut = lastRows(items, limit);
    const shownMessages = items.some((item) => item.kind !== 'working');
    status.hidden = shownMessages;
    status.textContent =
      main === undefined
        ? CHAT_TEXTS.loading
        : messages.length === 0
          ? CHAT_TEXTS.empty
          : shownMessages
            ? ''
            : CHAT_TEXTS.hiddenAll;
    earlierButton.hidden = cut.earlier === 0;
    earlierButton.textContent = `${cut.earlier} earlier ${cut.earlier === 1 ? 'message' : 'messages'}`;
    toolsButton.textContent = showTools ? CHAT_TEXTS.toolsOn : CHAT_TEXTS.toolsOff;
    toolsButton.title = showTools ? CHAT_TEXTS.toolsTipOn : CHAT_TEXTS.toolsTipOff;
    toolsButton.setAttribute('aria-pressed', String(showTools));
    mainRows.update(cut.items);
    drawPending(main ?? null);
    for (const agent of threads) {
      drawThread(agent);
    }
    if (held !== null) {
      restoreFocus(held, heldId);
    }
    if (pinned) {
      scroll.scrollTop = scroll.scrollHeight;
      seen = messages.length;
    } else if (keep) {
      scroll.scrollTop = top;
    }
    stuck = atEnd(scroll);
    follow();
  }

  /**
   * @param {HTMLElement} el
   * @returns {string | undefined} the id of `el`, or of the opener of the row that holds it
   */
  function openerIdOf(el) {
    const own = el.dataset.id;
    if (own !== undefined) {
      return own;
    }
    const opener = el.closest('.chat-row')?.querySelector('[data-id]');
    return opener instanceof HTMLElement ? opener.dataset.id : undefined;
  }

  /**
   * After a draw, focus that left `held` (its row was built again, moved, or hidden) goes back to
   * it, else to the new opener with its id, else to the scroll box.
   * @param {HTMLElement} held the element that had focus before the draw
   * @param {string | undefined} id
   */
  function restoreFocus(held, id) {
    if (document.activeElement === held && held.checkVisibility()) {
      return;
    }
    const same =
      id === undefined
        ? undefined
        : [...root.querySelectorAll('[data-id]')].find(
            (one) => one instanceof HTMLElement && one.dataset.id === id,
          );
    const target =
      held.isConnected &&
      held.checkVisibility() &&
      !(held instanceof HTMLButtonElement && held.disabled)
        ? held
        : same instanceof HTMLElement
          ? same
          : scroll;
    target.focus({ preventScroll: true });
  }

  /**
   * The sends the transcript does not show yet, as faded user bubbles after the messages.
   * @param {{ epoch: number | null, messages: readonly ChatMessage[] } | null} main the main
   *   feed; null before it came: only then can a message answer a send
   */
  function drawPending(main) {
    if (expiry !== null) {
      clearTimeout(expiry);
      expiry = null;
    }
    const now = Date.now();
    const held = session === null ? [] : (pendingBy.get(session) ?? []);
    const left = stillPending(held, main, busy, now);
    if (session !== null) {
      if (left.length === 0) {
        pendingBy.delete(session);
      } else {
        pendingBy.set(session, left);
      }
    }
    pendingHost.replaceChildren(
      ...left.map((sent) => {
        const row = element('div', 'chat-row chat-user chat-pending');
        const bubble = element('div', 'chat-bubble-user');
        bubble.append(...promptParts(sent.text));
        row.appendChild(bubble);
        return row;
      }),
    );
    const idle = left.find((sent) => !sent.busy);
    if (!busy && idle !== undefined) {
      expiry = setTimeout(() => draw(true), Math.max(0, idle.at + IDLE_GRACE_MS - now) + 50);
    }
  }

  /** @param {string} agent */
  function drawThread(agent) {
    if (session === null) {
      return;
    }
    const view = viewOf(agent);
    const feed = feeds.get(chatKey(session, agent));
    if (feed === undefined) {
      view.note.hidden = false;
      view.note.textContent = CHAT_TEXTS.threadLoading;
      view.rows.update([]);
      return;
    }
    const cut = lastRows(groupChat(feed.messages, { showTools: true, threads: false }), FIRST_ROWS);
    view.note.hidden = feed.messages.length > 0 && cut.earlier === 0;
    view.note.textContent =
      feed.messages.length === 0
        ? CHAT_TEXTS.threadEmpty
        : `${cut.earlier} earlier messages are not shown.`;
    view.rows.update(cut.items);
  }

  function follow() {
    const total = feeds.get(session === null ? '' : chatKey(session, null))?.messages.length ?? 0;
    jump.hidden = stuck;
    const fresh = Math.max(0, total - seen);
    jump.textContent = fresh > 0 ? `${CHAT_TEXTS.fresh} ↓` : '↓';
    jump.dataset.fresh = String(fresh > 0);
  }

  function later() {
    if (redraw === null) {
      redraw = setTimeout(() => draw(), REDRAW_MS);
    }
  }

  scroll.addEventListener('scroll', () => {
    stuck = atEnd(scroll);
    if (stuck) {
      seen = feeds.get(session === null ? '' : chatKey(session, null))?.messages.length ?? 0;
    }
    follow();
  });
  jump.addEventListener('click', () => {
    stuck = true;
    scroll.scrollTop = scroll.scrollHeight;
    seen = feeds.get(session === null ? '' : chatKey(session, null))?.messages.length ?? 0;
    follow();
    scroll.focus();
  });
  new ResizeObserver(() => {
    if (stuck && session !== null) {
      scroll.scrollTop = scroll.scrollHeight;
    }
  }).observe(inner);
  toolsButton.addEventListener('click', () => {
    showTools = !showTools;
    saveTools(showTools);
    draw(true);
  });
  earlierButton.addEventListener('click', () => {
    const height = scroll.scrollHeight;
    const top = scroll.scrollTop;
    limit += MORE_ROWS;
    draw(true);
    scroll.scrollTop = top + (scroll.scrollHeight - height);
    stuck = atEnd(scroll);
    follow();
  });
  root.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    const copy = target.closest('.md-copy');
    if (copy instanceof HTMLElement) {
      const text = copy.closest('.md-code')?.querySelector('.md-code-text')?.textContent ?? '';
      copyText(text, copy);
      return;
    }
    openLinkOf(event);
  });
  root.addEventListener('auxclick', openLinkOf);

  /**
   * A click or a middle click on a link of a message: it opens through the window, never in the
   * page.
   * @param {Event} event
   */
  function openLinkOf(event) {
    if (event.type === 'auxclick' && /** @type {MouseEvent} */ (event).button !== 1) {
      return;
    }
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    const link = target.closest('a.md-link');
    const href = link?.getAttribute('href') ?? '';
    if (link !== null && /^https?:/i.test(href)) {
      event.preventDefault();
      deps.openLink(href);
    }
  }

  /**
   * @param {string} text
   * @param {HTMLElement} button
   */
  function copyText(text, button) {
    /** @param {string} label */
    const flash = (label) => {
      const held = flashes.get(button);
      if (held !== undefined) {
        clearTimeout(held);
      }
      button.textContent = label;
      flashes.set(
        button,
        setTimeout(() => {
          button.textContent = CHAT_TEXTS.copy;
          flashes.delete(button);
        }, COPIED_MS),
      );
    };
    try {
      navigator.clipboard.writeText(text).then(
        () => flash(CHAT_TEXTS.copied),
        () => flash(CHAT_TEXTS.copyFailed),
      );
    } catch {
      flash(CHAT_TEXTS.copyFailed);
    }
  }

  return {
    /**
     * Shows the chat of `id` (null: none, the feed stops). `working` is the list row's: the
     * session is busy.
     * @param {string | null} id
     * @param {boolean} [working]
     */
    show(id, working = false) {
      if (id !== session) {
        session = id;
        if (id === null) {
          opened = new Set();
        } else {
          opened = openedBy.get(id) ?? new Set();
          openedBy.set(id, opened);
        }
        threads.clear();
        views.clear();
        mainRows.clear();
        feeds = new Map();
        limit = FIRST_ROWS;
        stuck = true;
        seen = 0;
        busy = working;
        watch();
        if (id !== null) {
          draw();
        }
        return;
      }
      if (id !== null && working !== busy) {
        busy = working;
        draw(false);
      }
    },
    /**
     * A prompt the server took from the composer: it shows after the messages until the transcript
     * has it after the chat's version at the send, or the session is idle again without it.
     * @param {string} id the session it was sent to
     * @param {string} text
     * @param {number} at epoch milliseconds
     * @param {{ epoch: number | null, version: number } | null} after `position` at the send
     */
    sent(id, text, at, after) {
      const sent = { id: ++nextPending, text, at, after, busy: false };
      pendingBy.set(id, [...(pendingBy.get(id) ?? []), sent]);
      if (id === session) {
        stuck = true;
        draw();
      }
    },
    /**
     * Where the main chat of the session `id` stands: its epoch and version; null before it came.
     * @param {string} id
     * @returns {{ epoch: number | null, version: number } | null}
     */
    position(id) {
      const feed = feeds.get(chatKey(id, null));
      return feed === undefined || feed.epoch === null
        ? null
        : { epoch: feed.epoch, version: feed.version };
    },
    /**
     * Claude's last message with a model in the main chat of the session `id`: the model, the
     * message's version, the chat's epoch and the message's time; null when none came.
     * @param {string} id
     * @returns {{ model: string, v: number, epoch: number | null, ts: number | null } | null}
     */
    lastModel(id) {
      const feed = feeds.get(chatKey(id, null));
      const last = feed?.messages.findLast(
        (message) => message.role === 'agent' && typeof message.model === 'string',
      );
      return feed === undefined || last === undefined || last.role !== 'agent' || !last.model
        ? null
        : { model: last.model, v: last.v, epoch: feed.epoch, ts: last.ts };
    },
    /** @returns {string | null} */
    shown() {
      return session;
    },
    /** @param {ChatFeedMessage} frame */
    frame(frame) {
      if (session === null || frame.session !== session) {
        return;
      }
      if (frame.agent !== null && !threads.has(frame.agent)) {
        return;
      }
      const key = chatKey(frame.session, frame.agent);
      feeds.set(key, applyChat(feeds.get(key) ?? EMPTY_CHAT, frame));
      later();
    },
    /** The server forgot this page's chats (a new connection): ask for them again. */
    resync() {
      if (session !== null) {
        lastWatch = '';
        watch();
      }
    },
    focus() {
      scroll.focus();
    },
    /** @returns {boolean} */
    holdsFocus() {
      return root.contains(document.activeElement);
    },
  };
}
