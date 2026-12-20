// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { patchDraft } from '../patch-draft.js';

interface Ziel {
  mode?: string;
  actionId?: number;
  builtin?: string;
  title?: string;
}

/** The shared change function of the table editors (columns, actions, "Neue Zeile" (new row)). */
describe('patchDraft', () => {
  it('ein Schlüssel in patch und remove bleibt gesetzt (Wahl unter „Aktion für neue Zeile")', () => {
    expect(
      patchDraft<Ziel>({ mode: 'dialog' }, { builtin: 'create' }, ['actionId', 'builtin'])
    ).toEqual({ mode: 'dialog', builtin: 'create' });
  });

  it('der Wechsel des Ziels lässt nie beide Herkünfte nebeneinander stehen', () => {
    const gebaut = patchDraft<Ziel>({ mode: 'inline', builtin: 'create' }, { actionId: 7 }, [
      'actionId',
      'builtin',
    ]);
    expect(gebaut).toEqual({ mode: 'inline', actionId: 7 });
    expect(patchDraft<Ziel>(gebaut, { builtin: 'create' }, ['actionId', 'builtin'])).toEqual({
      mode: 'inline',
      builtin: 'create',
    });
  });

  it('leeres patch entfernt nur die genannten Schlüssel', () => {
    expect(patchDraft<Ziel>({ mode: 'dialog', title: 'Neu', actionId: 3 }, {}, ['title'])).toEqual({
      mode: 'dialog',
      actionId: 3,
    });
  });

  it('verändert den Ausgangs-Entwurf nicht und verträgt einen fehlenden', () => {
    const alt: Ziel = { mode: 'dialog', actionId: 3 };
    patchDraft(alt, { builtin: 'create' }, ['actionId']);
    expect(alt).toEqual({ mode: 'dialog', actionId: 3 });
    expect(patchDraft<Ziel>(undefined, { mode: 'page' })).toEqual({ mode: 'page' });
  });
});
