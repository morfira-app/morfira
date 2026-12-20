// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { bucketByDay, localDayKey } from '../features/elements/calendar/calendar-grid.js';

/**
 * The calendar assigns by the calendar day of **local time**.
 *
 * Until 2026-10 it took `toISOString().slice(0, 10)`, that is UTC: an appointment at 00:30 German
 * time stood on the previous day, and shortly after midnight “yesterday” was still marked as today.
 */

function inZone<T>(tz: string, fn: () => T): T {
  const vorher = process.env['TZ'];
  process.env['TZ'] = tz;
  try {
    return fn();
  } finally {
    if (vorher === undefined) delete process.env['TZ'];
    else process.env['TZ'] = vorher;
  }
}

describe('localDayKey', () => {
  it('ein Zeitpunkt nach Mitternacht deutscher Zeit gehört zu seinem Tag, nicht zum Vortag', () => {
    inZone('Europe/Berlin', () => {
      // 22:30 UTC = 00:30 CEST on the 19th — counted in UTC, the 18th.
      expect(localDayKey('2026-10-18T22:30:00Z')).toBe('2026-10-19');
      // Winter time: 23:30 UTC = 00:30 CET.
      expect(localDayKey('2026-12-01T23:30:00Z')).toBe('2026-12-02');
    });
  });

  it('ein Datum, das der Server als seine Mitternacht ausliefert, bleibt sein Tag', () => {
    inZone('Europe/Berlin', () => {
      expect(localDayKey('2026-10-18T22:00:00.000Z')).toBe('2026-10-19');
    });
  });

  it('ein reiner Kalendertag bleibt, wie er ist — auch westlich von Greenwich', () => {
    inZone('America/New_York', () => {
      expect(localDayKey('2026-06-01')).toBe('2026-06-01');
    });
    inZone('Europe/Berlin', () => {
      expect(localDayKey('2026-06-01')).toBe('2026-06-01');
    });
  });

  it('liest deutsche Schreibweise und verwirft Leeres und Unmögliches', () => {
    expect(localDayKey('19.10.2026')).toBe('2026-10-19');
    for (const v of ['', null, undefined, '31.02.2026', 'irgendwann']) {
      expect(localDayKey(v)).toBeNull();
    }
  });
});

describe('bucketByDay ordnet Termine nach Ortszeit', () => {
  it('der nächtliche Termin steht am richtigen Tag', () => {
    inZone('Europe/Berlin', () => {
      const map = bucketByDay(
        [
          { d: '2026-10-18T22:30:00Z', t: 'nachts' },
          { d: '2026-10-18', t: 'tag' },
        ],
        'd'
      );
      expect(map.get('2026-10-19')?.map((r) => r['t'])).toEqual(['nachts']);
      expect(map.get('2026-10-18')?.map((r) => r['t'])).toEqual(['tag']);
    });
  });
});

describe('„Heute" ist der Tag der Ortszeit', () => {
  it('CalendarElement bestimmt heute über localDayKey, nicht über UTC', () => {
    const src = readFileSync(
      join(import.meta.dirname, '../features/elements/calendar/CalendarElement.tsx'),
      'utf-8'
    );
    expect(src).toMatch(/const today = localDayKey\(new Date\(\)\)/);
    expect(src).not.toMatch(/toISOString\(\)/);
  });
});
