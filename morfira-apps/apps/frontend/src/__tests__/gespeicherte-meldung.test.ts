import { describe, it, expect, beforeAll } from 'vitest';
import '../lib/i18n.js';
import i18n from 'i18next';
import { schrittFehlerSatz } from '../features/shared/schritt-fehler-satz.js';

/** ADR 0591 (AP4e): a stored run error with a key reads in the current language, else as stored. */
describe('schrittFehlerSatz with a stored message key', () => {
  const t = i18n.t.bind(i18n);
  beforeAll(async () => {
    await i18n.changeLanguage('de');
  });

  it('translates a known key with its values', () => {
    const satz = schrittFehlerSatz(
      'Draft not found',
      { art: 'meldung', teile: {}, schluessel: 'serverErrors.vorlagen.draftNotFound' },
      t
    );
    expect(satz).toBe(i18n.t('serverErrors.vorlagen.draftNotFound'));
    expect(satz).not.toBe('Draft not found');
  });

  it('keeps the stored text for a key this frontend does not know', () => {
    expect(
      schrittFehlerSatz('Raw', { art: 'meldung', teile: {}, schluessel: 'serverErrors.x.y' }, t)
    ).toBe('Raw');
  });
});
