/** @typedef {Pick<import('../src/window/protocol.ts').ResultMessage, 'ok' | 'error' | 'path'>} Result */
/** @typedef {{ kind: 'attach', file: string, name: string, size: number, at: number, data: string }} Part */

/** The server's `ATTACH_PART` and `MAX_ATTACHMENT` (src/window/protocol.ts). */
export const PART_BYTES = 512 * 1024;
export const MAX_FILE = 30 * 1024 * 1024;
const NAME_CHARS = 200;

/**
 * @param {Blob} blob
 * @returns {Promise<string>} its bytes as base64
 */
function base64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      resolve(url.slice(url.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * Files go to the server one after the other, each in parts, the next part after the answer to the
 * one before.
 * @param {(part: Part) => Promise<Result>} act
 * @returns {(file: File) => Promise<import('./composer-files.js').Uploaded>}
 */
export function createUpload(act) {
  /** @type {Promise<unknown>} */
  let tail = Promise.resolve();

  /**
   * @param {File} file
   * @returns {Promise<import('./composer-files.js').Uploaded>}
   */
  async function run(file) {
    if (file.size > MAX_FILE) {
      return { ok: false, error: `the file is too large: at most ${MAX_FILE / 1024 / 1024} MB` };
    }
    const id = [...crypto.getRandomValues(new Uint8Array(8))]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
    const dot = file.name.lastIndexOf('.');
    const ending = dot > 0 && file.name.length - dot <= 11 ? file.name.slice(dot) : '';
    const name = (
      file.name.length <= NAME_CHARS ? file.name : file.name.slice(0, NAME_CHARS) + ending
    ).toWellFormed();
    for (let at = 0; ; at += PART_BYTES) {
      let data = '';
      try {
        data = await base64(file.slice(at, at + PART_BYTES));
      } catch {
        return { ok: false, error: 'the file could not be read' };
      }
      const result = await act({ kind: 'attach', file: id, name, size: file.size, at, data });
      if (!result.ok) {
        return { ok: false, error: result.error ?? 'try again' };
      }
      if (result.path !== undefined) {
        return { ok: true, path: result.path };
      }
      if (at + PART_BYTES >= file.size) {
        return { ok: false, error: 'the server did not save the file' };
      }
    }
  }

  return (file) => {
    const done = tail.then(() => run(file));
    tail = done;
    return done;
  };
}
