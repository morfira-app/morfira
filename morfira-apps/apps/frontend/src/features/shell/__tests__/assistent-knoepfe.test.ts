import { describe, it, expect } from 'vitest';
import { assistentKnoepfe } from '../assistent-knoepfe.js';

/** Which assistant buttons the shell shows (§ 8h U3, E44 a′; ADR 0605). */
const basis = {
  aiEnabled: true,
  angemeldet: true,
  istAdmin: false,
  erlaubt: true,
  appAssistentKann: true,
};

describe('assistentKnoepfe', () => {
  it('Schalter an: nur die Leiste — mit dem Bezug „diese App“, wo deren Assistent antworten kann', () => {
    expect(assistentKnoepfe(basis)).toEqual({
      meinAssistent: true,
      appAssistent: false,
      appBezug: true,
    });
    expect(assistentKnoepfe({ ...basis, appAssistentKann: false })).toEqual({
      meinAssistent: true,
      appAssistent: false,
      appBezug: false,
    });
  });

  it('Schalter aus: wie bisher — der Knopf der App, die Leiste nur für Admins (zum Einschalten)', () => {
    expect(assistentKnoepfe({ ...basis, erlaubt: false })).toEqual({
      meinAssistent: false,
      appAssistent: true,
      appBezug: false,
    });
    expect(assistentKnoepfe({ ...basis, erlaubt: false, istAdmin: true })).toEqual({
      meinAssistent: true,
      appAssistent: true,
      appBezug: false,
    });
  });

  it('ohne KI-Modul keine Leiste, und der App-Knopf hängt dann an seiner eigenen Bedingung', () => {
    // `appAssistentKann` already contains `aiEnabled` in the shell.
    expect(assistentKnoepfe({ ...basis, aiEnabled: false, appAssistentKann: false })).toEqual({
      meinAssistent: false,
      appAssistent: false,
      appBezug: false,
    });
  });
});
