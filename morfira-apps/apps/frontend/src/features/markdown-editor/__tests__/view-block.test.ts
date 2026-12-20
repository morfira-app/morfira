// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { parseViewSpec, setViewValue, viewBlockTemplate, viewCellText } from '../view-block.js';
import { scanBlocks } from '../live-blocks.js';

describe('Live-Daten-Block (ADR 0520)', () => {
  it('liest App, Ansicht, Menge, Spalten und Sortierung — deutsch oder englisch', () => {
    expect(parseViewSpec('app: dach\nansicht: auftraege.offene\nzeilen: 5\nfelder: kunde, betrag\nsortierung: betrag absteigend')).toEqual({
      app: 'dach',
      view: 'auftraege.offene',
      rows: 5,
      fields: ['kunde', 'betrag'],
      sort: { field: 'betrag', dir: 'desc' },
    });
    expect(parseViewSpec('view: a.b\nrows: 999\nsort: name')).toMatchObject({
      view: 'a.b',
      rows: 50,
      sort: { field: 'name', dir: 'asc' },
    });
  });

  it('die Vorlage ist ein gewöhnlicher Codeblock, und das Notizbuch erkennt ihn', () => {
    const doc = `Text\n\n${viewBlockTemplate('auftraege.offene')}\n\nEnde`;
    const [block] = scanBlocks(doc);
    expect(block).toMatchObject({ type: 'view' });
    expect(doc.slice(block!.from, block!.to)).toBe(viewBlockTemplate('auftraege.offene'));
    expect(block && block.type === 'view' ? block.spec.view : '').toBe('auftraege.offene');
  });

  it('ein Block ohne schließenden Zaun und ein anderer Codeblock sind keine Ansicht', () => {
    expect(scanBlocks('```morfira-ansicht\nansicht: a.b\n')).toEqual([]);
    expect(scanBlocks('```sql\nSELECT 1\n```')).toEqual([]);
  });

  it('setzt die Ansicht, ohne die übrigen Zeilen anzufassen', () => {
    const block = viewBlockTemplate();
    expect(setViewValue(block, 'ansicht', 'kunden.liste')).toBe(viewBlockTemplate('kunden.liste'));
    expect(setViewValue(block, 'app', 'dach').split('\n')[1]).toBe('app: dach');
  });

  it('Zellen werden lesbarer Text', () => {
    expect(viewCellText(null)).toBe('');
    expect(viewCellText(12.5)).toBe('12.5');
    expect(viewCellText({ a: 1 })).toBe('{"a":1}');
  });
});
