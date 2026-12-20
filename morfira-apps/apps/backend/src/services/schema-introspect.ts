import { queryReadOnly } from '../db/pool.js';
import { queryConnector } from './connectors/index.js';

/**
 * Schema introspection for the graphical SQL builder and the textual autocomplete.
 * Delivers tables + columns of the target database (local pool or external connector).
 *
 * Standard `information_schema.columns` (supported alike by Postgres/MySQL/MSSQL);
 * system schemas are excluded. The connector path runs via `queryConnector`
 * (read-only, SELECT) — no special path per DB type.
 */

export interface SchemaColumn {
  name: string;
  dataType: string;
}

export interface SchemaTable {
  schema: string;
  name: string;
  columns: SchemaColumn[];
  /** `view` for views — locally the saved queries of an app (ADR 0219). Missing = table. */
  kind?: 'view';
}

/** A single foreign-key column link (source column → referenced column), for join suggestions. */
export interface SchemaForeignKey {
  schema: string;
  table: string;
  column: string;
  refSchema: string;
  refTable: string;
  refColumn: string;
}

export interface SchemaIntrospection {
  tables: SchemaTable[];
  foreignKeys: SchemaForeignKey[];
}

// System schemas stay out: Postgres (`pg_catalog`, `information_schema`), MSSQL (`sys`) and
// MySQL/MariaDB (`mysql`, `performance_schema`, `sys`) — an admin access of a MariaDB otherwise showed
// dozens of system tables before the own ones (browser acceptance of the takeover, ADR 0233).
const INTROSPECT_SQL = `
  SELECT table_schema, table_name, column_name, data_type
  FROM information_schema.columns
  WHERE table_schema NOT IN ('pg_catalog', 'information_schema', 'sys', 'mysql', 'performance_schema')
    -- Die Such-Tabelle je App (ADR 0213) ist Plattform-Innenleben, keine Tabelle der App.
    AND table_name <> '_suche'
  ORDER BY table_schema, table_name, ordinal_position
`;

// Views via the standard catalog — best effort like the foreign keys. The palette shows them as
// a group of their own, “Abfragen” (queries) (ADR 0219).
const VIEWS_SQL = `
  SELECT table_schema, table_name FROM information_schema.views
  WHERE table_schema NOT IN ('pg_catalog', 'information_schema', 'sys', 'mysql', 'performance_schema')
`;

// Foreign keys via the standard `information_schema` (Postgres + MySQL). The visual SQL builder uses
// these to auto-fill JOIN conditions when two related tables are added. Best-effort: dialects that
// don't expose `position_in_unique_constraint` (e.g. MSSQL) simply yield no suggestions.
const FK_SQL = `
  SELECT
    kcu.table_schema  AS table_schema,
    kcu.table_name    AS table_name,
    kcu.column_name   AS column_name,
    kcu2.table_schema AS ref_schema,
    kcu2.table_name   AS ref_table,
    kcu2.column_name  AS ref_column
  FROM information_schema.referential_constraints rc
  JOIN information_schema.key_column_usage kcu
    ON kcu.constraint_schema = rc.constraint_schema
   AND kcu.constraint_name   = rc.constraint_name
  JOIN information_schema.key_column_usage kcu2
    ON kcu2.constraint_schema = rc.unique_constraint_schema
   AND kcu2.constraint_name   = rc.unique_constraint_name
   AND kcu2.ordinal_position  = kcu.position_in_unique_constraint
  WHERE kcu.table_schema NOT IN ('pg_catalog', 'information_schema', 'sys', 'mysql', 'performance_schema')
  ORDER BY kcu.table_schema, kcu.table_name, kcu.ordinal_position
`;

// Foreign keys from the Postgres catalog. `information_schema.referential_constraints` shows a
// role only constraints on tables on which it may do **more than SELECT** — the reader roles
// (`app_reader`, `<schema>__lesen`, ADR 0216) never saw a foreign key there, and join suggestions,
// cardinality and relationships stayed empty since the role separation (found in the browser acceptance
// of the “Datenbank” (database) workspace, ADR 0230). `pg_constraint` is readable for every role;
// `has_table_privilege` limits to tables that the role may read — both sides.
const FK_SQL_PG = `
  SELECT n.nspname AS table_schema, cl.relname AS table_name, a.attname AS column_name,
         rn.nspname AS ref_schema, rcl.relname AS ref_table, ra.attname AS ref_column
  FROM pg_catalog.pg_constraint c
  JOIN pg_catalog.pg_class cl ON cl.oid = c.conrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = cl.relnamespace
  JOIN pg_catalog.pg_class rcl ON rcl.oid = c.confrelid
  JOIN pg_catalog.pg_namespace rn ON rn.oid = rcl.relnamespace
  CROSS JOIN LATERAL unnest(c.conkey, c.confkey) WITH ORDINALITY AS k(attnum, refattnum, ord)
  JOIN pg_catalog.pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
  JOIN pg_catalog.pg_attribute ra ON ra.attrelid = c.confrelid AND ra.attnum = k.refattnum
  WHERE c.contype = 'f'
    AND n.nspname NOT IN ('pg_catalog', 'information_schema')
    AND has_table_privilege(c.conrelid, 'SELECT')
    AND has_table_privilege(c.confrelid, 'SELECT')
  ORDER BY n.nspname, cl.relname, k.ord
`;

interface ColumnRow {
  table_schema: string;
  table_name: string;
  column_name: string;
  data_type: string;
}

interface ViewRow {
  table_schema: string;
  table_name: string;
}

interface FkRow {
  table_schema: string;
  table_name: string;
  column_name: string;
  ref_schema: string;
  ref_table: string;
  ref_column: string;
}

/** Groups flat `information_schema` rows into a `{ schema, name, columns[] }` table list. */
function groupColumns(rows: ColumnRow[]): SchemaTable[] {
  const tables = new Map<string, SchemaTable>();
  for (const row of rows) {
    const key = `${row.table_schema}.${row.table_name}`;
    let table = tables.get(key);
    if (!table) {
      table = { schema: row.table_schema, name: row.table_name, columns: [] };
      tables.set(key, table);
    }
    table.columns.push({ name: row.column_name, dataType: row.data_type });
  }
  return Array.from(tables.values());
}

/** Maps flat FK rows to the API shape; failures (unsupported dialect) degrade to an empty list. */
function mapForeignKeys(rows: FkRow[]): SchemaForeignKey[] {
  return rows.map((r) => ({
    schema: r.table_schema,
    table: r.table_name,
    column: r.column_name,
    refSchema: r.ref_schema,
    refTable: r.ref_table,
    refColumn: r.ref_column,
  }));
}

export async function introspectSchema(
  appId: number,
  connectorId?: number
): Promise<SchemaIntrospection> {
  // Locally the catalog is read as the app's reader role (ADR 0216): `information_schema` shows a role
  // only what it has rights on — so the own schema and the grants, without own filter logic.
  // Without an app (platform view of the DB console) as `app_reader`.
  const scope = appId > 0 ? appId : null;
  const lokal = (sql: string) => queryReadOnly(sql, [], 30_000, { appId: scope });
  // A connector without an app (global connector, console) needs no grant — `0` would instead mean
  // “app 0”, and a grant for that never exists (ADR 0222).
  const rows = connectorId
    ? ((await queryConnector(scope, connectorId, INTROSPECT_SQL, [])) as ColumnRow[])
    : ((await lokal(INTROSPECT_SQL)).rows as unknown as ColumnRow[]);

  // FK introspection is best-effort: if it fails (dialect without the standard FK views), the table
  // list still loads — the builder just offers no auto-joins. Postgres first via the catalog
  // (`FK_SQL_PG`, which a reader role also sees); a source without `pg_catalog` (MySQL, MSSQL) falls back to
  // the standard catalog.
  const fkFrom = async (sql: string): Promise<FkRow[]> =>
    connectorId
      ? ((await queryConnector(scope, connectorId, sql, [])) as FkRow[])
      : ((await lokal(sql)).rows as unknown as FkRow[]);
  let foreignKeys: SchemaForeignKey[] = [];
  try {
    let fkRows: FkRow[];
    try {
      fkRows = await fkFrom(FK_SQL_PG);
    } catch (pgErr) {
      if (!connectorId) throw pgErr;
      fkRows = await fkFrom(FK_SQL);
    }
    foreignKeys = mapForeignKeys(fkRows);
  } catch (err) {
    console.warn('FK introspection failed (auto-joins disabled for this source):', err);
  }

  const tables = groupColumns(rows);
  try {
    const viewRows = connectorId
      ? ((await queryConnector(scope, connectorId, VIEWS_SQL, [])) as ViewRow[])
      : ((await lokal(VIEWS_SQL)).rows as unknown as ViewRow[]);
    const views = new Set(viewRows.map((v) => `${v.table_schema}.${v.table_name}`));
    for (const t of tables) if (views.has(`${t.schema}.${t.name}`)) t.kind = 'view';
  } catch {
    // Without a views catalog all entries stay tables — the palette only loses the group.
  }

  return { tables, foreignKeys };
}
