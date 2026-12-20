import { describe, it, expect } from 'vitest';
import {
  LEGACY_ROWS_FIELD,
  collectFileRefs,
  readVarPath,
  sanitizeTaskReturn,
  taskFieldValue,
  taskFieldsOf,
  taskOutputValues,
  type TaskField,
} from '../aufgaben-vertrag.js';

const vars = {
  angebot: { nr: 'A-17', kunde: 'Meier', summe: 1200, positionen: [{ artikel: 'Ziegel' }] },
  pdf: { fileRef: 'f-1', filename: 'angebot.pdf', mimeType: 'application/pdf', size: 10 },
};
const fields: TaskField[] = [
  { key: 'kunde', mode: 'show', from: 'angebot.kunde' },
  { key: 'summe', mode: 'edit', type: 'number', from: 'angebot.summe', min: 0 },
  { key: 'rabatt', mode: 'fill', type: 'number', required: true, max: 15 },
  { key: 'status', mode: 'fill', type: 'select', options: ['ok', 'nachfragen'] },
  { key: 'anlage', mode: 'fill', type: 'file' },
  {
    key: 'positionen',
    mode: 'edit',
    type: 'rows',
    from: 'angebot.positionen',
    allowAddRows: false,
    columns: [{ key: 'menge', additional: true, inputType: 'number' }],
  },
];
const bekannt = new Set(['f-9']);
const opts = { checkCells: true, knownFile: (r: string) => bekannt.has(r) };

describe('aufgaben-vertrag', () => {
  it('liest Punkt-Pfade nur über eigene Eigenschaften', () => {
    expect(readVarPath(vars, 'angebot.kunde')).toBe('Meier');
    expect(readVarPath(vars, 'angebot.positionen.0.artikel')).toBe('Ziegel');
    expect(readVarPath(vars, 'angebot.__proto__')).toBeUndefined();
    expect(readVarPath(vars, 'angebot.constructor')).toBeUndefined();
  });

  it('Ausgangswerte: show/edit aus dem Lauf, fill leer', () => {
    expect(taskFieldValue(fields[0]!, vars)).toBe('Meier');
    expect(taskFieldValue(fields[1]!, vars)).toBe(1200);
    expect(taskFieldValue(fields[2]!, vars)).toBeNull();
  });

  it('ohne Vertrag ist der Schritt ein Raster-Feld', () => {
    expect(taskFieldsOf({ inputKey: 'zeilen', allowAddRows: false })).toEqual([
      { key: LEGACY_ROWS_FIELD, mode: 'edit', type: 'rows', from: 'zeilen', allowAddRows: false },
    ]);
  });

  it('nimmt nur edit/fill an, prüft Typen und Pflicht, bereinigt Raster', () => {
    const res = sanitizeTaskReturn(
      fields,
      vars,
      {
        kunde: 'Fremd',
        summe: '1100',
        rabatt: '5',
        status: 'ok',
        anlage: { fileRef: 'f-9', filename: 'x.pdf', mimeType: 'application/pdf', size: 3 },
        positionen: [{ __row: 0, artikel: 'Gold', menge: '4' }],
        geheim: 1,
      },
      opts
    );
    expect(res.issues).toEqual([]);
    expect(taskOutputValues(fields, res.values)).toEqual({
      summe: 1100,
      rabatt: 5,
      status: 'ok',
      anlage: { fileRef: 'f-9', filename: 'x.pdf', mimeType: 'application/pdf', size: 3 },
      positionen: [{ artikel: 'Ziegel', menge: 4 }],
    });
  });

  it('meldet Pflicht, Grenzen, Auswahl, fremde Datei und Raster-Verstöße', () => {
    const res = sanitizeTaskReturn(
      fields,
      vars,
      {
        summe: -1,
        rabatt: 99,
        status: 'erfunden',
        anlage: { fileRef: 'f-1', filename: 'a', mimeType: 'x', size: 1 },
        positionen: [{ __row: 0 }, { artikel: 'neu' }],
      },
      opts
    );
    expect(res.issues).toEqual([
      { code: 'field', key: 'summe', error: 'min' },
      { code: 'field', key: 'rabatt', error: 'max' },
      { code: 'field', key: 'status', error: 'option' },
      { code: 'field', key: 'anlage', error: 'file' },
      { code: 'rows', key: 'positionen', issue: { code: 'add_not_allowed', row: 1 } },
    ]);
  });

  it('eine Datei kommt nur als Verweis, nie als Inhalt', () => {
    const res = sanitizeTaskReturn(
      fields,
      vars,
      { rabatt: 1, anlage: { base64: 'QUJD', mimeType: 'application/pdf', fileRef: 'f-9' } },
      opts
    );
    expect(res.issues).toEqual([{ code: 'field', key: 'anlage', error: 'file' }]);
  });

  it('Entwurf: keine Pflichtprüfung, aber Bereinigung', () => {
    const res = sanitizeTaskReturn(fields, vars, {}, { ...opts, checkCells: false });
    expect(res.issues).toEqual([]);
    expect(res.values['rabatt']).toBeNull();
  });

  it('findet Datei-Verweise in tiefen Werten', () => {
    expect([...collectFileRefs({ a: [vars.pdf, { b: vars.pdf }] })]).toEqual(['f-1']);
  });
});

describe('Zurückgeben ohne Pflichtfelder (Demo-Befund EA4)', () => {
  const pflichtig: TaskField[] = [
    { key: 'rabatt', mode: 'fill', type: 'number', required: true, max: 15 },
    { key: 'aufmass', mode: 'fill', type: 'file', required: true },
    {
      key: 'pos',
      mode: 'fill',
      type: 'rows',
      columns: [{ key: 'menge', additional: true, inputType: 'number', required: true }],
    },
  ];
  const leer = { rabatt: '', aufmass: null, pos: [{ menge: '' }] };

  it('die Freigabe verlangt jedes Pflichtfeld', () => {
    const res = sanitizeTaskReturn(pflichtig, {}, leer, opts);
    expect(res.issues.map((i) => i.key).sort()).toEqual(['aufmass', 'pos', 'rabatt']);
  });

  it('die Rückgabe verlangt keines', () => {
    const res = sanitizeTaskReturn(pflichtig, {}, leer, { ...opts, pflichtfelder: false });
    expect(res.issues).toEqual([]);
  });

  it('was bei der Rückgabe eingetragen ist, gilt trotzdem — Rabatt 20 bleibt zu hoch', () => {
    const res = sanitizeTaskReturn(
      pflichtig,
      {},
      { ...leer, rabatt: '20' },
      {
        ...opts,
        pflichtfelder: false,
      }
    );
    expect(res.issues).toEqual([{ code: 'field', key: 'rabatt', error: 'max' }]);
  });
});
