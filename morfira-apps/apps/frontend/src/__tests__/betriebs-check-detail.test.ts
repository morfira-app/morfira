import { describe, it, expect, beforeAll } from 'vitest';
import '../lib/i18n.js';
import i18n from 'i18next';
import { checkDetailText } from '../features/admin/betriebs-check-detail.js';

/**
 * ADR 0591: a check names its detail with a key and raw values; the frontend formulates it in the
 * person's language, dates in the format of the region (ADR 0590). Without a key — or with one a newer
 * Core sends and this frontend does not know — the English detail stays.
 */
describe('checkDetailText', () => {
  const t = i18n.t.bind(i18n);
  beforeAll(async () => {
    await i18n.changeLanguage('de');
  });

  it('formulates the key with its values, in the person’s language', () => {
    const text = checkDetailText(
      { detail: 'no start log', detailKey: 'keinStartprotokoll' },
      t,
      'de-DE'
    );
    expect(text).toBe(i18n.t('betriebsCheck.detail.keinStartprotokoll'));
    expect(text).not.toBe('no start log');
  });

  it('picks the plural form by count', () => {
    const eins = checkDetailText(
      { detailKey: 'morfiraNeuer', detailWerte: { stand: 'abc', count: 1, betreffe: '' } },
      t,
      'de-DE'
    );
    const zwei = checkDetailText(
      { detailKey: 'morfiraNeuer', detailWerte: { stand: 'abc', count: 2, betreffe: '' } },
      t,
      'de-DE'
    );
    expect(eins).not.toBe(zwei);
    expect(zwei).toContain('2');
  });

  it('formats ISO dates in the region’s format and appends when Core probed', () => {
    const text = checkDetailText(
      {
        detailKey: 'zertifikatOhneAussteller',
        detailWerte: { bis: '2026-12-31', geprueftAm: '2026-12-08T10:00:00Z' },
      },
      t,
      'de-DE'
    );
    expect(text).toContain('31.12.2026');
    expect(text).not.toContain('2026-12-31');
    expect(text).toContain(i18n.t('betriebsCheck.detail.geprueft', { am: '' }).trim());
  });

  it('keeps the English detail without a key or with an unknown one', () => {
    expect(checkDetailText({ detail: 'raw' }, t, 'de-DE')).toBe('raw');
    expect(checkDetailText({ detail: 'raw', detailKey: 'core.gibtEsNicht' }, t, 'de-DE')).toBe(
      'raw'
    );
  });
});
