// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  deleteColumn,
  deleteRow,
  insertColumn,
  insertRow,
  isDelimiterRow,
  moveRow,
  parseTable,
  serializeTable,
  setAlign,
  setCell,
  splitRow,
  tableFromTsv,
  tableLength,
} from '../table-model.js';

const QUELLE = [
  '| Ziegel | Preis |',
  '| --- | ---: |',
  '| Rot | 12,50 |',
  '| Anthrazit | 14 |',
].join('\n');

describe('Tabellen lesen', () => {
  it('zerlegt Zeilen in Zellen — maskierte Striche und Code trennen nicht', () => {
    expect(splitRow('| a | b |')).toEqual(['a', 'b']);
    expect(splitRow('a | b')).toEqual(['a', 'b']);
    expect(splitRow('| a \\| b | `x|y` |')).toEqual(['a | b', '`x|y`']);
  });

  it('erkennt die Trennzeile und die Ausrichtung', () => {
    expect(isDelimiterRow('| --- | :-: |')).toBe(true);
    expect(isDelimiterRow('| a | b |')).toBe(false);
    expect(parseTable(QUELLE)?.align).toEqual([null, 'right']);
  });

  it('ergänzt fehlende Zellen, statt die Zeile zu verlieren', () => {
    const m = parseTable('| a | b |\n| - | - |\n| nur eine |');
    expect(m?.rows).toEqual([['nur eine', '']]);
  });

  it('ohne Trennzeile ist es keine Tabelle', () => {
    expect(parseTable('| a | b |\n| c | d |')).toBeNull();
    expect(tableLength(['| a | b |', '| c | d |'], 0)).toBe(0);
  });

  it('die Tabelle endet an der Leerzeile', () => {
    expect(tableLength([...QUELLE.split('\n'), '', 'Text'], 0)).toBe(4);
  });
});

describe('Tabellen schreiben', () => {
  it('Lesen und Schreiben ergibt eine gleich breite, wieder lesbare Tabelle', () => {
    const m = parseTable(QUELLE)!;
    const text = serializeTable(m);
    expect(text.split('\n')[0]).toBe('| Ziegel    | Preis |');
    expect(text.split('\n')[1]).toBe('| --------- | ----: |');
    expect(text.split('\n')[2]).toBe('| Rot       | 12,50 |');
    expect(parseTable(text)).toEqual(m);
  });

  it('maskiert Striche im Zellentext und ersetzt Zeilenumbrüche', () => {
    const m = setCell(parseTable(QUELLE)!, 0, 0, 'Rot | matt\nzweite Zeile');
    const text = serializeTable(m);
    expect(text).toContain('Rot \\| matt zweite Zeile');
    expect(parseTable(text)?.rows[0]?.[0]).toBe('Rot | matt zweite Zeile');
  });
});

describe('Tabellen ändern', () => {
  const m = parseTable(QUELLE)!;
  it('Zeilen einfügen, löschen, verschieben', () => {
    expect(insertRow(m, 1).rows).toEqual([
      ['Rot', '12,50'],
      ['', ''],
      ['Anthrazit', '14'],
    ]);
    expect(deleteRow(m, 0).rows).toEqual([['Anthrazit', '14']]);
    expect(moveRow(m, 0, 1).rows[0]).toEqual(['Anthrazit', '14']);
    expect(moveRow(m, 0, -1)).toBe(m);
  });
  it('Spalten einfügen und löschen — die letzte Spalte bleibt', () => {
    const mehr = insertColumn(m, 1, 'Lager');
    expect(mehr.header).toEqual(['Ziegel', 'Lager', 'Preis']);
    expect(mehr.align).toEqual([null, null, 'right']);
    expect(mehr.rows[0]).toEqual(['Rot', '', '12,50']);
    expect(deleteColumn(mehr, 1)).toEqual(m);
    const eine = deleteColumn(m, 0);
    expect(deleteColumn(eine, 0)).toBe(eine);
  });
  it('Kopfzelle über Zeile −1, Ausrichtung je Spalte', () => {
    expect(setCell(m, -1, 1, 'Netto').header).toEqual(['Ziegel', 'Netto']);
    expect(serializeTable(setAlign(m, 0, 'center')).split('\n')[1]).toContain(':-------:');
  });
});

describe('Zellen aus Excel', () => {
  it('Tabulator-Text wird eine Tabelle, die erste Zeile der Kopf', () => {
    const m = tableFromTsv('Artikel\tMenge\r\nZiegel\t400\r\nLatten\t\r\n');
    expect(m?.header).toEqual(['Artikel', 'Menge']);
    expect(m?.rows).toEqual([
      ['Ziegel', '400'],
      ['Latten', ''],
    ]);
  });
  it('eine einzelne Zeile oder gewöhnlicher Text ist keine Tabelle', () => {
    expect(tableFromTsv('a\tb')).toBeNull();
    expect(tableFromTsv('erste Zeile\nzweite Zeile')).toBeNull();
  });
});
