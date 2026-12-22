// 5.3 step 1: the spool files the hook wrote become event rows (and links), then the spool is
// cleaned up. Nothing that comes from one spool file stops the ingest — reading, parsing and
// saving it are all guarded: a file that cannot be read or parsed is moved to spool/bad/, one
// whose row cannot be saved stays in the spool for the next refresh, and the reason is recorded
// for doctor (problems.ts). A failure of the database as a whole (isDatabaseFailure) is not about
// one file and ends the command at once.
import { dirname, join } from 'node:path';

import { SpoolParseError, parseSpoolFile } from '../claude/hookinput.ts';
import type { SpoolEvent } from '../claude/hookinput.ts';
import { NS_PER_DAY, NS_PER_MINUTE } from '../platform/time.ts';
import type { Files, Ns, UptimeCs } from '../platform/types.ts';
import { isDatabaseFailure } from '../store/store.ts';
import type { LinkKind, ProcessPlace } from '../store/types.ts';
import { linkCopy } from './copies.ts';
import type { Deck } from './deck.ts';
import { processOrder } from './process-order.ts';
import { describeError, recordProblems } from './problems.ts';

export interface IngestResult {
  ingested: number;
  duplicates: number;
  bad: number;
  scripted: number;
}

/** Files in spool/bad/ are kept this long for diagnosis (design 5.3). */
const BAD_FILE_AGE_NS = 7n * NS_PER_DAY;
/** A younger leftover `.<name>.tmp` may belong to a hook that is still writing it (design 5.3). */
const TEMPORARY_FILE_AGE_NS = 60n * NS_PER_MINUTE;

/** A start event with one of these details links the process's previous session to its new one. */
const LINK_KINDS: Readonly<Partial<Record<SpoolEvent['detail'], LinkKind>>> = {
  clear: 'clear',
  resume: 'switch',
  fork: 'fork',
};

/**
 * What a recorded `--settings` value is stored as: the server's own file is dropped, a copy is the
 * user's value it was made of (dropped when that is gone), any other value is the user's.
 */
export function storedSettingsValue(deck: Deck): (value: string) => string | null {
  const { files } = deck.platform;
  const { hookSettings, hookSettingsDir } = deck.places;
  return (value) => {
    if (value === hookSettings) return null;
    if (dirname(value) !== hookSettingsDir || !value.endsWith('.json')) return value;
    try {
      return files.readText(`${value.slice(0, -'.json'.length)}.flag`);
    } catch {
      return null;
    }
  };
}

/** Whether the spool holds an event the store has not taken yet. */
export function spoolPending(deck: Deck): boolean {
  return deck.platform.files
    .list(deck.places.spoolDir)
    .some((name) => !name.startsWith('.') && name.endsWith('.ev'));
}

/**
 * 5.3 step 1. Reads <spoolDir>/*.ev in name order (dot files and bad/ ignored), and records them
 * in that order but for the files of one process, which are recorded in the process's order
 * (design 5.3 "Order", #207: names are in stamp order, and a wall clock that stepped back between
 * two hooks of one process puts the later first). Afterwards removes
 * the files in <badDir> older than seven days and the leftover `.<name>.tmp` files in <spoolDir>
 * older than one hour (age = modification time against the platform clock; a younger temporary
 * file may belong to a running hook). The removals are not counted in the result.
 *
 * Never throws for one file: a spool file that is not a regular file, cannot be read, or does not
 * parse (for any reason) is moved to spool/bad/; one whose row cannot be saved (any error the row
 * causes, the store's included), or that cannot be moved or removed, stays where it is. A failure
 * of the database as a whole is thrown at once, and the file stays. A scripted event that is
 * dropped (5.3: every one but the start of a process on a session skydeck knows) is counted once
 * its file is removed; a kept one counts as ingested. Each such problem is recorded in kv
 * `ingest_problems` (replaced on every run).
 */
export function ingestSpool(deck: Deck): IngestResult {
  const { files } = deck.platform;
  const { spoolDir } = deck.places;
  const result: IngestResult = { ingested: 0, duplicates: 0, bad: 0, scripted: 0 };
  const problems: string[] = [];
  const names = listOrNote(files, spoolDir, problems);
  const movedToBad = new Set<string>();
  const known: KnownSessions = { fromTranscripts: null };

  const parsed: { name: string; path: string; event: SpoolEvent }[] = [];
  for (const name of names) {
    if (name.startsWith('.') || !name.endsWith('.ev')) {
      continue;
    }
    const path = join(spoolDir, name);
    try {
      const read = readSpoolFile(files, path);
      if (read === null) {
        continue; // gone: another skydeck took it
      }
      parsed.push({
        name,
        path,
        event: parseSpoolFile(name, read, (p) => files.stat(p) !== null, storedSettingsValue(deck)),
      });
    } catch (error) {
      result.bad++;
      if (moveToBad(deck, name, describeError(error), problems)) {
        movedToBad.add(name);
      }
    }
  }

  for (const { name, path, event } of inProcessOrder(deck, parsed)) {
    try {
      if (event.scripted && !holdsKnownSession(deck, event, known)) {
        // Counted once the file is gone, so that a file that cannot be removed is not counted again.
        if (removeOrNote(files, path, `spool file ${name}`, problems)) {
          deck.store.addToKv('dropped_scripted', 1);
          result.scripted++;
        }
        continue;
      }
      if (insert(deck, event) === null) {
        result.duplicates++;
      } else {
        result.ingested++;
      }
    } catch (error) {
      if (isDatabaseFailure(error)) {
        throw error; // not about this file: every other one would wait and fail the same way
      }
      problems.push(`spool file ${name} could not be recorded (${describeError(error)})`);
      continue;
    }
    // Only now, with the row committed: a file is never lost before its event is stored.
    removeOrNote(files, path, `spool file ${name}`, problems);
  }

  removeExpired(deck, names, movedToBad, problems);
  recordProblems(deck.store, 'ingest_problems', problems);
  return result;
}

/** The text of a spool file; null when it is gone. Throws when it is not a regular file. */
function readSpoolFile(files: Files, path: string): string | null {
  const info = files.lstat(path);
  if (info === null) {
    return null;
  }
  if (info.kind !== 'file') {
    throw new SpoolParseError('not a regular file');
  }
  return files.readText(path);
}

/** The sessions a transcript makes known, read once per ingest and only when a scripted run needs them. */
interface KnownSessions {
  fromTranscripts: ReadonlySet<string> | null;
}

/**
 * 5.3 "Scripted runs": whether a scripted event is kept — a start of a process (a pid and a process
 * start time: without them it could never be found alive) on a session skydeck already knows, from
 * an event or from a transcript that the list would show (entry point `cli`, or none); and the end
 * of the session such a kept start holds (an SDK host or an editor extension can clear or switch
 * inside one process). A scripted run that starts its own session, and any other end, is dropped.
 */
function holdsKnownSession(deck: Deck, event: SpoolEvent, known: KnownSessions): boolean {
  if (event.pid === 0 || event.procStart === null) {
    return false;
  }
  const { store } = deck;
  if (event.kind === 'end') {
    const held = store.latestEventOfProcess(
      event.bootId,
      event.pid,
      event.procStart,
      placeOf(event),
    );
    return held?.kind === 'scripted' && held.sessionId === event.sessionId;
  }
  if (store.latestEventIdOfSession(event.sessionId) !== null) {
    return true;
  }
  known.fromTranscripts ??= new Set(
    store
      .transcripts()
      .filter((row) => row.entrypoint === null || row.entrypoint === 'cli')
      .map((row) => row.sessionId),
  );
  return known.fromTranscripts.has(event.sessionId);
}

/**
 * Inserts the event and, for a start that clears, resumes or forks, the link from the session the
 * same process held before (5.3 "Links"), in one transaction. F33: a start whose recorded command
 * makes a copy (`copyOf`) also writes, in the same transaction, the copy link to the process's
 * first session when it has none yet (`linkCopy`). Returns the new id, or null when the
 * spool file was ingested before. A scripted start (of a known session) is stored as an event of
 * kind `scripted`, which says only that its process holds the session, and its end as one of kind
 * `scripted-end`, which says only that the process no longer does: no detail, launch command or
 * name, and no link.
 */
function insert(deck: Deck, event: SpoolEvent): number | null {
  const { store } = deck;
  if (event.scripted) {
    return store.insertEvent({
      spoolName: event.spoolName,
      timeNs: event.timeNs,
      kind: event.kind === 'start' ? 'scripted' : 'scripted-end',
      detail: '',
      rawDetail: event.rawDetail,
      sessionId: event.sessionId,
      bootId: event.bootId,
      pid: event.pid,
      procStart: event.procStart,
      cwd: event.cwd,
      argv: null,
      name: null,
      payload: event.payload,
      uptimeCs: event.uptimeCs,
    });
  }
  const linkKind = event.kind === 'start' ? LINK_KINDS[event.detail] : undefined;
  return store.transaction(() => {
    // Before inserting, so that the new event is not its own predecessor. pid 0: no process (D7).
    const previous =
      linkKind !== undefined && event.pid !== 0
        ? store.latestEventOfProcess(event.bootId, event.pid, event.procStart, placeOf(event))
        : null;
    const argv = (event.kind === 'start' ? storedLaunch(deck, event) : null) ?? event.argv;
    const id = store.insertEvent({
      spoolName: event.spoolName,
      timeNs: event.timeNs,
      kind: event.kind,
      detail: event.detail,
      rawDetail: event.rawDetail,
      sessionId: event.sessionId,
      bootId: event.bootId,
      pid: event.pid,
      procStart: event.procStart,
      cwd: event.cwd,
      argv,
      name: event.name,
      payload: event.payload,
      uptimeCs: event.uptimeCs,
    });
    if (
      id !== null &&
      linkKind !== undefined &&
      previous !== null &&
      previous.sessionId !== event.sessionId
    ) {
      store.insertLink({
        eventId: id,
        fromSession: previous.sessionId,
        toSession: event.sessionId,
        kind: linkKind,
        timeNs: event.timeNs,
      });
    }
    if (id !== null && event.copyOf !== undefined) {
      linkCopy(store, event, event.copyOf);
    }
    return id;
  });
}

/**
 * The launch command the FIRST `start` of the same process that stored one stored, null when none
 * did (the first start ran where the process was launched). A process's
 * command line never changes, but a later start (after `/clear`, an in-session `/resume`, or once
 * the session changed directory) resolves its relative path flags against the hook input's cwd of
 * that moment, which need not be where the process was launched. A process is known only with a pid
 * and a process start time: without them two processes could not be told apart.
 */
function storedLaunch(deck: Deck, event: SpoolEvent): string[] | null {
  if (event.pid === 0 || event.procStart === null) {
    return null;
  }
  return (
    deck.store.firstEventOfProcess(event.bootId, event.pid, event.procStart, {
      before: placeOf(event),
      startWithLaunch: true,
    })?.argv ?? null
  );
}

/** Where `event` lies in its process's order: its time and, when it has one, its uptime (#207). */
function placeOf(event: { timeNs: Ns; uptimeCs?: UptimeCs }): ProcessPlace {
  return event.uptimeCs === undefined
    ? { timeNs: event.timeNs }
    : { timeNs: event.timeNs, uptimeCs: event.uptimeCs };
}

/**
 * The files of one pass in the order they are recorded: name order (stamp order), except that the
 * files of one process take the places its files hold in that order in the process's order
 * (`processOrder`): by (uptime, time, name) when every one of them and every event stored for the
 * process has an uptime, else by (time, name), which is name order. Files of no process (pid 0)
 * keep their places.
 */
function inProcessOrder<T extends { name: string; event: SpoolEvent }>(
  deck: Deck,
  files: readonly T[],
): T[] {
  const places = new Map<string, number[]>(); // process → its files' places, in name order
  files.forEach((file, place) => {
    const { event } = file;
    if (event.pid === 0) return;
    const key = JSON.stringify([event.bootId, event.pid, event.procStart]);
    const list = places.get(key);
    if (list === undefined) places.set(key, [place]);
    else list.push(place);
  });
  const ordered = [...files];
  for (const list of places.values()) {
    if (list.length < 2) continue;
    const { event } = files[list[0]!]!;
    const stored = deck.store.processOrderedByUptime(event.bootId, event.pid, event.procStart);
    const own = list.map((place) => ({
      place,
      id: place,
      ...placeOf(files[place]!.event),
    }));
    const sorted = stored ? processOrder(own) : own; // without: (time, name), the name order
    list.forEach((place, i) => {
      ordered[place] = files[sorted[i]!.place]!;
    });
  }
  return ordered;
}

/** Moves <spoolDir>/<name> to <badDir>/<name> (creating badDir), noting what happened. */
function moveToBad(deck: Deck, name: string, reason: string, problems: string[]): boolean {
  const { files } = deck.platform;
  const { spoolDir, badDir } = deck.places;
  const path = join(spoolDir, name);
  try {
    files.mkdirp(badDir, 0o700);
    files.rename(path, join(badDir, name));
    problems.push(`spool file ${name} moved to spool/bad/: ${reason}`);
    return true;
  } catch (error) {
    problems.push(
      `cannot move spool file ${name} to spool/bad/ (${describeError(error)}): ${reason}`,
    );
    return false;
  }
}

/**
 * Design 5.3 retention. A bad file's age is the time since the hook wrote it (a move keeps the
 * modification time), but one moved in this run stays until the next, so that what the problem
 * line says is there is there. Directories are never removed.
 */
function removeExpired(
  deck: Deck,
  spoolNames: readonly string[],
  movedToBad: ReadonlySet<string>,
  problems: string[],
): void {
  const { files } = deck.platform;
  const { spoolDir, badDir } = deck.places;
  const now = deck.platform.clock.nowNs();
  for (const name of spoolNames) {
    if (name.startsWith('.') && name.endsWith('.tmp')) {
      removeIfOlder(files, join(spoolDir, name), now - TEMPORARY_FILE_AGE_NS, problems);
    }
  }
  for (const name of listOrNote(files, badDir, problems)) {
    if (!movedToBad.has(name)) {
      removeIfOlder(files, join(badDir, name), now - BAD_FILE_AGE_NS, problems);
    }
  }
}

function removeIfOlder(files: Files, path: string, beforeNs: Ns, problems: string[]): void {
  try {
    const info = files.lstat(path);
    if (info === null || info.kind === 'dir' || info.mtimeNs >= beforeNs) {
      return;
    }
    files.remove(path);
  } catch (error) {
    problems.push(`cannot remove ${path} (${describeError(error)})`);
  }
}

/** Removes the file; false (and noted) when that fails. */
function removeOrNote(files: Files, path: string, what: string, problems: string[]): boolean {
  try {
    files.remove(path);
    return true;
  } catch (error) {
    problems.push(`cannot remove ${what} (${describeError(error)})`);
    return false;
  }
}

/** The names in `dir` ([] when it does not exist); a directory that cannot be listed is noted. */
function listOrNote(files: Files, dir: string, problems: string[]): string[] {
  try {
    return files.list(dir);
  } catch (error) {
    problems.push(`cannot list ${dir} (${describeError(error)})`);
    return [];
  }
}
