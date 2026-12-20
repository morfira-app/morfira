import { describe, it, expect } from 'vitest';
import { buildRecordWhere } from '../services/records/record-query.js';

/**
 * ADR 0137 — the last finding of the chain. Filters work on `data->>'field'`; but `record_key` is
 * in a column of its own. “Show exactly this one record” — the basic pattern of every
 * detail dialog — could therefore not be expressed, and whoever tried got **an empty list without an
 * error**: the popup showed “No data”.
 *
 * Two independent parties got it wrong in the same way: the build assistant and the human who
 * worded the task. When both make the same assumption, it is obvious enough.
 */
describe('Der Datensatz-Schlüssel ist filterbar', () => {
  it('filtert auf die Spalte, nicht auf ein Datenfeld — der echte Fall', () => {
    const values: unknown[] = [];
    const [klausel] = buildRecordWhere({ record_key: '1' }, undefined, values);
    expect(klausel).toBe('record_key = $1');
    expect(values).toEqual(['1']);
  });

  it('lässt gewöhnliche Felder unberührt', () => {
    const values: unknown[] = [];
    const [klausel] = buildRecordWhere({ kategorie: 'Serie' }, undefined, values);
    expect(klausel).toBe('data->>$1 = $2');
    expect(values).toEqual(['kategorie', 'Serie']);
  });

  it('mischt beide in einer Abfrage', () => {
    const values: unknown[] = [];
    const klauseln = buildRecordWhere({ record_key: '7', disk: 'BluRay' }, undefined, values);
    expect(klauseln).toEqual(['record_key = $1', 'data->>$2 = $3']);
    expect(values).toEqual(['7', 'disk', 'BluRay']);
  });

  it('gilt auch für den Operator-Filter `eq`', () => {
    const values: unknown[] = [];
    const [klausel] = buildRecordWhere(undefined, [{ field: 'record_key', op: 'eq', value: '3' }], values);
    expect(klausel).toBe('record_key = $1');
  });

  it('gilt auch für `ne`', () => {
    const values: unknown[] = [];
    const [klausel] = buildRecordWhere(undefined, [{ field: 'record_key', op: 'ne', value: '3' }], values);
    expect(klausel).toBe('record_key IS DISTINCT FROM $1');
  });

  it('bindet den Spaltennamen NICHT als Wert', () => {
    // A bound column name would be a literal — the query then compared two constants and
    // always returned nothing. Exactly that difference was the error.
    const values: unknown[] = [];
    buildRecordWhere({ record_key: '1' }, undefined, values);
    expect(values).not.toContain('record_key');
  });

  it('behandelt ein Datenfeld namens record_key wie den Schlüssel', () => {
    // The deliberate edge case (named in the ADR): whoever names a payload field like that no
    // longer reaches it via `filters`. The key takes precedence — it is the identity of the record.
    const values: unknown[] = [];
    expect(buildRecordWhere({ record_key: 'x' }, undefined, values)[0]).toBe('record_key = $1');
  });
});
