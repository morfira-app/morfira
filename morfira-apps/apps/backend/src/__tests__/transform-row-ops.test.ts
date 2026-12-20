import { describe, it, expect } from 'vitest';
import { transformOpSchema } from '@morfira/zod-schemas';

import { applyTransform, rowsFromVars, type Row } from '../services/actions/transform-ops.js';

/**
 * The row tools that were missing between “extracted” and “handed over”.
 *
 * Every operation runs **through the Zod schema** here — it should arrive exactly as a
 * stored step delivers it (including the defaults that the schema sets).
 */
function op(raw: unknown) {
  return transformOpSchema.parse(raw);
}
function run(rows: Row[], ops: unknown[], vars: Record<string, unknown> = {}) {
  return applyTransform(rows, ops.map(op), (key) => vars[key]);
}

describe('join', () => {
  const bestellungen: Row[] = [
    { nr: 'A1', kunde: 7 },
    { nr: 'A2', kunde: 8 },
    { nr: 'A3', kunde: 99 },
  ];
  const kunden: Row[] = [
    { id: 7, name: 'Ada', ort: 'Berlin' },
    { id: 8, name: 'Grace', ort: 'Bonn' },
  ];

  it('holt Felder über ein Schlüsselfeld dazu', () => {
    const out = run(
      bestellungen,
      [{ op: 'join', withKey: 'kunden', leftField: 'kunde', rightField: 'id' }],
      { kunden }
    );
    expect(out).toEqual([
      { nr: 'A1', kunde: 7, name: 'Ada', ort: 'Berlin' },
      { nr: 'A2', kunde: 8, name: 'Grace', ort: 'Bonn' },
      { nr: 'A3', kunde: 99 }, // without a match, `keep: all` is the default
    ]);
  });

  it('verwirft Zeilen ohne Treffer bei `matching` und begrenzt auf gewählte Felder', () => {
    const out = run(
      bestellungen,
      [
        {
          op: 'join',
          withKey: 'kunden',
          leftField: 'kunde',
          rightField: 'id',
          fields: ['name'],
          prefix: 'kunde_',
          keep: 'matching',
        },
      ],
      { kunden }
    );
    expect(out).toEqual([
      { nr: 'A1', kunde: 7, kunde_name: 'Ada' },
      { nr: 'A2', kunde: 8, kunde_name: 'Grace' },
    ]);
  });

  it('trifft über Typgrenzen hinweg — `7` und `"7"` sind derselbe Schlüssel', () => {
    const out = run(
      [{ kunde: '7' }],
      [{ op: 'join', withKey: 'k', leftField: 'kunde', rightField: 'id' }],
      {
        k: kunden,
      }
    );
    expect(out[0]).toMatchObject({ name: 'Ada' });
  });

  it('sagt, was fehlt, statt still nichts zu tun', () => {
    expect(() =>
      applyTransform([{ a: 1 }], [op({ op: 'join', withKey: 'x', leftField: 'a' })])
    ).toThrow(/needs a row lookup/);
    expect(() =>
      run([{ a: 1 }], [{ op: 'join', withKey: 'x', leftField: 'a' }], { x: 'kein array' })
    ).toThrow(/not an array of rows/);
  });
});

describe('unpivot', () => {
  const breit: Row[] = [{ artikel: 'Schraube', jan: 10, feb: 0, mar: null }];

  it('dreht die benannten Spalten und behält jede andere als Kontext', () => {
    // `mar` was not named, so it stays — “rotate these, the rest is context”. Whoever wants to
    // get rid of them puts a `drop` in front; silently discarding unnamed columns would be the
    // more unpleasant surprise.
    expect(
      run(breit, [
        { op: 'unpivot', fields: ['jan', 'feb'], nameField: 'monat', valueField: 'menge' },
      ])
    ).toEqual([
      { artikel: 'Schraube', mar: null, monat: 'jan', menge: 10 },
      { artikel: 'Schraube', mar: null, monat: 'feb', menge: 0 },
    ]);
  });

  it('dreht alles außer den behaltenen Spalten — der Fall einer fremden Mappe', () => {
    const out = run(breit, [{ op: 'unpivot', keep: ['artikel'], dropEmpty: true }]);
    expect(out).toEqual([
      { artikel: 'Schraube', merkmal: 'jan', wert: 10 },
      { artikel: 'Schraube', merkmal: 'feb', wert: 0 }, // 0 is a value, not an empty field
    ]);
  });
});

describe('dedupe', () => {
  it('behält die erste Zeile je Schlüssel', () => {
    const rows: Row[] = [
      { id: 1, v: 'a' },
      { id: 1, v: 'b' },
      { id: 2, v: 'c' },
    ];
    expect(run(rows, [{ op: 'dedupe', fields: ['id'] }])).toEqual([
      { id: 1, v: 'a' },
      { id: 2, v: 'c' },
    ]);
  });

  it('vergleicht ohne `fields` die ganze Zeile', () => {
    const rows: Row[] = [{ a: 1 }, { a: 1 }, { a: 2 }];
    expect(run(rows, [{ op: 'dedupe' }])).toEqual([{ a: 1 }, { a: 2 }]);
  });
});

describe('flatten', () => {
  it('macht aus verschachtelten Objekten Spalten', () => {
    const rows: Row[] = [{ id: 1, kunde: { name: 'Ada', adresse: { ort: 'Berlin' } } }];
    expect(run(rows, [{ op: 'flatten', depth: 3 }])).toEqual([
      { id: 1, kunde_name: 'Ada', kunde_adresse_ort: 'Berlin' },
    ]);
  });

  it('breitet auf Wunsch nur ein Feld aus und lässt Arrays in Ruhe', () => {
    const rows: Row[] = [{ id: 1, kunde: { name: 'Ada' }, tags: ['x'] }];
    expect(run(rows, [{ op: 'flatten', field: 'kunde' }])).toEqual([
      { id: 1, tags: ['x'], kunde_name: 'Ada' },
    ]);
  });

  it('hält bei der eingestellten Tiefe an, statt endlos zu graben', () => {
    const rows: Row[] = [{ a: { b: { c: 1 } } }];
    expect(run(rows, [{ op: 'flatten', depth: 1 }])).toEqual([{ a: { b: { c: 1 } } }]);
  });
});

describe('explode', () => {
  it('macht aus jedem Array-Element eine Zeile und verschmilzt Objekte', () => {
    const rows: Row[] = [
      {
        nr: 'A1',
        posten: [
          { artikel: 'X', menge: 2 },
          { artikel: 'Y', menge: 1 },
        ],
      },
    ];
    expect(run(rows, [{ op: 'explode', field: 'posten' }])).toEqual([
      { nr: 'A1', artikel: 'X', menge: 2 },
      { nr: 'A1', artikel: 'Y', menge: 1 },
    ]);
  });

  it('legt einfache Werte unter `into` ab', () => {
    const rows: Row[] = [{ id: 1, tags: ['a', 'b'] }];
    expect(run(rows, [{ op: 'explode', field: 'tags', into: 'tag' }])).toEqual([
      { id: 1, tag: 'a' },
      { id: 1, tag: 'b' },
    ]);
  });

  it('lässt leere Zeilen fallen — außer man will sie behalten', () => {
    const rows: Row[] = [{ id: 1, posten: [] }, { id: 2 }];
    expect(run(rows, [{ op: 'explode', field: 'posten' }])).toEqual([]);
    expect(run(rows, [{ op: 'explode', field: 'posten', keepEmpty: true }])).toEqual(rows);
  });
});

describe('rowsFromVars', () => {
  it('nimmt ein Einzelobjekt als eine Zeile — der Ausgang von ai_vision_extract', () => {
    expect(rowsFromVars({ beleg: { betrag: 42 } }, 'beleg', 'transform')).toEqual([{ betrag: 42 }]);
  });

  it('liest ein Unterfeld über den Punkt-Pfad', () => {
    expect(rowsFromVars({ antwort: { body: [{ a: 1 }] } }, 'antwort.body', 'transform')).toEqual([
      { a: 1 },
    ]);
  });

  it('benennt, was nicht als Tabelle durchgeht', () => {
    expect(() => rowsFromVars({ x: 'text' }, 'x', 'transform')).toThrow(/neither an array/);
  });
});

describe('Pfade in Feldern (Seite „Bücher", Google Books)', () => {
  // Shortened response from Google Books for 9780135957059 — the matching volume is not first.
  const items = [
    {
      id: 'a',
      volumeInfo: { title: 'Falsch', industryIdentifiers: [{ type: 'OTHER', identifier: 'X' }] },
    },
    {
      id: 'b',
      volumeInfo: {
        title: 'The Pragmatic Programmer',
        industryIdentifiers: [
          { type: 'ISBN_10', identifier: '0135957052' },
          { type: 'ISBN_13', identifier: '9780135957059' },
        ],
      },
    },
  ];

  it('explode auf einem Pfad setzt jedes Element an die Stelle des Arrays; filter liest den Pfad', () => {
    const out = applyTransform(items, [
      { op: 'explode', field: 'volumeInfo.industryIdentifiers' },
      {
        op: 'filter',
        field: 'volumeInfo.industryIdentifiers.identifier',
        operator: '==',
        value: '9780135957059',
      },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      id: 'b',
      volumeInfo: {
        title: 'The Pragmatic Programmer',
        industryIdentifiers: { type: 'ISBN_13', identifier: '9780135957059' },
      },
    });
    // Non-mutating: the input keeps its array.
    expect(Array.isArray(items[1]!.volumeInfo.industryIdentifiers)).toBe(true);
  });

  it('sort und dedupe lesen Pfade; eine Spalte mit Punkt im Namen hat Vorrang', () => {
    const rows = [{ v: { n: 2 } }, { v: { n: 1 } }, { v: { n: 2 } }];
    expect(
      applyTransform(rows, [{ op: 'sort', field: 'v.n', dir: 'asc' }]).map(
        (r) => (r.v as { n: number }).n
      )
    ).toEqual([1, 2, 2]);
    expect(applyTransform(rows, [{ op: 'dedupe', fields: ['v.n'] }])).toHaveLength(2);
    expect(
      applyTransform(
        [{ 'v.n': 'spalte', v: { n: 'pfad' } }],
        [{ op: 'filter', field: 'v.n', operator: '==', value: 'spalte' }]
      )
    ).toHaveLength(1);
  });

  it('ohne Punkt bleibt explode beim Verschmelzen in die Zeile', () => {
    expect(
      applyTransform([{ k: 1, tags: [{ t: 'a' }] }], [{ op: 'explode', field: 'tags' }])
    ).toEqual([{ k: 1, t: 'a' }]);
  });
});
