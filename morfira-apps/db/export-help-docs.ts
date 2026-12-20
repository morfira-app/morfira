import { mkdir, writeFile } from 'fs/promises';
import { join } from 'path';
import pg from 'pg';

/**
 * Exports all help documents from app.help_doc to docs/help/<category>/<type>.md (German) and
 * docs/help/en/<category>/<type>.md (English, Mehrsprachigkeit AP6).
 * Round trip for runtime admin edits: after editing in the app, write them back into the versioned
 * .md files. The English files are generated from the overlay (`db/help-content/i18n/`): an English
 * admin edit belongs there, or the next generator run replaces it.
 *
 *   pnpm help:export
 */
const { Pool } = pg;

const DB_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://morfira:morfira_dev@localhost:5432/morfira';
const HELP_DIR = join(import.meta.dirname, '..', 'docs', 'help');

async function run() {
  const pool = new Pool({ connectionString: DB_URL });
  const { rows } = await pool.query<{
    category: string;
    type_key: string;
    lang: string;
    content_md: string;
  }>(
    'SELECT category, type_key, lang, content_md FROM app.help_doc ORDER BY lang, category, type_key'
  );

  let written = 0;
  for (const row of rows) {
    // German stays in the root (the paths the tests and the seed read), every other language in `<lang>/`.
    const dir = join(row.lang === 'de' ? HELP_DIR : join(HELP_DIR, row.lang), row.category);
    await mkdir(dir, { recursive: true });
    const content = row.content_md.endsWith('\n') ? row.content_md : `${row.content_md}\n`;
    await writeFile(join(dir, `${row.type_key}.md`), content, 'utf8');
    written += 1;
  }

  console.log(`Help-Export: ${written} Dokument(e) nach ${HELP_DIR} geschrieben.`);
  await pool.end();
}

run().catch((err) => {
  console.error('Help-Export fehlgeschlagen:', err);
  process.exit(1);
});
