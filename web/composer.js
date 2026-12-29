import {
  COMPOSER_TEXTS,
  composerMode,
  controlNote,
  createDrafts,
  isSendKey,
  modeChoices,
  modelChoices,
  openedMsOf,
  placeholderFor,
  promptOf,
  sendNote,
  withFiles,
} from './composer-text.js';
import { createFiles, filesOf } from './composer-files.js';
import { icon } from './composer-icons.js';

/** @typedef {{ epoch: number | null, version: number } | null} Position */
/** @typedef {Pick<import('../src/window/protocol.ts').ResultMessage, 'ok' | 'error' | 'typed'>} Result */
/** @typedef {import('../src/claude/new-choices.ts').PermissionMode} PermissionMode */
/** @typedef {import('../src/claude/new-choices.ts').ModelAlias} ModelAlias */

/**
 * @typedef {object} ComposerDeps
 * @property {(term: string, text: string) => Promise<Result>} send the server's `send` act
 * @property {(file: File) => Promise<import('./composer-files.js').Uploaded>} upload saves a file
 *   on the server
 * @property {(term: string, mode: PermissionMode) => Promise<Result>} mode the server's `mode` act
 * @property {(term: string, model: ModelAlias) => Promise<Result>} model the server's `model` act
 * @property {(session: string) => Position} position where the session's chat stands now
 * @property {(session: string) => { model: string, v: number, epoch: number | null, ts: number | null } | null} lastModel
 *   Claude's last message with a model in the session's main chat
 * @property {(session: string, text: string, at: number, after: Position) => void} sent a send the
 *   server took: the chat shows it until the transcript has it after `after`
 * @property {() => void} escape gives the keyboard to the chat (Esc in the box, the box turned off)
 * @property {string} lost the error of an act the lost connection ended
 */

/**
 * @typedef {object} Control
 * @property {HTMLElement} wrap
 * @property {HTMLButtonElement} button
 * @property {HTMLElement} value
 * @property {HTMLElement} menu
 */

/**
 * A button with an icon, its value and a caret, and the menu it opens above it.
 * @param {'mode' | 'model'} kind
 * @param {string} label the menu's name
 * @returns {Control}
 */
function control(kind, label) {
  const wrap = document.createElement('div');
  wrap.className = 'composer-control';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `composer-pick composer-${kind}`;
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  const value = document.createElement('span');
  value.className = 'composer-value';
  button.append(icon(kind), value, icon('chevron-up'));
  const menu = document.createElement('div');
  menu.className = 'composer-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', label);
  menu.hidden = true;
  wrap.append(button, menu);
  return { wrap, button, value, menu };
}

/**
 * The composer under the chat: one box with the text field, and under it the permission mode, the
 * model and Send. The text goes into the session's terminal; the mode and the model change the
 * running session. The draft, the acts in progress and the line of the last one are kept for each
 * session, in memory only. The server decides every act; the box shows only what it says.
 * @param {HTMLElement} root `#chat`
 * @param {ComposerDeps} deps
 */
export function createComposer(root, deps) {
  const host = document.createElement('div');
  host.className = 'composer';
  host.hidden = true;
  const note = document.createElement('div');
  note.className = 'composer-note';
  note.hidden = true;
  const frame = document.createElement('div');
  frame.className = 'composer-box';
  const box = document.createElement('textarea');
  box.className = 'composer-input';
  box.rows = 1;
  box.spellcheck = false;
  box.setAttribute('aria-label', COMPOSER_TEXTS.label);
  box.setAttribute('aria-description', COMPOSER_TEXTS.hint);
  const bar = document.createElement('div');
  bar.className = 'composer-bar';
  const modes = control('mode', COMPOSER_TEXTS.modeName);
  const models = control('model', COMPOSER_TEXTS.modelName);
  const send = document.createElement('button');
  send.type = 'button';
  send.className = 'composer-send';
  send.title = COMPOSER_TEXTS.send;
  send.setAttribute('aria-label', 'Send');
  send.appendChild(icon('send'));
  bar.append(modes.wrap, models.wrap, send);
  const files = createFiles({
    upload: deps.upload,
    changed: (of) => {
      if (of === session) {
        paint();
      }
    },
    failed: (of, line) => {
      fail(of, line);
    },
    removed: () => {
      if (box.disabled) {
        deps.escape();
      } else {
        box.focus();
      }
    },
  });
  frame.append(files.row, box, bar);
  host.append(note, frame);
  const dropHint = document.createElement('div');
  dropHint.className = 'composer-drop';
  dropHint.textContent = COMPOSER_TEXTS.drop;
  dropHint.hidden = true;
  root.append(host, dropHint);

  const drafts = createDrafts();
  /** @type {Set<string>} */
  const sending = new Set();
  /** @type {Set<string>} */
  const modeBusy = new Set();
  /** @type {Set<string>} */
  const modelBusy = new Set();
  /** @type {Map<string, string>} */
  const notes = new Map();
  /** Why files were not attached, by session, until the next key or files. @type {Map<string, string[]>} */
  const failures = new Map();
  /** @type {Map<string, import('./composer-text.js').Picked>} */
  const picked = new Map();
  let session = /** @type {string | null} */ (null);
  let mode = /** @type {import('./composer-text.js').ComposerMode | null} */ (null);
  let live = /** @type {{ mode: PermissionMode | null, modes: PermissionMode[] } | undefined} */ (
    undefined
  );
  let title = /** @type {string | null} */ (null);
  let launch = /** @type {import('./composer-text.js').LaunchModel | null} */ (null);
  let open = /** @type {Control | null} */ (null);

  new ResizeObserver(() => {
    root.style.setProperty('--composer-height', host.hidden ? '0px' : `${host.offsetHeight}px`);
  }).observe(host);

  /** The model's words and rows of the shown session; a pick Claude has since named is dropped. */
  function modelNow() {
    if (session === null) {
      return modelChoices(null, null);
    }
    const shown = modelChoices(deps.lastModel(session), picked.get(session) ?? null, launch);
    if (shown.picked === null) {
      picked.delete(session);
    }
    return shown;
  }

  /**
   * @param {Control} part
   * @param {string} value
   * @param {string} name
   * @param {boolean} on
   * @param {boolean} busy
   */
  function paintControl(part, value, name, on, busy) {
    part.value.textContent = value;
    part.button.title = `${name}: ${value}`;
    part.button.setAttribute('aria-label', `${name}: ${value}`);
    part.button.disabled = !on;
    part.button.toggleAttribute('aria-busy', busy);
    if ((!on || busy) && open === part) {
      close(false);
    }
  }

  /**
   * @param {string} of
   * @param {string} line
   */
  function fail(of, line) {
    failures.set(of, [...(failures.get(of) ?? []), line]);
    if (of === session) {
      paint();
    }
  }

  /** Whether Send can go: some text or a file, and every file saved. */
  function sendable() {
    const attached = session === null ? [] : files.of(session);
    return (
      !box.disabled &&
      !box.readOnly &&
      attached.every((one) => one.path !== null) &&
      (attached.length > 0 || promptOf(box.value) !== '')
    );
  }

  /** @param {ReturnType<typeof filesOf>} brought */
  function attach(brought) {
    if (session === null || host.hidden || box.disabled) {
      return;
    }
    notes.delete(session);
    failures.delete(session);
    if (brought.folder) {
      fail(session, COMPOSER_TEXTS.folder);
    }
    files.add(session, brought.files);
    paint();
    box.focus();
  }

  function paint() {
    const busy = session !== null && sending.has(session);
    const errors =
      session === null ? [] : [notes.get(session) ?? [], failures.get(session) ?? []].flat();
    const error = errors.length === 0 ? null : errors.join(' ');
    const line = busy ? COMPOSER_TEXTS.sending : (error ?? mode?.reason ?? null);
    note.hidden = line === null;
    note.textContent = line ?? '';
    note.dataset.kind = error !== null && !busy ? 'error' : 'info';
    const active = document.activeElement;
    const held = host.contains(active);
    const on = mode !== null && mode.enabled;
    box.readOnly = busy;
    box.disabled = !on;
    box.placeholder = on ? placeholderFor(title) : (mode?.placeholder ?? '');
    send.disabled = !sendable();
    files.paint(session, busy);
    const shownMode = modeChoices(live);
    const changing = session !== null && modeBusy.has(session);
    paintControl(
      modes,
      shownMode.value,
      COMPOSER_TEXTS.modeName,
      on && shownMode.choices.length > 0,
      changing,
    );
    const shownModel = modelNow();
    const picking = session !== null && modelBusy.has(session);
    paintControl(models, shownModel.value, COMPOSER_TEXTS.modelName, on, picking);
    const lost =
      active === box ? box.disabled : active instanceof HTMLButtonElement && active.disabled;
    if (held && lost && !host.hidden) {
      deps.escape();
    }
  }

  async function submit() {
    if (session === null || sending.has(session) || mode?.term == null || !sendable()) {
      return;
    }
    const to = session;
    const typed = promptOf(box.value);
    const attached = files.of(to);
    const text = withFiles(
      typed,
      attached.flatMap((one) => one.path ?? []),
    );
    const after = deps.position(to);
    const at = Date.now();
    sending.add(to);
    notes.delete(to);
    paint();
    const result = await deps.send(mode.term, text);
    sending.delete(to);
    const line = sendNote(result, deps.lost);
    if (line === null) {
      notes.delete(to);
      drafts.set(to, '');
      files.sent(to, attached);
      deps.sent(to, text, at, after);
      if (session === to && promptOf(box.value) === typed) {
        box.value = '';
      }
    } else {
      notes.set(to, line);
    }
    if (session === to) {
      paint();
    }
  }

  /**
   * Runs one mode or model act for the shown session, its button busy meanwhile.
   * @param {Set<string>} busy
   * @param {string} prefix the words before the server's in a refusal
   * @param {(term: string) => Promise<Result>} run
   * @param {() => void} [done] after an act that went
   */
  async function change(busy, prefix, run, done) {
    if (session === null || mode?.term == null || busy.has(session)) {
      return;
    }
    const to = session;
    busy.add(to);
    notes.delete(to);
    paint();
    const result = await run(mode.term);
    busy.delete(to);
    const line = controlNote(prefix, result, deps.lost);
    if (line === null) {
      done?.();
    } else {
      notes.set(to, line);
    }
    if (session === to) {
      paint();
    }
  }

  /** @param {PermissionMode} next */
  function pickMode(next) {
    void change(modeBusy, COMPOSER_TEXTS.modeNotSet, (term) => deps.mode(term, next));
  }

  /** @param {ModelAlias} alias */
  function pickModel(alias) {
    const to = session;
    if (to === null) {
      return;
    }
    const after = deps.position(to);
    void change(
      modelBusy,
      COMPOSER_TEXTS.modelNotSet,
      (term) => deps.model(term, alias),
      () => {
        picked.set(to, { alias, after });
      },
    );
  }

  /**
   * One row of a menu: its words, and the check of the current one.
   * @param {string} label
   * @param {boolean} current
   * @param {() => void} pick
   * @returns {HTMLButtonElement}
   */
  function row(label, current, pick) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'composer-row';
    item.setAttribute('role', 'menuitemradio');
    item.setAttribute('aria-checked', String(current));
    item.tabIndex = -1;
    const words = document.createElement('span');
    words.className = 'composer-row-label';
    words.textContent = label;
    item.appendChild(words);
    if (current) {
      item.appendChild(icon('check'));
    }
    item.addEventListener('click', () => {
      close(true);
      if (!current) {
        pick();
      }
    });
    return item;
  }

  /** @param {Control} part */
  function fill(part) {
    if (part === modes) {
      const rows = modeChoices(live).choices.map((choice) =>
        row(choice.label, choice.current, () => pickMode(choice.mode)),
      );
      part.menu.replaceChildren(...rows);
      return;
    }
    const rows = modelNow().choices.map((choice) =>
      row(choice.label, choice.current, () => pickModel(choice.alias)),
    );
    part.menu.replaceChildren(...rows);
  }

  /** @param {Control} part */
  function openMenu(part) {
    close(false);
    fill(part);
    part.menu.hidden = false;
    part.button.setAttribute('aria-expanded', 'true');
    open = part;
    const items = [...part.menu.querySelectorAll('.composer-row')];
    const current = items.find((item) => item.getAttribute('aria-checked') === 'true');
    /** @type {HTMLElement | undefined} */ (current ?? items[0])?.focus();
  }

  /** @param {boolean} back whether the keyboard goes back to the menu's button */
  function close(back) {
    const was = open;
    if (was === null) {
      return;
    }
    open = null;
    was.menu.hidden = true;
    was.menu.replaceChildren();
    was.button.setAttribute('aria-expanded', 'false');
    if (back && !was.button.disabled) {
      was.button.focus();
    }
  }

  for (const part of [modes, models]) {
    part.button.addEventListener('click', () => {
      if (part.button.hasAttribute('aria-busy')) {
        return;
      }
      if (open === part) {
        close(true);
      } else {
        openMenu(part);
      }
    });
    part.menu.addEventListener('keydown', (event) => {
      const items = /** @type {HTMLElement[]} */ ([...part.menu.querySelectorAll('.composer-row')]);
      const at = items.indexOf(/** @type {HTMLElement} */ (document.activeElement));
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      } else if (event.key === 'Tab') {
        close(false);
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : items.length - 1;
        items[(at + step) % items.length]?.focus();
      } else if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        items[event.key === 'Home' ? 0 : items.length - 1]?.focus();
      }
    });
  }
  document.addEventListener('pointerdown', (event) => {
    if (open !== null && !open.wrap.contains(/** @type {Node} */ (event.target))) {
      close(false);
    }
  });

  send.addEventListener('click', () => {
    void submit();
  });
  box.addEventListener('input', () => {
    if (session === null) {
      return;
    }
    drafts.set(session, box.value);
    send.disabled = !sendable();
    if ((notes.has(session) || failures.has(session)) && !sending.has(session)) {
      notes.delete(session);
      failures.delete(session);
      paint();
    }
  });
  root.addEventListener('paste', (event) => {
    if (event.clipboardData?.types.includes('text/plain') === true) {
      return;
    }
    const brought = filesOf(event.clipboardData);
    if (brought.files.length > 0 || brought.folder) {
      event.preventDefault();
      attach(brought);
    }
  });
  /** @param {DragEvent} event */
  const takes = (event) =>
    event.dataTransfer?.types.includes('Files') === true && !host.hidden && !box.disabled;
  root.addEventListener('dragover', (event) => {
    if (event.dataTransfer?.types.includes('Files') !== true) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = takes(event) ? 'copy' : 'none';
    dropHint.hidden = !takes(event);
  });
  root.addEventListener('dragleave', (event) => {
    if (!root.contains(/** @type {Node | null} */ (event.relatedTarget))) {
      dropHint.hidden = true;
    }
  });
  root.addEventListener('drop', (event) => {
    dropHint.hidden = true;
    if (takes(event)) {
      event.preventDefault();
      attach(filesOf(event.dataTransfer));
    }
  });
  box.addEventListener('keydown', (event) => {
    if (isSendKey(event)) {
      event.preventDefault();
      void submit();
    } else if (
      event.key === 'Escape' &&
      !event.isComposing &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey
    ) {
      event.preventDefault();
      deps.escape();
    }
  });

  return {
    /**
     * Shows the composer of the session `id` for the pane (null: none, hidden).
     * @param {string | null} id
     * @param {import('./pane.js').Pane} pane
     * @param {'main' | 'subagent' | null} [asker] who asks in the answer panel
     */
    show(id, pane, asker = null) {
      host.hidden = id === null;
      if (id !== session) {
        close(false);
        session = id;
        box.value = id === null ? '' : drafts.get(id);
      }
      mode = id === null ? null : composerMode(pane, asker);
      live = pane.kind === 'terminal' ? pane.term.liveMode : undefined;
      title = pane.kind === 'terminal' ? (pane.row?.title ?? null) : null;
      launch =
        pane.kind === 'terminal'
          ? {
              model: pane.term.launchModel ?? null,
              openedMs: openedMsOf(pane.term.openedNs),
            }
          : null;
      paint();
    },
    /** The chat changed: the model's words follow Claude's last message. */
    refresh() {
      if (session !== null && !host.hidden) {
        paint();
      }
    },
    /** @returns {boolean} whether the box, a control or a menu has the keyboard */
    holdsKeyboard() {
      return host.contains(document.activeElement);
    },
    focus() {
      box.focus();
    },
  };
}
