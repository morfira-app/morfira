import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * ADR 0591 (AP4c): the operations check names its detail with `detailKey` and raw values; the frontend
 * formulates it under `betriebsCheck.detail.<key>`. Guard: every key the backend names is in `de.json`
 * and `en.json` (a key with `count` in its plural forms `_one`/`_other`), with the same placeholders, and
 * every key there is named by the backend. Core's keys (`betriebsCheck.detail.core.*`) are checked by
 * Core's own test against its sources.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));
const LOCALES = fileURLToPath(new URL('../../../frontend/src/locales/', import.meta.url));

function dateien(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    if (n === '__tests__' || n === 'node_modules') return [];
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return dateien(p);
    return /\.ts$/.test(n) && !/\.test\.ts$/.test(n) ? [p] : [];
  });
}

type Baum = { [k: string]: string | Baum };
const detail = (l: string): Baum => {
  const d = JSON.parse(readFileSync(join(LOCALES, `${l}.json`), 'utf8')) as Baum;
  const b = (d['betriebsCheck'] as Baum | undefined)?.['detail'];
  return b && typeof b !== 'string' ? b : {};
};
const platzhalter = (s: string) => [...s.matchAll(/\{\{\s*(\w+)/g)].map((m) => m[1]).sort();

/** The backend's keys: `detailKey: '<key>'` and the host reports' `schluessel: '<key>'`. */
const benutzt = new Set(
  dateien(SRC).flatMap((d) =>
    [...readFileSync(d, 'utf8').matchAll(/\b(?:detailKey|schluessel):\s*'([A-Za-z]+)'/g)].map(
      (m) => m[1]!
    )
  )
);
// Appended by the frontend itself when Core says when it probed.
const VOM_FRONTEND = new Set(['geprueft']);

describe('Operations-check details (ADR 0591, AP4c)', () => {
  const de = detail('de');
  const en = detail('en');

  it('finds keys at all', () => {
    expect(benutzt.size).toBeGreaterThan(15);
  });

  it('every key is in both languages, with the same placeholders', () => {
    const fehler: string[] = [];
    for (const k of benutzt) {
      const formen = typeof de[k] === 'string' ? [k] : [`${k}_one`, `${k}_other`];
      for (const f of formen) {
        const d = de[f];
        const e = en[f];
        if (typeof d !== 'string') fehler.push(`${f} missing in de.json`);
        if (typeof e !== 'string') fehler.push(`${f} missing in en.json`);
        if (
          typeof d === 'string' &&
          typeof e === 'string' &&
          platzhalter(d).join() !== platzhalter(e).join()
        )
          fehler.push(`${f}: placeholders differ`);
      }
    }
    expect(fehler).toEqual([]);
  });

  it('every key there is named by the backend (Core’s under core.* aside)', () => {
    const waisen = Object.keys(de)
      .filter((k) => k !== 'core' && !VOM_FRONTEND.has(k))
      .map((k) => k.replace(/_(one|other)$/, ''))
      .filter((k) => !benutzt.has(k));
    expect([...new Set(waisen)]).toEqual([]);
  });
});
