import { describe, it, expect } from 'vitest';
import type { VisibilityRule } from '@morfira/types';
import { evaluateVisibility, beschreibeRegel } from '../features/page-viewer/visibility.js';

/**
 * Guard for ADR 0142, gap **L3**: “Warum sehe ich die Tabelle nicht?” (why don't I see the table?)
 *
 * The visibility check ended in `return null` — a hidden element was simply gone, and
 * in inspection mode the answer was the same as in normal operation: none. What is checked is
 * therefore not only **whether** something is hidden, but **which** rule did it and with what actual value.
 */

const werte = (v: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(v).map(([k, value]) => [k, { value }]));

describe('evaluateVisibility', () => {
  it('ohne Regeln ist alles sichtbar', () => {
    expect(evaluateVisibility(undefined, {})).toEqual({ visible: true });
    expect(evaluateVisibility([], {})).toEqual({ visible: true });
  });

  it('nennt die Regel, die nicht zutraf — und den Ist-Wert', () => {
    const regel: VisibilityRule = { sourceRef: 'status', operator: '==', value: 'offen' };
    const urteil = evaluateVisibility([regel], werte({ status: 'erledigt' }));
    expect(urteil.visible).toBe(false);
    expect(urteil.failed?.rule).toBe(regel);
    expect(urteil.failed?.actual).toBe('erledigt');
  });

  it('meldet die **erste** verletzte Regel — sie ist der Grund, nicht die letzte', () => {
    const regeln: VisibilityRule[] = [
      { sourceRef: 'a', operator: 'not_empty', value: '' },
      { sourceRef: 'b', operator: '==', value: 'x' },
    ];
    const urteil = evaluateVisibility(regeln, werte({ a: '', b: 'y' }));
    expect(urteil.failed?.rule.sourceRef).toBe('a');
  });

  it('deckt die Operatoren ab, die es gibt', () => {
    const f = (rule: VisibilityRule, val: unknown) =>
      evaluateVisibility([rule], werte({ x: val })).visible;
    expect(f({ sourceRef: 'x', operator: '!=', value: 1 }, 2)).toBe(true);
    expect(f({ sourceRef: 'x', operator: '>', value: 5 }, 7)).toBe(true);
    expect(f({ sourceRef: 'x', operator: '<', value: 5 }, 7)).toBe(false);
    expect(f({ sourceRef: 'x', operator: 'in', value: ['a', 'b'] }, 'b')).toBe(true);
    expect(f({ sourceRef: 'x', operator: 'not_in', value: ['a'] }, 'b')).toBe(true);
    expect(f({ sourceRef: 'x', operator: 'empty', value: null }, '')).toBe(true);
    expect(f({ sourceRef: 'x', operator: 'contains', value: 'atr' }, 'Matrix')).toBe(true);
  });

  it('versteckt nichts wegen eines unbekannten Operators', () => {
    // A rule from a newer version must not make an element invisible just because
    // this client does not know it — that would be a disappearance without any explanation.
    const regel = {
      sourceRef: 'x',
      operator: 'matcht_irgendwie',
      value: 1,
    } as unknown as VisibilityRule;
    expect(evaluateVisibility([regel], werte({ x: 0 })).visible).toBe(true);
  });
});

describe('beschreibeRegel — der Satz, den der Geist trägt', () => {
  it('nennt Bedingung und Ist-Wert', () => {
    expect(
      beschreibeRegel({ sourceRef: 'status', operator: '==', value: 'offen' }, 'erledigt')
    ).toBe('status == offen (ist: "erledigt")');
  });

  it('kommt ohne Wert aus (empty/not_empty)', () => {
    expect(beschreibeRegel({ sourceRef: 'x', operator: 'not_empty', value: null }, undefined)).toBe(
      'x not_empty (ist: —)'
    );
  });
});

describe('Regel-Quelle mit Pfad (ADR 0197)', () => {
  // The header buttons of the notes page show “Teilen” (share) only for a private note: The source is
  // a field of the record that the editor publishes.
  const editor = werte({ editor: { id: 'n1', visibility: 'private' } });

  it('liest ein Feld des veröffentlichten Datensatzes', () => {
    const teilen: VisibilityRule = {
      sourceRef: 'editor.visibility',
      operator: '==',
      value: 'private',
    };
    expect(evaluateVisibility([teilen], editor).visible).toBe(true);
    expect(evaluateVisibility([{ ...teilen, value: 'shared' }], editor).visible).toBe(false);
  });

  it('ohne Datensatz ist das Feld leer — „not_empty" versteckt den Knopf', () => {
    const offen: VisibilityRule = { sourceRef: 'editor.id', operator: 'not_empty', value: null };
    expect(evaluateVisibility([offen], {}).visible).toBe(false);
    expect(evaluateVisibility([offen], editor).visible).toBe(true);
  });

  it('ein Ref-Name mit Punkt gewinnt, wenn es ihn gibt', () => {
    const r: VisibilityRule = { sourceRef: 'a.b', operator: '==', value: 1 };
    expect(evaluateVisibility([r], werte({ 'a.b': 1, a: { b: 2 } })).visible).toBe(true);
  });
});
