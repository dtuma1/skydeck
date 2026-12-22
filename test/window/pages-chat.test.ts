// What pages do for the chat feed (S2 8.2.9, 8.2.8; docs/plans/chat-view.md): a page's `chat-watch`
// reaches the feed with the chats it names, the feed's messages go out as the server's `chat`, a
// page that is behind gets none of the changes and its full page only when it has drained, and a
// page's end ends its watching. Against startPages' fake hub and a recording feed.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { Chats } from '../../src/window/chats.ts';
import type { ChatPage } from '../../src/window/chats.ts';
import type { ChatFeedMessage, ChatRefPayload } from '../../src/window/protocol.ts';
import { openPage, roundTrip, startPages, until } from '../helpers/pages.ts';
import type { PageClient } from '../helpers/pages.ts';
import { S1 } from '../helpers/platform.ts';

type Call =
  | { kind: 'watch'; page: ChatPage; chats: ChatRefPayload[] }
  | { kind: 'drained'; page: ChatPage }
  | { kind: 'gone'; page: ChatPage };

function recordingChats(): { chats: Chats; calls: Call[] } {
  const calls: Call[] = [];
  const chats: Chats = {
    watch: (page, chats) => calls.push({ kind: 'watch', page, chats: [...chats] }),
    drained: (page) => calls.push({ kind: 'drained', page }),
    gone: (page) => calls.push({ kind: 'gone', page }),
    tick: () => {},
    count: () => 0,
    watching: () => false,
  };
  return { chats, calls };
}

const frame = (n: number, reset: boolean, text = 'alpha one'): ChatFeedMessage => ({
  t: 'chat',
  session: S1,
  agent: null,
  epoch: 1,
  version: n,
  reset,
  messages: [{ id: `m${n}`, v: n, ts: null, role: 'user', text }],
});

/** Every `chat` message `client` got, once the pong of a ping sent now is there. */
async function chatsOf(client: PageClient): Promise<ChatFeedMessage[]> {
  const before = await roundTrip(client);
  return before
    .filter((item): item is { text: ChatFeedMessage } => 'text' in item && item.text.t === 'chat')
    .map((item) => item.text);
}

describe('pages and the chat feed (S2 8.2.9)', () => {
  test('a chat-watch reaches the feed with its chats, on the one page object, and the end of the page too', async (t) => {
    const { chats, calls } = recordingChats();
    const f = await startPages(t, { chats });
    const { client } = await openPage(t, f);
    const wanted = [
      { session: S1, agent: null },
      { session: S1, agent: 'agent01' },
    ];
    client.send({ t: 'chat-watch', chats: wanted });
    await roundTrip(client);
    client.send({ t: 'chat-watch', chats: [] });
    await roundTrip(client);
    client.ws.close();
    await client.closed;
    await until('the feed was told of the end', () => calls.some((c) => c.kind === 'gone'));
    assert.deepEqual(
      calls.map((c) => c.kind),
      ['watch', 'watch', 'gone'],
    );
    assert.deepEqual(calls[0]?.kind === 'watch' && calls[0].chats, wanted);
    assert.deepEqual(calls[1]?.kind === 'watch' && calls[1].chats, []);
    assert.equal(calls[2]?.page, calls[0]?.page);
  });

  test('what the feed sends goes to its page as chat messages, in order; another page gets none', async (t) => {
    const { chats, calls } = recordingChats();
    const f = await startPages(t, { chats });
    const one = await openPage(t, f);
    const two = await openPage(t, f);
    one.client.send({ t: 'chat-watch', chats: [{ session: S1, agent: null }] });
    await roundTrip(one.client);
    const call = calls[0];
    assert.ok(call?.kind === 'watch');
    assert.equal(call.page.chat([frame(1, true), frame(2, false)]), true);
    assert.deepEqual(await chatsOf(one.client), [frame(1, true), frame(2, false)]);
    assert.deepEqual(await chatsOf(two.client), []);
  });

  test('a chat-watch is accepted, and nothing is sent, when no feed is wired', async (t) => {
    const f = await startPages(t);
    const { client } = await openPage(t, f);
    client.send({ t: 'chat-watch', chats: [{ session: S1, agent: null }] });
    assert.deepEqual(await roundTrip(client), []);
    assert.equal(client.isClosed(), false);
  });

  test('a message that is not valid closes the page with 1008', async (t) => {
    const { chats } = recordingChats();
    const f = await startPages(t, { chats });
    const { client } = await openPage(t, f);
    client.send({ t: 'chat-watch', chats: [{ session: 'x', agent: null }] });
    assert.equal((await client.closed).code, 1008);
  });

  test('a page that is gone gets nothing, and the feed is not asked to drop its batch', async (t) => {
    const { chats, calls } = recordingChats();
    const f = await startPages(t, { chats });
    const { client } = await openPage(t, f);
    client.send({ t: 'chat-watch', chats: [{ session: S1, agent: null }] });
    await roundTrip(client);
    client.ws.close();
    await client.closed;
    await until('the end', () => calls.some((c) => c.kind === 'gone'));
    const call = calls[0];
    assert.ok(call?.kind === 'watch');
    assert.equal(call.page.chat([frame(1, true)]), true);
  });

  test('a page that does not read is refused the changes, and a full page, until it has drained; then the feed is told', async (t) => {
    const { chats, calls } = recordingChats();
    const f = await startPages(t, { chats });
    const { client } = await openPage(t, f);
    client.send({ t: 'chat-watch', chats: [{ session: S1, agent: null }] });
    await roundTrip(client);
    const call = calls[0];
    assert.ok(call?.kind === 'watch');
    const big = 'x'.repeat(64 * 1024);

    client.ws.pause();
    let accepted = 0;
    for (; accepted < 900; accepted++) {
      if (!call.page.chat([frame(accepted + 1, false, big)])) break;
    }
    assert.ok(accepted > 0 && accepted < 900, `the page became behind (after ${accepted})`);
    assert.equal(call.page.chat([frame(1000, false)]), false, 'still behind');
    assert.equal(call.page.chat([frame(1001, true)]), false, 'a full page waits too');
    client.ws.resume();

    await until('the page drained', () => calls.some((c) => c.kind === 'drained'));
    const got = await chatsOf(client);
    assert.deepEqual(
      got.map((message) => message.version),
      [...Array(accepted).keys()].map((i) => i + 1),
      'what came is what was accepted, in order',
    );
    assert.equal(call.page.chat([frame(1002, true)]), true);
    const last = await chatsOf(client);
    assert.deepEqual(
      last.map((message) => [message.version, message.reset]),
      [[1002, true]],
    );
  });

  test('a full page of several frames counts as one snap: above the drop limit it does not drop the page', async (t) => {
    const { chats, calls } = recordingChats();
    const f = await startPages(t, { chats });
    const { client } = await openPage(t, f);
    client.send({ t: 'chat-watch', chats: [{ session: S1, agent: null }] });
    await roundTrip(client);
    const call = calls[0];
    assert.ok(call?.kind === 'watch');
    const big = 'x'.repeat(1024 * 1024);
    const count = 72;

    client.ws.pause();
    const page = Array.from({ length: count }, (_, i) => frame(i + 1, i === 0, big));
    assert.equal(call.page.chat(page), true);
    assert.equal(
      call.page.chat([frame(count + 1, false)]),
      true,
      'the reset did not make it behind',
    );
    client.ws.resume();

    const got = await chatsOf(client);
    assert.equal(got.length, count + 1);
    assert.equal(client.isClosed(), false);
  });

  test('several full pages written one after the other count as one snap: together above the drop limit they do not drop the page', async (t) => {
    const { chats, calls } = recordingChats();
    const f = await startPages(t, { chats });
    const { client } = await openPage(t, f);
    client.send({ t: 'chat-watch', chats: [{ session: S1, agent: null }] });
    await roundTrip(client);
    const call = calls[0];
    assert.ok(call?.kind === 'watch');
    const big = 'x'.repeat(40 * 1024 * 1024);

    client.ws.pause();
    for (let n = 1; n <= 3; n++) assert.equal(call.page.chat([frame(n, true, big)]), true);
    assert.equal(call.page.chat([frame(4, false)]), true, 'the resets did not make it behind');
    client.ws.resume();

    const got = await chatsOf(client);
    assert.equal(got.length, 4);
    assert.equal(client.isClosed(), false);
  });
});
