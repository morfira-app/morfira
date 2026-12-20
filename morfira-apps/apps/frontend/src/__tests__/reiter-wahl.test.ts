import { describe, it, expect, afterEach } from 'vitest';
import {
  reiterIndex,
  reiterKennung,
  reiterZeilenzahl,
} from '../features/elements/tabs/reiter-wahl.js';
import {
  ankerMit,
  ankerWert,
  ersetzeAnker,
  springeZuAnker,
} from '../features/page-viewer/seiten-anker.js';

/**
 * The pure rules behind “choose tab from outside” and the counter (ADR 0483): which tab is meant
 * by a value, what stays in the anchor and when a counter would rather stay silent.
 */

const TABS = [{ key: 'fristen' }, { key: 'maengel' }, {}, { key: '7' }];

describe('reiterIndex / reiterKennung', () => {
  it('Kennung vor Position, Position ab 1, Unbekanntes ergibt null', () => {
    expect(reiterIndex(TABS, 'maengel')).toBe(1);
    expect(reiterIndex(TABS, ' maengel ')).toBe(1);
    expect(reiterIndex(TABS, '3')).toBe(2);
    // “7” is an identifier — it wins, even though there is no seventh position.
    expect(reiterIndex(TABS, '7')).toBe(3);
    expect(reiterIndex(TABS, '0')).toBeNull();
    expect(reiterIndex(TABS, '9')).toBeNull();
    expect(reiterIndex(TABS, 'gibtsnicht')).toBeNull();
    expect(reiterIndex(TABS, '')).toBeNull();
    expect(reiterIndex(TABS, null)).toBeNull();
  });

  it('Kennung in der Adresse: key, sonst die Position ab 1', () => {
    expect(reiterKennung(TABS[1]!, 1)).toBe('maengel');
    expect(reiterKennung(TABS[2]!, 2)).toBe('3');
    expect(reiterKennung({ key: '  ' }, 0)).toBe('1');
  });
});

describe('reiterZeilenzahl', () => {
  const quelle = (over: Partial<Parameters<typeof reiterZeilenzahl>[1]> = {}) => ({
    hatQuelle: (id: number) => id !== 1,
    zeilen: (id: number) => ({ 2: [1, 2, 3], 3: [] })[id as 2 | 3] as unknown[] | undefined,
    gescheitert: () => false,
    gekappt: () => undefined,
    ...over,
  });

  it('zählt das erste Kind mit Quelle, Null eingeschlossen', () => {
    expect(reiterZeilenzahl([1, 2, 3], quelle())).toEqual({ anzahl: 3, mehr: false });
    expect(reiterZeilenzahl([3, 2], quelle())).toEqual({ anzahl: 0, mehr: false });
  });

  it('schweigt ohne Quelle, ohne Zeilen und nach einem Fehler; gekappt heißt „mehr“', () => {
    expect(reiterZeilenzahl([1], quelle())).toBeNull();
    expect(reiterZeilenzahl([4], quelle({ hatQuelle: () => true }))).toBeNull();
    expect(reiterZeilenzahl([2], quelle({ gescheitert: () => true }))).toBeNull();
    expect(reiterZeilenzahl([2], quelle({ gekappt: () => 1000 }))).toEqual({
      anzahl: 3,
      mehr: true,
    });
  });
});

describe('seiten-anker', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('liest Paare, setzt und entfernt, ohne fremde Paare anzufassen', () => {
    expect(ankerWert('#reiter=maengel&tage=7', 'tage')).toBe('7');
    expect(ankerWert('#reiter=', 'reiter')).toBeNull();
    expect(ankerWert('', 'reiter')).toBeNull();
    expect(ankerMit('#tage=7', 'reiter=maengel')).toBe('#tage=7&reiter=maengel');
    expect(ankerMit('#tage=7&reiter=a', '#reiter=b')).toBe('#tage=7&reiter=b');
    expect(ankerMit('#reiter=a', 'reiter=')).toBe('');
  });

  it('springen legt einen Verlaufseintrag an, ersetzen nicht — Pfad und Query bleiben', () => {
    window.history.replaceState({ key: 'router' }, '', '/app/start?film=42');
    const laenge = window.history.length;
    ersetzeAnker('reiter=maengel');
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(
      '/app/start?film=42#reiter=maengel'
    );
    expect(window.history.length).toBe(laenge);
    // The router stores its key in `history.state` — it stays.
    expect(window.history.state).toEqual({ key: 'router' });
    springeZuAnker('#reiter=rechnungen');
    expect(window.location.hash).toBe('#reiter=rechnungen');
    expect(window.history.length).toBe(laenge + 1);
  });
});
