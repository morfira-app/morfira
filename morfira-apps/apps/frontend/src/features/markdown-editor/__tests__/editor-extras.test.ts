import { describe, it, expect } from 'vitest';
import { asBlockInsert, findSlash, matchSlash, smartPaste } from '../editor-extras.js';

const ctx = { hasSelection: false, multiLine: false, inCode: false };

describe('Schrägstrich-Menü', () => {
  it('öffnet am Zeilenanfang und nach einem Leerzeichen — nicht mitten im Wort oder in einer Adresse', () => {
    expect(findSlash('/tab')).toEqual({ offset: 0, query: 'tab' });
    expect(findSlash('Text /')).toEqual({ offset: 5, query: '' });
    expect(findSlash('und/oder')).toBeNull();
    expect(findSlash('https://x.de/pfad')).toBeNull();
  });
  it('Anfang der Bezeichnung vor Suchwort vor Treffer im Wort', () => {
    const items = [
      { label: 'Nummerierte Liste', keywords: 'ordered' },
      { label: 'Tabelle', keywords: 'table' },
      { label: 'Aufgabe', keywords: 'task' },
    ];
    expect(matchSlash(items, 'ta').map((i) => i.label)).toEqual(['Tabelle', 'Aufgabe']);
    expect(matchSlash(items, 'list').map((i) => i.label)).toEqual(['Nummerierte Liste']);
    expect(matchSlash(items, '')).toHaveLength(3);
  });
});

describe('intelligentes Einfügen', () => {
  it('formatierter Text wird Markdown', () => {
    expect(smartPaste({ html: '<p>Das ist <b>wichtig</b>.</p>', text: 'Das ist wichtig.' }, ctx)).toEqual({
      kind: 'insert',
      text: 'Das ist **wichtig**.',
    });
  });
  it('Zellen aus Excel werden eine Tabelle', () => {
    const r = smartPaste({ html: '', text: 'A\tB\n1\t2\n' }, ctx);
    expect(r?.kind === 'insert' ? r.text.split('\n')[0] : '').toBe('| A   | B   |');
  });
  it('eine Adresse auf markiertem Text wird ein Link — nicht über mehrere Zeilen', () => {
    const clip = { html: '', text: 'https://example.org/a' };
    expect(smartPaste(clip, { ...ctx, hasSelection: true })).toEqual({ kind: 'link', url: 'https://example.org/a' });
    expect(smartPaste(clip, { ...ctx, hasSelection: true, multiLine: true })).toBeNull();
    expect(smartPaste(clip, ctx)).toBeNull();
  });
  it('gewöhnlicher Text, Kopien aus einem Editor und alles im Code bleiben, wie sie sind', () => {
    expect(smartPaste({ html: '', text: 'nur Text' }, ctx)).toBeNull();
    expect(smartPaste({ html: '<div><span>## Titel</span></div>', text: '## Titel' }, ctx)).toBeNull();
    expect(smartPaste({ html: '<b>x</b>', text: 'x' }, { ...ctx, inCode: true })).toBeNull();
  });
  it('ein Block bekommt Abstand zum Text davor und dahinter', () => {
    expect(asBlockInsert('Satz', 4, 4, '| a |\n| - |')).toBe('\n\n| a |\n| - |');
    expect(asBlockInsert('Satz\n', 5, 5, '## Titel')).toBe('## Titel');
    expect(asBlockInsert('AB', 1, 1, '- x\n- y')).toBe('\n\n- x\n- y\n\n');
    expect(asBlockInsert('Satz ', 5, 5, 'Wort')).toBe('Wort');
  });
});
