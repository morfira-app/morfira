// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { isOtherLanguage, titleFromMarkdown, versionState } from '../use-help-doc.js';

/**
 * The builder help in two languages (Mehrsprachigkeit AP6): the dialog says when a text is in the
 * other language, the editor warns when one version is older than the other, and a saved version
 * takes its title from its own H1.
 */
describe('isOtherLanguage', () => {
  it('compares the language of the text with that of the interface, region ignored', () => {
    expect(isOtherLanguage('de', 'en')).toBe(true);
    expect(isOtherLanguage('de', 'de-AT')).toBe(false);
    expect(isOtherLanguage(undefined, 'en')).toBe(false);
  });
});

describe('versionState', () => {
  const v = (lang: 'de' | 'en', updated_at: string | null) => ({
    lang,
    updated_at,
    updated_by: 'seed',
  });

  it('a missing version is reported as missing', () => {
    expect(versionState([v('de', '2026-12-09T10:00:00Z')], 'en')).toEqual({ kind: 'missing' });
  });

  it('the older version names the newer one', () => {
    const langs = [v('de', '2026-12-09T12:00:00Z'), v('en', '2026-12-09T10:00:00Z')];
    expect(versionState(langs, 'en')).toEqual({ kind: 'older', newer: 'de' });
    expect(versionState(langs, 'de')).toBeNull();
  });

  it('versions of the same seed run (same time) are both current', () => {
    const langs = [v('de', '2026-12-09T10:00:00Z'), v('en', '2026-12-09T10:00:00Z')];
    expect(versionState(langs, 'de')).toBeNull();
    expect(versionState(langs, 'en')).toBeNull();
  });
});

describe('titleFromMarkdown', () => {
  it('takes the H1 without the key, like the seed', () => {
    expect(titleFromMarkdown('# Table (`table`)\n\n> …', 'Tabelle')).toBe('Table');
    expect(titleFromMarkdown('no heading', 'Tabelle')).toBe('Tabelle');
  });

  it('follows the seed rule (db/help-seed.ts extractTitle)', () => {
    const seed = readFileSync(resolve(process.cwd(), '..', '..', 'db', 'help-seed.ts'), 'utf8');
    expect(seed).toContain(".replace(/\\s*\\(`[^`]+`\\)\\s*$/, '')");
  });
});

describe('query keys carry the language', () => {
  it('reading hooks key by i18n.language — a language switch must not show the cached text', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/features/help/use-help-doc.ts'), 'utf8');
    for (const key of ["'help-doc'", "'help-search'", "'help-index'"]) {
      const at = src.indexOf(`queryKey: [${key}`);
      expect(at, key).toBeGreaterThan(-1);
      expect(src.slice(at, src.indexOf(']', at))).toContain('i18n.language');
    }
  });
});
