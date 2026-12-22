/**
 * The chats the pages watch (docs/plans/chat-view.md, unit 1; S2 8.2.9): one entry for each
 * transcript, `(session, agent | null)`, in memory only, with the state `src/claude/chat.ts` folds
 * it into. An entry exists while some page watches it; the last page that stops takes it away.
 *
 * A page that starts to watch a chat gets a full page at once (`reset`), and after that, on each
 * tick (S2 10.1), the messages whose version is above the last it was sent. A page that is behind
 * (S2 8.2.8) refuses a page of messages (`ChatPage.chat` says false): the chat is then marked lost
 * for it, nothing more is computed for it, and the full page goes out when it has drained
 * (`drained`), so that no delta is ever lost. A file that shrank or was replaced has a new epoch
 * and is sent in full as well.
 *
 * The transcript of a session is found in the store's `transcripts` table; a subagent's is
 * `<folder of the transcript>/<session>/subagents/agent-<id>.jsonl`. No text of a chat is logged:
 * a failure is told by its kind.
 */
import { dirname, join } from 'node:path';

import { newChat, readChat, versionsAfter } from '../claude/chat.ts';
import type { ChatState } from '../claude/chat.ts';
import { isAgentId } from '../claude/chat-types.ts';
import type { ChatMessage } from '../claude/chat-types.ts';
import type { Files } from '../platform/types.ts';
import { compareTranscripts } from '../sessions/derive.ts';
import type { Store } from '../store/store.ts';
import type { TranscriptRow } from '../store/types.ts';
import { failureKind } from './auth.ts';
import { BEHIND_BYTES } from './protocol.ts';
import type { ChatFeedMessage, ChatRefPayload } from './protocol.ts';

/** A page of messages is cut into messages of about this many bytes of JSON. */
const FRAME_BYTES = 256 * 1024;

/** What the feed needs of a page: it takes the messages of one batch, or refuses them. */
export interface ChatPage {
  /** False when the page is behind and dropped them; the feed then sends a full page at the drain. */
  chat(frames: ChatFeedMessage[]): boolean;
}

export interface ChatsDeps {
  files: Files;
  store: Pick<Store, 'transcripts'>;
  log: (line: string) => void;
  /** No page watches the session's main chat any more. Must not throw. */
  unwatched?: (session: string) => void;
}

export interface Chats {
  /** Makes `refs` the chats `page` watches; each one new to it is sent in full at once. */
  watch(page: ChatPage, refs: readonly ChatRefPayload[]): void;
  /** `page` caught up: the chats that were lost for it are sent in full. */
  drained(page: ChatPage): void;
  /** `page` is gone: it watches nothing. */
  gone(page: ChatPage): void;
  /** Reads what the watched transcripts gained and sends the pages their changes. */
  tick(): void;
  /** How many chats are held. */
  count(): number;
  /** Whether a page watches the session's main chat. */
  watching(session: string): boolean;
}

/** What one page was sent of one chat. */
interface Sent {
  epoch: number;
  version: number;
  /** A page was refused: the next one is in full. */
  lost: boolean;
}

interface Watched {
  ref: ChatRefPayload;
  path: string | null;
  state: ChatState;
  failing: string | null;
  pages: Map<ChatPage, Sent>;
}

const keyOf = (ref: ChatRefPayload): string => `${ref.session}/${ref.agent ?? ''}`;

const sizeOf = (message: ChatMessage): number => Buffer.byteLength(JSON.stringify(message));
const bytesOf = (messages: readonly ChatMessage[]): number =>
  messages.reduce((sum, message) => sum + sizeOf(message), 0);

/** The messages in frames of about FRAME_BYTES; the first is the reset when `reset`. */
function framesOf(
  ref: ChatRefPayload,
  state: ChatState,
  messages: ChatMessage[],
  reset: boolean,
): ChatFeedMessage[] {
  const groups: ChatMessage[][] = [];
  let group: ChatMessage[] = [];
  let bytes = 0;
  for (const message of messages) {
    const size = sizeOf(message);
    if (group.length > 0 && bytes + size > FRAME_BYTES) {
      groups.push(group);
      group = [];
      bytes = 0;
    }
    group.push(message);
    bytes += size;
  }
  if (group.length > 0 || groups.length === 0) groups.push(group);
  return groups.map((chunk, i) => ({
    t: 'chat',
    session: ref.session,
    agent: ref.agent,
    epoch: state.epoch,
    version: state.version,
    reset: reset && i === 0,
    messages: chunk,
  }));
}

export function createChats(deps: ChatsDeps): Chats {
  const { files, store, log } = deps;
  const watched = new Map<string, Watched>();
  const byPage = new Map<ChatPage, Set<string>>();
  let tableFailing: string | null = null;
  let tickRows: readonly TranscriptRow[] | null = null;
  let ticking = false;

  const listed = (): readonly TranscriptRow[] => {
    if (ticking && tickRows !== null) return tickRows;
    let rows: readonly TranscriptRow[];
    try {
      rows = store.transcripts();
      tableFailing = null;
    } catch (error) {
      const kind = failureKind(error);
      if (tableFailing !== kind) log(`chats: the transcripts could not be listed (${kind})`);
      tableFailing = kind;
      rows = [];
    }
    if (ticking) tickRows = rows;
    return rows;
  };

  const mainPath = (session: string): string | null => {
    const rows = listed();
    let best: TranscriptRow | null = null;
    for (const row of rows) {
      if (row.sessionId !== session || row.missingSinceNs !== null) continue;
      if (best === null || compareTranscripts(row, best) < 0) best = row;
    }
    return best?.path ?? null;
  };

  const pathOf = (w: Watched): string | null => {
    const main = mainPath(w.ref.session);
    if (main === null) return null;
    return w.ref.agent === null
      ? main
      : join(dirname(main), w.ref.session, 'subagents', `agent-${w.ref.agent}.jsonl`);
  };

  const read = (w: Watched): void => {
    try {
      const path = pathOf(w);
      if (path === null) return;
      if (path !== w.path) {
        if (w.path !== null) w.state = newChat(w.state.epoch + 1);
        w.path = path;
      }
      w.state = readChat(files, path, w.state, w.ref.agent !== null) ?? w.state;
      w.failing = null;
    } catch (error) {
      const kind = failureKind(error);
      if (w.failing !== kind) log(`chats: a transcript could not be read (${kind})`);
      w.failing = kind;
    }
  };

  const push = (w: Watched, page: ChatPage, sent: Sent): void => {
    const { state } = w;
    let reset =
      sent.lost || sent.epoch !== state.epoch || (sent.version === 0 && state.version > 0);
    if (!reset && sent.version === state.version) return;
    let messages = reset ? [...state.order] : versionsAfter(state, sent.version);
    if (!reset && messages.length === 0) {
      sent.version = state.version;
      return;
    }
    if (!reset && bytesOf(messages) > BEHIND_BYTES) {
      reset = true;
      messages = [...state.order];
    }
    if (page.chat(framesOf(w.ref, state, messages, reset))) {
      sent.epoch = state.epoch;
      sent.version = state.version;
      sent.lost = false;
    } else {
      sent.lost = true;
    }
  };

  const release = (page: ChatPage, key: string): void => {
    const w = watched.get(key);
    if (w === undefined) return;
    w.pages.delete(page);
    if (w.pages.size > 0) return;
    watched.delete(key);
    if (w.ref.agent === null) deps.unwatched?.(w.ref.session);
  };

  return {
    watch(page, refs) {
      const wanted = new Map<string, ChatRefPayload>();
      for (const ref of refs) {
        if (ref.agent !== null && !isAgentId(ref.agent)) continue;
        wanted.set(keyOf(ref), ref);
      }
      const had = byPage.get(page) ?? new Set<string>();
      for (const key of had) {
        if (!wanted.has(key)) release(page, key);
      }
      const now = new Set<string>();
      byPage.set(page, now);
      for (const [key, ref] of wanted) {
        now.add(key);
        if (had.has(key)) continue;
        let w = watched.get(key);
        if (w === undefined) {
          w = { ref, path: null, state: newChat(1), failing: null, pages: new Map() };
          watched.set(key, w);
          read(w);
        }
        const sent: Sent = { epoch: 0, version: 0, lost: true };
        w.pages.set(page, sent);
        push(w, page, sent);
      }
      if (now.size === 0) byPage.delete(page);
    },
    drained(page) {
      for (const key of byPage.get(page) ?? []) {
        const w = watched.get(key);
        const sent = w?.pages.get(page);
        if (w !== undefined && sent?.lost === true) push(w, page, sent);
      }
    },
    gone(page) {
      for (const key of byPage.get(page) ?? []) release(page, key);
      byPage.delete(page);
    },
    tick() {
      ticking = true;
      tickRows = null;
      try {
        for (const w of watched.values()) {
          read(w);
          for (const [page, sent] of w.pages) {
            if (!sent.lost) push(w, page, sent);
          }
        }
      } finally {
        ticking = false;
        tickRows = null;
      }
    },
    count: () => watched.size,
    watching: (session) => watched.has(keyOf({ session, agent: null })),
  };
}
