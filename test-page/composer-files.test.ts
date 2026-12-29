import assert from 'node:assert/strict';
import { test } from 'node:test';

import { sleep } from '../test/helpers/keeper.ts';
import { S1, S2 } from '../test/helpers/platform.ts';
import { browser, newPage } from './helpers/browser.ts';
import {
  clickRow,
  editWorld,
  PAGE_WAIT_MS,
  scriptedList,
  TERM_A,
  TERM_B,
} from './helpers/shell.ts';

const DIR = '/h/.local/state/skydeck/attachments/0123456789abcdef';

interface Given {
  name: string;
  size: number;
}

test('files pasted into or dropped on the chat', async (t) => {
  const chromium = await browser(t);
  const page = await newPage(t, chromium);
  const w = await editWorld(t, page, () =>
    scriptedList(
      [
        { id: S1, terminal: TERM_A, slot: 1 },
        { id: S2, terminal: TERM_B, slot: 2 },
      ],
      [
        { id: TERM_A, slot: 1, sessionId: S1 },
        { id: TERM_B, slot: 2, sessionId: S2 },
      ],
    ),
  );
  await clickRow(page, S1);
  await page.locator('#cards .header-chat').click();
  const box = page.locator('#chat .composer-input');
  const send = page.locator('#chat .composer-send');
  const chips = page.locator('#chat .composer-file');
  const note = page.locator('#chat .composer-note');
  await box.waitFor();

  const until = async (read: () => Promise<boolean>, what: string): Promise<void> => {
    const deadline = performance.now() + PAGE_WAIT_MS;
    while (!(await read())) {
      assert.ok(performance.now() < deadline, what);
      await sleep(25);
    }
  };
  const bring = (type: 'paste' | 'drop' | 'dragover', files: Given[], text = '') =>
    page.evaluate(
      ({ type, files, text }) => {
        const data = new DataTransfer();
        for (const { name, size } of files) {
          data.items.add(new File([new Uint8Array(size).fill(65)], name));
        }
        if (text !== '') data.setData('text/plain', text);
        const init = { bubbles: true, cancelable: true };
        const event =
          type === 'paste'
            ? new ClipboardEvent(type, { ...init, clipboardData: data })
            : new DragEvent(type, { ...init, dataTransfer: data });
        const at = type === 'paste' ? '.composer-input' : '.chat-scroll, .composer';
        document.querySelector(`#chat ${at}`)?.dispatchEvent(event);
        return event.defaultPrevented;
      },
      { type, files, text },
    );
  let acts = 0;
  const saved = async (path: string): Promise<Record<string, unknown>> => {
    const act = await w.act(++acts);
    assert.equal(act['kind'], 'attach');
    w.send({
      t: 'result',
      id: act['id'],
      ok: true,
      lines: [],
      error: null,
      sessionId: null,
      path,
    });
    return act;
  };

  await t.test('a pasted image is a chip, and Send waits until it is saved', async () => {
    await box.fill('what is this');
    assert.equal(await bring('paste', [{ name: 'image.png', size: 3 }]), true);
    await chips.first().waitFor();
    assert.equal(await send.isDisabled(), true);
    await box.press('Enter');
    const act = await saved(`${DIR}/image.png`);
    assert.deepEqual(
      [act['name'], act['size'], act['at'], act['data']],
      ['image.png', 3, 0, 'QUFB'],
    );
    await until(async () => !(await send.isDisabled()), 'Send is on');
    assert.match((await chips.first().textContent()) ?? '', /image\.png3 B/);
  });

  await t.test('a dropped file of two parts joins it, and Send names both', async () => {
    await bring('dragover', [{ name: 'log.txt', size: 1 }]);
    assert.equal(await page.locator('.composer-drop').isVisible(), true);
    const size = 512 * 1024 + 5;
    await bring('drop', [{ name: 'log.txt', size }]);
    assert.equal(await page.locator('.composer-drop').isVisible(), false);
    const first = await w.act(++acts);
    w.answer(first, { ok: true });
    const last = await saved(`${DIR}/log.txt`);
    assert.deepEqual([first['at'], last['at'], last['size']], [0, 512 * 1024, size]);
    assert.equal(first['file'], last['file']);
    await until(async () => !(await send.isDisabled()), 'Send is on');
    if (process.env['SHOT'] !== undefined) await page.screenshot({ path: process.env['SHOT'] });
    await box.press('Enter');
    const sent = await w.act(++acts);
    assert.deepEqual(
      [sent['kind'], sent['term'], sent['text']],
      ['send', TERM_A, `what is this\n@${DIR}/image.png\n@${DIR}/log.txt`],
    );
    w.answer(sent, { ok: true });
    await until(async () => (await chips.count()) === 0, 'the chips go');
    assert.equal(await box.inputValue(), '');
    const pending = page.locator('#chat .chat-pending');
    assert.equal(await pending.textContent(), 'file: image.pngfile: log.txtwhat is this');
  });

  await t.test('a file alone can go; × takes one away', async () => {
    await bring('paste', [
      { name: 'a.pdf', size: 1 },
      { name: 'b.pdf', size: 1 },
    ]);
    await saved(`${DIR}/a.pdf`);
    await saved(`${DIR}/b.pdf`);
    await until(async () => !(await send.isDisabled()), 'Send is on');
    await chips.first().locator('button').click();
    assert.equal(await chips.count(), 1);
    await send.click();
    const sent = await w.act(++acts);
    assert.equal(sent['text'], `@${DIR}/b.pdf`);
    w.answer(sent, { ok: false, error: 'no' });
    await until(async () => /did not go/.test((await note.textContent()) ?? ''), 'refused');
    assert.equal(await chips.count(), 1);
  });

  await t.test('files stay with their session', async () => {
    await clickRow(page, S2);
    await until(async () => (await chips.count()) === 0, 'the other session has none');
    await clickRow(page, S1);
    await until(async () => (await chips.count()) === 1, 'it is back');
    await chips.first().locator('button').click();
  });

  await t.test('a refused file is named, and text with a file is a text paste', async () => {
    await bring('paste', [{ name: 'c.zip', size: 1 }]);
    w.answer(await w.act(++acts), { ok: false, error: 'the disk is full' });
    await until(
      async () => (await note.textContent()) === 'c.zip: the disk is full.',
      'the line names it',
    );
    assert.equal(await chips.count(), 0);
    assert.equal(await bring('paste', [{ name: 'cell.png', size: 1 }], 'cell'), false);
    assert.equal(w.acts().length, acts);
  });

  await t.test('each of two refused files is named, and a drop with text attaches', async () => {
    await bring(
      'drop',
      [
        { name: 'd.zip', size: 1 },
        { name: 'e.zip', size: 1 },
      ],
      'd.zip',
    );
    w.answer(await w.act(++acts), { ok: false, error: 'no' });
    w.answer(await w.act(++acts), { ok: false, error: 'no' });
    await until(async () => (await note.textContent()) === 'd.zip: no. e.zip: no.', 'both named');
    await box.press('x');
    assert.equal(await note.isVisible(), false);
  });
});
