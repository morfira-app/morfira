import { HELP_CATEGORIES, HELP_LANGUAGES } from '@morfira/zod-schemas';
import type { HelpCategory, HelpLanguage } from '@morfira/zod-schemas';

import { pool } from '../db/pool.js';
import { istSichtbar, type Seitensicht } from './seitenrecht/sichtbar.js';
import { localizedText } from './localized-text.js';
import { AppError } from '../middleware/error-handler.js';

/**
 * Help system (ADR 0060) — the data logic behind both entry points. Reading/searching hangs on the
 * open `helpRouter` (`/api/help`, every signed-in user), writing on the admin-gated
 * `/api/admin/help`. Both routers share this service so the queries do not drift apart in two
 * places — the same reasoning as with `rbac.ts` ("the one role decision").
 *
 * **Two languages (Mehrsprachigkeit AP6, Mig. 318).** A topic has a row per language. Readers get
 * their language and, where a topic has no row in it, the other one — every returned row names its
 * `lang`, so the interface can say "only available in German". The builder agent reads in the
 * language of the person it works for, `apps_help` in the one it is asked for.
 */

export interface HelpDocRow {
  category: HelpCategory;
  type_key: string;
  lang: HelpLanguage;
  title: string;
  content_md: string;
  updated_at: string | null;
  updated_by: string | null;
}

/** One existing language version of a topic — the editor compares their times. */
export interface HelpDocVersion {
  lang: HelpLanguage;
  updated_at: string | null;
  updated_by: string | null;
}

/** A help text as the reader gets it, plus the languages the topic exists in. */
export interface HelpDocView extends HelpDocRow {
  languages: HelpDocVersion[];
}

export interface HelpIndexRow {
  category: HelpCategory;
  type_key: string;
  lang: HelpLanguage;
  title: string;
  updated_at: string | null;
  updated_by: string | null;
  has_content: boolean;
}

export interface HelpSearchRow {
  category: HelpCategory;
  type_key: string;
  lang: HelpLanguage;
  title: string;
  snippet: string;
}

/**
 * The full-text vector of a row in its own language (`fts_config`: `english` for English, else
 * `german`). Must stay the exact expression of `idx_help_doc_fts` (Mig. 318).
 */
const FTS = `to_tsvector(fts_config, coalesce(title, '') || ' ' || coalesce(content_md, ''))`;

/** The text search configuration of each help language — the CASE of `fts_config` (Mig. 318). */
const FTS_CONFIG: Record<HelpLanguage, string> = { de: 'german', en: 'english' };

/**
 * `FTS @@ <query>` in the row's language. Written out per language with a constant configuration:
 * with `<fn>(fts_config, $n)` the query would depend on the row, and the index could not serve it
 * (measured: 124 ms seq scan instead of 15 ms bitmap scan).
 */
const ftsMatch = (fn: string, param: string) =>
  `(${HELP_LANGUAGES.map(
    (l) =>
      `(fts_config = '${FTS_CONFIG[l]}'::regconfig AND ${FTS} @@ ${fn}('${FTS_CONFIG[l]}', ${param}))`
  ).join(' OR ')})`;

/**
 * The rows a reader of language `$n` sees: their language, and the other one where the topic has
 * no row in theirs. The same set for the index and all three search stages.
 */
const readerSet = (param: string) =>
  `(d.lang = ${param} OR NOT EXISTS (
     SELECT 1 FROM app.help_doc o
      WHERE o.category = d.category AND o.type_key = d.type_key AND o.lang = ${param}))`;

/**
 * The help language for a person's locale: one the help exists in, otherwise English — the language
 * every instance can be addressed in (ADR 0592).
 */
export function helpLanguage(locale: string): HelpLanguage {
  const code = locale.slice(0, 2).toLowerCase();
  return (HELP_LANGUAGES as readonly string[]).includes(code) ? (code as HelpLanguage) : 'en';
}

/** Throws `400` if the path category does not belong to the catalog. */
export function assertHelpCategory(value: string): HelpCategory {
  if (!(HELP_CATEGORIES as readonly string[]).includes(value)) {
    throw new AppError(400, 'VALIDATION_ERROR', `Unknown help category "${value}"`);
  }
  return value as HelpCategory;
}

/** Throws `400` if `value` is not a help language. */
export function assertHelpLanguage(value: string): HelpLanguage {
  if (!(HELP_LANGUAGES as readonly string[]).includes(value)) {
    throw new AppError(400, 'VALIDATION_ERROR', `Unknown help language "${value}"`);
  }
  return value as HelpLanguage;
}

/**
 * Index of all help texts (without content) — carries the coverage view and the Help center. One
 * row per topic, in `lang` where it exists.
 */
export async function listHelpDocs(lang: HelpLanguage): Promise<HelpIndexRow[]> {
  const result = await pool.query(
    `SELECT category, type_key, lang, title, updated_at, updated_by,
            (content_md <> '') AS has_content
     FROM app.help_doc d
     WHERE ${readerSet('$1')}
     ORDER BY category, type_key`,
    [lang]
  );
  return result.rows as HelpIndexRow[];
}

/** The search words of a query — unique, lowercase, at most eight (more does not add to the hit set). */
export function suchWoerter(query: string): string[] {
  const woerter = (query.toLowerCase().match(/[\p{L}\p{N}_]{2,}/gu) ?? []).filter(Boolean);
  return [...new Set(woerter)].slice(0, 8);
}

/** A word as an ILIKE pattern, with `%` and `_` in the word itself escaped. */
function likeMuster(wort: string): string {
  return `%${wort.replace(/[\\%_]/g, (z) => `\\${z}`)}%`;
}

/**
 * Global full-text search in three stages — the first one with hits wins:
 *
 * 1. FTS over **all** words (`plainto_tsquery`) — the most precise hits;
 * 2. FTS over **any** of the words, by rank (`websearch_to_tsquery` with `or`);
 * 3. Partial-word search per word, sorted by the number of matched words — catches partial words
 *    and short terms that FTS discards (without it "kpi" or "ocr" returns nothing).
 *
 * Every stage searches the reader's set (`readerSet`) and stems each row in its own language
 * (`fts_config`), so an English row is matched with English stemming and a German fallback row with
 * German.
 *
 * Until the demo runs (finding A3) there was only stage 1 and a partial-word search over the
 * **whole phrase**: a query of several words ("formatter number Dezimalstellen") almost always
 * found nothing — 14 of 19 searches by a build assistant came back empty.
 */
export async function searchHelpDocs(query: string, lang: HelpLanguage): Promise<HelpSearchRow[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const headline = (tsquery: string) =>
    `ts_headline(fts_config, content_md, ${tsquery},
       'StartSel=«,StopSel=»,MaxFragments=2,MinWords=4,MaxWords=16,FragmentDelimiter= … ') AS snippet`;

  const alle = await pool.query(
    `SELECT category, type_key, lang, title, ${headline('plainto_tsquery(fts_config, $1)')}
     FROM app.help_doc d
     WHERE ${readerSet('$2')} AND ${ftsMatch('plainto_tsquery', '$1')}
     ORDER BY ts_rank(${FTS}, plainto_tsquery(fts_config, $1)) DESC
     LIMIT 50`,
    [q, lang]
  );
  if (alle.rows.length > 0) return alle.rows as HelpSearchRow[];

  const woerter = suchWoerter(q);
  if (woerter.length > 1) {
    const oder = woerter.join(' or ');
    const irgendeins = await pool.query(
      `SELECT category, type_key, lang, title, ${headline('websearch_to_tsquery(fts_config, $1)')}
       FROM app.help_doc d
       WHERE ${readerSet('$2')} AND ${ftsMatch('websearch_to_tsquery', '$1')}
       ORDER BY ts_rank(${FTS}, websearch_to_tsquery(fts_config, $1)) DESC
       LIMIT 50`,
      [oder, lang]
    );
    if (irgendeins.rows.length > 0) return irgendeins.rows as HelpSearchRow[];
  }

  const muster = (woerter.length > 0 ? woerter : [q.toLowerCase()]).map(likeMuster);
  const teilwort = await pool.query(
    `SELECT category, type_key, lang, title,
            substr(regexp_replace(content_md, '\\s+', ' ', 'g'), 1, 160) AS snippet
     FROM app.help_doc d
     WHERE ${readerSet('$2')} AND (title ILIKE ANY($1::text[]) OR content_md ILIKE ANY($1::text[]))
     ORDER BY (SELECT count(*) FROM unnest($1::text[]) AS m(p)
                WHERE title ILIKE m.p OR content_md ILIKE m.p) DESC,
              title
     LIMIT 50`,
    [muster, lang]
  );
  return teilwort.rows as HelpSearchRow[];
}

/**
 * A help text in `lang`, else in the other language — `null` if the topic does not exist. The
 * category is not checked: the builder agent passes what the model wrote.
 */
export async function findHelpDoc(
  category: string,
  typeKey: string,
  lang: HelpLanguage
): Promise<HelpDocRow | null> {
  const result = await pool.query(
    `SELECT category, type_key, lang, title, content_md, updated_at, updated_by
     FROM app.help_doc WHERE category = $1 AND type_key = $2
     ORDER BY (lang = $3) DESC LIMIT 1`,
    [category, typeKey, lang]
  );
  return (result.rows[0] as HelpDocRow | undefined) ?? null;
}

/**
 * Read a help text: in `lang`, else in the other language; with `exact` (the editor) only in `lang`.
 * If it is missing, an empty default comes back instead of `404`: the dialog should open and show the
 * admin the create button, not abort with an error. `languages` lists the existing versions.
 */
export async function getHelpDoc(
  category: HelpCategory,
  typeKey: string,
  lang: HelpLanguage,
  exact = false
): Promise<HelpDocView> {
  const result = await pool.query(
    `SELECT category, type_key, lang, title, content_md, updated_at, updated_by
     FROM app.help_doc WHERE category = $1 AND type_key = $2
     ORDER BY (lang = $3) DESC, lang`,
    [category, typeKey, lang]
  );
  const rows = result.rows as HelpDocRow[];
  const languages = rows.map((r) => ({
    lang: r.lang,
    updated_at: r.updated_at,
    updated_by: r.updated_by,
  }));
  const row = exact ? rows.find((r) => r.lang === lang) : rows[0];
  return {
    ...(row ?? {
      category,
      type_key: typeKey,
      lang,
      title: typeKey,
      content_md: '',
      updated_at: null,
      updated_by: null,
    }),
    languages,
  };
}

/** Create/update a help text in one language (upsert). The audit entry stays with the caller. */
export async function upsertHelpDoc(
  category: HelpCategory,
  typeKey: string,
  lang: HelpLanguage,
  input: { title: string; content: string },
  username: string
): Promise<HelpDocRow> {
  const result = await pool.query(
    `INSERT INTO app.help_doc (category, type_key, lang, title, content_md, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (category, type_key, lang)
       DO UPDATE SET title = EXCLUDED.title, content_md = EXCLUDED.content_md,
                     updated_by = EXCLUDED.updated_by, updated_at = now()
     RETURNING category, type_key, lang, title, content_md, updated_at, updated_by`,
    [category, typeKey, lang, input.title, input.content, username]
  );
  return result.rows[0] as HelpDocRow;
}

/** A page help of an app — the text behind "Hilfe zu dieser Seite" in the help menu. */
export interface SeitenHilfe {
  slug: string;
  title: string;
  help: string;
}

/**
 * The page helps of an app — collected as a manual to read through.
 *
 * The help menu shows the help of **one** page. Whoever is getting up to speed does not want to
 * click through 32 pages one by one to learn what the app can do at all. The Help center so far
 * had only building-block helps for the builders — for the users there was nothing.
 *
 * Only pages with content: an entry that is empty on click is worse than none. The order is that of
 * the menu (`sort_order`), not alphabetical — it follows the structure of the app.
 */
export async function listPageHelp(
  appId: number,
  sicht: Seitensicht,
  locale?: string
): Promise<SeitenHilfe[]> {
  // Heading, title and help may be `$i18n` nodes (ADR 0026): read raw, shown in the reader's language.
  const result = await pool.query<{
    id: number;
    slug: string;
    heading?: unknown;
    title: unknown;
    help: unknown;
  }>(
    `SELECT p.id, p.slug, p.meta->'heading' AS heading, p.meta->'title' AS title,
            p.meta->'help' AS help
       FROM app.application_page p
      WHERE p.app_id = $1
        AND p.is_active
        AND coalesce(p.meta->>'help', '') <> ''
      ORDER BY p.sort_order, p.slug`,
    [appId]
  );
  // A page help describes the page — only for those who may see it (ADR 0330).
  return result.rows
    .filter((r) => istSichtbar(sicht, r.id))
    .map((r) => ({
      slug: r.slug,
      title: localizedText(r.heading, locale) || localizedText(r.title, locale) || r.slug,
      help: localizedText(r.help, locale),
    }))
    .filter((r) => r.help !== '');
}
