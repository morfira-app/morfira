import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { TABELLEN_DER_PERSON } = await import('../services/assistent-auskunft.js');

/**
 * Guard for ADR 0578: every table with a column `person` belongs to the person at the assistant
 * and is in the one list that the disclosure, “delete everything” and account deletion share — or it
 * is excluded here with a reason. A new table that nobody enters would otherwise stay behind at
 * account deletion and be missing from the disclosure.
 */
const AUSGENOMMEN: Record<string, string> = {
  assistent: 'Die Zeile des Assistenten geht über `entfernen`, samt Agent im Core.',
};

describe('die Liste der Daten einer Person', () => {
  it('nennt jede Tabelle mit Spalte `person` aus den Migrationen', () => {
    const dir = resolve(import.meta.dirname, '../../../../db/migrations');
    const gefunden = new Set<string>();
    for (const datei of readdirSync(dir).filter((f) => f.endsWith('.sql'))) {
      const sql = readFileSync(resolve(dir, datei), 'utf8');
      for (const m of sql.matchAll(/CREATE TABLE IF NOT EXISTS app\.(\w+)\s*\(([\s\S]*?)\n\);/g)) {
        if (/^\s*person\s+text/m.test(m[2]!)) gefunden.add(m[1]!);
      }
    }
    expect(gefunden.size).toBeGreaterThanOrEqual(8);
    const fehlt = [...gefunden].filter(
      (t) => !(TABELLEN_DER_PERSON as readonly string[]).includes(t) && !(t in AUSGENOMMEN)
    );
    expect(fehlt).toEqual([]);
  });
});
