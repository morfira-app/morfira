import { describe, it, expect } from 'vitest';

import {
  normalizeFieldName,
  inferSchemaFromRows,
  inferSchemaFromColumns,
  sqlTypeToFieldType,
} from '../services/records/schema-infer.js';

/** Rows with the same value per column — shorthand for “enough rows, a clear type”. */
function rows(count: number, build: (i: number) => Record<string, unknown>) {
  return Array.from({ length: count }, (_, i) => build(i));
}

describe('normalizeFieldName', () => {
  it('macht aus einer Überschrift einen Token-tauglichen Identifier', () => {
    expect(normalizeFieldName('Kunden-Nr.')).toBe('kunden_nr');
    expect(normalizeFieldName('  Betrag in EUR  ')).toBe('betrag_in_eur');
  });

  it('transliteriert Umlaute und Akzente statt sie zu verwerfen', () => {
    expect(normalizeFieldName('Größe')).toBe('groesse');
    expect(normalizeFieldName('Änderung')).toBe('aenderung');
    expect(normalizeFieldName('Café')).toBe('cafe');
  });

  it('stellt einer führenden Ziffer einen Buchstaben voran', () => {
    expect(normalizeFieldName('2026 Umsatz')).toBe('f_2026_umsatz');
  });

  it('fällt bei einer leeren/zeichenlosen Überschrift auf einen Platzhalter zurück', () => {
    expect(normalizeFieldName('', 0)).toBe('feld_1');
    expect(normalizeFieldName('###', 2)).toBe('feld_3');
  });
});

describe('inferSchemaFromRows — Typen', () => {
  it('erkennt Text, Zahl, Boolean und ISO-Datum', () => {
    const result = inferSchemaFromRows(
      rows(10, (i) => ({
        Name: `Kunde ${i}`,
        Betrag: i * 10.5,
        Aktiv: i % 2 === 0,
        Datum: '2026-07-31',
      }))
    );
    const byName = Object.fromEntries(result.fields.map((f) => [f.name, f.type]));
    expect(byName).toEqual({ name: 'text', betrag: 'number', aktiv: 'boolean', datum: 'date' });
  });

  it('unterscheidet datetime von date', () => {
    const result = inferSchemaFromRows(rows(10, () => ({ Erfasst: '2026-07-31T08:15:00Z' })));
    expect(result.fields[0]!.type).toBe('datetime');
  });

  it('hält 1/0 für Zahlen, nicht für Booleans', () => {
    const result = inferSchemaFromRows(rows(10, (i) => ({ Anzahl: i % 2 })));
    expect(result.fields[0]!.type).toBe('number');
  });

  it('erkennt ja/nein als Boolean', () => {
    const result = inferSchemaFromRows(rows(10, (i) => ({ Bestaetigt: i % 2 ? 'ja' : 'nein' })));
    expect(result.fields[0]!.type).toBe('boolean');
  });

  it('behält den Originaltext als label', () => {
    const result = inferSchemaFromRows(rows(6, () => ({ 'Kunden-Nr.': 'A1' })));
    expect(result.fields[0]).toMatchObject({ name: 'kunden_nr', label: 'Kunden-Nr.' });
  });
});

describe('inferSchemaFromRows — verlustfrei im Zweifel', () => {
  // These two promises were REVERSED with ADR 0079: until then localized formats stayed
  // text, because validation would have rejected them. Now the inferrer proposes the type that
  // the transformation on import makes reachable — and passes the format along so that both
  // fit together. Without `sourceFormat` the proposal would be a trap.
  it('schlägt für deutsche Zahlformate `number` vor — samt der Umformung, die das trägt', () => {
    const result = inferSchemaFromRows(rows(10, () => ({ Betrag: '1.234,56 €' })));
    expect(result.fields[0]!.type).toBe('number');
    expect(result.fields[0]!.sourceFormat).toBe('de-number');
  });

  it('schlägt für TT.MM.JJJJ `date` vor — mit `de-date` als Herkunftsformat', () => {
    const result = inferSchemaFromRows(rows(10, () => ({ Faellig: '31.07.2026' })));
    expect(result.fields[0]!.type).toBe('date');
    expect(result.fields[0]!.sourceFormat).toBe('de-date');
  });

  it('bleibt bei Text, wenn zu viele Werte nicht umformbar sind', () => {
    // The threshold's protection: a column “Zahlungsziel” (payment term) in which the word
    // “sofort” (immediately) appears between dates. Exactly this case hit 89% in spike V1 — just below.
    // Enough distinct values so that the `select` detection does not apply (it takes precedence and
    // would be right here too — it is just not what this test checks).
    const werte = [
      ...Array.from({ length: 18 }, (_, i) => `${(i % 28) + 1}.0${(i % 9) + 1}.2026`),
      'sofort',
      'nach Absprache',
    ];
    const result = inferSchemaFromRows(werte.map((v) => ({ Zahlungsziel: v })));
    expect(result.fields[0]!.type).toBe('text');
    expect(result.fields[0]!.sourceFormat).toBeUndefined();
  });

  it('toleriert wenige Ausreißer, benennt sie aber', () => {
    // 19 numbers + 1 text = 95% ⇒ type number, with a hint about the one outlier.
    const data = rows(20, (i) => ({ Betrag: i === 19 ? 'k. A.' : i }));
    const result = inferSchemaFromRows(data);
    expect(result.fields[0]!.type).toBe('number');
    expect(result.notes.some((n) => n.field === 'betrag' && /1 of 20/.test(n.message))).toBe(true);
  });

  it('fällt bei gemischtem Inhalt auf Text zurück', () => {
    const data = rows(10, (i) => ({ Wert: i % 2 === 0 ? i : `frei ${i}` }));
    expect(inferSchemaFromRows(data).fields[0]!.type).toBe('text');
  });
});

describe('inferSchemaFromRows — Struktur', () => {
  it('schlägt select samt Optionen vor, wenn wenige Werte oft wiederkehren', () => {
    const status = ['offen', 'genehmigt', 'abgelehnt'];
    const result = inferSchemaFromRows(rows(30, (i) => ({ Status: status[i % 3] })));
    expect(result.fields[0]).toMatchObject({
      type: 'select',
      options: ['abgelehnt', 'genehmigt', 'offen'],
    });
  });

  it('macht aus lauter verschiedenen Werten keine Auswahl', () => {
    const result = inferSchemaFromRows(rows(30, (i) => ({ Titel: `Vorgang ${i}` })));
    expect(result.fields[0]!.type).toBe('text');
  });

  it('setzt required nur, wenn die Spalte nie leer ist', () => {
    const result = inferSchemaFromRows(
      rows(10, (i) => ({ Pflicht: `x${i}`, Optional: i === 3 ? '' : 'y' }))
    );
    const byName = Object.fromEntries(result.fields.map((f) => [f.name, f.required ?? false]));
    expect(byName).toEqual({ pflicht: true, optional: false });
  });

  it('schlägt einen keyField-Kandidaten vor, ohne ihn zu setzen', () => {
    const result = inferSchemaFromRows(rows(10, (i) => ({ Nummer: `RE-${i}`, Ort: 'Köln' })));
    expect(result.keyFieldCandidate).toBe('nummer');
    // The proposal is in `keyFieldCandidate` — the fields carry no marker.
    expect(result.fields.every((f) => !('unique' in f))).toBe(true);
  });

  it('leitet aus zu wenigen Zeilen keine Struktur ab', () => {
    const result = inferSchemaFromRows([{ Nummer: 'A' }, { Nummer: 'B' }]);
    expect(result.keyFieldCandidate).toBeUndefined();
    expect(result.fields[0]!.required).toBeUndefined();
  });

  it('nimmt die Vereinigung aller Spalten, nicht nur die der ersten Zeile', () => {
    const result = inferSchemaFromRows([{ a: 1 }, { a: 2, b: 'spät' }]);
    expect(result.fields.map((f) => f.name)).toEqual(['a', 'b']);
  });

  it('löst Namenskollisionen nach der Normalisierung auf', () => {
    const result = inferSchemaFromRows([{ 'Nr.': 1, Nr: 2 }]);
    expect(result.fields.map((f) => f.name)).toEqual(['nr', 'nr_2']);
  });

  it('meldet eine durchgehend leere Spalte, statt sie zu verschweigen', () => {
    const result = inferSchemaFromRows(rows(6, () => ({ Bemerkung: '' })));
    expect(result.fields[0]!.type).toBe('text');
    expect(result.notes.some((n) => n.field === 'bemerkung' && /empty/.test(n.message))).toBe(true);
  });

  it('kappt große Dateien und sagt es (keine stille Kappung)', () => {
    const result = inferSchemaFromRows(rows(1500, (i) => ({ Wert: `x${i}` })));
    expect(result.sampledRows).toBe(1000);
    expect(result.notes.some((n) => !n.field && /1500/.test(n.message))).toBe(true);
  });

  it('kommt mit einer leeren Datei klar', () => {
    expect(inferSchemaFromRows([])).toMatchObject({ fields: [], sampledRows: 0 });
  });
});

describe('inferSchemaFromColumns (fremde Tabelle)', () => {
  it('bildet die gängigen SQL-Typen der drei Dialekte ab', () => {
    expect(sqlTypeToFieldType('character varying')).toBe('text');
    expect(sqlTypeToFieldType('nvarchar')).toBe('text');
    expect(sqlTypeToFieldType('integer')).toBe('number');
    expect(sqlTypeToFieldType('numeric')).toBe('number');
    expect(sqlTypeToFieldType('money')).toBe('number');
    expect(sqlTypeToFieldType('boolean')).toBe('boolean');
    expect(sqlTypeToFieldType('bit')).toBe('boolean');
    expect(sqlTypeToFieldType('date')).toBe('date');
    expect(sqlTypeToFieldType('timestamp without time zone')).toBe('datetime');
  });

  it('fällt bei unbekannten Typen verlustfrei auf Text zurück', () => {
    expect(sqlTypeToFieldType('geometry')).toBe('text');
    expect(sqlTypeToFieldType('jsonb')).toBe('text');
  });

  it('normalisiert die Spaltennamen und sagt, was die Typinformation nicht hergibt', () => {
    const result = inferSchemaFromColumns([
      { name: 'Kunden-Nr', dataType: 'integer' },
      { name: 'bezeichnung', dataType: 'text' },
    ]);
    expect(result.fields).toEqual([
      { name: 'kunden_nr', label: 'Kunden-Nr', type: 'number' },
      { name: 'bezeichnung', label: 'bezeichnung', type: 'text' },
    ]);
    expect(result.notes.some((n) => /Required fields/.test(n.message))).toBe(true);
  });
});
