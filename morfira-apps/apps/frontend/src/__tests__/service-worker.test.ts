import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';

import {
  registriereServiceWorker,
  swBereit,
  vergissServiceWorker,
} from '../lib/service-worker.js';

/**
 * The service worker is registered and **the result remembered** (ADR 0585), instead of swallowing
 * an error. `swBereit` gives up after a deadline instead of waiting forever (G2).
 */

const register = vi.fn();
let ready: Promise<unknown> = new Promise(() => undefined);

beforeEach(() => {
  vergissServiceWorker();
  register.mockReset();
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
  Object.defineProperty(navigator, 'serviceWorker', {
    value: {
      register: (...a: unknown[]) => register(...a),
      get ready() {
        return ready;
      },
    },
    configurable: true,
  });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('registriereServiceWorker', () => {
  it('remembers a running worker and asks only once', async () => {
    register.mockResolvedValue({});
    expect(await registriereServiceWorker()).toEqual({ art: 'laeuft' });
    expect(await registriereServiceWorker()).toEqual({ art: 'laeuft' });
    expect(register).toHaveBeenCalledTimes(1);
  });

  it('keeps the kind of error — a SecurityError is a clicked-away certificate warning', async () => {
    const e = new Error('An SSL certificate error occurred when fetching the script.');
    e.name = 'SecurityError';
    register.mockRejectedValue(e);
    expect(await registriereServiceWorker()).toEqual({
      art: 'fehler',
      name: 'SecurityError',
      meldung: e.message,
    });
  });

  it('gives up after the deadline instead of waiting forever', async () => {
    vi.useFakeTimers();
    register.mockReturnValue(new Promise(() => undefined));
    const z = registriereServiceWorker(1_000);
    await vi.advanceTimersByTimeAsync(1_001);
    expect(await z).toEqual({ art: 'haengt' });
  });

  it('says „ohne“ outside a secure context', async () => {
    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true });
    expect(await registriereServiceWorker()).toEqual({ art: 'ohne' });
    expect(register).not.toHaveBeenCalled();
  });
});

describe('swBereit', () => {
  it('rejects with KEIN_SERVICE_WORKER when ready never comes', async () => {
    vi.useFakeTimers();
    ready = new Promise(() => undefined);
    const p = swBereit(500);
    const erwartung = expect(p).rejects.toThrow('KEIN_SERVICE_WORKER');
    await vi.advanceTimersByTimeAsync(501);
    await erwartung;
  });

  it('passes the registration through when ready comes', async () => {
    const reg = { scope: '/' };
    ready = Promise.resolve(reg);
    expect(await swBereit(500)).toBe(reg);
  });
});
