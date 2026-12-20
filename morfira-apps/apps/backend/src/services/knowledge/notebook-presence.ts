/**
 * Presence on a page of the notebook (ADR 0520): “who has this page open right now, who is
 * writing”. Pull-based like the presence of the editors (`collab/presence.ts`): the element reports
 * every few seconds and gets the others back; without a report the entry expires.
 *
 * In-memory and volatile — the same accepted single-process state as there (a restart resets
 * it, and that is right: presence is a snapshot, not a log). Own
 * store instead of the one there, because here it matters **whether someone is writing** — that is the
 * information that warns of a conflict.
 */

export interface NotePresenceEntry {
  username: string;
  editing: boolean;
  lastSeen: number;
}

export type NotePresenceRegistry = Map<string, Map<string, NotePresenceEntry>>;

/** Two missed reports (every 15 s) plus headroom. */
export const NOTE_PRESENCE_TTL_MS = 40_000;

/** Reports a human on the page and returns the **others**, writers first (pure). */
export function beatNotePresence(
  reg: NotePresenceRegistry,
  noteId: string,
  username: string,
  editing: boolean,
  now: number,
  ttl: number = NOTE_PRESENCE_TTL_MS
): Array<{ username: string; editing: boolean }> {
  let members = reg.get(noteId);
  if (!members) {
    members = new Map();
    reg.set(noteId, members);
  }
  members.set(username, { username, editing, lastSeen: now });
  const others: Array<{ username: string; editing: boolean }> = [];
  for (const [name, entry] of members) {
    if (now - entry.lastSeen > ttl) members.delete(name);
    else if (name !== username) others.push({ username: name, editing: entry.editing });
  }
  return others.sort(
    (a, b) => Number(b.editing) - Number(a.editing) || a.username.localeCompare(b.username)
  );
}

export function leaveNotePresence(
  reg: NotePresenceRegistry,
  noteId: string,
  username: string
): void {
  const members = reg.get(noteId);
  if (!members) return;
  members.delete(username);
  if (members.size === 0) reg.delete(noteId);
}

// ── Module state (used by the routes) ───────────────────────────────────────────────────
const registry: NotePresenceRegistry = new Map();

/**
 * Whoever was allowed to read the page may report their presence for five minutes without every
 * report asking Core. Presence reveals names — it exists only for pages that one may read.
 */
const READ_OK_MS = 5 * 60_000;
const readOk = new Map<string, number>();

/** Whether the read permission for this page still counts as checked. */
export function hasFreshReadCheck(username: string, noteId: string, now = Date.now()): boolean {
  return (readOk.get(`${username}\n${noteId}`) ?? 0) > now;
}

export function rememberReadCheck(username: string, noteId: string, now = Date.now()): void {
  if (readOk.size > 5000) {
    for (const [key, until] of readOk) if (until <= now) readOk.delete(key);
  }
  readOk.set(`${username}\n${noteId}`, now + READ_OK_MS);
}

export function notePresenceBeat(
  noteId: string,
  username: string,
  editing: boolean
): Array<{ username: string; editing: boolean }> {
  return beatNotePresence(registry, noteId, username, editing, Date.now());
}

export function notePresenceLeave(noteId: string, username: string): void {
  leaveNotePresence(registry, noteId, username);
}
