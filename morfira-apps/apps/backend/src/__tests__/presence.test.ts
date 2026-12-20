import { describe, it, expect } from 'vitest';
import {
  recordPresence,
  removePresence,
  listPresent,
  presenceKey,
  type PresenceRegistry,
} from '../services/collab/presence.js';

describe('presence registry (Collaboration Option 1)', () => {
  it('records viewers and lists them oldest-first; a re-heartbeat keeps `since`', () => {
    const reg: PresenceRegistry = new Map();
    const k = presenceKey('page', 5);
    recordPresence(reg, k, 'alice', 1000);
    recordPresence(reg, k, 'bob', 2000);
    recordPresence(reg, k, 'alice', 3000); // alice refreshes → since stays 1000

    const present = listPresent(reg, k, 3000);
    expect(present.map((p) => p.username)).toEqual(['alice', 'bob']);
    expect(present[0]!.since).toBe(1000);
    expect(present[0]!.lastSeen).toBe(3000);
  });

  it('drops entries whose last heartbeat is older than the TTL', () => {
    const reg: PresenceRegistry = new Map();
    const k = presenceKey('action', 9);
    recordPresence(reg, k, 'alice', 0);
    recordPresence(reg, k, 'bob', 50_000);

    const present = listPresent(reg, k, 50_000, 30_000); // alice stale (50s > 30s TTL)
    expect(present.map((p) => p.username)).toEqual(['bob']);
  });

  it('removes a viewer and cleans up the empty key', () => {
    const reg: PresenceRegistry = new Map();
    const k = presenceKey('page', 1);
    recordPresence(reg, k, 'alice', 0);
    removePresence(reg, k, 'alice');

    expect(listPresent(reg, k, 0)).toEqual([]);
    expect(reg.has(k)).toBe(false);
  });
});
