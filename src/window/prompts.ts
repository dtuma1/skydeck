/**
 * The held permission requests of the window's sessions (fork plan unit 4, S2 8.2.10). Claude Code
 * asks the server through the `command` PermissionRequest hook of a window launch; the request is held
 * open until the user answers it in the window, or released with `{}`, which leaves the dialog to
 * Claude Code's own terminal. Nothing of a request is stored or logged: its text lives here only,
 * for as long as the request is held.
 */
import { HOOK_TIMEOUT_S } from '../claude/hook-settings.ts';
import {
  allowAlwaysReply,
  allowReply,
  answersReply,
  denyReply,
  NO_DECISION,
} from '../claude/permission-request.ts';
import type { HookReply, PermissionRequest } from '../claude/permission-request.ts';
import type { Clock } from '../platform/types.ts';
import type { AnswerDecision, PromptPayload } from './protocol.ts';

/** A request no client closed is released this long after it came. */
export const EXPIRE_MS = (HOOK_TIMEOUT_S + 30) * 1000;
/** A main-agent request whose session was seen waiting is released once it has not been for this long. */
export const GRACE_MS = 3000;
/** A main-agent request whose session was never seen waiting is released after this long. */
export const UNSEEN_MS = 10_000;

/** Why a held request is no longer held. */
export type ReleaseReason =
  | 'answered'
  | 'newer'
  | 'terminal'
  | 'not-waiting'
  | 'unwatched'
  | 'to-terminal'
  | 'expired'
  | 'stopping'
  | 'cancelled';

export const ANSWER_REFUSALS = {
  stale: 'Claude no longer asks this; look at the terminal',
  noRule: 'this request offers no rule to allow always',
  cut: 'this request is too long to show in full; answer it in the terminal',
  hidden: 'this request holds characters that can hide what it runs; answer it in the terminal',
  notQuestion: 'this prompt is not a question',
  notPermission: 'this prompt is a question: answer it',
  shape: 'the answer does not fit the questions; look at them again',
} as const;

/**
 * Whether a page can answer the request: a main agent's while any page is open, since its dialog
 * shows in the terminal too; a subagent's only while a page has its session selected, since its
 * dialog shows nowhere else until the request is released.
 */
export const answerableIn = (
  look: Pick<SessionLook, 'running' | 'open' | 'selected'>,
  agent: string | null,
): boolean => look.running && (agent === null ? look.open : look.selected);

export type AnswerOutcome = { ok: true } | { ok: false; error: string };

export interface PromptsDeps {
  clock: Pick<Clock, 'after' | 'monotonicNs'>;
  /** The prompt a session shows changed: `current(session)` is what it shows now. Must not throw. */
  changed(session: string): void;
  /** A line of the server's log: fixed text, a reason and an id, never what Claude asks. */
  log(line: string): void;
}

export interface SessionLook {
  /** The session's live status now; null when it has no trusted live file. */
  status: string | null;
  /** A terminal of the window runs the session. */
  running: boolean;
  /** A page of the window is open. */
  open: boolean;
  /** An open page has the session selected. */
  selected: boolean;
}

export interface Prompts {
  /** Holds a request until `reply` is called once; null when it was answered at once. */
  receive(request: PermissionRequest, reply: (body: HookReply) => void): string | null;
  /** Claude closed the request's connection. */
  cancel(id: string): void;
  answer(session: string, id: string, decision: AnswerDecision): AnswerOutcome;
  /** Releases what was answered in the terminal, or has no terminal or page any more. */
  look(of: (session: string) => SessionLook): void;
  /** The oldest prompt the session holds, or null. */
  current(session: string): PromptPayload | null;
  /** The sessions that hold a prompt. */
  sessions(): string[];
  /** Releases every held request (the server stops). */
  stop(): void;
}

interface Held {
  id: string;
  request: PermissionRequest;
  payload: PromptPayload;
  reply(body: HookReply): void;
  openedNs: bigint;
  waitingNs: bigint | null;
  cancelExpiry(): void;
}

/** The held requests of a server; `newId` makes each request's id (16 lower-case hex digits). */
export function createPrompts(deps: PromptsDeps, newId: () => string): Prompts {
  const held = new Map<string, Held>();

  const oldest = (session: string): Held | null => {
    for (const one of held.values()) if (one.request.session === session) return one;
    return null;
  };

  function take(id: string, reason: ReleaseReason): Held | null {
    const one = held.get(id);
    if (one === undefined) return null;
    const before = oldest(one.request.session);
    held.delete(id);
    one.cancelExpiry();
    deps.log(`prompt ${id}: closed (${reason})`);
    if (before === one) deps.changed(one.request.session);
    return one;
  }

  function release(id: string, reason: ReleaseReason): void {
    take(id, reason)?.reply(NO_DECISION);
  }

  return {
    receive(request, reply) {
      for (const one of [...held.values()]) {
        if (one.request.session === request.session && one.request.agent === request.agent) {
          release(one.id, 'newer');
        }
      }
      if (request.view === null) {
        reply(NO_DECISION);
        return null;
      }
      const id = newId();
      const { agent, agentType } = request;
      const payload: PromptPayload = { id, agent, agentType, ...request.view };
      const nowNs = deps.clock.monotonicNs();
      const one: Held = {
        id,
        request,
        payload,
        reply,
        openedNs: nowNs,
        waitingNs: null,
        cancelExpiry: () => {},
      };
      held.set(id, one);
      one.cancelExpiry = deps.clock.after(EXPIRE_MS, () => {
        release(id, 'expired');
      });
      deps.log(`prompt ${id}: held`);
      if (oldest(request.session) === one) deps.changed(request.session);
      return id;
    },
    cancel(id) {
      take(id, 'cancelled');
    },
    answer(session, id, decision) {
      const one = held.get(id);
      if (one === undefined || one.request.session !== session) {
        return { ok: false, error: ANSWER_REFUSALS.stale };
      }
      let reply: HookReply;
      const { payload, request } = one;
      if (decision.kind === 'answers') {
        if (payload.kind !== 'question') return { ok: false, error: ANSWER_REFUSALS.notQuestion };
        const made = answersReply(request, decision.answers);
        if (made === null) return { ok: false, error: ANSWER_REFUSALS.shape };
        reply = made;
      } else if (decision.kind === 'deny') {
        reply = denyReply();
      } else if (decision.kind === 'terminal') {
        release(id, 'to-terminal');
        return { ok: true };
      } else if (payload.kind !== 'permission') {
        return { ok: false, error: ANSWER_REFUSALS.notPermission };
      } else if (!payload.allow) {
        return {
          ok: false,
          error: payload.more > 0 ? ANSWER_REFUSALS.cut : ANSWER_REFUSALS.hidden,
        };
      } else if (decision.kind === 'allow-always') {
        if (payload.always.length === 0) return { ok: false, error: ANSWER_REFUSALS.noRule };
        reply = allowAlwaysReply(request);
      } else {
        reply = allowReply();
      }
      take(id, 'answered')?.reply(reply);
      return { ok: true };
    },
    look(of) {
      const nowNs = deps.clock.monotonicNs();
      const cache = new Map<string, SessionLook>();
      for (const one of [...held.values()]) {
        const session = one.request.session;
        const seen = cache.get(session) ?? of(session);
        cache.set(session, seen);
        if (!seen.running) {
          release(one.id, 'terminal');
          continue;
        }
        if (!answerableIn(seen, one.request.agent)) {
          release(one.id, 'unwatched');
          continue;
        }
        if (one.request.agent !== null) continue;
        if (seen.status === 'waiting') {
          one.waitingNs = nowNs;
          continue;
        }
        const since = one.waitingNs ?? one.openedNs;
        const wait = one.waitingNs === null ? UNSEEN_MS : GRACE_MS;
        if (nowNs - since > BigInt(wait) * 1_000_000n) release(one.id, 'not-waiting');
      }
    },
    current(session) {
      return oldest(session)?.payload ?? null;
    },
    sessions() {
      return [...new Set([...held.values()].map((one) => one.request.session))];
    },
    stop() {
      for (const id of [...held.keys()]) release(id, 'stopping');
    },
  };
}
