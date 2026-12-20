import { describe, it, expect } from 'vitest';
import {
  INTERACTION_ROW_MARK,
  checkInteractionCell,
  markInteractionRows,
  sanitizeInteractionReturn,
  unmarkInteractionRows,
  type InteractionColumnRule,
} from '../interaktion-rueckgabe.js';

const columns: InteractionColumnRule[] = [
  { key: 'name', editable: false, inputType: 'text', required: false },
  { key: 'betrag', editable: false, inputType: 'number', required: false },
  { key: 'rabatt', editable: true, inputType: 'number', required: true, min: 0, max: 15 },
  {
    key: 'status',
    editable: true,
    inputType: 'select',
    required: false,
    options: ['ok', 'nachfragen'],
  },
  { key: 'erledigt', editable: true, inputType: 'checkbox', required: false },
];
const input = [
  { name: 'A', betrag: 1000 },
  { name: 'B', betrag: 50 },
];
const all = { allowAddRows: true, allowDeleteRows: true, checkCells: true };

describe('checkInteractionCell', () => {
  it('prüft Pflicht, Zahl, Grenzen und Auswahlwerte', () => {
    const rabatt = columns[2]!;
    const status = columns[3]!;
    expect(checkInteractionCell(rabatt, '')).toBe('required');
    expect(checkInteractionCell(rabatt, 'x')).toBe('number');
    expect(checkInteractionCell(rabatt, -1)).toBe('min');
    expect(checkInteractionCell(rabatt, 16)).toBe('max');
    expect(checkInteractionCell(rabatt, 10)).toBeNull();
    expect(checkInteractionCell(status, 'erfunden')).toBe('option');
    expect(checkInteractionCell(status, 'ok')).toBeNull();
    expect(checkInteractionCell(status, '')).toBeNull();
  });

  it('ein Muster gilt für den ganzen Wert, ein kaputtes blockiert nicht', () => {
    const plz = { key: 'plz', editable: true, inputType: 'text', required: false } as const;
    expect(checkInteractionCell({ ...plz, pattern: '\\d{5}' }, '1234')).toBe('pattern');
    expect(checkInteractionCell({ ...plz, pattern: '\\d{5}' }, '12345')).toBeNull();
    expect(checkInteractionCell({ ...plz, pattern: '(' }, 'egal')).toBeNull();
  });
});

describe('sanitizeInteractionReturn', () => {
  it('nimmt Nur-Lese-Werte aus der Eingabe, nicht aus der Anfrage', () => {
    const submitted = [
      { [INTERACTION_ROW_MARK]: 0, name: 'A', betrag: 1, rabatt: 5 },
      { [INTERACTION_ROW_MARK]: 1, name: 'Fremd', betrag: 50, rabatt: '3', status: 'ok' },
    ];
    const { rows, issues } = sanitizeInteractionReturn(input, submitted, columns, all);
    expect(issues).toEqual([]);
    expect(unmarkInteractionRows(rows)).toEqual([
      { name: 'A', betrag: 1000, rabatt: 5 },
      { name: 'B', betrag: 50, rabatt: 3, status: 'ok' },
    ]);
  });

  it('eine neue Zeile bringt nur bearbeitbare Felder mit', () => {
    const { rows, issues } = sanitizeInteractionReturn(
      input,
      [...markInteractionRows(input).map((r) => ({ ...r, rabatt: 1 })), { name: 'X', rabatt: 2 }],
      columns,
      all
    );
    expect(issues).toEqual([]);
    expect(rows[2]).toEqual({ rabatt: 2, status: '', erledigt: false });
  });

  it('unbekannte Felder fallen weg', () => {
    const { rows } = sanitizeInteractionReturn(
      input,
      [{ [INTERACTION_ROW_MARK]: 0, rabatt: 1, geheim: 'x' }],
      columns,
      all
    );
    expect(rows[0]).not.toHaveProperty('geheim');
  });

  it('meldet Hinzufügen und Löschen ohne Erlaubnis', () => {
    const strict = { allowAddRows: false, allowDeleteRows: false, checkCells: false };
    const { issues } = sanitizeInteractionReturn(
      input,
      [{ [INTERACTION_ROW_MARK]: 0, rabatt: 1 }, { rabatt: 2 }],
      columns,
      strict
    );
    expect(issues).toEqual([
      { code: 'add_not_allowed', row: 1 },
      { code: 'delete_not_allowed', missing: [1] },
    ]);
  });

  it('meldet fremde und doppelte Herkunft', () => {
    const { issues } = sanitizeInteractionReturn(
      input,
      [
        { [INTERACTION_ROW_MARK]: 0, rabatt: 1 },
        { [INTERACTION_ROW_MARK]: 0, rabatt: 1 },
        { [INTERACTION_ROW_MARK]: 7, rabatt: 1 },
        { [INTERACTION_ROW_MARK]: '1', rabatt: 1 },
        'keine Zeile',
      ],
      columns,
      all
    );
    expect(issues.map((i) => i.code)).toEqual([
      'duplicate_row',
      'unknown_row',
      'unknown_row',
      'row_not_object',
    ]);
  });

  it('meldet ungültige Zellen mit Fundstelle, nur wenn geprüft wird', () => {
    const submitted = [{ [INTERACTION_ROW_MARK]: 0, rabatt: 99, status: 'erfunden' }];
    const checked = sanitizeInteractionReturn(input, submitted, columns, all);
    expect(checked.issues).toEqual([
      { code: 'cell', row: 0, key: 'rabatt', error: 'max' },
      { code: 'cell', row: 0, key: 'status', error: 'option' },
    ]);
    const draft = sanitizeInteractionReturn(input, submitted, columns, {
      ...all,
      checkCells: false,
    });
    expect(draft.issues).toEqual([]);
  });

  it('keine Liste ist ein Befund', () => {
    expect(sanitizeInteractionReturn(input, { rows: [] }, columns, all).issues).toEqual([
      { code: 'not_rows' },
    ]);
  });
});
