import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const MIG_DIR = fileURLToPath(new URL('../../../../db/migrations/', import.meta.url));
const sql = (datei: string) => readFileSync(join(MIG_DIR, datei), 'utf8');

/**
 * ADR 0130 — a run is a log, not an appendage of the app.
 *
 * `ai_run.app_id` was deleted along via CASCADE. On 2026-09-03 the test bench thereby destroyed
 * **fourteen of its own runs**: it creates a throwaway app per case and cleans it up at the end —
 * runs 30 to 43 were gone within minutes, along with any possibility of comparing step counts across
 * a series. It was only noticed when a query for them came back empty.
 *
 * What is tested here is the **migration**, not the running database: a test that needs a connection
 * does not run in CI — and that is exactly where the rule is meant to hold.
 */
describe('Ein Lauf überlebt das Löschen seiner App', () => {
  const migration = '137_lauf_ueberlebt_app.sql';

  it('setzt den Fremdschlüssel auf SET NULL', () => {
    const inhalt = sql(migration);
    expect(inhalt).toMatch(/DROP CONSTRAINT IF EXISTS ai_run_app_id_fkey/);
    expect(inhalt).toMatch(
      /FOREIGN KEY \(app_id\) REFERENCES app\.application\(id\) ON DELETE SET NULL/
    );
  });

  it('legt den Constraint unter demselben Namen wieder an', () => {
    // Another name would leave two truths: the old one in existing databases, the new one here.
    const inhalt = sql(migration);
    const drops = inhalt.match(/DROP CONSTRAINT IF EXISTS (\w+)/)?.[1];
    const adds = inhalt.match(/ADD CONSTRAINT (\w+)/)?.[1];
    expect(drops).toBe('ai_run_app_id_fkey');
    expect(adds).toBe(drops);
  });

  it('erklärt an der Spalte, was ein leeres app_id bedeutet', () => {
    // Without a comment someone will later read “NULL” and take it for a bug.
    expect(sql(migration)).toMatch(/COMMENT ON COLUMN app\.ai_run\.app_id/);
  });

  it('keine Migration stellt CASCADE für ai_run.app_id wieder her', () => {
    // The actual protection: the next migration that touches this table must not
    // reverse the decision by accident.
    const spaeter = readdirSync(MIG_DIR)
      .filter((f) => f.endsWith('.sql') && Number(f.slice(0, 3)) > 137)
      .filter((f) => /ai_run_app_id_fkey/.test(sql(f)));
    for (const f of spaeter) {
      expect(sql(f), `${f} fasst den Fremdschlüssel an`).not.toMatch(
        /ai_run_app_id_fkey[\s\S]{0,200}ON DELETE CASCADE/
      );
    }
  });

  it('die Ursprungs-Migration bleibt unangetastet', () => {
    // 135 still carries CASCADE — migrations are not rewritten, they are superseded.
    // Whoever changes that breaks every database that has already run 135.
    expect(sql('135_ai_run.sql')).toMatch(/ON DELETE CASCADE/);
  });
});
