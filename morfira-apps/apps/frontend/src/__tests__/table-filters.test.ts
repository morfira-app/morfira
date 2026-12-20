// @vitest-environment node
import { describe, it, expect } from 'vitest';
import type { Row } from '@tanstack/react-table';
import { FILTER_FNS } from '../features/elements/table/table-filters.js';

/**
 * The new filter types from E5 — and the domain logic that lies in them.
 *
 * A yes/no filter is not “text equals true”: Databases deliver `t`, `1`, `true` or
 * `"ja"`, depending on column type and origin. That is exactly where the workaround with the text filter failed.
 * And a time-of-day range must disregard the date, otherwise “08:00 to 12:00” filters nothing sensible across several
 * days.
 */

/** Minimal row stand-in: The predicates only read `getValue`. */
const row = (value: unknown) => ({ getValue: () => value }) as unknown as Row<unknown>;
const apply = (kind: string, value: unknown, filter: unknown) =>
  FILTER_FNS[kind]!(row(value), 'feld', filter, () => undefined);

describe('boolean', () => {
  it('erkennt die Ja-Formen, die Datenbanken tatsächlich liefern', () => {
    for (const v of [true, 'true', 't', '1', 1, 'ja', 'YES', ' True ']) {
      expect(apply('boolean', v, 'true')).toBe(true);
    }
  });

  it('behandelt alles andere als Nein', () => {
    for (const v of [false, 'false', 'f', '0', 'nein', 'irgendwas']) {
      expect(apply('boolean', v, 'false')).toBe(true);
      expect(apply('boolean', v, 'true')).toBe(false);
    }
  });

  it('lässt leere Zellen durch keinen der beiden Filter', () => {
    for (const v of [null, undefined, '']) {
      expect(apply('boolean', v, 'true')).toBe(false);
      expect(apply('boolean', v, 'false')).toBe(false);
    }
  });
});

describe('multiselect', () => {
  it('passt, wenn der Wert einer der gewählten ist', () => {
    expect(apply('multiselect', 'offen', ['offen', 'geprüft'])).toBe(true);
    expect(apply('multiselect', 'erledigt', ['offen', 'geprüft'])).toBe(false);
  });

  it('lässt bei leerer Auswahl alles durch — nichts gewählt heißt nicht gefiltert', () => {
    expect(apply('multiselect', 'egal', [])).toBe(true);
    expect(apply('multiselect', 'egal', undefined)).toBe(true);
  });
});

describe('time', () => {
  it('vergleicht Uhrzeiten unabhängig vom Datum', () => {
    expect(apply('time', '2026-08-19T09:30:00Z', ['08:00', '12:00'])).toBe(true);
    expect(apply('time', '2020-01-01T09:30:00Z', ['08:00', '12:00'])).toBe(true);
    expect(apply('time', '2026-08-19T14:00:00Z', ['08:00', '12:00'])).toBe(false);
  });

  it('nimmt auch reine Zeitangaben an', () => {
    expect(apply('time', '09:30', ['08:00', '12:00'])).toBe(true);
    expect(apply('time', '7:45', ['08:00', undefined])).toBe(false);
  });

  it('verwirft Zellen ohne erkennbare Zeit', () => {
    expect(apply('time', 'kein Wert', ['08:00', '12:00'])).toBe(false);
  });
});

describe('datetime', () => {
  it('schließt die Obergrenze auf die Sekunde ein, nicht auf den Tag', () => {
    const grenze = ['2026-08-19T08:00', '2026-08-19T12:00'];
    expect(apply('datetime', '2026-08-19T12:00:00', grenze)).toBe(true);
    expect(apply('datetime', '2026-08-19T12:00:01', grenze)).toBe(false);
    // The date filter would do the opposite here — it would take in the whole 19th.
    expect(apply('date', '2026-08-19T23:59:00', ['2026-08-19', '2026-08-19'])).toBe(true);
  });
});

describe('date (ADR 0266)', () => {
  // The live column “Gekauft” (purchased) of the film list: data model type text, values written in German.
  const februar2018 = ['2018-02-01', '2018-02-28'];

  it('liest TT.MM.JJJJ als Tag.Monat — nicht als Monat.Tag', () => {
    expect(apply('date', '13.02.2018', februar2018)).toBe(true);
    // `Date.parse` would turn that into 2 May or into nothing at all.
    expect(apply('date', '05.02.2018', februar2018)).toBe(true);
    expect(apply('date', '02.05.2018', februar2018)).toBe(false);
    expect(apply('date', '26.09.2014', ['2014-09-26', '2014-09-26'])).toBe(true);
  });

  it('schließt beide Grenztage ein', () => {
    expect(apply('date', '01.02.2018', februar2018)).toBe(true);
    expect(apply('date', '28.02.2018', februar2018)).toBe(true);
    expect(apply('date', '31.01.2018', februar2018)).toBe(false);
    expect(apply('date', '01.03.2018', februar2018)).toBe(false);
  });

  it('nimmt offene Grenzen als offen', () => {
    expect(apply('date', '13.02.2018', ['2018-02-13', undefined])).toBe(true);
    expect(apply('date', '13.02.2018', [undefined, '2018-02-12'])).toBe(false);
  });

  it('vergleicht Kalendertage der Ortszeit — auch westlich von Greenwich', () => {
    const vorher = process.env['TZ'];
    process.env['TZ'] = 'America/New_York';
    try {
      // Read as UTC the boundary would be 14 March, 7 p.m. — the cell would drop out.
      expect(apply('date', '2022-03-15', ['2022-03-15', '2022-03-15'])).toBe(true);
      expect(apply('date', '2022-03-15T20:00:00', ['2022-03-15', '2022-03-15'])).toBe(true);
    } finally {
      if (vorher === undefined) delete process.env['TZ'];
      else process.env['TZ'] = vorher;
    }
  });

  it('verwirft leere und unmögliche Daten', () => {
    for (const v of ['', null, undefined, '31.02.2018', 'irgendwann']) {
      expect(apply('date', v, februar2018)).toBe(false);
    }
  });
});

describe('datetime und time mit deutschem Datum', () => {
  it('liest TT.MM.JJJJ HH:MM', () => {
    const grenze = ['2018-02-13T08:00', '2018-02-13T12:00'];
    expect(apply('datetime', '13.02.2018 09:30', grenze)).toBe(true);
    expect(apply('datetime', '13.02.2018 12:01', grenze)).toBe(false);
    expect(apply('time', '13.02.2018 09:30', ['08:00', '12:00'])).toBe(true);
  });
});
