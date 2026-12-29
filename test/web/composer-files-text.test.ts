import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ATTACH_PART, MAX_ATTACHMENT } from '../../src/window/protocol.ts';
import { MAX_FILE, PART_BYTES } from '../../web/upload.js';
import { fileSize, splitFiles, withFiles } from '../../web/composer-text.js';

const DIR = '/h/.local/state/skydeck/attachments/0123456789abcdef';

test('the files follow the text, and the chat takes them apart again', () => {
  const prompt = withFiles('look\nhere', [`${DIR}/a.png`, `${DIR}/b.txt`]);
  assert.equal(prompt, `look\nhere\n@${DIR}/a.png\n@${DIR}/b.txt`);
  assert.deepEqual(splitFiles(prompt), { text: 'look\nhere', files: ['a.png', 'b.txt'] });
});

test('files alone make a prompt; a folder with a space is quoted', () => {
  const spaced = '/my home/attachments/0123456789abcdef/a.png';
  assert.equal(withFiles('', [spaced]), `@"${spaced}"`);
  assert.deepEqual(splitFiles(`@"${spaced}"`), { text: '', files: ['a.png'] });
});

test('a mention the user typed stays in the text', () => {
  assert.deepEqual(splitFiles('see\n@/w/src/a.ts'), { text: 'see\n@/w/src/a.ts', files: [] });
});

test("the page's limits are the server's", () => {
  assert.deepEqual([PART_BYTES, MAX_FILE], [ATTACH_PART, MAX_ATTACHMENT]);
});

test('sizes', () => {
  assert.deepEqual([0, 1023, 2048, 3 * 1024 * 1024].map(fileSize), [
    '0 B',
    '1023 B',
    '2 KB',
    '3.0 MB',
  ]);
});
