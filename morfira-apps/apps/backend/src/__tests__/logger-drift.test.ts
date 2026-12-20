import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * Guard for ADR 0144: **new code logs through the logger**, not through `console`.
 *
 * There were 61 bare `console.*` lines in 38 files: strings without fields, without a request ID,
 * without a level. A log in which you cannot search by `requestId` does not answer the one question
 * it exists for.
 *
 * They migrate step by step; converting everything in one go would be 61 behavior changes in places
 * nobody has touched. So that the number **only falls**, it is recorded here as a drift anchor, just
 * like the pattern by which the `config_schema` canon check holds on to its migration number. Anyone
 * who adds a `console.*` line has to raise this number, and that is how it gets noticed.
 */

const SRC = resolve(process.cwd(), 'src');

/** How many `console.*` calls may still exist in the backend. This number may **only go down**. */
const ERLAUBTE_CONSOLE_AUFRUFE = 45;

function quellen(dir: string, out: string[] = []): string[] {
  for (const eintrag of readdirSync(dir, { withFileTypes: true })) {
    const pfad = join(dir, eintrag.name);
    if (eintrag.isDirectory()) {
      if (eintrag.name === '__tests__') continue;
      quellen(pfad, out);
    } else if (eintrag.name.endsWith('.ts')) {
      out.push(pfad);
    }
  }
  return out;
}

function treffer(): Array<{ datei: string; zeile: string }> {
  const out: Array<{ datei: string; zeile: string }> = [];
  for (const pfad of quellen(SRC)) {
    // The logger file itself talks *about* console, in a comment.
    if (pfad.endsWith('logger.ts')) continue;
    for (const zeile of readFileSync(pfad, 'utf8').split('\n')) {
      if (/\bconsole\.(log|warn|error|info|debug)\s*\(/.test(zeile)) {
        out.push({ datei: relative(SRC, pfad), zeile: zeile.trim() });
      }
    }
  }
  return out;
}

describe('Logger statt console (Drift-Anker)', () => {
  const gefunden = treffer();

  it('findet die Quellen überhaupt (Annahme des Tests intakt)', () => {
    expect(quellen(SRC).length).toBeGreaterThan(100);
  });

  it(`hat höchstens ${ERLAUBTE_CONSOLE_AUFRUFE} console-Aufrufe — die Zahl darf nur sinken`, () => {
    expect(
      gefunden.length,
      gefunden.length > ERLAUBTE_CONSOLE_AUFRUFE
        ? `Neuer console-Aufruf? Der Logger ist der Weg (services/logger.ts).\n` +
            gefunden
              .slice(ERLAUBTE_CONSOLE_AUFRUFE)
              .map((t) => `  ${t.datei}: ${t.zeile}`)
              .join('\n')
        : 'Der Anker ist zu hoch — bitte auf den tatsächlichen Stand senken.'
    ).toBe(ERLAUBTE_CONSOLE_AUFRUFE);
  });

  it('kennt kein `console.log` (Coding-Regel 24)', () => {
    const logs = gefunden.filter((t) => /console\.log\s*\(/.test(t.zeile));
    expect(logs.map((t) => `${t.datei}: ${t.zeile}`)).toEqual([]);
  });

  it('protokolliert in den neuen Diagnose-Modulen ausschließlich über den Logger', () => {
    const neu = gefunden.filter(
      (t) =>
        t.datei.startsWith('services/diagnostics/') ||
        t.datei.startsWith('middleware/request-log') ||
        t.datei.startsWith('services/request-context')
    );
    expect(neu).toEqual([]);
  });
});
