import {
  COMPOSER_TEXTS,
  composerMode,
  createDrafts,
  isSendKey,
  promptOf,
} from './composer-text.js';

/**
 * @typedef {object} ComposerDeps
 * @property {(term: string, text: string) => Promise<{ ok: boolean, error: string | null }>} send
 *   the server's `send` act
 * @property {(session: string, text: string, at: number) => void} sent a send the server took: the
 *   chat shows it until the transcript has it
 * @property {() => void} escape Esc in the box: the keyboard goes back to the chat
 */

/**
 * The composer under the chat: a box that types a prompt into the session's terminal. The draft of
 * each session is kept in memory only. The server decides every send; the box shows only what it
 * says.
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
  let session = /** @type {string | null} */ (null);
  let mode = /** @type {import('./composer-text.js').ComposerMode | null} */ (null);
  let sending = false;
  let error = /** @type {string | null} */ (null);
  let turn = 0;

  new ResizeObserver(() => {
    root.style.setProperty('--composer-height', host.hidden ? '0px' : `${host.offsetHeight}px`);
  }).observe(host);

  function paint() {
    const line = sending ? COMPOSER_TEXTS.sending : (error ?? mode?.reason ?? null);
    note.hidden = line === null;
    note.textContent = line ?? '';
    note.dataset.kind = error !== null && !sending ? 'error' : 'info';
    box.readOnly = sending;
    box.disabled = mode === null || !mode.enabled;
    box.placeholder = mode?.placeholder ?? '';
  }

  async function submit() {
    if (sending || session === null || mode === null || mode.term === null || box.disabled) {
      return;
    }
    const text = promptOf(box.value);
    if (text === '') {
      return;
    }
    const to = session;
    const mine = ++turn;
    const at = Date.now();
    sending = true;
    error = null;
    paint();
    const result = await deps.send(mode.term, text);
    if (result.ok) {
      drafts.set(to, '');
      deps.sent(to, text, at);
      if (session === to && promptOf(box.value) === text) {
        box.value = '';
      }
    }
    if (mine !== turn) {
      return;
    }
    sending = false;
    if (!result.ok) {
      error = `${COMPOSER_TEXTS.notSent}: ${result.error ?? 'try again'}.`;
    }
    paint();
  }

  box.addEventListener('input', () => {
    if (session !== null) {
      drafts.set(session, box.value);
    }
    if (error !== null && !sending) {
      error = null;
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
     */
    show(id, pane) {
      host.hidden = id === null;
      if (id !== session) {
        session = id;
        turn += 1;
        sending = false;
        error = null;
        box.value = id === null ? '' : drafts.get(id);
      }
      mode = id === null ? null : composerMode(pane);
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
