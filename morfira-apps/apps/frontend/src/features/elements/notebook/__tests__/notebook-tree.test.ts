// @vitest-environment node
import { describe, it, expect } from 'vitest';
import type { NotebookEntry, Section } from '../notebook-model.js';
import {
  ancestorPaths,
  blockOf,
  collapsiblePages,
  collapsibleSections,
  ordnungVon,
  stepBlock,
  stepSection,
  dropZone,
  hasSubpages,
  hasSubsections,
  indentBlock,
  isEmptySection,
  placeBlock,
  sameOrder,
  sectionDrop,
  visiblePages,
  visibleSections,
  withoutPage,
} from '../notebook-tree.js';

/**
 * Order in depth (ADR 0524): a page and its subpages are one block — it moves,
 * indents, collapses and goes together. Dropping is top before, middle into, bottom
 * after.
 */

const s = (id: string, indent = 0): NotebookEntry => ({
  id,
  title: id,
  folder: 'P',
  visibility: 'shared',
  owner: null,
  updatedAt: null,
  indent,
});
// A
//   A1
//     A1a
//   A2
// B
//   B1
const liste = [s('A'), s('A1', 1), s('A1a', 2), s('A2', 1), s('B'), s('B1', 1)];
const ids = (o: { id: string }[] | null) => o?.map((x) => x.id);
const flach = (o: { id: string; indent: number }[] | null) =>
  o?.map((x) => `${x.id}:${x.indent}`).join(' ');

describe('Block', () => {
  it('eine Seite und alle folgenden, tiefer eingerückten', () => {
    expect(ids(blockOf(liste, 'A'))).toEqual(['A', 'A1', 'A1a', 'A2']);
    expect(ids(blockOf(liste, 'A1'))).toEqual(['A1', 'A1a']);
    expect(ids(blockOf(liste, 'A2'))).toEqual(['A2']);
    expect(blockOf(liste, 'X')).toEqual([]);
    expect(hasSubpages(liste, 0)).toBe(true);
    expect(hasSubpages(liste, 3)).toBe(false);
    expect(hasSubpages(liste, 5)).toBe(false);
  });

  it('Einklappen verdeckt den Block, nicht die Geschwister', () => {
    expect(ids(visiblePages(liste, new Set(['A'])))).toEqual(['A', 'B', 'B1']);
    expect(ids(visiblePages(liste, new Set(['A1'])))).toEqual(['A', 'A1', 'A2', 'B', 'B1']);
    // Collapsed within collapsed: the outer wins, nothing reappears.
    expect(ids(visiblePages(liste, new Set(['A', 'A1'])))).toEqual(['A', 'B', 'B1']);
  });
});

describe('Ablegen (oben davor, Mitte hinein, unten danach)', () => {
  it('die Drittel einer Zeile', () => {
    expect(dropZone(2, 30)).toBe('before');
    expect(dropZone(15, 30)).toBe('inside');
    expect(dropZone(28, 30)).toBe('after');
  });

  it('davor: der Kopf nimmt die Ebene des Ziels an, die Unterseiten ihren Abstand', () => {
    expect(flach(placeBlock(liste, blockOf(liste, 'B'), { id: 'A2', wo: 'before' }))).toBe(
      'A:0 A1:1 A1a:2 B:1 B1:2 A2:1'
    );
  });

  it('hinein: als erste Unterseite, vorhandene Unterseiten folgen', () => {
    expect(flach(placeBlock(liste, blockOf(liste, 'B'), { id: 'A', wo: 'inside' }))).toBe(
      'A:0 B:1 B1:2 A1:1 A1a:2 A2:1'
    );
  });

  it('danach: hinter den ganzen Block des Ziels', () => {
    expect(flach(placeBlock(liste, blockOf(liste, 'B'), { id: 'A1', wo: 'after' }))).toBe(
      'A:0 A1:1 A1a:2 B:1 B1:2 A2:1'
    );
  });

  it('ans Ende und an den Anfang: oberste Ebene', () => {
    expect(flach(placeBlock(liste, blockOf(liste, 'A1'), null))).toBe(
      'A:0 A2:1 B:0 B1:1 A1:0 A1a:1'
    );
    expect(flach(placeBlock(liste, blockOf(liste, 'B1'), { id: 'A', wo: 'before' }))).toBe(
      'B1:0 A:0 A1:1 A1a:2 A2:1 B:0'
    );
  });

  it('nicht in den eigenen Block, nicht tiefer als drei Ebenen', () => {
    expect(placeBlock(liste, blockOf(liste, 'A'), { id: 'A1', wo: 'inside' })).toBeNull();
    // A1 (with A1a below it) into A1a? Target in its own block.
    expect(placeBlock(liste, blockOf(liste, 'A1'), { id: 'A1a', wo: 'after' })).toBeNull();
    // A (three levels deep: A, A1, A1a) into A1a → A1a lies at 2, A would come to 3, A1a to 5.
    const tief = [s('X'), s('X1', 1), s('X2', 2), s('Y'), s('Y1', 1), s('Y2', 2)];
    expect(placeBlock(tief, blockOf(tief, 'Y'), { id: 'X2', wo: 'inside' })).toBeNull();
    expect(flach(placeBlock(tief, blockOf(tief, 'Y2'), { id: 'X2', wo: 'inside' }))).toBe(
      'X:0 X1:1 X2:2 Y2:3 Y:0 Y1:1'
    );
  });

  it('aus einem anderen Abschnitt: die Liste kennt den Block nicht', () => {
    const fremd = [s('Q', 0), s('Q1', 1), s('Q2', 2)];
    expect(flach(placeBlock(liste, fremd, { id: 'B', wo: 'inside' }))).toBe(
      'A:0 A1:1 A1a:2 A2:1 B:0 Q:1 Q1:2 Q2:3 B1:1'
    );
    expect(placeBlock(liste, fremd, { id: 'B1', wo: 'inside' })).toBeNull(); // Q2 would come to 4
    expect(flach(placeBlock([], fremd, null))).toBe('Q:0 Q1:1 Q2:2');
  });

  it('unverändert ist unverändert', () => {
    const o = placeBlock(liste, blockOf(liste, 'A2'), { id: 'A1', wo: 'after' });
    expect(sameOrder(o!, liste)).toBe(true);
    expect(sameOrder(placeBlock(liste, blockOf(liste, 'A2'), null)!, liste)).toBe(false);
  });
});

describe('Einrücken als Block', () => {
  it('Unterseiten rücken mit, höchstens eine Ebene unter die Seite davor', () => {
    expect(flach(indentBlock(liste, 'B', 1))).toBe('A:0 A1:1 A1a:2 A2:1 B:1 B1:2');
    expect(flach(indentBlock(liste, 'A1', -1))).toBe('A:0 A1:0 A1a:1 A2:1 B:0 B1:1');
    expect(indentBlock(liste, 'A2', 1)).not.toBeNull(); // under A1 (1) → 2
    expect(indentBlock(liste, 'A1', 1)).toBeNull(); // A before it is 0 → at most 1
    expect(indentBlock(liste, 'A', 1)).toBeNull(); // the first never
    expect(indentBlock(liste, 'B', -1)).toBeNull(); // already at the top
  });

  it('keine Unterseite tiefer als drei', () => {
    const tief = [s('X'), s('X1', 1), s('X2', 2), s('X3', 3), s('Y', 2), s('Y1', 3)];
    expect(indentBlock(tief, 'Y', 1)).toBeNull(); // Y1 would come to 4
    expect(flach(indentBlock(tief, 'Y1', -1))).toBe('X:0 X1:1 X2:2 X3:3 Y:2 Y1:2');
  });
});

describe('Nur die Seite in den Papierkorb', () => {
  it('ihre Unterseiten rücken eine Ebene auf, die übrigen bleiben', () => {
    expect(flach(withoutPage(liste, 'A1'))).toBe('A:0 A1a:1 A2:1 B:0 B1:1');
    expect(flach(withoutPage(liste, 'A'))).toBe('A1:0 A1a:1 A2:0 B:0 B1:1');
  });
});

describe('Abschnitte', () => {
  const ab = (path: string): Section => ({
    path,
    name: path.split('/').at(-1)!,
    depth: path.split('/').length - 1,
    count: 0,
    position: null,
    color: null,
    icon: null,
  });
  const baum = ['Kunden', 'Kunden/Meier', 'Kunden/Meier/2026', 'Kunden/Hahn', 'Intern'].map(ab);

  it('Einklappen verdeckt die Unterabschnitte, und der Weg zum gewählten geht auf', () => {
    expect(hasSubsections(baum, 'Kunden')).toBe(true);
    expect(hasSubsections(baum, 'Kunden/Hahn')).toBe(false);
    expect(visibleSections(baum, new Set(['Kunden'])).map((x) => x.path)).toEqual([
      'Kunden',
      'Intern',
    ]);
    expect(visibleSections(baum, new Set(['Kunden/Meier'])).map((x) => x.path)).toEqual([
      'Kunden',
      'Kunden/Meier',
      'Kunden/Hahn',
      'Intern',
    ]);
    expect(ancestorPaths('Kunden/Meier/2026')).toEqual(['Kunden', 'Kunden/Meier']);
    expect(ancestorPaths(null)).toEqual([]);
  });

  it('Mitte: hinein, ans Ende der neuen Geschwister', () => {
    expect(sectionDrop(baum, 'Intern', 'Kunden', 'inside')).toEqual({
      to: 'Kunden/Intern',
      order: ['Kunden/Meier', 'Kunden/Hahn', 'Kunden/Intern'],
    });
  });

  it('oben und unten: neben das Ziel, auch aus einer anderen Ebene', () => {
    expect(sectionDrop(baum, 'Kunden/Hahn', 'Kunden/Meier', 'before')).toEqual({
      to: 'Kunden/Hahn',
      order: ['Kunden/Hahn', 'Kunden/Meier'],
    });
    expect(sectionDrop(baum, 'Kunden/Meier/2026', 'Kunden', 'after')).toEqual({
      to: '2026',
      order: ['Kunden', '2026', 'Intern'],
    });
  });

  it('nicht in sich selbst, und nicht auf einen Namen, den es dort schon gibt', () => {
    expect(sectionDrop(baum, 'Kunden', 'Kunden/Meier', 'inside')).toBeNull();
    expect(sectionDrop(baum, 'Kunden', 'Kunden', 'before')).toBeNull();
    const mitDoppel = [...baum, ab('Intern/Meier')];
    expect(sectionDrop(mitDoppel, 'Kunden/Meier', 'Intern', 'inside')).toBeNull();
  });
});

describe('Schritte ohne Maus (ADR 0529)', () => {
  const ab = (path: string): Section => ({
    path,
    name: path.split('/').at(-1)!,
    depth: path.split('/').length - 1,
    count: 0,
    position: null,
    color: null,
    icon: null,
  });
  const baum = ['Kunden', 'Kunden/Meier', 'Kunden/Meier/2026', 'Kunden/Hahn', 'Intern'].map(ab);

  it('eine Seite springt samt Unterseiten über die Geschwister ihrer Ebene', () => {
    expect(flach(stepBlock(liste, 'A2', -1))).toBe('A:0 A2:1 A1:1 A1a:2 B:0 B1:1');
    expect(flach(stepBlock(liste, 'A', 1))).toBe('B:0 B1:1 A:0 A1:1 A1a:2 A2:1');
    expect(flach(stepBlock(liste, 'B', -1))).toBe('B:0 B1:1 A:0 A1:1 A1a:2 A2:1');
  });

  it('nie aus dem Elternblock heraus und nicht über das Ende', () => {
    expect(stepBlock(liste, 'A1', -1)).toBeNull();
    expect(stepBlock(liste, 'A1a', 1)).toBeNull();
    expect(stepBlock(liste, 'B', 1)).toBeNull();
    expect(stepBlock(liste, 'A', -1)).toBeNull();
    expect(stepBlock(liste, 'fehlt', 1)).toBeNull();
  });

  it('ein Abschnitt tauscht mit seinem Nachbarn derselben Ebene', () => {
    expect(stepSection(baum, 'Kunden/Hahn', -1)).toEqual({
      to: 'Kunden/Hahn',
      order: ['Kunden/Hahn', 'Kunden/Meier'],
    });
    expect(stepSection(baum, 'Intern', -1)).toEqual({ to: 'Intern', order: ['Intern', 'Kunden'] });
    expect(stepSection(baum, 'Intern', 1)).toBeNull();
    expect(stepSection(baum, 'Kunden/Meier/2026', -1)).toBeNull();
  });

  it('klappbar ist, was Kinder hat (E3)', () => {
    expect(collapsibleSections(baum)).toEqual(['Kunden', 'Kunden/Meier']);
    expect(collapsiblePages(liste)).toEqual(['A', 'A1', 'B']);
  });

  it('die Ordnung von jetzt ist der Rückweg (E1)', () => {
    expect(flach(ordnungVon(liste))).toBe('A:0 A1:1 A1a:2 A2:1 B:0 B1:1');
  });
});

describe('Abschnitt entfernen', () => {
  const ab = (path: string, count = 0): Section => ({
    path,
    name: path.split('/').at(-1)!,
    depth: path.split('/').length - 1,
    count,
    position: null,
    color: null,
    icon: null,
  });
  const baum = [ab('Doku'), ab('Doku/Auto', 1), ab('Leer'), ab('Voll', 3)];

  it('nur ganz leer: ohne eigene Seiten und ohne Unterabschnitte', () => {
    // “Doku” has no pages of its own, but a subsection — Core rejected it (409).
    expect(isEmptySection(baum, 'Doku')).toBe(false);
    expect(isEmptySection(baum, 'Voll')).toBe(false);
    expect(isEmptySection(baum, 'Doku/Auto')).toBe(false);
    expect(isEmptySection(baum, 'Leer')).toBe(true);
    expect(isEmptySection(baum, 'Gibt es nicht')).toBe(false);
  });
});
