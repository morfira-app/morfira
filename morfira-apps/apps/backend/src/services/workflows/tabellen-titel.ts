import { pool } from '../../db/pool.js';
import { metaTextSql } from '../localized-text.js';

/**
 * What a table is called in the log and in "My tasks" (demo finding electrical app): tables
 * have no display name, only their technical one (`auftraege`). Readable is the title of the page that
 * shows them — first the app's page with the same abbreviation, otherwise the **only** page whose
 * elements have the table as a data source. Ambiguous or without a title: no entry, the caller
 * stays with the technical name.
 *
 * Key of the response: `tabellenSchluessel(appId, collection)`.
 */
export const tabellenSchluessel = (appId: number, collection: string) =>
  `${appId}\u0000${collection}`;

export async function tabellenTitel(
  paare: Array<{ appId: number; collection: string }>
): Promise<Map<string, string>> {
  const eindeutig = new Map(paare.map((p) => [tabellenSchluessel(p.appId, p.collection), p]));
  if (eindeutig.size === 0) return new Map();
  const liste = [...eindeutig.values()];
  const { rows } = await pool.query<{ app_id: number; collection: string; titel: string | null }>(
    `WITH gefragt AS (
       SELECT * FROM unnest($1::int[], $2::text[]) AS g(app_id, collection)
     ), kandidat AS (
       SELECT g.app_id, g.collection, p.id, p.slug = g.collection AS gleich,
              NULLIF(${metaTextSql('p.meta', 'title')}, '') AS titel
         FROM gefragt g
         JOIN app.application_page p ON p.app_id = g.app_id
        WHERE p.slug = g.collection
           OR EXISTS (SELECT 1 FROM app.application_page_element e
                       WHERE e.page_id = p.id AND e.data_source->>'collection' = g.collection)
     )
     SELECT app_id, collection,
            COALESCE(max(titel) FILTER (WHERE gleich),
                     CASE WHEN count(DISTINCT id) = 1 THEN max(titel) END) AS titel
       FROM kandidat
      GROUP BY app_id, collection`,
    [liste.map((p) => p.appId), liste.map((p) => p.collection)]
  );
  const out = new Map<string, string>();
  for (const r of rows) {
    if (r.titel) out.set(tabellenSchluessel(r.app_id, r.collection), r.titel);
  }
  return out;
}
