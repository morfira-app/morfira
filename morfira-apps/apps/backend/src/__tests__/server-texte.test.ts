import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DE } from '../services/texte/de.js';
import { EN } from '../services/texte/en.js';
import { datum, text, zahl } from '../services/texte/index.js';

/**
 * ADR 0592: texts without a browser come from the server's small catalog (`services/texte/`), in the
 * recipient's language. The type makes `en.ts` carry every key of `de.ts`; this guard checks the
 * placeholders and that no key is left behind unused.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));

function dateien(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    if (n === '__tests__' || n === 'node_modules' || n === 'texte') return [];
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return dateien(p);
    return /\.ts$/.test(n) && !/\.test\.ts$/.test(n) ? [p] : [];
  });
}

const platzhalter = (s: string) => [...s.matchAll(/\{\{\s*(\w+)/g)].map((m) => m[1]).sort();
const quellen = dateien(SRC)
  .map((d) => readFileSync(d, 'utf8'))
  .join('\n');

describe('Server text catalog (ADR 0592)', () => {
  it('German and English have the same placeholders', () => {
    const fehler = (Object.keys(DE) as Array<keyof typeof DE>).filter(
      (k) => platzhalter(DE[k]).join() !== platzhalter(EN[k]).join()
    );
    expect(fehler).toEqual([]);
  });

  it('every key is used somewhere in the backend', () => {
    const unbenutzt = Object.keys(DE).filter((k) => !quellen.includes(`'${k}'`));
    expect(unbenutzt).toEqual([]);
  });

  it('fills placeholders and falls back to English for a language without a catalog', () => {
    const k = Object.keys(DE)[0] as keyof typeof DE;
    expect(text('de', k)).toBe(DE[k].replace(/\{\{\s*\w+\s*\}\}/g, (m) => m));
    expect(text('en-GB', k)).toBe(EN[k]);
    expect(text('fr', k)).toBe(EN[k]);
    expect(text('de', 'betrieb.alarmBetreff', {})).toBe(DE['betrieb.alarmBetreff']);
  });

  it('formats numbers and dates in the recipient’s language plus the instance region', () => {
    expect(zahl('de', 1234.5)).toBe('1.234,5');
    expect(zahl('en', 1234.5)).toBe('1.234,5'); // en-DE: English words, German digits
    expect(datum('de', '2026-12-08T12:00:00Z', { dateStyle: 'medium', timeZone: 'UTC' })).toBe(
      '08.12.2026'
    );
    expect(datum('en', '2026-12-08T12:00:00Z', { dateStyle: 'medium', timeZone: 'UTC' })).toBe(
      '8 Dec 2026'
    );
  });
});
