import pg from 'pg';

import { seedHelpDocs, type SeedMode } from './help-seed.js';

/**
 * CLI around the seed logic (`help-seed.ts`) — plays docs/help/<category>/<type>.md (German) and
 * docs/help/en/<category>/<type>.md (English) into app.help_doc.
 *
 *   pnpm help:seed              # only create missing entries
 *   pnpm help:seed --refresh    # additionally update shipped texts,
 *                               #   admin edits stay in place  ← path of the release
 *   pnpm help:seed --force      # overwrite EVERYTHING, including admin edits
 *
 * In the bundle the `refresh` mode runs automatically at the end of `migrate.ts` — this CLI is the
 * manual path (development, targeted reset with `--force`).
 *
 * The .md files are the canonical, versioned source; runtime admin edits live in the DB
 * and can be written back via `pnpm help:export`.
 */
const { Pool } = pg;

const DB_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://morfira:morfira_dev@localhost:5432/morfira';

function modeFromArgv(argv: string[]): SeedMode {
  if (argv.includes('--force')) return 'force';
  if (argv.includes('--refresh')) return 'refresh';
  return 'insert-only';
}

async function run() {
  const mode = modeFromArgv(process.argv);
  const pool = new Pool({ connectionString: DB_URL });
  const { inserted, updated, skipped, deleted } = await seedHelpDocs(pool, mode);
  console.log(
    mode === 'insert-only'
      ? `Help-Seed: ${inserted} neu, ${skipped} bereits vorhanden (mit --refresh aktualisieren).`
      : `Help-Seed (${mode}): ${updated} geschrieben, ${skipped} unangetastet, ${deleted} entfernt (Datei weg).`
  );
  await pool.end();
}

run().catch((err) => {
  console.error('Help-Seed fehlgeschlagen:', err);
  process.exit(1);
});
