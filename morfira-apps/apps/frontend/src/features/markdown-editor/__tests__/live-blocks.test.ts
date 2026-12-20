// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { scanBlocks } from '../live-blocks.js';

/**
 * Blocks of the live preview (ADR 0520): what counts as a table, embed and properties header —
 * the ranges must be character-exact, otherwise the grid replaces the wrong text.
 */
describe('scanBlocks', () => {
  const DOC = [
    '---',
    'status: offen',
    '---',
    '# Titel',
    '',
    '| A | B |',
    '| - | - |',
    '| 1 | 2 |',
    '',
    '![[plan.png|320]]',
    '',
    '![[Kundenstamm#Adresse]]',
    '',
    '```',
    '| kein | Raster |',
    '| - | - |',
    '![[auch.png]]',
    '```',
    'Text ![[mitten.png]] im Satz',
  ].join('\n');
  const blocks = scanBlocks(DOC);

  it('findet Kopf, Tabelle und Einbettungen in Reihenfolge — nichts im Codeblock, nichts mitten im Satz', () => {
    expect(blocks.map((b) => b.type)).toEqual(['frontmatter', 'table', 'embed', 'embed']);
  });

  it('die Strecken stimmen zeichengenau', () => {
    const [kopf, tabelle, bild] = blocks;
    expect(DOC.slice(kopf!.from, kopf!.to)).toBe('---\nstatus: offen\n---');
    expect(DOC.slice(tabelle!.from, tabelle!.to)).toBe('| A | B |\n| - | - |\n| 1 | 2 |');
    expect(DOC.slice(bild!.from, bild!.to)).toBe('![[plan.png|320]]');
  });

  it('eine Datei hat eine Endung und kann eine Breite tragen; ohne Endung ist es eine Notiz', () => {
    const [, , bild, notiz] = blocks;
    expect(bild).toMatchObject({ target: 'plan.png', width: 320, file: true });
    expect(notiz).toMatchObject({ target: 'Kundenstamm', section: 'Adresse', file: false, width: null });
  });

  it('ohne Trennzeile ist es keine Tabelle; die Tabelle endet an der Zeile ohne Strich', () => {
    expect(scanBlocks('| a | b |\n| c | d |')).toEqual([]);
    const doc = '| a | b |\n| - | - |\n| 1 | 2 |\nText danach';
    const [t] = scanBlocks(doc);
    expect(doc.slice(t!.from, t!.to)).toBe('| a | b |\n| - | - |\n| 1 | 2 |');
  });

  it('ein leerer Kopf ist auch ein Kopf', () => {
    expect(scanBlocks('---\n---\nText')[0]).toMatchObject({ type: 'frontmatter', from: 0, to: 7 });
  });
});
