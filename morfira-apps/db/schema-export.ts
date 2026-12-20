import { readdir, writeFile, readFile, mkdir } from 'fs/promises';
import { join } from 'path';
import pg from 'pg';

const { Pool } = pg;

/**
 * Exports `app.config_schema` as tracked JSON — the input of the canon guard
 * (`config-schema-kanon.test.ts`, ADR 0082).
 *
 * Why an export and not a query in the test: CI has no database. But the test should apply on
 * **every** run, not only where an instance happens to be running — otherwise a
 * migration with the wrong group only surfaces for the user.
 *
 * So that the export does not drift from the migrations, it records up to which migration it
 * is valid: `migrationLevel` is the highest number of a migration that touches `config_schema` at all.
 * If such a migration is added without anyone exporting, the test fails.
 *
 *   pnpm db:schema-export
 *
 * The export is also the German source of the settings texts in the UI (ADR 0026, Nachtrag AP5):
 * afterwards run `MORFIRA_SCHEMA_TEXTE=de pnpm --filter @morfira/frontend exec vitest run schema-texte`
 * and update `apps/frontend/src/locales/schema/en.json` — the guard `schema-texte.test.ts` says which.
 */
const DB_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://morfira:morfira_dev@localhost:5432/morfira';
const MIGRATIONS_DIR = join(import.meta.dirname, 'migrations');
const OUT_DIR = join(import.meta.dirname, 'schema-export');
const OUT_FILE = join(OUT_DIR, 'config-schema.json');

/** Highest migration number that touches `config_schema` — the export's drift anchor. */
export async function highestConfigSchemaMigration(dir: string): Promise<number> {
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  let level = 0;
  for (const file of files) {
    const sql = await readFile(join(dir, file), 'utf8');
    if (!sql.includes('config_schema')) continue;
    const n = Number.parseInt(file.slice(0, 3), 10);
    if (Number.isFinite(n)) level = Math.max(level, n);
  }
  return level;
}

async function run(): Promise<void> {
  const pool = new Pool({ connectionString: DB_URL });
  try {
    const { rows } = await pool.query(
      `SELECT scope, field_key, sort_order, definition
         FROM app.config_schema
        WHERE scope LIKE 'element.%'
        ORDER BY scope, sort_order`
    );
    const migrationLevel = await highestConfigSchemaMigration(MIGRATIONS_DIR);
    await mkdir(OUT_DIR, { recursive: true });
    await writeFile(
      OUT_FILE,
      JSON.stringify({ migrationLevel, fields: rows }, null, 2) + '\n',
      'utf8'
    );
    console.warn(`config-schema.json: ${rows.length} Felder, Stand Migration ${migrationLevel}`);
  } finally {
    await pool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
