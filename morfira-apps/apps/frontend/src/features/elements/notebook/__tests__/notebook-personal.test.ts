// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';

const put = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../../../../lib/api-client.js', () => ({ api: { put, get: vi.fn() } }));
import {
  changedKeys,
  flushPersonal,
  hasPendingPersonal,
  savePersonal,
  DEFAULT_VIEW,
  MAX_RECENT,
  pushRecent,
  readPersonal,
  rememberSection,
  setNavHidden,
  setQuickView,
  toggleFavorite,
} from '../notebook-personal.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('Favoriten und „Zuletzt geöffnet“', () => {
  it('liest nur gültige Kennungen, ohne Doppelte', () => {
    expect(readPersonal({ favorites: [id(1), 'x', 7, id(1)], recent: 'nein' })).toEqual({
      favorites: [id(1)],
      recent: [],
      view: DEFAULT_VIEW,
      navHidden: false,
    });
    expect(readPersonal(undefined)).toEqual({
      favorites: [],
      recent: [],
      view: DEFAULT_VIEW,
      navHidden: false,
    });
  });
  it('die zuletzt geöffnete Seite steht vorn, jede nur einmal, höchstens acht', () => {
    let s = readPersonal(undefined);
    for (let n = 1; n <= MAX_RECENT + 2; n++) s = pushRecent(s, id(n));
    s = pushRecent(s, id(5));
    expect(s.recent[0]).toBe(id(5));
    expect(s.recent).toHaveLength(MAX_RECENT);
    expect(new Set(s.recent).size).toBe(MAX_RECENT);
  });
  it('dieselbe Seite noch einmal ändert nichts (kein unnötiges Speichern)', () => {
    const s = pushRecent(readPersonal(undefined), id(1));
    expect(pushRecent(s, id(1))).toBe(s);
  });
  it('Favorit an und aus', () => {
    const an = toggleFavorite(readPersonal(undefined), id(1));
    expect(an.favorites).toEqual([id(1)]);
    expect(toggleFavorite(an, id(1)).favorites).toEqual([]);
  });
});

describe('Schnellzugriffe ein-, aus- und zuklappen', () => {
  it('ab Werk: Favoriten als zugeklappte Zeile (E2), „Zuletzt geöffnet“ aus und zu (E1)', () => {
    expect(DEFAULT_VIEW).toEqual({
      favorites: { show: true, open: false },
      recent: { show: false, open: false },
    });
  });
  it('gespeicherte Schalter gelten, fremde Werte fallen auf die Vorgabe', () => {
    const s = readPersonal({
      view: { recent: { show: true, open: 'ja' }, favorites: { show: false } },
    });
    expect(s.view.recent).toEqual({ show: true, open: false });
    expect(s.view.favorites).toEqual({ show: false, open: false });
    expect(readPersonal({ view: 'kaputt' }).view).toEqual(DEFAULT_VIEW);
  });
  it('umschalten ändert nur den einen Schalter; unverändert ⇒ dasselbe Objekt', () => {
    const s = readPersonal(undefined);
    const an = setQuickView(s, 'recent', { show: true });
    expect(an.view.recent).toEqual({ show: true, open: false });
    expect(an.view.favorites).toBe(s.view.favorites);
    expect(setQuickView(an, 'recent', { show: true })).toBe(an);
    // What is saved reads back exactly the same.
    expect(readPersonal(JSON.parse(JSON.stringify(an)) as Record<string, unknown>)).toEqual(an);
  });
});

describe('Abschnitt und Navigation merken', () => {
  it('der gewählte Abschnitt: Text, oberste Ebene (null) oder nie gewählt', () => {
    expect(readPersonal({ section: 'Kunden/Meier' }).section).toBe('Kunden/Meier');
    expect(readPersonal({ section: null }).section).toBeNull();
    expect('section' in readPersonal({})).toBe(false);
    expect('section' in readPersonal({ section: 7 })).toBe(false);
    const s = rememberSection(readPersonal(undefined), 'Kunden');
    expect(s.section).toBe('Kunden');
    expect(rememberSection(s, 'Kunden')).toBe(s);
  });
  it('Navigation ausgeblendet nur bei ausdrücklichem true', () => {
    expect(readPersonal({ navHidden: 'ja' }).navHidden).toBe(false);
    const s = setNavHidden(readPersonal(undefined), true);
    expect(readPersonal(JSON.parse(JSON.stringify(s)) as Record<string, unknown>).navHidden).toBe(
      true
    );
    expect(setNavHidden(s, true)).toBe(s);
  });
});

describe('nur die Änderung geht an den Server (ADR 0535)', () => {
  const ziel = { appId: 1, pageId: 2, elementId: 3 };
  afterEach(() => {
    vi.useRealTimers();
    put.mockClear();
  });

  it('changedKeys: nur, was sich geändert hat — ein gleiches, neu gebautes Array zählt nicht', () => {
    const alt = readPersonal({ recent: [id(1)], favorites: [id(2)] });
    const neu = { ...alt, favorites: [id(2)], recent: [id(3), id(1)] };
    expect(changedKeys(alt, neu)).toEqual({ recent: [id(3), id(1)] });
    expect(changedKeys(alt, rememberSection(alt, null))).toEqual({ section: null });
  });

  it('schnell hintereinander: gesammelt, als ein Zusammenführen mit genau diesen Schlüsseln', () => {
    vi.useFakeTimers();
    const s0 = readPersonal(undefined);
    const s1 = pushRecent(s0, id(1));
    const s2 = setNavHidden(s1, true);
    savePersonal(ziel, s0, s1);
    savePersonal(ziel, s1, s2);
    expect(put).not.toHaveBeenCalled();
    expect(hasPendingPersonal(3)).toBe(true);
    vi.advanceTimersByTime(800);
    expect(put).toHaveBeenCalledOnce();
    expect(put).toHaveBeenCalledWith('/api/apps/1/pages/2/elements/3/layout', {
      state: { recent: [id(1)], navHidden: true },
      merge: true,
    });
    expect(hasPendingPersonal(3)).toBe(false);
  });

  it('flushPersonal schickt sofort; ohne Änderung wird nichts geschickt', () => {
    vi.useFakeTimers();
    const s0 = readPersonal(undefined);
    savePersonal(ziel, s0, s0);
    expect(hasPendingPersonal(3)).toBe(false);
    savePersonal(ziel, s0, toggleFavorite(s0, id(4)));
    flushPersonal(3);
    expect(put).toHaveBeenCalledWith('/api/apps/1/pages/2/elements/3/layout', {
      state: { favorites: [id(4)] },
      merge: true,
    });
  });
});
