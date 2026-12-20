import type { SchemaForeignKey, SchemaTable } from '../../sql/use-schema.js';

/** Key of a column for the foreign key mapping. */
export function columnKey(schema: string, table: string, column: string): string {
  return `${schema}.${table}.${column}`;
}

/** Where a column points — `tabelle.spalte`, the schema only if it is a different one. */
export function fkTargets(foreignKeys: SchemaForeignKey[] | undefined): Map<string, string> {
  const map = new Map<string, string>();
  for (const fk of foreignKeys ?? []) {
    const table = fk.refSchema === fk.schema ? fk.refTable : `${fk.refSchema}.${fk.refTable}`;
    map.set(columnKey(fk.schema, fk.table, fk.column), `${table}.${fk.refColumn}`);
  }
  return map;
}

/**
 * Group tables by schema (order as delivered: sorted by schema, name), views per
 * schema after the tables. The sort is stable — within a group it stays alphabetical.
 */
export function groupBySchema(tables: SchemaTable[]): Map<string, SchemaTable[]> {
  const bySchema = new Map<string, SchemaTable[]>();
  for (const tbl of tables) {
    const list = bySchema.get(tbl.schema) ?? [];
    list.push(tbl);
    bySchema.set(tbl.schema, list);
  }
  for (const list of bySchema.values()) {
    list.sort((a, b) => Number(a.kind === 'view') - Number(b.kind === 'view'));
  }
  return bySchema;
}
