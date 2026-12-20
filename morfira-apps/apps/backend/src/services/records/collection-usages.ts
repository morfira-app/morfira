import type { PoolClient } from 'pg';
import pg from 'pg';

import {
  rewriteCollectionName,
  type AnyRenameTarget,
  type RenameFinding,
} from './collection-rename.js';
import { renameSchemaInSql } from './sql-schema-rename.js';
import { pageTitleOrSlugSql } from '../localized-text.js';
import { renameTableInSql } from './sql-table-rename.js';

/**
 * Locations of a collection in the configuration of all apps — for renaming (ADR 0235) and the
 * usage search (L9). One run delivers per location what would change; `writeUsages` writes
 * it back in the same transaction as the `ALTER TABLE`.
 *
 * The pre-filter is the name in the configuration's text (case-insensitive, like unquoted
 * SQL); only the rewriter decides whether it really is this collection.
 *
 * **Only reported, not rewritten** are instance-wide packages: skills and macro steps. They
 * belong to no app, a skill checks its permissions against its own manifest, and a rewrite
 * would hit every app that has a table of the same name.
 *
 * The same run carries the renaming of an **app schema** (ADR 0269, `SchemaRenameTarget`): then
 * the qualifier moves along, and field references are searched in all apps — a reference via a
 * grant stands in the app that sets it.
 */

const { escapeIdentifier } = pg;

type Db = Pick<PoolClient, 'query'>;

export type UsageObjectType =
  | 'element'
  | 'action'
  | 'workflow'
  | 'report'
  | 'fragment'
  | 'template'
  | 'saved_query'
  | 'schema'
  | 'skill'
  | 'macro';

export interface CollectionUsage {
  objectType: UsageObjectType;
  objectId: number;
  name: string;
  appId: number | null;
  appName?: string;
  pageId?: number;
  pageName?: string;
  findings: RenameFinding[];
  /** Only reported — renaming does not carry this location along (instance-wide package). */
  manual?: boolean;
}

interface Write {
  sql: string;
  params: unknown[];
}

export interface UsageScan {
  usages: CollectionUsage[];
  /** The changes — run only after the `ALTER TABLE` (view definitions read the new table). */
  writes: Write[];
}

const PAGE_TITLE_SQL = pageTitleOrSlugSql('p');

/** Pre-filter: the name occurs in the text. */
const MENTIONS = (col: string, n: number) => `position(lower($${n}) in lower(${col}::text)) > 0`;

export async function scanCollectionUsages(db: Db, t: AnyRenameTarget): Promise<UsageScan> {
  const schemaRename = 'kind' in t && t.kind === 'schema';
  const usages: CollectionUsage[] = [];
  const writes: Write[] = [];
  const apps = new Map<number, string>(
    (await db.query<{ id: number; name: string }>('SELECT id, name FROM app.application')).rows.map(
      (r) => [r.id, r.name]
    )
  );
  const push = (u: CollectionUsage, write?: Write) => {
    if (u.findings.length === 0) return;
    usages.push({ ...u, ...(u.appId !== null ? { appName: apps.get(u.appId) ?? '' } : {}) });
    if (write && u.findings.some((f) => f.kind === 'rewritten')) writes.push(write);
  };

  // ── Page elements: config + data_source ────────────────────────────────────────────────────
  const elements = await db.query<{
    id: number;
    app_id: number;
    element_type: string;
    ref_name: string | null;
    config: unknown;
    data_source: unknown;
    page_id: number;
    page_name: string;
  }>(
    `SELECT e.id, e.app_id, e.element_type, e.ref_name, e.config, e.data_source,
            p.id AS page_id, ${PAGE_TITLE_SQL} AS page_name
       FROM app.application_page_element e JOIN app.application_page p ON p.id = e.page_id
      WHERE ${MENTIONS('e.config', 1)} OR ${MENTIONS("COALESCE(e.data_source, '{}'::jsonb)", 1)}
      ORDER BY e.app_id, page_name, e.id`,
    [t.from]
  );
  for (const e of elements.rows) {
    const c = rewriteCollectionName(e.config, t, {
      ownerAppId: e.app_id,
      elementType: e.element_type,
      path: 'config',
    });
    const d = rewriteCollectionName(e.data_source, t, {
      ownerAppId: e.app_id,
      path: 'data_source',
    });
    push(
      {
        objectType: 'element',
        objectId: e.id,
        name: e.ref_name ?? e.element_type,
        appId: e.app_id,
        pageId: e.page_id,
        pageName: e.page_name,
        findings: [...c.findings, ...d.findings],
      },
      {
        sql: 'UPDATE app.application_page_element SET config = $2, data_source = $3 WHERE id = $1',
        params: [e.id, JSON.stringify(c.value), d.value == null ? null : JSON.stringify(d.value)],
      }
    );
  }

  // ── App objects with a config column ──────────────────────────────────────────────────────
  const configTables: Array<[UsageObjectType, string]> = [
    ['action', 'app.application_action'],
    ['report', 'app.application_report'],
    ['fragment', 'app.application_fragment'],
  ];
  for (const [objectType, table] of configTables) {
    const rows = await db.query<{ id: number; app_id: number; name: string; config: unknown }>(
      `SELECT id, app_id, name, config FROM ${table} WHERE ${MENTIONS('config', 1)} ORDER BY app_id, name`,
      [t.from]
    );
    for (const r of rows.rows) {
      const c = rewriteCollectionName(r.config, t, { ownerAppId: r.app_id, path: 'config' });
      push(
        { objectType, objectId: r.id, name: r.name, appId: r.app_id, findings: c.findings },
        {
          sql: `UPDATE ${table} SET config = $2 WHERE id = $1`,
          params: [r.id, JSON.stringify(c.value)],
        }
      );
    }
  }

  // ── Element templates ──────────────────────────────────────────────────────────────────────
  const templates = await db.query<{ id: number; app_id: number; name: string; template: unknown }>(
    `SELECT id, app_id, name, template FROM app.application_page_element_template
      WHERE ${MENTIONS('template', 1)} ORDER BY app_id, name`,
    [t.from]
  );
  for (const r of templates.rows) {
    const c = rewriteCollectionName(r.template, t, { ownerAppId: r.app_id, path: 'template' });
    push(
      {
        objectType: 'template',
        objectId: r.id,
        name: r.name,
        appId: r.app_id,
        findings: c.findings,
      },
      {
        sql: 'UPDATE app.application_page_element_template SET template = $2 WHERE id = $1',
        params: [r.id, JSON.stringify(c.value)],
      }
    );
  }

  // ── Workflows (global — each step names its target app, E5b-3) ─────────────────────────────
  const workflows = await db.query<{ id: number; name: string; config: unknown }>(
    `SELECT id, name, config FROM app.workflow WHERE ${MENTIONS('config', 1)} ORDER BY name`,
    [t.from]
  );
  for (const r of workflows.rows) {
    const c = rewriteCollectionName(r.config, t, { ownerAppId: null, path: 'config' });
    push(
      { objectType: 'workflow', objectId: r.id, name: r.name, appId: null, findings: c.findings },
      {
        sql: 'UPDATE app.workflow SET config = $2 WHERE id = $1',
        params: [r.id, JSON.stringify(c.value)],
      }
    );
  }

  // ── Field references in the app's schemas ─────────────────────────────────────────────────
  const schemas = await db.query<{
    id: number;
    app_id: number;
    collection: string;
    fields: unknown;
  }>(
    `SELECT id, app_id, collection, fields FROM app.application_record_schema
      WHERE ($3 OR app_id = $1) AND ${MENTIONS('fields', 2)} ORDER BY app_id, collection`,
    [t.appId, t.from, schemaRename]
  );
  for (const r of schemas.rows) {
    const c = rewriteCollectionName(r.fields, t, { ownerAppId: r.app_id, path: 'fields' });
    push(
      {
        objectType: 'schema',
        objectId: r.id,
        name: r.collection,
        appId: r.app_id,
        findings: c.findings,
      },
      {
        sql: 'UPDATE app.application_record_schema SET fields = $2 WHERE id = $1',
        params: [r.id, JSON.stringify(c.value)],
      }
    );
  }

  // ── Saved queries: rewrite the text, otherwise Postgres reads the definition itself ──────────
  // The view follows the renaming anyway (it hangs on the table, not on the name); only its
  // stored text has to come along. If the proof does not succeed, it comes from `pg_get_viewdef` — then
  // without the original form, but correct. So a saved query never blocks.
  const queries = await db.query<{
    id: number;
    app_id: number;
    name: string;
    sql: string;
    db_schema: string;
    view: string | null;
  }>(
    `SELECT q.id, q.app_id, q.name, q.sql, a.db_schema,
            to_regclass(format('%I.%I', a.db_schema, q.name))::text AS view
       FROM app.application_saved_query q JOIN app.application a ON a.id = q.app_id
      WHERE ${MENTIONS('q.sql', 1)} ORDER BY q.app_id, q.name`,
    [t.from]
  );
  for (const r of queries.rows) {
    const res =
      'kind' in t
        ? renameSchemaInSql(r.sql, t.from, t.to)
        : renameTableInSql(r.sql, {
            schema: t.schema,
            from: t.from,
            to: t.to,
            qualifiedOnly: r.app_id !== t.appId,
          });
    // Writing happens after the renaming — a view of the renamed app then lies in the new schema.
    const viewSchema = schemaRename && r.app_id === t.appId ? t.to : r.db_schema;
    if (res.status === 'unchanged') continue;
    const base = {
      objectType: 'saved_query' as const,
      objectId: r.id,
      name: r.name,
      appId: r.app_id,
    };
    if (res.status === 'rewritten') {
      push(
        { ...base, findings: [{ path: 'sql', kind: 'rewritten', sql: true }] },
        {
          sql: 'UPDATE app.application_saved_query SET sql = $2, geaendert_am = now() WHERE id = $1',
          params: [r.id, res.sql],
        }
      );
    } else if (r.view !== null) {
      push(
        { ...base, findings: [{ path: 'sql', kind: 'rewritten', sql: true, reason: res.reason }] },
        {
          sql: `UPDATE app.application_saved_query
                   SET sql = trim(trailing ';' FROM trim(pg_get_viewdef(to_regclass($2), true))),
                       geaendert_am = now()
                 WHERE id = $1`,
          params: [r.id, `${escapeIdentifier(viewSchema)}.${escapeIdentifier(r.name)}`],
        }
      );
    } else {
      push({
        ...base,
        findings: [{ path: 'sql', kind: 'blocked', reason: res.reason, sql: true }],
      });
    }
  }

  // ── Instance-wide packages: only report ──────────────────────────────────────────────────────
  // A skill names the table in its steps and in its permissions (`data:write:<name>`).
  const skills = await db.query<{ id: number; name: string; manifest: unknown; grants: string[] }>(
    `SELECT s.id, s.name, s.manifest,
            ARRAY(SELECT g.capability FROM app.skill_grant g
                   WHERE g.skill_id = s.id AND g.capability IN ('data:read:' || $1, 'data:write:' || $1)
                   ORDER BY g.capability) AS grants
       FROM app.skill s WHERE ${MENTIONS('s.manifest', 1)} ORDER BY s.name`,
    [t.from]
  );
  for (const r of skills.rows) {
    const c = rewriteCollectionName(r.manifest, t, { ownerAppId: t.appId, path: 'manifest' });
    const grants = (schemaRename ? [] : r.grants).map<RenameFinding>((g) => ({
      path: `grant:${g}`,
      kind: 'rewritten',
    }));
    push({
      objectType: 'skill',
      objectId: r.id,
      name: r.name,
      appId: null,
      findings: [...c.findings, ...grants],
      manual: true,
    });
  }
  const macros = await db.query<{ id: number; type_key: string; body: unknown }>(
    `SELECT id, type_key, body FROM app.action_step_type_manifest WHERE ${MENTIONS('body', 1)} ORDER BY type_key`,
    [t.from]
  );
  for (const r of macros.rows) {
    const c = rewriteCollectionName(r.body, t, { ownerAppId: t.appId, path: 'body' });
    push({
      objectType: 'macro',
      objectId: r.id,
      name: r.type_key,
      appId: null,
      findings: c.findings,
      manual: true,
    });
  }

  return { usages, writes };
}

/** Run the collected changes — in the renaming's transaction, after the `ALTER TABLE`. */
export async function writeUsages(db: Db, scan: UsageScan): Promise<void> {
  for (const w of scan.writes) await db.query(w.sql, w.params);
}

/** Locations where the renaming has to fail (O4): SQL that cannot be proven in an app. */
export function blockedUsages(usages: CollectionUsage[]): CollectionUsage[] {
  return usages.filter((u) => !u.manual && u.findings.some((f) => f.kind === 'blocked'));
}

/**
 * Usage search for a collection (L9, ADR 0235) — the same run as when renaming, so it
 * finds what the renaming carries along: also `targetCollection`, lookups, field references, SQL,
 * saved queries and references from other apps. A name determined only at runtime (`token`)
 * is no usage of this table.
 */
export async function findCollectionUsages(
  db: Db,
  appId: number,
  collection: string
): Promise<CollectionUsage[]> {
  const res = await db.query<{ db_schema: string }>(
    'SELECT db_schema FROM app.application WHERE id = $1',
    [appId]
  );
  const schema = res.rows[0]?.db_schema;
  if (!schema) return [];
  // The target name counts only for rewriting — for finding, a valid identifier suffices.
  const scan = await scanCollectionUsages(db, {
    appId,
    schema,
    from: collection,
    to: `${collection}_verwendung`,
  });
  return scan.usages.filter((u) => u.findings.some((f) => f.kind !== 'token'));
}

/**
 * What breaks **outside** an app when it is deleted (ADR 0236, extension of ADR 0224 from
 * views to structured references): sources, forms, write targets, steps and workflows of other
 * apps that name one of its tables — qualified via a grant, for workflows also via the
 * target app. Saved queries are missing here: they hang on the table as a view and go through
 * `foreignQueriesOf` (there they explicitly go along on confirmation).
 */
export async function foreignUsagesOfApp(db: Db, appId: number): Promise<CollectionUsage[]> {
  const res = await db.query<{ db_schema: string | null; collection: string }>(
    `SELECT a.db_schema, rs.collection
       FROM app.application a JOIN app.application_record_schema rs ON rs.app_id = a.id
      WHERE a.id = $1 ORDER BY rs.collection`,
    [appId]
  );
  const found = new Map<string, CollectionUsage>();
  for (const r of res.rows) {
    if (!r.db_schema) continue;
    const scan = await scanCollectionUsages(db, {
      appId,
      schema: r.db_schema,
      from: r.collection,
      to: `${r.collection}_verwendung`,
    });
    for (const u of scan.usages) {
      if (u.appId === appId || u.manual || u.objectType === 'saved_query') continue;
      if (!u.findings.some((f) => f.kind !== 'token')) continue;
      found.set(`${u.objectType}:${u.objectId}`, u);
    }
  }
  return [...found.values()];
}
