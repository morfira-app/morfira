import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot } from 'react-dom/client';

import {
  AKTIVITAET_SCHLUESSEL,
  GERAET_LEERLAUF_MS,
  leerlaufAbgelaufen,
  leerlaufFristMs,
  useLeerlauf,
} from '../features/shell/geraet-leerlauf.js';
import {
  leaveWithoutWarning,
  unloadWarningSuppressed,
  useWarnBeforeUnload,
} from '../lib/use-warn-before-unload.js';

/**
 * Sign-out after silence for EVERY session (ADR 0616, README limitation “no sign-out on
 * inactivity”, fixed 2026-12):
 *  - The limit comes from the instance; a shared device keeps its ten minutes; 0 switches it off.
 *  - Operation in another tab of the same browser counts — the tabs share one token, and a
 *    forgotten tab in the background must not sign out the one the person is working in.
 *  - When the session ends for silence, the browser's "leave this page?" question is off: nobody is
 *    there to answer it, and the page would stay visible with the token already revoked.
 */

const MIN = 60_000;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  window.localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
});

function probe(fristMs: number | null, ende: () => void) {
  function Probe() {
    useLeerlauf(fristMs, ende);
    return null;
  }
  const r = createRoot(document.createElement('div'));
  act(() => r.render(createElement(Probe)));
  return () => act(() => r.unmount());
}

describe('welche Frist gilt', () => {
  it('am gemeinsam genutzten Gerät zehn Minuten — gleich, was die Instanz sagt', () => {
    expect(leerlaufFristMs(true, 60)).toBe(GERAET_LEERLAUF_MS);
    expect(leerlaufFristMs(true, 0)).toBe(GERAET_LEERLAUF_MS);
    expect(leerlaufFristMs(true, undefined)).toBe(GERAET_LEERLAUF_MS);
  });

  it('sonst die Frist der Instanz; 0 schaltet ab; ohne Angabe läuft nichts', () => {
    expect(leerlaufFristMs(false, 60)).toBe(60 * MIN);
    expect(leerlaufFristMs(false, 5)).toBe(5 * MIN);
    expect(leerlaufFristMs(false, 0)).toBeNull();
    expect(leerlaufFristMs(false, undefined)).toBeNull();
  });

  it('die Prüfung nimmt die Frist als Parameter', () => {
    expect(leerlaufAbgelaufen(0, 60 * MIN - 1, 60 * MIN)).toBe(false);
    expect(leerlaufAbgelaufen(0, 60 * MIN, 60 * MIN)).toBe(true);
  });
});

describe('der Zeitgeber', () => {
  it('ruft das Ende nach der Frist — genau einmal', () => {
    const ende = vi.fn();
    const weg = probe(60 * MIN, ende);
    act(() => vi.advanceTimersByTime(59 * MIN));
    expect(ende).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(2 * MIN));
    expect(ende).toHaveBeenCalledTimes(1);
    // The sign-out is on its way; a second call would revoke a token that is already gone.
    act(() => vi.advanceTimersByTime(30 * MIN));
    expect(ende).toHaveBeenCalledTimes(1);
    weg();
  });

  it('Bedienung in DIESEM Tab schiebt das Ende hinaus und wird den anderen gemeldet', () => {
    const ende = vi.fn();
    const weg = probe(60 * MIN, ende);
    act(() => vi.advanceTimersByTime(50 * MIN));
    window.dispatchEvent(new Event('keydown'));
    expect(Number(window.localStorage.getItem(AKTIVITAET_SCHLUESSEL))).toBe(Date.now());
    act(() => vi.advanceTimersByTime(50 * MIN));
    expect(ende).not.toHaveBeenCalled();
    weg();
  });

  it('Bedienung in einem ANDEREN Tab zählt — der vergessene Tab meldet niemanden ab', () => {
    const ende = vi.fn();
    const weg = probe(60 * MIN, ende);
    act(() => vi.advanceTimersByTime(55 * MIN));
    // Another tab of the same browser reports activity (it writes the shared point in time).
    window.localStorage.setItem(AKTIVITAET_SCHLUESSEL, String(Date.now()));
    act(() => vi.advanceTimersByTime(10 * MIN));
    expect(ende).not.toHaveBeenCalled();
    // Silence everywhere: now it ends.
    act(() => vi.advanceTimersByTime(55 * MIN));
    expect(ende).toHaveBeenCalledTimes(1);
    weg();
  });

  it('ohne Frist läuft kein Zeitgeber', () => {
    const ende = vi.fn();
    const weg = probe(null, ende);
    act(() => vi.advanceTimersByTime(24 * 60 * MIN));
    expect(ende).not.toHaveBeenCalled();
    weg();
  });
});

describe('die Rückfrage des Browsers beim Verlassen', () => {
  function verlassen(): boolean {
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  }

  it('fragt bei ungespeicherter Arbeit — aber nicht mehr, wenn die Sitzung wegen Stille endet', () => {
    function Probe() {
      useWarnBeforeUnload(true);
      return null;
    }
    const r = createRoot(document.createElement('div'));
    act(() => r.render(createElement(Probe)));
    expect(verlassen()).toBe(true);
    expect(unloadWarningSuppressed()).toBe(false);

    leaveWithoutWarning();
    expect(unloadWarningSuppressed()).toBe(true);
    expect(verlassen()).toBe(false);
    act(() => r.unmount());
  });
});
