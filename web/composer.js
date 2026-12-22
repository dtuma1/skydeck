import {
  COMPOSER_TEXTS,
  composerMode,
  createDrafts,
  isSendKey,
  promptOf,
  sendNote,
} from './composer-text.js';

/** @typedef {{ epoch: number | null, version: number } | null} Position */

/**
 * @typedef {object} ComposerDeps
 * @property {(term: string, text: string) => Promise<Pick<import('../src/window/protocol.ts').ResultMessage, 'ok' | 'error' | 'typed'>>} send
 *   the server's `send` act
 * @property {(session: string) => Position} position where the session's chat stands now
 * @property {(session: string, text: string, at: number, after: Position) => void} sent a send the
 *   server took: the chat shows it until the transcript has it after `after`
 * @property {() => void} escape gives the keyboard to the chat (Esc in the box, the box turned off)
 * @property {string} lost the error of an act the lost connection ended
 */

/**
 * The composer under the chat: a box that types a prompt into the session's terminal. The draft,
 * the send in progress and the line of the last send are kept for each session, in memory only.
 * The server decides every send; the box shows only what it says.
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
  const box = document.createElement('textarea');
  box.className = 'composer-input';
  box.rows = 1;
  box.spellcheck = false;
  box.setAttribute('aria-label', COMPOSER_TEXTS.label);
  host.append(note, box);
  root.appendChild(host);

  const drafts = createDrafts();
  /** @type {Set<string>} */
  const sending = new Set();
  /** @type {Map<string, string>} */
  const notes = new Map();
  let session = /** @type {string | null} */ (null);
  let mode = /** @type {import('./composer-text.js').ComposerMode | null} */ (null);

  new ResizeObserver(() => {
    root.style.setProperty('--composer-height', host.hidden ? '0px' : `${host.offsetHeight}px`);
  }).observe(host);

  function paint() {
    const busy = session !== null && sending.has(session);
    const error = session === null ? null : (notes.get(session) ?? null);
    const line = busy ? COMPOSER_TEXTS.sending : (error ?? mode?.reason ?? null);
    note.hidden = line === null;
    note.textContent = line ?? '';
    note.dataset.kind = error !== null && !busy ? 'error' : 'info';
    const held = document.activeElement === box;
    box.readOnly = busy;
    box.disabled = mode === null || !mode.enabled;
    box.placeholder = mode?.placeholder ?? '';
    if (held && box.disabled && !host.hidden) {
      deps.escape();
    }
  }

  async function submit() {
    if (session === null || sending.has(session) || mode?.term == null || box.disabled) {
      return;
    }
    const text = promptOf(box.value);
    if (text === '') {
      return;
    }
    const to = session;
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
      deps.sent(to, text, at, after);
      if (session === to && promptOf(box.value) === text) {
        box.value = '';
      }
    } else {
      notes.set(to, line);
    }
    if (session === to) {
      paint();
    }
  }

  box.addEventListener('input', () => {
    if (session === null) {
      return;
    }
    drafts.set(session, box.value);
    if (notes.has(session) && !sending.has(session)) {
      notes.delete(session);
      paint();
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
     * @param {boolean} [asking] the answer panel shows a prompt of the session
     */
    show(id, pane, asking = false) {
      host.hidden = id === null;
      if (id !== session) {
        session = id;
        box.value = id === null ? '' : drafts.get(id);
      }
      mode = id === null ? null : composerMode(pane, asking);
      paint();
    },
    /** @returns {boolean} whether the box has the keyboard */
    holdsKeyboard() {
      return document.activeElement === box;
    },
    focus() {
      box.focus();
    },
  };
}
