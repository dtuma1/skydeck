// The chat view's Markdown on the page (docs/plans/chat-view.md): web/markdown-view.js turns the
// blocks of web/markdown.js into DOM with textContent only. A script, an event attribute, markup
// or a link with another scheme than http, https or mailto in a message stays inert text. The page
// is a real server's, under its content security policy; the modules are web/'s own.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { browser } from './helpers/browser.ts';
import { assetBase, launched } from './helpers/shell.ts';

const ATTACK = [
  '<script>window.__pwned = 1</script>',
  '<img src=x onerror="window.__pwned = 2">',
  '[click](javascript:window.__pwned=3)',
  '[data](data:text/html,<script>1</script>)',
  '<javascript:window.__pwned=4>',
  '`<b>code</b>` and **<i>strong</i>**',
  '```html\n<script>window.__pwned = 5</script>\n```',
  '| <b>a</b> |\n|---|\n| <img src=x onerror=1> |',
].join('\n\n');

const SAMPLE = [
  '# Title',
  'Some **bold**, *em*, ~~gone~~, `code` and [a link](https://example.com/a?b=1) and https://example.org/x.',
  '- [x] done\n- [ ] open\n  - nested',
  '3. three\n4. four',
  '> quoted',
  '```ts\nlet a = 1 < 2;\n```',
  '| a | b |\n|:--|--:|\n| 1 | 2 |',
  '---',
].join('\n\n');

test('the Markdown view', async (t) => {
  const chromium = await browser(t);

  await t.test(
    'a message becomes semantic md- elements: headings, emphasis, safe links, task items, a numbered list from 3, a quote, a code block with its language and a Copy button, a table with alignment classes and a rule',
    async (t) => {
      const l = await launched(t, chromium);
      const base = await assetBase(l.page);
      const got = await l.page.evaluate(
        async ({ base, text }) => {
          const parser = await import(`${base}markdown.js`);
          const view = await import(`${base}markdown-view.js`);
          const host = document.createElement('div');
          host.appendChild(view.renderMarkdown(document, parser.parseMarkdown(text)));
          const links = [...host.querySelectorAll('a')].map((a) => ({
            href: a.getAttribute('href'),
            target: a.target,
            rel: a.rel,
            text: a.textContent,
          }));
          const code = host.querySelector('.md-code');
          return {
            tags: [...host.children].map((el) => `${el.tagName}.${el.className}`),
            links,
            lang: code?.getAttribute('data-lang'),
            copy: code?.querySelector('button.md-copy')?.textContent,
            codeText: code?.querySelector('pre')?.textContent,
            start: host.querySelector('ol')?.getAttribute('start'),
            checks: [...host.querySelectorAll('input.md-check')].map((i) =>
              i instanceof HTMLInputElement ? [i.checked, i.disabled] : null,
            ),
            cells: [...host.querySelectorAll('td, th')].map((c) => c.className),
            nested: host.querySelectorAll('li li').length,
            strong: host.querySelector('strong')?.textContent,
            del: host.querySelector('del')?.textContent,
            inlineCode: host.querySelector('.md-inline-code')?.textContent,
          };
        },
        { base, text: SAMPLE },
      );
      assert.deepEqual(got.tags, [
        'H1.md-h md-h1',
        'P.md-p',
        'UL.md-list',
        'OL.md-list',
        'BLOCKQUOTE.md-quote',
        'DIV.md-code',
        'DIV.md-table-wrap',
        'HR.md-rule',
      ]);
      assert.deepEqual(got.links, [
        {
          href: 'https://example.com/a?b=1',
          target: '_blank',
          rel: 'noopener noreferrer',
          text: 'a link',
        },
        {
          href: 'https://example.org/x',
          target: '_blank',
          rel: 'noopener noreferrer',
          text: 'https://example.org/x',
        },
      ]);
      assert.equal(got.lang, 'ts');
      assert.equal(got.copy, 'Copy');
      assert.equal(got.codeText, 'let a = 1 < 2;');
      assert.equal(got.start, '3');
      assert.deepEqual(got.checks, [
        [true, true],
        [false, true],
      ]);
      assert.deepEqual(got.cells, [
        'md-cell md-left',
        'md-cell md-right',
        'md-cell md-left',
        'md-cell md-right',
      ]);
      assert.equal(got.nested, 1);
      assert.equal(got.strong, 'bold');
      assert.equal(got.del, 'gone');
      assert.equal(got.inlineCode, 'code');
      assert.deepEqual(l.problems, []);
    },
  );

  await t.test(
    'a script, an event attribute, markup and a javascript:, data: or other link in the text stay text: no script or image element, no attribute but the ones the view sets, no code run',
    async (t) => {
      const l = await launched(t, chromium);
      const base = await assetBase(l.page);
      const got = await l.page.evaluate(
        async ({ base, text }) => {
          const parser = await import(`${base}markdown.js`);
          const view = await import(`${base}markdown-view.js`);
          const host = document.createElement('div');
          document.body.appendChild(host);
          host.appendChild(view.renderMarkdown(document, parser.parseMarkdown(text)));
          await new Promise((resolve) => setTimeout(resolve, 200));
          const attributes = new Set<string>();
          for (const el of host.querySelectorAll('*')) {
            for (const name of el.getAttributeNames()) attributes.add(name);
          }
          return {
            pwned: (window as unknown as { __pwned?: number }).__pwned ?? null,
            elements: [...new Set([...host.querySelectorAll('*')].map((el) => el.tagName))].sort(),
            anchors: [...host.querySelectorAll('a')].length,
            attributes: [...attributes].sort(),
            text: host.textContent,
          };
        },
        { base, text: ATTACK },
      );
      assert.equal(got.pwned, null);
      assert.equal(got.anchors, 0);
      for (const tag of ['SCRIPT', 'IMG', 'B', 'I', 'A']) {
        assert.ok(!got.elements.includes(tag), `${tag} was made`);
      }
      assert.deepEqual(got.attributes, ['class', 'data-lang', 'type']);
      for (const piece of [
        '<script>window.__pwned = 1</script>',
        '<img src=x onerror="window.__pwned = 2">',
        '[click](javascript:window.__pwned=3)',
        '[data](data:text/html,<script>1</script>)',
        '<javascript:window.__pwned=4>',
        '<b>code</b>',
        '<script>window.__pwned = 5</script>',
        '<img src=x onerror=1>',
      ]) {
        assert.ok(got.text?.includes(piece), `the text lost ${piece}`);
      }
      assert.deepEqual(l.problems, []);
    },
  );
});
