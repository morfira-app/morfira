import { describe, it, expect } from 'vitest';
import { optionsFromValue } from '../features/elements/table/table-edit.js';

/**
 * `optionsSource` must read the rows that a **real** source publishes.
 *
 * Until now it read `.value`. A table, however, registers the **selected row** there
 * (`TableElement`: `value: selectedRows[0] ?? null`, the list is under `rows`), and the
 * frame of every other element with a data source does the same (ADR 0117: `value` = first
 * row, `rows` = all). With a real source, **zero** options came out.
 *
 * It was not noticed because the existing test built the context by hand —
 * `elements: { stati: { value: [ …rows… ] } }`. No element produces this state.
 * The same mistake as twice before on this day: the check stood on the wrong side
 * of the boundary.
 */

const SRC = { ref: 'modelle', valueField: 'name', labelField: 'name' };
const ZEILEN = [{ name: 'gpt-4o' }, { name: 'claude-opus' }];

describe('optionsFromValue: die Gestalten einer echten Quelle', () => {
  it('liest die Zeilen einer Tabelle — auch ohne Auswahl', () => {
    // Exactly what `TableElement` registers as long as nobody has clicked a row.
    const wert = { value: null, _type: 'table', selectedRows: [], rows: ZEILEN };
    expect(optionsFromValue(wert, SRC).map((o) => o.value)).toEqual(['gpt-4o', 'claude-opus']);
  });

  it('lässt sich von einer Auswahl nicht beirren', () => {
    // With a selection, `value` holds a single row. The options list must not shrink
    // to one entry because of that — it describes the offer, not the choice.
    const wert = { value: ZEILEN[0], _type: 'table', selectedRows: [ZEILEN[0]], rows: ZEILEN };
    expect(optionsFromValue(wert, SRC)).toHaveLength(2);
  });

  it('nimmt den Rahmen jedes Elements mit Datenquelle (ADR 0117)', () => {
    expect(optionsFromValue({ value: ZEILEN[0], rows: ZEILEN }, SRC)).toHaveLength(2);
  });

  it('bleibt bei den bisherigen Gestalten', () => {
    expect(optionsFromValue(ZEILEN, SRC)).toHaveLength(2); // raw array
    expect(optionsFromValue({ value: ZEILEN }, SRC)).toHaveLength(2); // array under `value`
  });

  it('ist weiter tolerant gegen Unbrauchbares', () => {
    expect(optionsFromValue(null, SRC)).toEqual([]);
    expect(optionsFromValue({ value: null, rows: null }, SRC)).toEqual([]);
    expect(optionsFromValue('nichts', SRC)).toEqual([]);
  });
});
