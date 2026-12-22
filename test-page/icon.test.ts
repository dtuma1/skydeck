// The page's own icon (S2 12.12, 8.2.1; plan E task 97, E14): index.html links the versioned
// favicon.ico and the manifest, and a real server's page loads both under the server's policy.
// Task 94 made the files and their routes (test/window/icons.test.ts, test/window/assets.test.ts);
// this holds what the page itself asks for.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { sleep } from '../test/helpers/keeper.ts';
import { browser } from './helpers/browser.ts';
import { buildOf, connection, launched } from './helpers/shell.ts';
import { until } from './helpers/terminal.ts';

const ICO = readFileSync(new URL('../web/icons/favicon.ico', import.meta.url));
const EMBER_ICO = readFileSync(new URL('../web/icons/ember/favicon.ico', import.meta.url));

/** What the page's own fetch of `href` gives: its status, its type and its body (bytes). */
interface Fetched {
  status: number;
  type: string;
  bytes: number[];
}

test("the page's icon", async (t) => {
  const chromium = await browser(t);

  await t.test(
    'the icon link names /assets/<build>/web/icons/favicon.ico (its thirteen sizes, 16 to 64 pixels), which answers 200 image/x-icon with the committed bytes and Chromium decodes (its largest image, 64 pixels); the manifest link loads the manifest, Chromium parses it without an error, and each of its icons answers 200; the page reports no problem',
    async (t) => {
      const l = await launched(t, chromium);
      const { page } = l;
      const build = await buildOf(page);

      const links = await page.evaluate(() =>
        [...document.querySelectorAll('link[rel~="icon"], link[rel="manifest"]')].map((link) => ({
          rel: link.getAttribute('rel'),
          href: link.getAttribute('href'),
          sizes: link.getAttribute('sizes'),
        })),
      );
      assert.deepEqual(links, [
        {
          rel: 'icon',
          href: `/assets/${build}/web/icons/favicon.ico`,
          sizes: '16x16 20x20 24x24 28x28 30x30 32x32 36x36 40x40 42x42 48x48 54x54 60x60 64x64',
        },
        { rel: 'manifest', href: '/manifest.webmanifest', sizes: null },
      ]);

      const fetched = (href: string): Promise<Fetched> =>
        page.evaluate(async (href) => {
          const response = await fetch(href);
          return {
            status: response.status,
            type: response.headers.get('content-type') ?? '',
            bytes: [...new Uint8Array(await response.arrayBuffer())],
          };
        }, href);

      const icon = await fetched(`/assets/${build}/web/icons/favicon.ico`);
      assert.equal(icon.status, 200);
      assert.equal(icon.type, 'image/x-icon');
      assert.deepEqual(Buffer.from(icon.bytes), ICO);
      // Chromium reads the thirteen images' directory: an image of the ICO is decoded.
      const decoded = await page.evaluate(async (href) => {
        const bitmap = await createImageBitmap(await (await fetch(href)).blob());
        return { width: bitmap.width, height: bitmap.height };
      }, `/assets/${build}/web/icons/favicon.ico`);
      assert.deepEqual(decoded, { width: 64, height: 64 });

      // Chromium's own load of the manifest through the link (its manifest-src): parsed, no error.
      const cdp = await page.context().newCDPSession(page);
      const manifest = await cdp.send('Page.getAppManifest');
      await cdp.detach();
      assert.equal(manifest.url, `http://127.0.0.1:${l.server.port}/manifest.webmanifest`);
      assert.deepEqual(manifest.errors, []);
      const data = JSON.parse(manifest.data ?? '') as {
        name: string;
        icons: { src: string; type: string }[];
      };
      assert.equal(data.name, 'skydeck');
      assert.equal(data.icons.length, 7);

      // The manifest as the page's own fetch gets it, and every icon it names.
      const served = await fetched('/manifest.webmanifest');
      assert.equal(served.status, 200);
      assert.equal(served.type, 'application/manifest+json');
      assert.deepEqual(JSON.parse(Buffer.from(served.bytes).toString('utf8')), data);
      for (const entry of data.icons) {
        assert.match(entry.src, new RegExp(`^/assets/${build}/web/icons/icon-[0-9a-z-]+\\.png$`));
        const png = await fetched(entry.src);
        assert.equal(png.status, 200, entry.src);
        assert.equal(png.type, 'image/png', entry.src);
      }

      // Whatever Chromium asks for by itself meanwhile is answered too (no CSP refusal, no 404).
      await sleep(500);
      assert.deepEqual(l.problems, [], 'the page reports no problem');
    },
  );

  await t.test(
    "Settings, Appearance, Icon (window.icon, S2 12.12): Ember is saved to config.json and the icon link names Ember's favicon at once; after a reload the page's own HTML names it, the link never names another, and the manifest and /favicon.ico are Ember's; Blue again names the blue one",
    async (t) => {
      const l = await launched(t, chromium);
      const { page } = l;
      const build = await buildOf(page);
      const blue = `/assets/${build}/web/icons/favicon.ico`;
      const ember = `/assets/${build}/web/icons/ember/favicon.ico`;
      const linkHref = (): Promise<string | null> =>
        page.evaluate(
          () => document.querySelector('link[rel~="icon"]')?.getAttribute('href') ?? null,
        );
      const iconOf = (): unknown =>
        (
          JSON.parse(readFileSync(l.d.deck.places.configPath, 'utf8')) as {
            window?: { icon?: unknown };
          }
        ).window?.icon;
      const control = page.locator('#settings .short-setting[data-key="window.icon"] select');

      assert.equal(await linkHref(), blue);
      await page.locator('#settings-button').click();
      await until(async () => (await control.inputValue()) === 'blue', 'the Icon field shows Blue');
      assert.deepEqual(
        await control
          .locator('option')
          .evaluateAll((options) =>
            options.map((option) => [(option as HTMLOptionElement).value, option.textContent]),
          ),
        [
          ['blue', 'Blue'],
          ['ember', 'Ember'],
        ],
      );
      await control.selectOption('ember');
      await until(async () => (await linkHref()) === ember, 'the icon link names Ember at once');
      await until(async () => iconOf() === 'ember', 'config.json holds window.icon ember');

      await page.addInitScript(() => {
        const seen: string[] = [];
        (globalThis as unknown as { iconHrefs: string[] }).iconHrefs = seen;
        new MutationObserver(() => {
          const href = document.querySelector('link[rel~="icon"]')?.getAttribute('href');
          if (href != null && seen.at(-1) !== href) seen.push(href);
        }).observe(document, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ['href'],
        });
      });
      await page.reload();
      await connection(page, 'open');
      await sleep(300);
      assert.deepEqual(
        await page.evaluate(() => (globalThis as unknown as { iconHrefs: string[] }).iconHrefs),
        [ember],
        'from the reload on the link names Ember only',
      );
      const html = await page.evaluate(async () => (await fetch('/')).text());
      assert.ok(html.includes(`href="${ember}"`), "the page's HTML names Ember's favicon");
      assert.ok(!html.includes(`href="${blue}"`), "the page's HTML does not name the blue one");

      const cdp = await page.context().newCDPSession(page);
      const manifest = await cdp.send('Page.getAppManifest');
      await cdp.detach();
      assert.deepEqual(manifest.errors, []);
      const icons = (JSON.parse(manifest.data ?? '') as { icons: { src: string }[] }).icons;
      assert.equal(icons.length, 7);
      for (const { src } of icons) {
        assert.ok(src.startsWith(`/assets/${build}/web/icons/ember/`), src);
      }
      const favicon = await page.evaluate(async () => [
        ...new Uint8Array(await (await fetch('/favicon.ico')).arrayBuffer()),
      ]);
      assert.deepEqual(Buffer.from(favicon), EMBER_ICO);

      await page.locator('#settings-button').click();
      await until(
        async () => (await control.inputValue()) === 'ember',
        'the Icon field shows Ember',
      );
      await control.selectOption('blue');
      await until(
        async () => (await linkHref()) === blue,
        'the icon link names the blue one again',
      );
      await until(async () => iconOf() === 'blue', 'config.json holds window.icon blue');
      assert.deepEqual(l.problems, [], 'the page reports no problem');
    },
  );
});
