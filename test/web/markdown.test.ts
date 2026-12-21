// The chat view's Markdown parser (docs/plans/chat-view.md): each construct as Claude writes it,
// the edges, the time on long text, and a fuzz that it never throws. node:test on
// web/markdown.js, which uses no DOM.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { parseMarkdown, safeHref } from '../../web/markdown.js';
import type { Block, Inline } from '../../web/markdown.js';

function inl(nodes: Inline[]): string {
  return nodes
    .map((n) => {
      switch (n.type) {
        case 'text':
          return n.text;
        case 'code':
          return `<c>${n.text}</c>`;
        case 'strong':
          return `<b>${inl(n.inlines)}</b>`;
        case 'em':
          return `<i>${inl(n.inlines)}</i>`;
        case 'del':
          return `<s>${inl(n.inlines)}</s>`;
        case 'link':
          return `<a ${n.href}>${inl(n.inlines)}</a>`;
        case 'br':
          return '<br>';
      }
    })
    .join('');
}

function show(blocks: Block[]): string {
  return blocks
    .map((b) => {
      switch (b.type) {
        case 'heading':
          return `<h${b.level}>${inl(b.inlines)}</h${b.level}>`;
        case 'paragraph':
          return `<p>${inl(b.inlines)}</p>`;
        case 'code':
          return `<pre ${b.lang}>${b.text}</pre>`;
        case 'quote':
          return `<q>${show(b.blocks)}</q>`;
        case 'list': {
          const items = b.items
            .map(
              (i) =>
                `<li${i.checked === null ? '' : i.checked ? ' [x]' : ' [ ]'}>${show(i.blocks)}</li>`,
            )
            .join('');
          return b.ordered ? `<ol ${b.start}>${items}</ol>` : `<ul>${items}</ul>`;
        }
        case 'table': {
          const row = (cells: Inline[][]) => cells.map((c) => `<td>${inl(c)}</td>`).join('');
          const rows = b.rows.map((r) => `<tr>${row(r)}</tr>`).join('');
          return `<table ${b.align.map((a) => a ?? '-').join(',')}><tr>${row(b.head)}</tr>${rows}</table>`;
        }
        case 'rule':
          return '<hr>';
      }
    })
    .join('');
}

const md = (text: string): string => show(parseMarkdown(text));

const CASES: [string, string, string][] = [
  ['empty', '', ''],
  ['blank lines only', '\n \n', ''],
  ['paragraph', 'hello world', '<p>hello world</p>'],
  ['two paragraphs', 'a\n\nb', '<p>a</p><p>b</p>'],
  ['soft break', 'a\nb', '<p>a\nb</p>'],
  ['CRLF', 'a\r\n\r\nb', '<p>a</p><p>b</p>'],
  ['heading 1', '# Title', '<h1>Title</h1>'],
  ['heading 3 with closing hashes', '### Title ###', '<h3>Title</h3>'],
  ['heading 6', '###### x', '<h6>x</h6>'],
  ['seven hashes is text', '####### x', '<p>####### x</p>'],
  ['hashtag is text', '#tag', '<p>#tag</p>'],
  ['empty heading', '##', '<h2></h2>'],
  ['setext 1', 'Title\n===', '<h1>Title</h1>'],
  ['setext 2', 'Title\n---', '<h2>Title</h2>'],
  ['rule dashes', 'a\n\n---\n\nb', '<p>a</p><hr><p>b</p>'],
  ['rule stars', '***', '<hr>'],
  ['rule spaced underscores', '_ _ _', '<hr>'],
  ['strong', '**a**', '<p><b>a</b></p>'],
  ['strong underscores', '__a__', '<p><b>a</b></p>'],
  ['em star', '*a*', '<p><i>a</i></p>'],
  ['em underscore', '_a_', '<p><i>a</i></p>'],
  ['no intraword underscore', 'snake_case_name', '<p>snake_case_name</p>'],
  ['intraword star', 'a*b*c', '<p>a<i>b</i>c</p>'],
  ['strong and em', '***a***', '<p><i><b>a</b></i></p>'],
  ['nested', '**a *b* c**', '<p><b>a <i>b</i> c</b></p>'],
  ['strike', '~~a~~', '<p><s>a</s></p>'],
  ['single tilde is text', '~a~', '<p>~a~</p>'],
  ['unclosed strong', '**a', '<p>**a</p>'],
  ['star with spaces is text', 'a * b * c', '<p>a * b * c</p>'],
  ['math stars', '2 * 3 * 4', '<p>2 * 3 * 4</p>'],
  ['code span', 'use `a b` here', '<p>use <c>a b</c> here</p>'],
  ['double backtick span', '`` a ` b ``', '<p><c>a ` b</c></p>'],
  ['code span keeps markup', '`**a**`', '<p><c>**a**</c></p>'],
  ['unclosed backtick', 'a ` b', '<p>a ` b</p>'],
  ['code span spans a newline', '`a\nb`', '<p><c>a b</c></p>'],
  ['link', '[x](https://a.b/c)', '<p><a https://a.b/c>x</a></p>'],
  ['link with title', '[x](https://a.b "t")', '<p><a https://a.b>x</a></p>'],
  ['link with emphasis', '[**x**](http://a.b)', '<p><a http://a.b><b>x</b></a></p>'],
  ['link with parens in url', '[x](https://a.b/(c))', '<p><a https://a.b/(c)>x</a></p>'],
  ['mailto link', '[m](mailto:a@b.c)', '<p><a mailto:a@b.c>m</a></p>'],
  ['javascript link is text', '[x](javascript:alert(1))', '<p>[x](javascript:alert(1))</p>'],
  ['data link is text', '[x](data:text/html,a)', '<p>[x](data:text/html,a)</p>'],
  ['relative link is text', '[x](/a/b)', '<p>[x](/a/b)</p>'],
  ['uppercase scheme', '[x](JaVaScRiPt:1)', '<p>[x](JaVaScRiPt:1)</p>'],
  ['brackets without url', '[x] and [y]', '<p>[x] and [y]</p>'],
  [
    'no nested links',
    '[a [b](http://x.y)](http://z.y)',
    '<p>[a <a http://x.y>b</a>](http://z.y)</p>',
  ],
  ['autolink', '<https://a.b/c>', '<p><a https://a.b/c>https://a.b/c</a></p>'],
  ['autolink email', '<a@b.co>', '<p><a mailto:a@b.co>a@b.co</a></p>'],
  ['autolink email with a control character', '<a\u0001@b.co>', '<p><a\u0001@b.co></p>'],
  [
    'autolink javascript is text',
    '<javascript:alert(1)>',
    '<p>&lt;javascript:alert(1)></p>'.replace('&lt;', '<'),
  ],
  ['raw html is text', '<script>alert(1)</script>', '<p><script>alert(1)</script></p>'],
  ['bare url', 'see https://a.b/c now', '<p>see <a https://a.b/c>https://a.b/c</a> now</p>'],
  [
    'bare url trailing dot',
    'go to https://a.b/c.',
    '<p>go to <a https://a.b/c>https://a.b/c</a>.</p>',
  ],
  ['bare url trailing paren', '(https://a.b/c)', '<p>(<a https://a.b/c>https://a.b/c</a>)</p>'],
  [
    'bare url keeps balanced paren',
    'https://a.b/(c)',
    '<p><a https://a.b/(c)>https://a.b/(c)</a></p>',
  ],
  ['bare url in strong', '**https://a.b**', '<p><b><a https://a.b>https://a.b</a></b></p>'],
  ['bare url comma', 'https://a.b, next', '<p><a https://a.b>https://a.b</a>, next</p>'],
  ['scheme alone is text', 'https:// x', '<p>https:// x</p>'],
  ['backslash escape', '\\*a\\* \\[b\\]', '<p>*a* [b]</p>'],
  ['backslash before letter', 'a\\b', '<p>a\\b</p>'],
  ['hard break spaces', 'a  \nb', '<p>a<br>b</p>'],
  ['hard break backslash', 'a\\\nb', '<p>a<br>b</p>'],
  ['fence', '```\na\n b\n```', '<pre >a\n b</pre>'],
  ['fence with lang', '```ts title="x"\nlet a;\n```', '<pre ts>let a;</pre>'],
  ['tilde fence', '~~~py\nx\n~~~', '<pre py>x</pre>'],
  ['fence keeps markdown', '```\n# a\n**b**\n```', '<pre ># a\n**b**</pre>'],
  ['unclosed fence runs to the end', '```js\na\n\nb', '<pre js>a\n\nb</pre>'],
  ['longer closing fence', '```\na\n`````', '<pre >a</pre>'],
  ['shorter fence does not close', '````\na\n```\nb\n````', '<pre >a\n```\nb</pre>'],
  ['other fence char does not close', '```\na\n~~~\n```', '<pre >a\n~~~</pre>'],
  ['empty fence', '```\n```', '<pre ></pre>'],
  ['fence interrupts paragraph', 'a\n```\nb\n```', '<p>a</p><pre >b</pre>'],
  ['inline triple backticks are not a fence', '```a``` b', '<p><c>a</c> b</p>'],
  ['bullet list', '- a\n- b', '<ul><li><p>a</p></li><li><p>b</p></li></ul>'],
  ['star and plus bullets', '* a\n\n+ b', '<ul><li><p>a</p></li></ul><ul><li><p>b</p></li></ul>'],
  ['ordered list', '1. a\n2. b', '<ol 1><li><p>a</p></li><li><p>b</p></li></ol>'],
  ['ordered paren from 3', '3) a\n4) b', '<ol 3><li><p>a</p></li><li><p>b</p></li></ol>'],
  ['loose list', '- a\n\n- b', '<ul><li><p>a</p></li><li><p>b</p></li></ul>'],
  [
    'nested list',
    '- a\n  - b\n    - c\n- d',
    '<ul><li><p>a</p><ul><li><p>b</p><ul><li><p>c</p></li></ul></li></ul></li><li><p>d</p></li></ul>',
  ],
  [
    'nested ordered under bullet',
    '- a\n  1. b',
    '<ul><li><p>a</p><ol 1><li><p>b</p></li></ol></li></ul>',
  ],
  [
    'two space nest under ordered',
    '1. a\n  - b',
    '<ol 1><li><p>a</p><ul><li><p>b</p></li></ul></li></ol>',
  ],
  [
    'four space nest under ordered',
    '1. a\n    - b',
    '<ol 1><li><p>a</p><ul><li><p>b</p></li></ul></li></ol>',
  ],
  [
    'list item with second paragraph',
    '- a\n\n  b\n- c',
    '<ul><li><p>a</p><p>b</p></li><li><p>c</p></li></ul>',
  ],
  [
    'list item with code',
    '- a\n  ```js\n  x\n  ```\n- b',
    '<ul><li><p>a</p><pre js>x</pre></li><li><p>b</p></li></ul>',
  ],
  ['lazy continuation', '- a\nb', '<ul><li><p>a\nb</p></li></ul>'],
  [
    'task items',
    '- [ ] a\n- [x] b\n- [X] c\n- [y] d',
    '<ul><li [ ]><p>a</p></li><li [x]><p>b</p></li><li [x]><p>c</p></li><li><p>[y] d</p></li></ul>',
  ],
  ['list ends at paragraph after blank', '- a\n\nb', '<ul><li><p>a</p></li></ul><p>b</p>'],
  ['list interrupts paragraph', 'a\n- b', '<p>a</p><ul><li><p>b</p></li></ul>'],
  ['2. does not interrupt paragraph', 'a\n2. b', '<p>a\n2. b</p>'],
  ['dash then no space is text', '-a', '<p>-a</p>'],
  ['empty item', '-\n- a', '<ul><li></li><li><p>a</p></li></ul>'],
  ['quote', '> a\n> b', '<q><p>a\nb</p></q>'],
  ['quote lazy line', '> a\nb', '<q><p>a\nb</p></q>'],
  ['quote ends at blank', '> a\n\nb', '<q><p>a</p></q><p>b</p>'],
  ['nested quote', '> a\n>> b', '<q><p>a</p><q><p>b</p></q></q>'],
  [
    'quote with list and code',
    '> - a\n> ```\n> x\n> ```',
    '<q><ul><li><p>a</p></li></ul><pre >x</pre></q>',
  ],
  ['quote with heading', '> # t', '<q><h1>t</h1></q>'],
  [
    'table',
    '| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |',
    '<table -,-><tr><td>a</td><td>b</td></tr><tr><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></table>',
  ],
  [
    'table without outer pipes',
    'a | b\n--|--\n1 | 2',
    '<table -,-><tr><td>a</td><td>b</td></tr><tr><td>1</td><td>2</td></tr></table>',
  ],
  [
    'table alignment',
    '|a|b|c|d|\n|:--|--:|:-:|---|\n|1|2|3|4|',
    '<table left,right,center,-><tr><td>a</td><td>b</td><td>c</td><td>d</td></tr><tr><td>1</td><td>2</td><td>3</td><td>4</td></tr></table>',
  ],
  [
    'table pads and cuts rows',
    '|a|b|\n|-|-|\n|1|\n|1|2|3|',
    '<table -,-><tr><td>a</td><td>b</td></tr><tr><td>1</td><td></td></tr><tr><td>1</td><td>2</td></tr></table>',
  ],
  [
    'table inlines and escaped pipe',
    '|a|b|\n|-|-|\n|**x**|`y\\|z`|',
    '<table -,-><tr><td>a</td><td>b</td></tr><tr><td><b>x</b></td><td><c>y|z</c></td></tr></table>',
  ],
  [
    'table ends at blank',
    '|a|\n|-|\n|1|\n\nafter',
    '<table -><tr><td>a</td></tr><tr><td>1</td></tr></table><p>after</p>',
  ],
  ['table with wrong delimiter count is text', '|a|b|\n|-|\n|1|2|', '<p>|a|b|\n|-|\n|1|2|</p>'],
  ['pipes without delimiter row are text', 'a | b\nc | d', '<p>a | b\nc | d</p>'],
  [
    'table after paragraph',
    'x\n|a|\n|-|\n|1|',
    '<p>x</p><table -><tr><td>a</td></tr><tr><td>1</td></tr></table>',
  ],
  ['heading then list', '## T\n- a', '<h2>T</h2><ul><li><p>a</p></li></ul>'],
  [
    'tabs indent a nested list',
    '- a\n\t- b',
    '<ul><li><p>a</p><ul><li><p>b</p></li></ul></li></ul>',
  ],
];

describe('parseMarkdown', () => {
  for (const [name, input, expected] of CASES) {
    test(name, () => {
      assert.equal(md(input), expected);
    });
  }

  test('a block tree has the documented shape', () => {
    assert.deepEqual(parseMarkdown('# a\n\n- [x] b'), [
      { type: 'heading', level: 1, inlines: [{ type: 'text', text: 'a' }] },
      {
        type: 'list',
        ordered: false,
        start: 1,
        items: [
          {
            checked: true,
            blocks: [{ type: 'paragraph', inlines: [{ type: 'text', text: 'b' }] }],
          },
        ],
      },
    ]);
  });

  test('nesting past the limit stays plain text and does not overflow the stack', () => {
    const quotes = parseMarkdown(`${'>'.repeat(5000)} deep`);
    assert.ok(quotes.length > 0);
    const lists = parseMarkdown(
      Array.from({ length: 2000 }, (_, i) => `${'  '.repeat(i)}- a`).join('\n'),
    );
    assert.ok(lists.length > 0);
  });
});

describe('safeHref', () => {
  for (const [href, ok] of [
    ['https://a.b', true],
    ['HTTP://a.b', true],
    ['mailto:a@b.c', true],
    ['javascript:alert(1)', false],
    [' https://a.b', false],
    ['https://a.b/ c', false],
    ['https://a.b/\u0000', false],
    ['//a.b', false],
    ['data:text/html,x', false],
    ['https:', false],
  ] as const) {
    test(JSON.stringify(href), () => {
      assert.equal(safeHref(href), ok);
    });
  }
});

describe('parseMarkdown on long and hostile text', () => {
  const PIECES = [
    '# heading\n',
    'Some **bold** and *em* and `code` and [a link](https://a.b/c) and https://x.y/z.\n\n',
    '- item one\n  - nested\n- [ ] task\n',
    '> quote\n',
    '| a | b |\n|---|---|\n| 1 | 2 |\n\n',
    '```js\nlet a = 1;\n```\n',
    '1. one\n2. two\n\n',
  ];

  function timed(text: string): number {
    const start = performance.now();
    parseMarkdown(text);
    return performance.now() - start;
  }

  function best(text: string, rounds = 5): number {
    let ms = Infinity;
    for (let round = 0; round < rounds; round++) ms = Math.min(ms, timed(text));
    return ms;
  }

  test('a 200 KB mixed message parses in time linear to a 20 KB one', () => {
    let text = '';
    while (text.length < 200_000) text += PIECES[text.length % PIECES.length];
    const small = text.slice(0, 20_000);
    timed(small);
    const base = Math.max(best(small), 0.5);
    const ms = best(text, 3);
    assert.ok(ms < base * 40, `took ${ms} ms against ${base} ms for a tenth`);
  });

  for (const [name, unit] of [
    ['plain text', 'word '],
    ['unclosed emphasis', '*a '],
    ['unclosed underscores', '_a __b '],
    ['unclosed brackets', '[a '],
    ['brackets and parens', '](['],
    ['backtick runs', '` `` ``` '],
    ['lines of one backtick', '`\n'],
    ['one long link', '[a](https://a.b/c) '],
    ['bare urls', 'https://a.b/c, '],
    ['table rows', '| a | b |\n'],
    ['list lines', '- a\n'],
    ['quote lines', '> a\n'],
    ['blank-separated list', '- a\n\n'],
    ['fence openers', '```\n'],
    ['angle brackets', '<a '],
    ['escapes', '\\*\\_'],
    ['bare urls cut by a control character', 'http://\u0001'],
  ] as const) {
    test(`200 KB of ${name} is linear-ish`, () => {
      const text = unit.repeat(Math.ceil(200_000 / unit.length));
      const small = unit.repeat(Math.ceil(20_000 / unit.length));
      timed(small);
      const base = Math.max(best(small), 0.5);
      const ms = best(text, 3);
      assert.ok(ms < base * 40, `took ${ms} ms against ${base} ms for a tenth`);
    });
  }

  test('a heading with one long run of spaces is linear-ish', () => {
    const line = (n: number) => `# a${' '.repeat(n)}b`;
    const small = line(5_000);
    timed(small);
    const base = Math.max(best(small), 0.5);
    const ms = best(line(200_000), 3);
    assert.ok(ms < base * 100, `took ${ms} ms against ${base} ms for a fortieth`);
  });

  test('the closing hashes of a heading go only after a space or tab', () => {
    const text = (src: string) => JSON.stringify(parseMarkdown(src));
    const plain = (t: string) => text(`# ${t}`);
    assert.equal(text('# a ###'), plain('a'));
    assert.equal(text('# a\t#  '), plain('a'));
    assert.equal(text('# ##'), text('#'));
    assert.equal(text('# a#'), plain('a#'));
    assert.equal(text('# a ## b'), plain('a ## b'));
  });

  function cellsOf(text: string): { columns: number; cells: number; rest: string[] } {
    const blocks = parseMarkdown(text);
    let cells = 0;
    let columns = 0;
    const rest: string[] = [];
    for (const block of blocks) {
      if (block.type === 'table') {
        columns = Math.max(columns, block.head.length);
        cells += block.head.length + block.rows.reduce((sum, row) => sum + row.length, 0);
      } else if (block.type === 'paragraph') {
        rest.push(JSON.stringify(block.inlines));
      }
    }
    return { columns, cells, rest };
  }

  test('a table has at most 64 columns and the text past them joins the last cell', () => {
    const head = Array.from({ length: 70 }, (_, c) => `h${c}`);
    const text = `|${head.join('|')}|\n|${head.map(() => '-').join('|')}|\n|${head.map((_, c) => c).join('|')}|`;
    const [table] = parseMarkdown(text);
    assert.equal(table?.type, 'table');
    if (table?.type !== 'table') return;
    assert.equal(table.head.length, 64);
    assert.equal(table.align.length, 64);
    assert.equal(table.rows[0]?.length, 64);
    assert.equal(JSON.stringify(table.head[63]).includes('h69'), true);
    assert.equal(JSON.stringify(table.rows[0]?.[63]).includes('69'), true);
  });

  test('a wide and tall table stays within its cells and as fast as a small one', () => {
    const wide = (n: number) => {
      const head = `|${'a|'.repeat(n)}`;
      const delim = `|${'-|'.repeat(n)}`;
      return `${head}\n${delim}\n${'|x\n'.repeat(n)}`;
    };
    const small = wide(60);
    const big = wide(2000);
    assert.ok(big.length < 15_000, `${big.length} chars`);
    timed(small);
    const base = Math.max(best(small), 0.5);
    const ms = best(big, 3);
    assert.ok(ms < base * 100, `took ${ms} ms against ${base} ms`);
    const got = cellsOf(big);
    assert.equal(got.columns, 64);
    assert.ok(got.cells <= 20_000, `${got.cells} cells`);
    assert.ok(got.rest.length > 0, 'the rows past the cap are a paragraph');
  });

  test('never throws on random strings', () => {
    const alphabet = '*_~`[]()<>!#|-+.:\\\n \t>1abcx"\'h/\u00e9\ud83d\ude00\ud83d';
    let seed = 12345;
    const random = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    for (let round = 0; round < 3000; round++) {
      const length = Math.floor(random() * 120);
      let text = '';
      for (let k = 0; k < length; k++) {
        text += alphabet.charAt(Math.floor(random() * alphabet.length));
      }
      assert.doesNotThrow(() => parseMarkdown(text), JSON.stringify(text));
    }
  });

  test('never throws on a non-string', () => {
    assert.doesNotThrow(() => parseMarkdown(undefined as unknown as string));
  });
});
