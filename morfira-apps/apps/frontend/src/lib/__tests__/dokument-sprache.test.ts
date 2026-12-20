import { describe, it, expect } from 'vitest';
import i18n, { syncDocumentLanguage } from '../i18n.js';

/**
 * `<html lang>` follows the language of the interface (ADR 0622). It stood fixed as `de`: a screen
 * reader read the English interface with German pronunciation (WCAG 3.1.1).
 */
describe('die Sprache des Dokuments folgt der Oberfläche', () => {
  it('ein Sprachwechsel setzt `lang` am <html>', async () => {
    await i18n.changeLanguage('en');
    expect(document.documentElement.lang).toBe('en');
    await i18n.changeLanguage('de');
    expect(document.documentElement.lang).toBe('de');
  });

  it('nur der Sprachteil zählt; Leeres ändert nichts', () => {
    syncDocumentLanguage('en-GB');
    expect(document.documentElement.lang).toBe('en');
    syncDocumentLanguage(undefined);
    syncDocumentLanguage('');
    expect(document.documentElement.lang).toBe('en');
  });
});
