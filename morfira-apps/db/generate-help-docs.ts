import { mkdir, readdir, rm, writeFile } from 'fs/promises';
import { dirname, join } from 'path';
import pg from 'pg';
import { HELP_LANGS, type HelpLang } from './help-content/render.js';
import { readHelpOverlay } from './help-content/i18n.js';
import {
  buildHelpLanguage,
  GERMAN_TEXTS,
  HELP_SPEC_CATEGORIES,
  schemaTextSource,
  type SchemaRow,
} from './help-content/build.js';

/**
 * Generates the canonical help files docs/help/<category>/<type>.md from the content specs.
 * Element parameters are pulled LIVE from app.config_schema (exactly the source from which the
 * editor builds its forms) — so the parameter tables of the elements stay correct automatically.
 * Action/workflow steps + report blocks carry their parameters directly in the spec (from the Zod schemas).
 *
 *   pnpm tsx --env-file-if-exists=.env db/generate-help-docs.ts
 *
 * Afterwards `pnpm help:seed --force` to update the DB. The .md files are the
 * versioned source; runtime admin edits live in the DB (round trip via `pnpm help:export`).
 *
 * **This run COMPLETELY OVERWRITES the .md files — including anything added by hand.** On 2026-08-16
 * several files were ahead of the specs: `action_step/emit_event.md` described `broadcast` including an
 * example (ADR 0057), `element/button.md` the return value of `resultMappings` — both are in
 * NO spec, a generator run would have deleted them without a comment. So before the run read `git diff`:
 * what the generator removes belongs in `db/help-content/*.ts` as an addition, not discarded.
 *
 * **Two languages (Mehrsprachigkeit AP6).** German goes to `docs/help/<category>/<type>.md` and
 * `docs/help/SKILL.md` as before; English to `docs/help/en/…`, rendered from the spec with the overlay
 * `db/help-content/i18n/<module>.json` applied. A topic whose overlay is incomplete or refused gets no
 * English file (an old one is removed) — readers then get the German one. English parameter tables
 * of the elements take label, help text and placeholder from `apps/frontend/src/locales/schema/en.json`
 * (the keys of ADR 0026, Nachtrag AP5a) and the group names from `configForm.facet` in `en.json`.
 * `--lang=de` or `--lang=en` writes only that language.
 */
const { Pool } = pg;

const DB_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://morfira:morfira_dev@localhost:5432/morfira';
const HELP_DIR = join(import.meta.dirname, '..', 'docs', 'help');

/** Target folder of a language: German in the root (the paths many tests read), English in `en/`. */
function langDir(lang: HelpLang): string {
  return lang === 'de' ? HELP_DIR : join(HELP_DIR, lang);
}

async function loadElementSchema(pool: pg.Pool): Promise<SchemaRow[]> {
  const { rows } = await pool.query<SchemaRow>(
    // `field_key` as a second sort criterion: `sort_order` is not unique (in
    // `element.record-form` two fields share the 36), and on a tie the
    // order in Postgres is undefined. The generator then wrote the affected rows now one way
    // and now another — noise that makes every real help diff unreadable.
    "SELECT scope, field_key, definition FROM app.config_schema WHERE scope LIKE 'element.%' ORDER BY scope, sort_order, field_key"
  );
  return rows;
}

/** `--lang=de|en` restricts the run to one language; without it both are written. */
function languagesFromArgs(): HelpLang[] {
  const arg = process.argv.find((a) => a.startsWith('--lang='))?.slice('--lang='.length);
  if (!arg) return [...HELP_LANGS];
  if (!(HELP_LANGS as readonly string[]).includes(arg)) {
    throw new Error(`--lang must be one of ${HELP_LANGS.join(', ')}`);
  }
  return [arg as HelpLang];
}

/** Writes one language; `false` if a translation was refused or schema texts are missing. */
async function writeLanguage(lang: HelpLang, schemaRows: SchemaRow[]): Promise<boolean> {
  const texts = lang === 'de' ? GERMAN_TEXTS : await schemaTextSource(lang);
  const built = buildHelpLanguage(lang, schemaRows, texts, readHelpOverlay);
  const root = langDir(lang);
  for (const [path, content] of built.files) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content, 'utf8');
  }

  if (lang === 'de') {
    const count = (c: string) =>
      [...built.files.keys()].filter((p) => p.startsWith(`${c}/`)).length;
    console.log(
      `Help-Generate: ${count('element')} Elemente, ${count('action_step')} Action-Steps, ${count('report_block')} Report-Blöcke, ${count('workflow_step')} Workflow-Steps, ${count('design')} Design-Leitfäden, ${count('branche')} Branchen-Leitfäden, ${count('anleitung')} Anleitungen + SKILL.md geschrieben.`
    );
    return true;
  }

  // A translation is generated, never written by hand: a file this run did not write (overlay now
  // incomplete or stale) would show outdated text instead of the current German.
  const stale = [
    ...(
      await Promise.all(
        HELP_SPEC_CATEGORIES.map(async ([category]) =>
          (await readdir(join(root, category)).catch(() => [] as string[]))
            .filter((f) => f.endsWith('.md'))
            .map((f) => `${category}/${f}`)
        )
      )
    ).flat(),
    'SKILL.md',
  ].filter((p) => !built.files.has(p));
  for (const path of stale) await rm(join(root, path), { force: true });

  const topics = [...built.files.keys()].filter((p) => p !== 'SKILL.md').length;
  console.log(
    `Help-Generate (${lang}): ${topics} topics written${topics > 0 ? ' + SKILL.md' : ''}, ${built.untranslated.length} without a complete translation (readers get German).`
  );
  for (const r of built.refused) console.error(`  refused overlay entry ${r.key} (${r.reason})`);
  for (const [typeKey, keys] of built.missingSchemaTexts) {
    console.error(`  element/${typeKey}: missing schema texts — ${keys.join(', ')}`);
  }
  return built.refused.length === 0 && built.missingSchemaTexts.size === 0;
}

async function run() {
  const languages = languagesFromArgs();
  const pool = new Pool({ connectionString: DB_URL });
  const schemaRows = await loadElementSchema(pool);
  let clean = true;
  for (const lang of languages) clean = (await writeLanguage(lang, schemaRows)) && clean;
  await pool.end();
  // A refused entry is a stale translation: the files are written, but the run is not clean.
  if (!clean) process.exitCode = 1;
}

run().catch((err) => {
  console.error('Help-Generate fehlgeschlagen:', err);
  process.exit(1);
});
