import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isStaleChunkError, claimReloadAttempt } from '../lib/chunk-reload-guard.js';

/**
 * The guard reloads the page — the sharpest reaction a UI has: it discards
 * unsaved input. Both directions are therefore equally important. It has to recognize the real
 * load error after an upgrade (otherwise the user faces a page that does not open for no
 * reason), and it must not trigger on anything else.
 */
describe('isStaleChunkError', () => {
  // Browser wording for a vanished chunk. A gap here = the error from
  // 2026-08-12 persists in this browser.
  it.each([
    ['Chrome', 'Failed to fetch dynamically imported module: https://host/assets/action-steps-A1.js'],
    ['Firefox', 'error loading dynamically imported module: https://host/assets/x.js'],
    ['Safari', 'Importing a module script failed.'],
    ['Webpack-Stil', 'ChunkLoadError: Loading chunk 42 failed.'],
  ])('erkennt den Ladefehler (%s)', (_browser, message) => {
    expect(isStaleChunkError(new TypeError(message))).toBe(true);
  });

  /**
   * The control check, and the reason why the bare “Failed to fetch” is not in the detection:
   * it is the wording of **every** aborted `fetch()`. If it were in, a Wi-Fi dropout
   * while saving a form would trigger a reload — and discard exactly the input that
   * could not be saved just then.
   */
  it.each([
    ['abgebrochener API-Aufruf', new TypeError('Failed to fetch')],
    ['Netzwerkfehler', new TypeError('NetworkError when attempting to fetch resource.')],
    ['gewöhnlicher Anwendungsfehler', new TypeError('x is not a function')],
    ['abgelaufene Sitzung', new Error('401 Unauthorized')],
    ['nichts', undefined],
  ])('lädt nicht neu bei: %s', (_case, reason) => {
    expect(isStaleChunkError(reason)).toBe(false);
  });
});

describe('claimReloadAttempt', () => {
  beforeEach(() => sessionStorage.clear());

  it('lässt den ersten Versuch zu', () => {
    expect(claimReloadAttempt(1_000_000)).toBe(true);
  });

  /** The loop brake: a permanently broken server must not trigger a permanent reload. */
  it('bremst einen zweiten Versuch innerhalb der Sperrfrist', () => {
    expect(claimReloadAttempt(1_000_000)).toBe(true);
    expect(claimReloadAttempt(1_000_500)).toBe(false);
    expect(claimReloadAttempt(1_059_000)).toBe(false);
  });

  /** A tab that stays open for weeks experiences several updates — each must remain healable. */
  it('erlaubt nach Ablauf der Sperrfrist wieder einen Versuch', () => {
    expect(claimReloadAttempt(1_000_000)).toBe(true);
    expect(claimReloadAttempt(1_061_000)).toBe(true);
  });

  /** Without storage no brake ⇒ rather no reload at all than an unbrakeable one. */
  it('verweigert den Versuch, wenn sessionStorage nicht verfügbar ist', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get() {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
    try {
      expect(claimReloadAttempt(1_000_000)).toBe(false);
    } finally {
      if (original) Object.defineProperty(window, 'sessionStorage', original);
    }
  });

  /** A manipulated or botched entry must not block the brake permanently. */
  it('behandelt einen unlesbaren Eintrag als „noch nie versucht"', () => {
    sessionStorage.setItem('morfira:chunk-reload-at', 'kaputt');
    expect(claimReloadAttempt(1_000_000)).toBe(true);
  });
});

/**
 * The two tests above check the building blocks — but they say nothing about whether the guard
 * is armed at all. Without the call in `main.tsx` the whole file is dead code,
 * and exactly this failure would be invisible: it shows only at the next upgrade, at the
 * user's, as a page that does not open for no reason.
 */
describe('Einbau am Einstiegspunkt', () => {
  // As in the other guard tests via `process.cwd()`: `import.meta.url` under jsdom is
  // an http URL and unusable for `readFileSync`.
  const mainTsx = readFileSync(resolve(process.cwd(), 'src/main.tsx'), 'utf-8');

  it('ruft installChunkReloadGuard() in main.tsx auf', () => {
    expect(mainTsx).toMatch(/installChunkReloadGuard\(\)/);
  });

  /**
   * Before the render, not after: an import that already fails on the first paint must find the
   * guard already in place.
   */
  it('stellt den Wächter vor dem ersten Render scharf', () => {
    const guardAt = mainTsx.indexOf('installChunkReloadGuard()');
    const renderAt = mainTsx.indexOf('createRoot(');
    expect(guardAt).toBeGreaterThan(-1);
    expect(renderAt).toBeGreaterThan(-1);
    expect(guardAt).toBeLessThan(renderAt);
  });
});
