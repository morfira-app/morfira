// ── The mask is the permission — also at the side entrances (ADR 0166) ────────────────────────
// A viewer sees records through the elements an admin has put on the pages.
// Three routes bypassed this:
// the app-wide search read **every** table of the app with full content, `options?display=<field>`
// read any field in up to 500 rows, `history` the old states of any records. Here
// is what the app's masks allow — read from the elements of the pages **and** of the
// fragments, because the viewer renders both.
//
// Since ADR 0331 only the pages the viewer may see (`elementeDerSeiten`), and only the
// fragments that sit on them — before, every fragment of the app counted, even an unused one.

import { pool } from '../../db/pool.js';
import { elementeDerSeiten } from '../seitenrecht/elemente.js';
import { tabellenAngebot } from '../seitenrecht/tabellen.js';
import type { Seitensicht } from '../seitenrecht/sichtbar.js';

/** The configurations of the elements of a type on the pages that `sicht` allows. */
async function elementConfigs(
  appId: number,
  elementType: string,
  sicht: Seitensicht
): Promise<Record<string, unknown>[]> {
  return (await elementeDerSeiten(appId, sicht, [elementType])).map((e) => e.config);
}

/** A value with `${…}` only comes into being at runtime — the mask deliberately left it open. */
const isDynamic = (value: string): boolean => value.includes('${');

/**
 * Which tables the app-wide search may show a viewer: the union of what the app's
 * `search` elements set. An element without restriction (or with a dynamic value)
 * releases all — that is how the admin built it. **No** search element: no search.
 */
export async function searchableCollections(
  appId: number,
  sicht: Seitensicht
): Promise<'all' | string[]> {
  const allowed = new Set<string>();
  for (const cfg of await elementConfigs(appId, 'search', sicht)) {
    const raw = typeof cfg['collections'] === 'string' ? cfg['collections'].trim() : '';
    if (!raw || isDynamic(raw)) return 'all';
    for (const c of raw.split(',')) if (c.trim()) allowed.add(c.trim());
  }
  return [...allowed];
}

/** Whether a `record-history` element of the app shows the history of this table. */
export async function historyAllowed(
  appId: number,
  collection: string,
  sicht: Seitensicht
): Promise<boolean> {
  for (const cfg of await elementConfigs(appId, 'record-history', sicht)) {
    const configured = typeof cfg['collection'] === 'string' ? cfg['collection'].trim() : '';
    if (configured === collection || isDynamic(configured)) return true;
  }
  return false;
}

/**
 * Whether a `knowledge-context` element of the app shows the knowledge for this table (Knowledge
 * expansion M4, ADR 0349) — with `create` additionally, whether it offers creating. Core then checks
 * what the person may see and write; here is what the app lets be asked for at all.
 */
export async function knowledgeContextAllowed(
  appId: number,
  collection: string,
  sicht: Seitensicht,
  opts: { create?: boolean } = {}
): Promise<boolean> {
  for (const cfg of await elementConfigs(appId, 'knowledge-context', sicht)) {
    const configured = typeof cfg['collection'] === 'string' ? cfg['collection'].trim() : '';
    if (configured !== collection && !isDynamic(configured)) continue;
    if (!opts.create || cfg['allowCreate'] !== false) return true;
  }
  return false;
}

/**
 * Whether a `knowledge-coverage` element on a visible page shows the coverage (Knowledge
 * expansion M4b, ADR 0350). Which tables appear in it is narrowed by the service per app afterwards.
 */
export async function knowledgeCoverageAllowed(appId: number, sicht: Seitensicht): Promise<boolean> {
  return (await elementConfigs(appId, 'knowledge-coverage', sicht)).length > 0;
}

/**
 * Whether the option list of a reference field may show this table with this display field. The
 * references are in the table schema and in the fields of the form elements. Without `display`
 * the keys suffice — for that, some field must point to the table.
 *
 * Since ADR 0331 the form elements only count on pages that `sicht` allows (fragments
 * included). A reference from the **table schema** counts since ADR 0332 only if a
 * visible page shows the referencing table (`tabellenAngebot().gezeigt`) — a form often builds
 * its fields from the schema of its table, then the reference comes from there.
 */
export async function referenceDisplayAllowed(
  appId: number,
  collection: string,
  display: string,
  sicht: Seitensicht
): Promise<boolean> {
  const { rows } = await pool.query<{ display: string | null; quelle: string }>(
    `SELECT f->'reference'->>'display' AS display, s.collection AS quelle
       FROM app.application_record_schema s,
            jsonb_array_elements(
              CASE WHEN jsonb_typeof(s.fields) = 'array' THEN s.fields ELSE '[]'::jsonb END
            ) f
      WHERE s.app_id = $1 AND f->'reference'->>'collection' = $2
     UNION ALL
     -- Verweisfelder freigegebener fremder Tabellen (ADR 0236): Ihr Ziel heißt hier qualifiziert.
     SELECT f->'reference'->>'display' AS display, a.db_schema || '.' || s.collection AS quelle
       FROM app.application_schema_grant g
       JOIN app.application a ON a.db_schema = g.ziel_schema
       JOIN app.application_record_schema s ON s.app_id = a.id,
            jsonb_array_elements(
              CASE WHEN jsonb_typeof(s.fields) = 'array' THEN s.fields ELSE '[]'::jsonb END
            ) f
      WHERE g.app_id = $1 AND a.db_schema || '.' || (f->'reference'->>'collection') = $2`,
    [appId, collection]
  );
  const elemente = await elementeDerSeiten(appId, sicht);
  const gezeigt = tabellenAngebot(elemente).gezeigt;
  const anzeigen: Array<string | null> = rows
    .filter((r) => gezeigt.has(r.quelle))
    .map((r) => r.display);
  for (const e of elemente) {
    const fields = e.config['fields'];
    if (!Array.isArray(fields)) continue;
    for (const f of fields) {
      const ref = (f as { reference?: { collection?: unknown; display?: unknown } } | null)
        ?.reference;
      if (ref?.collection !== collection) continue;
      anzeigen.push(typeof ref.display === 'string' ? ref.display : null);
    }
  }
  if (anzeigen.length === 0) return false;
  if (!display) return true;
  return anzeigen.some((d) => d === display);
}
