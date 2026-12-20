import { pool } from '../db/pool.js';

/**
 * Existing-data check before switching on the per-app roles (ADR 0216: no
 * measurement mode — look once instead). With the roles, authored SQL of an app reads only its own
 * schema (plus grants), and **unqualified names** point there instead of at `app.*` as before.
 * This check finds stored SQL that this breaks:
 *
 * - **foreign schema:** `app.x`, `core.x` or another app schema without a grant,
 * - **unknown table:** an unqualified name that does not exist in the app's own schema (previously
 *   the search path would have found it in `app`).
 *
 * Collection is generic: every object with a string `query` that carries neither `connectionId`
 * nor `connectorId` (data sources, action/macro steps, report blocks, AI context sources),
 * from page elements, fragments, actions, reports and workflow steps targeting this app.
 * Table detection is deliberately conservative (`FROM`/`JOIN`/`INTO`/`UPDATE` + name) — it is meant
 * to report, not to decide; when in doubt, better once too often.
 */

export interface SqlAuditFinding {
  ort: string;
  tabelle: string;
  grund: 'fremdes_schema' | 'unbekannte_tabelle';
  auszug: string;
}

const REF =
  /\b(?:from|join|into|update)\s+((?:"[^"]+"|[a-z_][a-z0-9_$]*)(?:\s*\.\s*(?:"[^"]+"|[a-z_][a-z0-9_$]*))?)/gi;

const unquote = (s: string) => (s.startsWith('"') ? s.slice(1, -1) : s.toLowerCase());

/** Table references in a SQL text — without strings and comments. */
export function tableRefs(sql: string): { schema: string | null; table: string }[] {
  const ohne = sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''");
  const out: { schema: string | null; table: string }[] = [];
  for (const m of ohne.matchAll(REF)) {
    const teile = (m[1] ?? '').split(/\s*\.\s*/).map(unquote);
    if (teile.length === 2) out.push({ schema: teile[0]!, table: teile[1]! });
    else if (teile[0] && !['select', 'lateral', 'unnest', 'generate_series'].includes(teile[0])) {
      out.push({ schema: null, table: teile[0] });
    }
  }
  return out;
}

/** All authored SQL texts in a configuration tree, with their path. */
export function collectSql(node: unknown, pfad: string, out: { ort: string; sql: string }[]): void {
  if (Array.isArray(node)) {
    node.forEach((v, i) => collectSql(v, `${pfad}[${i}]`, out));
    return;
  }
  if (!node || typeof node !== 'object') return;
  const o = node as Record<string, unknown>;
  if (
    typeof o['query'] === 'string' &&
    o['query'].trim() &&
    o['connectionId'] === undefined &&
    o['connectorId'] === undefined
  ) {
    out.push({ ort: pfad, sql: o['query'] });
  }
  for (const [k, v] of Object.entries(o))
    if (v && typeof v === 'object') collectSql(v, `${pfad}.${k}`, out);
}

/** Checks an app's stored authored SQL against its schema and its grants. */
export async function auditAppSql(appId: number): Promise<{
  dbSchema: string | null;
  geprueft: number;
  befunde: SqlAuditFinding[];
}> {
  const app = await pool.query<{ db_schema: string | null }>(
    'SELECT db_schema FROM app.application WHERE id = $1',
    [appId]
  );
  const dbSchema = app.rows[0]?.db_schema ?? null;
  if (!dbSchema) return { dbSchema: null, geprueft: 0, befunde: [] };

  const [elemente, fragmente, aktionen, berichte, workflows, tabellen, freigaben] =
    await Promise.all([
      pool.query<{ id: number; slug: string; config: unknown; data_source: unknown }>(
        `SELECT e.id, p.slug, e.config, e.data_source FROM app.application_page_element e
         JOIN app.application_page p ON p.id = e.page_id WHERE p.app_id = $1`,
        [appId]
      ),
      pool.query<{ name: string; config: unknown }>(
        'SELECT name, config FROM app.application_fragment WHERE app_id = $1',
        [appId]
      ),
      pool.query<{ name: string; config: unknown }>(
        'SELECT name, config FROM app.application_action WHERE app_id = $1',
        [appId]
      ),
      pool.query<{ name: string; config: unknown }>(
        'SELECT name, config FROM app.application_report WHERE app_id = $1',
        [appId]
      ),
      pool.query<{ name: string; config: unknown }>('SELECT name, config FROM app.workflow'),
      pool.query<{ tablename: string }>('SELECT tablename FROM pg_tables WHERE schemaname = $1', [
        dbSchema,
      ]),
      pool.query<{ ziel_schema: string }>(
        'SELECT ziel_schema FROM app.application_schema_grant WHERE app_id = $1',
        [appId]
      ),
    ]);

  const texte: { ort: string; sql: string }[] = [];
  for (const e of elemente.rows) {
    collectSql(e.data_source, `Seite ${e.slug}, Element ${e.id}, Datenquelle`, texte);
    collectSql(e.config, `Seite ${e.slug}, Element ${e.id}`, texte);
  }
  for (const f of fragmente.rows) collectSql(f.config, `Fragment ${f.name}`, texte);
  for (const a of aktionen.rows) collectSql(a.config, `Aktion ${a.name}`, texte);
  for (const b of berichte.rows) collectSql(b.config, `Bericht ${b.name}`, texte);
  for (const w of workflows.rows) {
    const nodes = ((w.config as { nodes?: unknown[]; steps?: unknown[] } | null)?.nodes ??
      (w.config as { steps?: unknown[] } | null)?.steps ??
      []) as Record<string, unknown>[];
    nodes
      .filter((n) => Number(n['targetAppId']) === appId)
      .forEach((n, i) => collectSql(n, `Workflow ${w.name}, Schritt ${i + 1}`, texte));
  }

  const eigene = new Set(tabellen.rows.map((r) => r.tablename));
  const erlaubt = new Set([dbSchema, ...freigaben.rows.map((r) => r.ziel_schema)]);
  const befunde: SqlAuditFinding[] = [];
  for (const t of texte) {
    for (const ref of tableRefs(t.sql)) {
      const auszug = t.sql.replace(/\s+/g, ' ').slice(0, 120);
      if (ref.schema && !erlaubt.has(ref.schema) && ref.schema !== 'pg_catalog') {
        befunde.push({
          ort: t.ort,
          tabelle: `${ref.schema}.${ref.table}`,
          grund: 'fremdes_schema',
          auszug,
        });
      } else if (!ref.schema && !eigene.has(ref.table)) {
        befunde.push({ ort: t.ort, tabelle: ref.table, grund: 'unbekannte_tabelle', auszug });
      }
    }
  }
  return { dbSchema, geprueft: texte.length, befunde };
}
