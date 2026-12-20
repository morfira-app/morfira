// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest';

import { localId } from '../lib/local-id.js';

/**
 * The flow editor was unusable on the LAN because `crypto.randomUUID()` only exists in a secure
 * context (HTTPS or `localhost`). On `http://192.0.2.10:8081` every addition of a step
 * threw. For an on-prem product that is exactly the normal case.
 *
 * All three tiers are therefore tested — especially the middle one: `getRandomValues` is **not**
 * bound to a secure context and carries the case at hand.
 */

const realCrypto = globalThis.crypto;

afterEach(() => {
  Object.defineProperty(globalThis, 'crypto', { value: realCrypto, configurable: true });
  vi.restoreAllMocks();
});

/** Replaces the global `crypto` for one test case. */
function withCrypto(value: unknown): void {
  Object.defineProperty(globalThis, 'crypto', { value, configurable: true });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('localId', () => {
  it('uses randomUUID when it exists (secure context)', () => {
    const spy = vi.fn(() => '11111111-2222-4333-8444-555555555555');
    withCrypto({ randomUUID: spy });
    expect(localId()).toBe('11111111-2222-4333-8444-555555555555');
    expect(spy).toHaveBeenCalled();
  });

  it('falls back to getRandomValues when randomUUID is missing (the LAN case)', () => {
    withCrypto({ getRandomValues: realCrypto.getRandomValues.bind(realCrypto) });
    const id = localId();
    expect(id).toMatch(UUID_RE);
  });

  it('sets version and variant bits correctly in the fallback', () => {
    // All bytes 0xff: Only the version/variant bits may deviate — otherwise the generated
    // string would not be a valid UUIDv4, and receivers that check this reject it.
    withCrypto({
      getRandomValues: (a: Uint8Array) => {
        a.fill(0xff);
        return a;
      },
    });
    const id = localId();
    expect(id[14]).toBe('4'); // Version
    expect('89ab').toContain(id[19]); // Variante
    expect(id).toMatch(UUID_RE);
  });

  it('produces distinct ids across calls', () => {
    withCrypto({ getRandomValues: realCrypto.getRandomValues.bind(realCrypto) });
    const ids = new Set(Array.from({ length: 200 }, () => localId()));
    expect(ids.size).toBe(200);
  });

  it('still returns something unique without any web crypto at all', () => {
    withCrypto(undefined);
    const ids = new Set(Array.from({ length: 50 }, () => localId()));
    expect(ids.size).toBe(50);
    // The interface must not get stuck just because an environment is exotic.
    expect([...ids][0]).toMatch(/^local-/);
  });

  it('does not throw when crypto exists but is empty', () => {
    withCrypto({});
    expect(() => localId()).not.toThrow();
  });
});
