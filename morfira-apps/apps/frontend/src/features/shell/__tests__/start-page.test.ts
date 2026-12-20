// @vitest-environment node
import { describe, it, expect } from 'vitest';
import type { AppNavPage } from '@morfira/types';
import { mergeAppMeta, pickStartPage } from '../start-page.js';

/** ADR 0190 — an app opens with its start page instead of “Seite auswählen” (Select a page). */

const seite = (id: number, slug: string, sortOrder: number, parentId: number | null = null) =>
  ({ id, slug, parentId, sortOrder, meta: { title: slug } }) as AppNavPage;

describe('pickStartPage', () => {
  it('nimmt die eingestellte Startseite — auch eine, die nicht im Menü steht', () => {
    expect(pickStartPage('tag', [seite(1, 'notizen', 0)])).toBe('tag');
  });

  it('sonst die erste Seite in Menü-Reihenfolge, nicht die erste der Liste', () => {
    // The nav response is sorted by `sort_order`, but a child can stand before its parent;
    // what counts is what the menu shows at the top.
    const nav = [seite(3, 'kind', 0, 2), seite(2, 'rubrik', 1), seite(1, 'heute', 0)];
    expect(pickStartPage(undefined, nav)).toBe('heute');
  });

  it('eine leere Einstellung zählt wie keine', () => {
    expect(pickStartPage('  ', [seite(1, 'heute', 0)])).toBe('heute');
  });

  it('ohne Seiten gibt es nichts zu öffnen', () => {
    expect(pickStartPage(undefined, [])).toBeNull();
  });
});

describe('mergeAppMeta', () => {
  it('behält, was das Formular nicht pflegt', () => {
    const vorher = { color: '#000', startPage: 'tag', zukunft: { x: 1 } };
    const nachher = mergeAppMeta(vorher, { color: '#fff', startPage: 'tag' });
    expect(nachher).toEqual({ color: '#fff', startPage: 'tag', zukunft: { x: 1 } });
  });

  it('entfernt, was das Formular leert', () => {
    const vorher = { color: '#000', description: 'alt', startPage: 'tag', icon: 'x' };
    expect(mergeAppMeta(vorher, { color: '#000' })).toEqual({ color: '#000' });
  });

  it('die Personen-Zuordnung pflegt das Formular — gesetzt bleibt sie, geleert verschwindet sie', () => {
    // ADR 0393: if `persons` were not in the form fields, a cleared assignment would come back via
    // “keeps what the form does not maintain”.
    const persons = { collection: 'mitarbeitende', loginField: 'benutzer' };
    expect(mergeAppMeta({ color: '#000' }, { color: '#000', persons })).toEqual({
      color: '#000',
      persons,
    });
    expect(mergeAppMeta({ color: '#000', persons }, { color: '#000' })).toEqual({ color: '#000' });
  });

  it('ein leeres Erscheinungsbild ist keins', () => {
    expect(mergeAppMeta(undefined, { color: '#000', theme: {} })).toEqual({ color: '#000' });
  });
});
