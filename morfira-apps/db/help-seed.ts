import { readdir, readFile, stat } from 'fs/promises';
import { join } from 'path';
import type pg from 'pg';

/**
 * The seed logic of the help documents (docs/help/<category>/<type>.md → app.help_doc) as a
 * library — used by the CLI `seed-help-docs.ts` **and** by the migration run `migrate.ts`.
 *
 * **Why three modes.** Until 2026-08-16 there was only "touch nothing" and "overwrite everything", and
 * the seed did not run in the bundle at all — an improved help never reached a running
 * instance, a `--force` at upgrade would have deleted every admin edit for it. The
 * middle mode solves this at the place where the information lies anyway: `updated_by`
 * distinguishes the shipped state (`'seed'`) from the human (username, set in
 * `upsertHelpDoc`). Only what nobody has touched is updated.
 *
 * **Two languages (Mehrsprachigkeit AP6, Mig. 318).** German comes from `docs/help/<category>/`,
 * English from `docs/help/en/<category>/`; each row carries its `lang`, the modes apply per row. A
 * row is only rewritten when its text changed, and all rows of one run share one `updated_at`: the
 * help editor compares the two languages by that time and warns when one is older — a run that
 * touched every row, or wrote German and English seconds apart, would make that comparison useless.
 */

const HELP_DIR = join(import.meta.dirname, '..', 'docs', 'help');

/** Languages and their trees: German in the root (as before AP6), every other one in `<lang>/`. */
const languageDirs = (root: string): ReadonlyArray<readonly [string, string]> => [
  ['de', root],
  ['en', join(root, 'en')],
];

// In sync with HELP_CATEGORIES in packages/zod-schemas/src/help.ts (local here, so that the
// seed runs from db/ without workspace resolution) — guard: help-seed-deployment.test.ts.
const CATEGORIES = [
  'element',
  'action_step',
  'report_block',
  'workflow_step',
  'design',
  'branche',
  'anleitung',
] as const;

/** What stands as `updated_by` when the text comes from the shipped state (not from a human). */
export const SEED_AUTHOR = 'seed';

export type SeedMode = 'insert-only' | 'refresh' | 'force';

export interface SeedResult {
  inserted: number;
  updated: number;
  /** Existing and deliberately untouched (already current or edited by an admin). */
  skipped: number;
  /** Shipped rows whose file no longer exists in their language tree (`refresh`/`force`). */
  deleted: number;
}

/**
 * H1 line (`# Title`) as the title; fallback = type_key. The key in parentheses that the generator
 * appends (`# Tabelle (\`table\`)`), is not part of the title — otherwise it stood with backticks in every
 * tile of the Help center (ADR 0198).
 */
export function extractTitle(md: string, fallback: string): string {
  const line = md.split('\n').find((l) => l.startsWith('# '));
  if (!line) return fallback;
  return (
    line
      .replace(/^#\s+/, '')
      .replace(/\s*\(`[^`]+`\)\s*$/, '')
      .trim() || fallback
  );
}

/**
 * The SQL per mode. `refresh` differs from `force` only by the WHERE clause on the
 * DO UPDATE — it is the whole promise "admin edits stay".
 */
export function seedStatement(mode: SeedMode): string {
  const insert = `INSERT INTO app.help_doc (category, type_key, lang, title, content_md, updated_by, updated_at)
     VALUES ($1, $2, $5, $3, $4, '${SEED_AUTHOR}', $6)
     ON CONFLICT (category, type_key, lang)`;
  const set = `DO UPDATE SET title = EXCLUDED.title, content_md = EXCLUDED.content_md,
                     updated_by = '${SEED_AUTHOR}', updated_at = EXCLUDED.updated_at`;
  if (mode === 'force') return `${insert} ${set}`;
  if (mode === 'refresh') {
    // `updated_by IS NULL` covers existing data that arose before `updated_by` was introduced.
    // An unchanged text keeps its time (see the module comment).
    return `${insert} ${set}
       WHERE (app.help_doc.updated_by IS NULL OR app.help_doc.updated_by = '${SEED_AUTHOR}')
         AND (app.help_doc.title, app.help_doc.content_md)
             IS DISTINCT FROM (EXCLUDED.title, EXCLUDED.content_md)`;
  }
  return `${insert} DO NOTHING`;
}

/**
 * Runs the seed. The caller brings the pool — that is how `migrate.ts` uses its own. `helpDir` is
 * the shipped tree; a test passes its own.
 */
export async function seedHelpDocs(
  db: Pick<pg.Pool, 'query'>,
  mode: SeedMode = 'insert-only',
  helpDir: string = HELP_DIR
): Promise<SeedResult> {
  const statement = seedStatement(mode);
  const result: SeedResult = { inserted: 0, updated: 0, skipped: 0, deleted: 0 };
  const runAt = new Date().toISOString();
  // Per language the topics that have a file — `<category>/<type>`.
  const present = new Map<string, string[]>();

  for (const [lang, root] of languageDirs(helpDir)) {
    const seen: string[] = [];
    present.set(lang, seen);
    for (const category of CATEGORIES) {
      const dir = join(root, category);
      let files: string[];
      try {
        files = (await readdir(dir)).filter((f) => f.endsWith('.md'));
      } catch {
        // English exists only for translated topics — a missing tree is normal there.
        if (lang === 'de') console.warn(`  (kein Verzeichnis ${dir} — uebersprungen)`);
        continue;
      }

      for (const file of files) {
        const path = join(dir, file);
        if (!(await stat(path)).isFile()) continue;
        const typeKey = file.replace(/\.md$/, '');
        seen.push(`${category}/${typeKey}`);
        const content = await readFile(path, 'utf8');
        const title = extractTitle(content, typeKey);

        // `rowCount` tells the cases apart: 1 = written, 0 = the ON CONFLICT clause
        // rejected it (already present, unchanged or edited by an admin).
        const res = await db.query(statement, [category, typeKey, title, content, lang, runAt]);
        const written = (res.rowCount ?? 0) > 0;
        if (!written) result.skipped += 1;
        else if (mode === 'insert-only') result.inserted += 1;
        else result.updated += 1;
      }
    }
  }
  if (mode !== 'insert-only') result.deleted = await removeVanished(db, present);
  return result;
}

/**
 * Removes the shipped rows whose file is gone from their language tree — an English translation that
 * became stale (the generator then deletes its file) would otherwise keep being shown instead of the
 * current German. Only rows the seed owns (`updated_by` = 'seed' or NULL, as in `refresh`); an admin
 * edit stays. Without a single German file nothing is removed: that is a broken image (as before
 * 2026-08-16, when `docs/` was missing in it), not a release that dropped every topic.
 */
async function removeVanished(
  db: Pick<pg.Pool, 'query'>,
  present: Map<string, string[]>
): Promise<number> {
  if ((present.get('de') ?? []).length === 0) {
    console.warn('  (keine deutschen Hilfe-Dateien gefunden — nichts entfernt)');
    return 0;
  }
  let deleted = 0;
  for (const [lang, topics] of present) {
    const res = await db.query(
      `DELETE FROM app.help_doc
        WHERE lang = $1
          AND (updated_by IS NULL OR updated_by = '${SEED_AUTHOR}')
          AND NOT (category || '/' || type_key = ANY($2::text[]))`,
      [lang, topics]
    );
    deleted += res.rowCount ?? 0;
  }
  return deleted;
}
