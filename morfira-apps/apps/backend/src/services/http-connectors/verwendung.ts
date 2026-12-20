import { pool } from '../../db/pool.js';
import { pageTitleOrSlugSql } from '../localized-text.js';

/**
 * Where a REST API is still needed before it is deleted (ADR 0354).
 *
 * References go via the **identifier**, not the name: `httpConnectorId` on data sources (pages,
 * fragments, report tables) and on `http_request`/`knowledge_check` steps (actions,
 * workflows), `imageConnectorId` on the image of the detail card. Deleting without this check would let
 * each of these places point to an identifier that no longer exists — the data source would then report
 * an error that nobody connects with the deletion.
 *
 * The search is text-based over the JSONB form as in the usage search (ADR 0056), across
 * **all** apps: an instance-wide connector may appear in any app. Only live objects count
 * (`is_active`) — a deleted element would otherwise hold the connector forever.
 */

/** The LIKE patterns for an identifier; the terminator (`,`/`}`) protects `23` from `235`. Pure. */
export function verwendungsMuster(id: number): string[] {
  const muster: string[] = [];
  for (const feld of ['httpConnectorId', 'imageConnectorId']) {
    for (const trenner of [': ', ':']) {
      for (const ende of [',', '}']) muster.push(`%"${feld}"${trenner}${id}${ende}%`);
    }
  }
  return muster;
}

export interface ConnectorVerwendung {
  art: 'element' | 'fragment' | 'action' | 'workflow' | 'report';
  name: string;
  /** Page of the element, if it is on one. */
  seite?: string;
  /** App of the place of use — missing for workflows (cross-app, ADR 0019). */
  app?: string;
}

export async function findeConnectorVerwendungen(id: number): Promise<ConnectorVerwendung[]> {
  const muster = verwendungsMuster(id);
  const [elemente, fragmente, aktionen, workflows, berichte] = await Promise.all([
    pool.query<{ name: string; seite: string; app: string }>(
      `SELECT COALESCE(e.ref_name, e.element_type) AS name,
              ${pageTitleOrSlugSql('p')} AS seite,
              a.name AS app
       FROM app.application_page_element e
       JOIN app.application_page p ON p.id = e.page_id
       JOIN app.application a ON a.id = e.app_id
       WHERE e.is_active = true
         AND (e.config::text LIKE ANY($1) OR COALESCE(e.data_source::text, '') LIKE ANY($1))
       ORDER BY a.name, seite, name`,
      [muster]
    ),
    pool.query<{ name: string; app: string }>(
      `SELECT f.name, a.name AS app FROM app.application_fragment f
       JOIN app.application a ON a.id = f.app_id
       WHERE f.config::text LIKE ANY($1) ORDER BY a.name, f.name`,
      [muster]
    ),
    pool.query<{ name: string; app: string }>(
      `SELECT x.name, a.name AS app FROM app.application_action x
       JOIN app.application a ON a.id = x.app_id
       WHERE x.is_active = true AND x.config::text LIKE ANY($1) ORDER BY a.name, x.name`,
      [muster]
    ),
    pool.query<{ name: string }>(
      // The polling trigger also names the connector (ADR 0445, `trigger_config.httpConnectorId`).
      `SELECT name FROM app.workflow
       WHERE is_active = true
         AND (config::text LIKE ANY($1) OR trigger_config::text LIKE ANY($1)) ORDER BY name`,
      [muster]
    ),
    pool.query<{ name: string; app: string }>(
      `SELECT r.name, a.name AS app FROM app.application_report r
       JOIN app.application a ON a.id = r.app_id
       WHERE r.is_active = true AND r.config::text LIKE ANY($1) ORDER BY a.name, r.name`,
      [muster]
    ),
  ]);
  return [
    ...elemente.rows.map<ConnectorVerwendung>((r) => ({ art: 'element', ...r })),
    ...fragmente.rows.map<ConnectorVerwendung>((r) => ({ art: 'fragment', ...r })),
    ...aktionen.rows.map<ConnectorVerwendung>((r) => ({ art: 'action', ...r })),
    ...workflows.rows.map<ConnectorVerwendung>((r) => ({ art: 'workflow', ...r })),
    ...berichte.rows.map<ConnectorVerwendung>((r) => ({ art: 'report', ...r })),
  ];
}
