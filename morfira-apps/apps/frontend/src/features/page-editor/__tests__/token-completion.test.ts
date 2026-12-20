import { describe, it, expect } from 'vitest';

import { completeTokenAt } from '../token-completion.js';

describe('completeTokenAt (pure)', () => {
  it('schlägt nur innerhalb eines offenen ${…} vor', () => {
    expect(completeTokenAt('SELECT * FROM x', [])).toBeNull();
    expect(completeTokenAt('WHERE id = ${params.id} AND ', [])).toBeNull(); // Token geschlossen
    expect(completeTokenAt('WHERE id = ${pa', [])).not.toBeNull();
  });

  it('liefert Scope-Modell + Element-Refs + dynamische Extra-Tokens (ADR 0054)', () => {
    const res = completeTokenAt('${', ['umsatz'], ['app.KUNDEN_URL', 'secret:db:smtp'])!;
    expect(res.from).toBe(2);
    expect(res.options).toContain('params.');
    expect(res.options).toContain('page.elements.umsatz.value');
    expect(res.options).toContain('app.KUNDEN_URL');
    expect(res.options).toContain('secret:db:smtp');
  });

  it('bleibt ohne Extra-Tokens rückwärtskompatibel', () => {
    const res = completeTokenAt('${sys', [])!;
    expect(res.options).toContain('sys.CURRENT_DATE');
  });
});
