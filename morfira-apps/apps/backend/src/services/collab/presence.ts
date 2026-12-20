/**
 * Live presence (collaboration option 1, A3-compliant): "who currently has this object (page/action)
 * open in the editor". Deliberately **pull-based** — the editor periodically sends a heartbeat and gets
 * the current viewer list back; an entry expires after `PRESENCE_TTL_MS` without a heartbeat
 * (tab closed / connection gone). In-memory + ephemeral — the *same* accepted single-process state
 * as the SSE connection registry (non-authoritative, a process restart resets it): no new
 * shared runtime state that would violate the HA guardrail. Pure helpers (registry as an argument)
 * are tested; the endpoints use the module singleton.
 */

export interface PresenceEntry {
  username: string;
  /** Erster Heartbeat in diesem „Aufenthalt" — stabile Sortierung. */
  since: number;
  lastSeen: number;
}

export type PresenceRegistry = Map<string, Map<string, PresenceEntry>>;

export const PRESENCE_TTL_MS = 30_000;

export function presenceKey(type: string, id: number | string): string {
  return `${type}:${id}`;
}

export function recordPresence(
  reg: PresenceRegistry,
  key: string,
  username: string,
  now: number
): void {
  let members = reg.get(key);
  if (!members) {
    members = new Map();
    reg.set(key, members);
  }
  const existing = members.get(username);
  members.set(username, { username, since: existing?.since ?? now, lastSeen: now });
}

export function removePresence(reg: PresenceRegistry, key: string, username: string): void {
  const members = reg.get(key);
  if (!members) return;
  members.delete(username);
  if (members.size === 0) reg.delete(key);
}

/** Current (non-expired) viewers, oldest first; removes expired entries along the way. */
export function listPresent(
  reg: PresenceRegistry,
  key: string,
  now: number,
  ttl: number = PRESENCE_TTL_MS
): PresenceEntry[] {
  const members = reg.get(key);
  if (!members) return [];
  const live: PresenceEntry[] = [];
  for (const [username, entry] of members) {
    if (now - entry.lastSeen <= ttl) live.push(entry);
    else members.delete(username);
  }
  if (members.size === 0) reg.delete(key);
  return live.sort((a, b) => a.since - b.since);
}

// ── Module singleton (used by the endpoints) ──────────────────────────────────
const registry: PresenceRegistry = new Map();

/** Heartbeat: reports/renews the user on the object and returns the current viewer list. */
export function heartbeat(type: string, id: number, username: string): PresenceEntry[] {
  const key = presenceKey(type, id);
  const now = Date.now();
  recordPresence(registry, key, username, now);
  return listPresent(registry, key, now);
}

/** Leaving (editor unmount / tab closes). */
export function leave(type: string, id: number, username: string): void {
  removePresence(registry, presenceKey(type, id), username);
}
