import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Guard for ADR 0112 — a **source-text check**, as `api-paths.test.ts` and
 * `help-seed-deployment.test.ts` already use it.
 *
 * Why not a behavior test: the rule applies to **every** place that runs a data source and
 * catches its error — three today, maybe four tomorrow. A behavior test covers the places it
 * knows; this check covers the ones someone adds later. The bug it prevents is exactly the one
 * that stood here for years: `catch` → empty list → the user sees “no data” and never learns
 * that something went wrong.
 */
const STELLEN = [
  '../services/page-service.ts',
  '../routes/apps.ts',
  '../routes/public.ts',
] as const;

function quelle(rel: string): string {
  return readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
}

describe('Datenquellen-Fehler werden gemeldet, nicht verschluckt (ADR 0112)', () => {
  for (const rel of STELLEN) {
    it(`${rel} meldet den Fehler`, () => {
      expect(quelle(rel)).toContain('describeDataSourceError');
    });
  }

  it('keine Stelle setzt im Fehlerfall wieder eine leere Liste', () => {
    const treffer: string[] = [];
    for (const rel of STELLEN) {
      const text = quelle(rel);
      // `<map>[el.id] = []` was the pattern that made the error invisible.
      if (/\[el\.id\]\s*=\s*\[\]/.test(text)) treffer.push(rel);
    }
    expect(treffer).toEqual([]);
  });

  it('der öffentliche Pfad gibt nie Admin-Rechte an die Fehlermeldung weiter', () => {
    // On a public page there is nobody entitled to the plain text of a foreign place —
    // the call must pass a hard-coded `false` there, not a variable that could be true
    // one day.
    const text = quelle('../routes/public.ts');
    expect(text).toMatch(/describeDataSourceError\(err,\s*false\)/);
  });
});
