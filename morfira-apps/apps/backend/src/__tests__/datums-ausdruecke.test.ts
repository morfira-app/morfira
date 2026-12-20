import { describe, it, expect } from 'vitest';
import {
  DatumsAusdruckFehler,
  kalendertag,
  loeseDatumsausdruecke,
} from '../services/records/datums-ausdruecke.js';

/**
 * ADR 0390 — sample data relative to “today”. The village-shop demo was pinned to 2026-11-03: three days
 * later every batch had expired, the start page was empty (demo finding L12).
 */
describe('Datumsausdrücke in Datensätzen', () => {
  it('rechnet Tage vor und zurück, mit Uhrzeit für Zeitpunkte', () => {
    expect(
      loeseDatumsausdruecke(
        {
          mhd: { $date: 'today+3' },
          geliefert: { $date: 'today-14' },
          heute: { $date: 'today' },
          gemessen: { $datetime: 'today-1 07:30' },
          name: 'Joghurt',
        },
        '2026-11-04'
      )
    ).toEqual({
      mhd: '2026-11-07',
      geliefert: '2026-10-21',
      heute: '2026-11-04',
      gemessen: '2026-11-03T07:30',
      name: 'Joghurt',
    });
  });

  it('springt sauber über Monats- und Jahresgrenzen', () => {
    expect(loeseDatumsausdruecke({ d: { $date: 'today+40' } }, '2026-12-01')).toEqual({
      d: '2027-01-10',
    });
  });

  it('lässt gewöhnliche Objekte und Werte unangetastet', () => {
    const daten = { tags: { a: 1 }, liste: [1, 2], text: 'today+3' };
    expect(loeseDatumsausdruecke(daten, '2026-11-04')).toEqual(daten);
  });

  it('weist Unverständliches mit Feldnamen ab', () => {
    expect(() => loeseDatumsausdruecke({ mhd: { $date: 'morgen' } }, '2026-11-04')).toThrow(
      DatumsAusdruckFehler
    );
    expect(() => loeseDatumsausdruecke({ mhd: { $date: 'today+3 07:30' } }, '2026-11-04')).toThrow(
      /mhd/
    );
  });

  it('„heute“ ist der Kalendertag der Instanz, nicht der in UTC', () => {
    // Nov 4, 23:30 UTC is already Nov 5 in Berlin.
    expect(kalendertag(new Date('2026-11-04T23:30:00Z'), 'Europe/Berlin')).toBe('2026-11-05');
    expect(kalendertag(new Date('2026-11-04T23:30:00Z'), 'UTC')).toBe('2026-11-04');
  });
});
