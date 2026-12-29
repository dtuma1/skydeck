import { COMPOSER_TEXTS, fileSize } from './composer-text.js';
import { icon } from './composer-icons.js';

/** @typedef {{ ok: true, path: string } | { ok: false, error: string }} Uploaded */
/** @typedef {{ key: number, name: string, size: number, path: string | null }} Attached a null path: on its way */

/**
 * The files a paste or a drop brings, and `folder` for a folder in it.
 * @param {DataTransfer | null} data
 * @returns {{ files: File[], folder: boolean }}
 */
export function filesOf(data) {
  if (data === null) {
    return { files: [], folder: false };
  }
  /** @type {File[]} */
  const files = [];
  let folder = false;
  for (const item of data.items) {
    if (item.kind !== 'file') {
      continue;
    }
    if (item.webkitGetAsEntry()?.isDirectory === true) {
      folder = true;
      continue;
    }
    const file = item.getAsFile();
    if (file !== null) {
      files.push(file);
    }
  }
  return { files, folder };
}

/**
 * The files attached to the drafts of the composer, by session, in the page's memory, and the row
 * of chips that shows the current session's.
 * @param {object} deps
 * @param {(file: File) => Promise<Uploaded>} deps.upload saves a file on the server
 * @param {(session: string) => void} deps.changed a session's files changed
 * @param {(session: string, line: string) => void} deps.failed a file was not attached
 * @param {() => void} deps.removed the user took a file away: its button is gone
 */
export function createFiles(deps) {
  const row = document.createElement('div');
  row.className = 'composer-files';
  row.hidden = true;
  /** @type {Map<string, Attached[]>} */
  const held = new Map();
  let keys = 0;
  /** @type {Map<number, ReturnType<typeof chipOf>>} */
  let chips = new Map();

  /** @param {string} session */
  const of = (session) => held.get(session) ?? [];

  /**
   * @param {string} session
   * @param {Attached[]} files
   */
  function set(session, files) {
    if (files.length === 0) {
      held.delete(session);
    } else {
      held.set(session, files);
    }
    deps.changed(session);
  }

  /**
   * @param {string} session
   * @param {number} key
   */
  const remove = (session, key) => {
    set(
      session,
      of(session).filter((one) => one.key !== key),
    );
  };

  /**
   * @param {string} session
   * @param {Attached} one
   */
  function chipOf(session, one) {
    const chip = document.createElement('span');
    chip.className = 'composer-file';
    const name = document.createElement('span');
    name.className = 'composer-file-name';
    name.textContent = one.name;
    name.title = one.name;
    const size = document.createElement('span');
    size.className = 'composer-file-size';
    const off = document.createElement('button');
    off.type = 'button';
    off.className = 'composer-file-remove';
    off.setAttribute('aria-label', `Remove ${one.name}`);
    off.title = 'Remove';
    off.appendChild(icon('close'));
    off.addEventListener('click', () => {
      remove(session, one.key);
      deps.removed();
    });
    chip.append(name, size, off);
    return { chip, size, off };
  }

  return {
    row,
    of,
    /**
     * @param {string} session
     * @param {File[]} files
     */
    add(session, files) {
      for (const file of files) {
        const key = ++keys;
        const name = file.name === '' ? 'file' : file.name;
        set(session, [...of(session), { key, name, size: file.size, path: null }]);
        void deps.upload(file).then((result) => {
          if (!of(session).some((one) => one.key === key)) {
            return;
          }
          if (!result.ok) {
            remove(session, key);
            deps.failed(session, `${name}: ${result.error}.`);
            return;
          }
          const { path } = result;
          set(
            session,
            of(session).map((one) => (one.key === key ? { ...one, path } : one)),
          );
        });
      }
    },
    /**
     * Takes away the files that were sent.
     * @param {string} session
     * @param {readonly Attached[]} sent
     */
    sent(session, sent) {
      const gone = new Set(sent.map((one) => one.key));
      set(
        session,
        of(session).filter((one) => !gone.has(one.key)),
      );
    },
    /**
     * @param {string | null} session
     * @param {boolean} locked whether a send holds the files
     */
    paint(session, locked) {
      const files = session === null ? [] : of(session);
      row.hidden = files.length === 0;
      /** @type {typeof chips} */
      const next = new Map();
      for (const one of files) {
        const part = chips.get(one.key) ?? chipOf(session ?? '', one);
        part.chip.toggleAttribute('aria-busy', one.path === null);
        part.size.textContent = one.path === null ? COMPOSER_TEXTS.attaching : fileSize(one.size);
        part.off.disabled = locked;
        next.set(one.key, part);
      }
      for (const [key, part] of chips) {
        if (!next.has(key)) {
          part.chip.remove();
        }
      }
      for (const [key, part] of next) {
        if (!chips.has(key)) {
          row.appendChild(part.chip);
        }
      }
      chips = next;
    },
  };
}
