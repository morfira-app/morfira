// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  cleanSectionName,
  freeTitle,
  linkTargets,
  pagesIn,
  sectionsOf,
  type NotebookEntry,
} from '../notebook-model.js';

/** The notebook's model (ADR 0380): sections from folders, pages per section, free titles. */

const e = (title: string, folder: string | null): NotebookEntry => ({
  id: title,
  title,
  folder,
  visibility: 'shared',
  owner: null,
  updatedAt: null,
});

describe('sectionsOf', () => {
  it('bringt Zwischenebenen mit und steht in Baum-Reihenfolge', () => {
    const s = sectionsOf([
      e('a', 'Kunden/Meier'),
      e('b', 'Kunden/Ahrens'),
      e('c', 'Angebote'),
      e('d', null),
    ]);
    expect(s.map((x) => [x.path, x.depth, x.count])).toEqual([
      ['Angebote', 0, 1],
      ['Kunden', 0, 0],
      ['Kunden/Ahrens', 1, 1],
      ['Kunden/Meier', 1, 1],
    ]);
    expect(s[3]!.name).toBe('Meier');
  });

  it('ohne Ordner: keine Abschnitte (alles liegt oben)', () => {
    expect(sectionsOf([e('x', null)])).toEqual([]);
  });
});

describe('pagesIn', () => {
  it('nur direkte Seiten des Abschnitts, nach Titel ohne Groß/Klein', () => {
    const all = [e('beta', 'K'), e('Alpha', 'K'), e('gamma', 'K/Unter'), e('oben', null)];
    expect(pagesIn(all, 'K').map((x) => x.title)).toEqual(['Alpha', 'beta']);
    expect(pagesIn(all, null).map((x) => x.title)).toEqual(['oben']);
  });
});

describe('freeTitle', () => {
  it('zählt hoch, bis der Titel frei ist — ohne Groß/Klein', () => {
    expect(freeTitle([], 'Neue Seite')).toBe('Neue Seite');
    expect(freeTitle([e('neue seite', null), e('Neue Seite 2', 'X')], 'Neue Seite')).toBe(
      'Neue Seite 3'
    );
  });
});

describe('cleanSectionName', () => {
  it('räumt Schrägstriche und Leerraum auf, lehnt Leeres und Pfad-Sprünge ab', () => {
    expect(cleanSectionName(' /Kunden / Meier/ ')).toBe('Kunden/Meier');
    expect(cleanSectionName('  ')).toBeNull();
    expect(cleanSectionName('../Personal')).toBeNull();
  });
});

const p = (title: string, position: number | null = null, indent = 0): NotebookEntry => ({
  ...e(title, 'K'),
  position,
  indent,
});

describe('Ordnung (Phase 3)', () => {
  it('angelegte Abschnitte stehen auch leer da, Geschwister nach Platz', () => {
    const s = sectionsOf(
      [e('a', 'Kunden/Meier')],
      [
        { path: 'Ideen', position: 0 },
        { path: 'Kunden', position: 1 },
        { path: 'Kunden/Leer', position: null },
      ]
    );
    expect(s.map((x) => x.path)).toEqual(['Ideen', 'Kunden', 'Kunden/Leer', 'Kunden/Meier']);
    expect(s.find((x) => x.path === 'Ideen')!.count).toBe(0);
  });

  it('Seiten: geordnete nach Platz, dann der Rest nach Titel', () => {
    expect(pagesIn([p('Z', 1), p('A'), p('Y', 0), p('B')], 'K').map((x) => x.title)).toEqual([
      'Y',
      'Z',
      'A',
      'B',
    ]);
  });
});

describe('linkTargets — wohin ein Verweis führt (Core ADR-076)', () => {
  const seiten = [
    { id: 'ks', title: 'Kundenservice', aliases: ['KS', 'Support'] },
    { id: 'z', title: 'Zeta', aliases: ['X'] },
    { id: 'a', title: 'Anton', aliases: ['X'] },
    { id: 'eigen', title: 'Support' },
  ];

  it('ein Alias führt zur Seite, groß und klein ist eins', () => {
    expect(linkTargets(seiten).get('ks')).toBe('ks');
  });

  it('der Titel gewinnt gegen einen gleichlautenden Alias', () => {
    expect(linkTargets(seiten).get('support')).toBe('eigen');
  });

  it('zwei Träger desselben Alias: der erste nach Titel, nicht der erste der Liste', () => {
    expect(linkTargets(seiten).get('x')).toBe('a');
  });

  it('ohne Aliase bleibt es bei den Titeln', () => {
    expect([...linkTargets([{ id: '1', title: 'Eins' }]).entries()]).toEqual([['eins', '1']]);
  });
});
