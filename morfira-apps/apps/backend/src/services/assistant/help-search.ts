import { pool } from '../../db/pool.js';
import { gesperrteIds, type Seitensicht } from '../seitenrecht/sichtbar.js';
import { localizedText, metaAllLanguagesSql } from '../localized-text.js';

/**
 * Usage questions of the user assistant (ADR 0104).
 *
 * The search covers the **page help of this app** (`application_page.meta->>'help'`, ADR 0060) —
 * not the builder help (`help_doc`). That is the difference between two kinds of knowledge:
 * the builder help explains to an administrator what a `record-form` is and which fields its
 * configuration has. A user asks “how do I enter a vacation day?” — and the answer
 * to that is written by the admin into the page help, for exactly this audience. Offering the builder help
 * here would mean handing the asker the manual of the toolbox with which
 * their app was built.
 *
 * Full-text search as in `services/help.ts`, with a fallback to a substring search: a
 * user types keywords, not search syntax, and a help without hits is worse than an
 * imprecise one.
 */

// Title and help may be `$i18n` nodes (ADR 0026): the search reads every language, the hit is
// handed to the model in the instance default (texts for models are not localized per reader yet).
const TITLE_TEXT = metaAllLanguagesSql('p.meta', 'title');
const HELP_TEXT = metaAllLanguagesSql('p.meta', 'help');
const fts = (config: string) =>
  `to_tsvector('${config}', coalesce(${TITLE_TEXT}, '') || ' ' || coalesce(${HELP_TEXT}, ''))`;
// A page help holds German and English side by side, and the question comes in either: a text
// matches when it matches with German or with English stemming (Mehrsprachigkeit AP6) — German
// stemming alone found "invoices" neither in "invoice" nor in "Rechnungen".
const MATCH = `(${fts('german')} @@ plainto_tsquery('german', $2)
             OR ${fts('english')} @@ plainto_tsquery('english', $2))`;
const RANK = `greatest(ts_rank(${fts('german')}, plainto_tsquery('german', $2)),
                       ts_rank(${fts('english')}, plainto_tsquery('english', $2)))`;

export interface HelpHit {
  /** Page address — also the evidence the answer names. */
  slug: string;
  title: string;
  /** The help text, capped: it travels through the context again in every further turn. */
  help: string;
}

const MAX_HELP_CHARS = 1200;

interface HelpRow {
  slug: string;
  title: unknown;
  help: unknown;
}

function toHit(row: HelpRow): HelpHit {
  const help = localizedText(row.help);
  return {
    slug: row.slug,
    title: localizedText(row.title) || row.slug,
    help: help.length > MAX_HELP_CHARS ? `${help.slice(0, MAX_HELP_CHARS)}…` : help,
  };
}

/**
 * Searches the page help of an app. Without a search term (or without hits) the
 * existing help items come in order — “which help is there at all?” is a sensible question,
 * and an empty answer to it would be misleading.
 */
export async function searchPageHelp(
  appId: number,
  query: string,
  sicht: Seitensicht,
  limit = 5
): Promise<HelpHit[]> {
  const q = query.trim();
  const cap = Math.max(1, Math.min(10, limit));
  // Only active pages the asking person may see (ADR 0331) — filtered before the LIMIT.
  const gesperrt = gesperrteIds(sicht);

  if (q.length >= 2) {
    const fts = await pool.query<HelpRow>(
      `SELECT p.slug, p.meta->'title' AS title, p.meta->'help' AS help
         FROM app.application_page p
        WHERE p.app_id = $1 AND coalesce(p.meta->>'help', '') <> ''
          AND p.is_active AND p.id <> ALL($4::int[])
          AND ${MATCH}
        ORDER BY ${RANK} DESC
        LIMIT $3`,
      [appId, q, cap, gesperrt]
    );
    if (fts.rows.length > 0) return fts.rows.map(toHit);

    const like = await pool.query<HelpRow>(
      `SELECT p.slug, p.meta->'title' AS title, p.meta->'help' AS help
         FROM app.application_page p
        WHERE p.app_id = $1 AND coalesce(p.meta->>'help', '') <> ''
          AND p.is_active AND p.id <> ALL($4::int[])
          AND (${HELP_TEXT} ILIKE '%' || $2 || '%' OR ${TITLE_TEXT} ILIKE '%' || $2 || '%')
        LIMIT $3`,
      [appId, q, cap, gesperrt]
    );
    if (like.rows.length > 0) return like.rows.map(toHit);
  }

  const alle = await pool.query<HelpRow>(
    `SELECT p.slug, p.meta->'title' AS title, p.meta->'help' AS help
       FROM app.application_page p
      WHERE p.app_id = $1 AND coalesce(p.meta->>'help', '') <> ''
          AND p.is_active AND p.id <> ALL($3::int[])
      ORDER BY p.slug
      LIMIT $2`,
    [appId, cap, gesperrt]
  );
  return alle.rows.map(toHit);
}
