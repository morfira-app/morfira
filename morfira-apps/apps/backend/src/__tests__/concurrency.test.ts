import { describe, it, expect } from 'vitest';
import { assertNotStale } from '../services/collab/concurrency.js';

describe('assertNotStale (Collaboration Option 1 — optimistic concurrency)', () => {
  const loaded = '2026-06-28T10:00:00.000Z';

  it('passes when the base matches the stored value (no concurrent save)', () => {
    expect(() => assertNotStale(new Date(loaded), loaded)).not.toThrow();
  });

  it('skips the check without a base (older client, backward compatible)', () => {
    expect(() => assertNotStale(new Date(loaded), undefined)).not.toThrow();
    expect(() => assertNotStale(new Date(loaded), '')).not.toThrow();
  });

  it('throws 409 when the stored value moved on (someone else saved)', () => {
    const newer = new Date('2026-06-28T10:05:00.000Z');
    expect(() => assertNotStale(newer, loaded)).toThrow();
    try {
      assertNotStale(newer, loaded);
      throw new Error('expected a conflict');
    } catch (err) {
      expect((err as { statusCode?: number }).statusCode).toBe(409);
      expect((err as { code?: string }).code).toBe('CONFLICT');
    }
  });
});
