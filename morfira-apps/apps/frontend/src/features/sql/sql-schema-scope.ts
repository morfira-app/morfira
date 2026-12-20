import type { Completion } from '@codemirror/autocomplete';
import type { SQLNamespace } from '@codemirror/lang-sql';
import type { SchemaIntrospection, SchemaTable } from './use-schema.js';

/**
 * Schema choice in the SQL editor (ADR 0215). The **chosen schema** is
 * the one in which unqualified names apply — for the local source the app's schema
 * (`application.db_schema`, ADR 0210), in which its collections have lived as tables since phase 3.
 * From this follows the same rule everywhere: tables of this schema stand **without** a schema (the
 * app's search path resolves them), all others **qualified**. Pure functions — pop-up, autocomplete,
 * palette and draft use them, so that no reading of their own arises anywhere.
 */

/** The schemas of a source, alphabetically. */
export function schemaNamesOf(introspection: SchemaIntrospection | undefined): string[] {
  return [...new Set((introspection?.tables ?? []).map((t) => t.schema).filter(Boolean))].sort();
}

/**
 * Preselection of the choice: the preferred schema (the app's, or `app`/`public`) if the source
 * knows it; otherwise the only one present; otherwise none (then nothing counts as “own”,
 * everything is qualified).
 */
export function pickDefaultSchema(
  names: string[],
  preferred: (string | undefined)[]
): string | undefined {
  for (const p of preferred) if (p && names.includes(p)) return p;
  return names.length === 1 ? names[0] : undefined;
}

/**
 * CodeMirror namespace **schema → table → columns** (B10: formerly table → columns, the schema was
 * lost and same-named tables covered each other). CodeMirror additionally suggests the tables of
 * the chosen schema without prefix via `defaultSchema`. Without a chosen schema the table names
 * also stand at the top (first wins) — the behavior of the elements without schema choice stays.
 */
export function toCodeMirrorNamespace(
  introspection: SchemaIntrospection | undefined,
  defaultSchema?: string,
  viewSection?: string
): SQLNamespace {
  // Saved queries (views, ADR 0219) stand in a section of their own of the completion with
  // `viewSection` — CodeMirror groups by `section`.
  const entry = (t: SchemaTable): TableEntry => {
    const cols = t.columns.map((c) => c.name);
    return t.kind === 'view' && viewSection
      ? { self: { label: t.name, type: 'type', section: viewSection }, children: cols }
      : cols;
  };
  const nested: Record<string, Record<string, TableEntry>> = {};
  for (const t of introspection?.tables ?? []) {
    (nested[t.schema] ??= {})[t.name] = entry(t);
  }
  if (defaultSchema) return nested;
  const flat: Record<string, TableEntry | Record<string, TableEntry>> = { ...nested };
  for (const t of introspection?.tables ?? []) {
    if (!(t.name in flat)) flat[t.name] = entry(t);
  }
  return flat;
}

type TableEntry = string[] | { self: Completion; children: string[] };

/** The schema a table reference in the model should carry: none for the chosen one, else its own. */
export function modelSchemaFor(
  tableSchema: string | undefined,
  defaultSchema: string | undefined
): string | undefined {
  return tableSchema && tableSchema !== defaultSchema ? tableSchema : undefined;
}

/** The identity `schema.table` of a reference — without a schema, the chosen one applies. */
export function qualifiedKey(
  tableSchema: string | undefined,
  table: string,
  defaultSchema: string | undefined
): string {
  const s = tableSchema ?? defaultSchema;
  return s ? `${s}.${table}` : table;
}

/**
 * Columns of a table reference: qualified exactly this schema; unqualified first the chosen
 * schema, then the first same-named table of any schema (sources without schema choice).
 */
export function columnsResolver(
  introspection: SchemaIntrospection | undefined,
  defaultSchema: string | undefined
): (tableSchema: string | undefined, table: string) => string[] {
  const byQualified = new Map<string, string[]>();
  const byName = new Map<string, string[]>();
  for (const t of introspection?.tables ?? []) {
    const cols = t.columns.map((c) => c.name);
    byQualified.set(`${t.schema}.${t.name}`, cols);
    if (!byName.has(t.name)) byName.set(t.name, cols);
  }
  return (tableSchema, table) => {
    if (tableSchema) return byQualified.get(`${tableSchema}.${table}`) ?? [];
    if (defaultSchema) {
      const own = byQualified.get(`${defaultSchema}.${table}`);
      if (own) return own;
    }
    return byName.get(table) ?? [];
  };
}

export interface PaletteGroup {
  schema: string;
  /** The chosen schema — stands on top, its tables without prefix. */
  own: boolean;
  tables: string[];
  /** Saved queries (views, ADR 0219) — in the palette under “Abfragen” (Queries), after the tables. */
  queries: string[];
}

/**
 * Palette of the diagram, grouped by schema: the chosen one first, then alphabetically; the filter
 * hits table **or** schema names (case-insensitive). Empty groups drop out.
 */
export function paletteGroups(
  introspection: SchemaIntrospection | undefined,
  defaultSchema: string | undefined,
  filter = ''
): PaletteGroup[] {
  const needle = filter.trim().toLowerCase();
  const groups = new Map<string, { tables: string[]; queries: string[] }>();
  for (const t of introspection?.tables ?? []) {
    const hit =
      !needle || t.name.toLowerCase().includes(needle) || t.schema.toLowerCase().includes(needle);
    if (!hit) continue;
    const g = groups.get(t.schema) ?? { tables: [], queries: [] };
    (t.kind === 'view' ? g.queries : g.tables).push(t.name);
    groups.set(t.schema, g);
  }
  return [...groups.entries()]
    .map(([schema, g]) => ({
      schema,
      own: schema === defaultSchema,
      tables: g.tables.sort(),
      queries: g.queries.sort(),
    }))
    .sort((a, b) => (a.own === b.own ? a.schema.localeCompare(b.schema) : a.own ? -1 : 1));
}

/** Suggestions for table fields in the form/grid: own without, foreign with schema. */
export function tableSuggestions(
  introspection: SchemaIntrospection | undefined,
  defaultSchema: string | undefined
): string[] {
  const multi = schemaNamesOf(introspection).length > 1;
  const list = (introspection?.tables ?? []).map((t) =>
    t.schema === defaultSchema || (!defaultSchema && !multi) ? t.name : `${t.schema}.${t.name}`
  );
  return [...new Set(list)].sort();
}
