import { readdir, readFile } from 'fs/promises';
import { join } from 'path';
import pg from 'pg';

import { seedHelpDocs } from './help-seed.js';
import { prepareMigrationSql } from './migration-sql.js';

const { Pool } = pg;

const DB_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://morfira:morfira_dev@localhost:5432/morfira';
const MIGRATIONS_DIR = join(import.meta.dirname, 'migrations');
const STATUS_ONLY = process.argv.includes('--status');
/**
 * Session advisory lock held for the whole run: a second runner (two upgrades started at once,
 * a migrate container restarted by hand) waits instead of applying the same files in parallel.
 */
const LOCK_KEY = "hashtext('morfira.apps.migrate')";

async function ensureMigrationsTable(client: pg.PoolClient): Promise<void> {
  const create = `
    CREATE TABLE IF NOT EXISTS app.schema_migrations (
      filename  TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  // Schema first only when it is missing: CREATE SCHEMA IF NOT EXISTS checks the CREATE right on
  // the database before it looks for the schema, and app_owner does not need that right.
  await client.query(create).catch(async () => {
    await client.query('CREATE SCHEMA IF NOT EXISTS app');
    await client.query(create);
  });
}

async function appliedFiles(client: pg.PoolClient): Promise<Set<string>> {
  const { rows } = await client.query<{ filename: string }>(
    'SELECT filename FROM app.schema_migrations ORDER BY filename'
  );
  return new Set(rows.map((r) => r.filename));
}

async function applyPending(client: pg.PoolClient, files: string[]): Promise<void> {
  const { rows: free } = await client.query<{ ok: boolean }>(
    `SELECT pg_try_advisory_lock(${LOCK_KEY}) AS ok`
  );
  if (!free[0]?.ok) {
    console.log('Another migration run holds the lock — waiting for it to finish...');
    await client.query(`SELECT pg_advisory_lock(${LOCK_KEY})`);
  }

  // Read what is applied only under the lock: a run that waited sees the other run's work.
  const appliedSet = await appliedFiles(client);
  const pending = files.filter((f) => !appliedSet.has(f));

  // Check every pending file before applying the first one, so a bad file stops the run
  // before it changed anything.
  const prepared: { file: string; sql: string }[] = [];
  for (const file of pending) {
    const sql = await readFile(join(MIGRATIONS_DIR, file), 'utf8');
    prepared.push({ file, sql: prepareMigrationSql(file, sql) });
  }

  if (prepared.length === 0) {
    console.log('All migrations already applied.');
  } else {
    // Each file and its row in schema_migrations commit together — or not at all. Before this,
    // an abort between the two left a migration applied but unrecorded, and it ran again.
    for (const { file, sql } of prepared) {
      console.log(`Applying ${file}...`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO app.schema_migrations (filename) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      }
      console.log(`  ✓ ${file}`);
    }
    console.log(`\n${prepared.length} migration(s) applied.`);
  }
}

async function run() {
  const pool = new Pool({ connectionString: DB_URL });
  // What a migration reports via RAISE NOTICE belongs in the log (e.g. the grants that
  // migration 176 creates for the existing use of global connectors — ADR 0222).
  pool.on('connect', (client) => {
    client.on('notice', (n) => {
      // The “… already exists, skipping” of the IF NOT EXISTS branches is the same noise on every run.
      if (n.message && !n.message.endsWith('skipping')) console.log(`  ℹ ${n.message}`);
    });
  });

  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();

  // One connection for the whole run: the advisory lock and each migration's transaction belong
  // to a session, and a pool may hand out a different connection per query.
  const client = await pool.connect();
  try {
    await ensureMigrationsTable(client);

    if (STATUS_ONLY) {
      const appliedSet = await appliedFiles(client);
      console.log('\nMigration status:');
      for (const file of files) {
        const status = appliedSet.has(file) ? '✓' : '○';
        console.log(`  ${status} ${file}`);
      }
    } else {
      await applyPending(client, files);
    }
  } finally {
    // Ending the session releases the advisory lock as well; unlocking explicitly keeps it short.
    await client.query(`SELECT pg_advisory_unlock_all()`).catch(() => undefined);
    client.release();
  }

  if (!STATUS_ONLY) await syncHelpDocs(pool);
  await pool.end();
}

/**
 * Bring the shipped help texts to the shipped state — **always**, even without a
 * pending migration: an improved help usually comes without a schema change.
 *
 * Until 2026-08-16 `help:seed` ran only by hand, and the `.md` files were not even in the image —
 * an instance therefore kept the help of its first installation forever. The `refresh` mode
 * updates only what the shipped state itself wrote; a text edited in the admin
 * stays (`updated_by`).
 *
 * **An error here does not tip over the migration run.** The migrations are already committed at this point,
 * and `apps-backend` starts only when this one-shot succeeded
 * (`depends_on: service_completed_successfully`) — a missing help text must not keep the instance
 * from booting. It is reported anyway, and as an error, not as a footnote.
 */
async function syncHelpDocs(pool: pg.Pool): Promise<void> {
  try {
    const { updated, skipped, deleted } = await seedHelpDocs(pool, 'refresh');
    console.log(
      `Hilfe-Texte: ${updated} aktualisiert, ${skipped} unangetastet (unverändert oder Admin-Edits), ${deleted} entfernt.`
    );
  } catch (err) {
    console.error('Hilfe-Texte konnten nicht aktualisiert werden:', err);
  }
}

run().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
