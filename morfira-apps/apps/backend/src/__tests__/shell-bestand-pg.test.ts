import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

/**
 * Migration 301 (ADR 0539): existing instances keep the shell
 * “Klassisch” (classic), new ones get the default. “Existing” means: there is already an app.
 *
 * The pg tests' template is migrated empty — just like a fresh install. After that the
 * migration is run again against the situations that an upgrade finds.
 */
const URL = process.env['TEST_PG_URL'];
const MIGRATION = readFileSync(
  resolve(import.meta.dirname, '../../../../db/migrations/301_shell_bestand_klassisch.sql'),
  'utf8'
);

describe.skipIf(!URL)('Migration 301: Shell im Bestand (Postgres)', () => {
  let db: pg.Pool;
  const einstellung = async () =>
    (
      await db.query<{ value: string }>(
        "SELECT value FROM app.instance_setting WHERE key = 'ui.appearance'"
      )
    ).rows[0]?.value;

  beforeAll(() => {
    db = new pg.Pool({ connectionString: URL });
  });
  afterAll(async () => {
    await db.end();
  });
  beforeEach(async () => {
    await db.query("DELETE FROM app.instance_setting WHERE key = 'ui.appearance'");
    await db.query("DELETE FROM app.application WHERE slug = 'shell-bestand'");
  });

  it('Neuinstallation (keine App): schreibt nichts — es gilt die Vorgabe', async () => {
    await db.query(MIGRATION);
    expect(await einstellung()).toBeUndefined();
  });

  it('Bestand ohne Erscheinungsbild: legt { shell: klassisch } an', async () => {
    await db.query(
      "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ('shell-bestand', 'S', '{}', 'shell_bestand')"
    );
    await db.query(MIGRATION);
    expect(JSON.parse((await einstellung())!)).toEqual({ shell: { stil: 'klassisch' } });
  });

  it('Bestand mit Erscheinungsbild: ergänzt, ohne vorhandene Angaben anzufassen', async () => {
    await db.query(
      "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ('shell-bestand', 'S', '{}', 'shell_bestand')"
    );
    await db.query(
      'INSERT INTO app.instance_setting (key, value) VALUES (\'ui.appearance\', \'{"accent":"#2563eb","neutral":"stone"}\')'
    );
    await db.query(MIGRATION);
    expect(JSON.parse((await einstellung())!)).toEqual({
      accent: '#2563eb',
      neutral: 'stone',
      shell: { stil: 'klassisch' },
    });
  });

  it('eine schon gesetzte Shell bleibt unberührt — auch bei zweitem Lauf', async () => {
    await db.query(
      "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ('shell-bestand', 'S', '{}', 'shell_bestand')"
    );
    const gesetzt = '{"shell":{"stil":"verlauf","farben":{"preset":"morfira"}}}';
    await db.query("INSERT INTO app.instance_setting (key, value) VALUES ('ui.appearance', $1)", [
      gesetzt,
    ]);
    await db.query(MIGRATION);
    await db.query(MIGRATION);
    expect(await einstellung()).toBe(gesetzt);
  });
});
