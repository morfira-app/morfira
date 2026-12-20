import type { PoolClient } from 'pg';
import pg from 'pg';
import {
  formelAlsSql,
  formelFelder,
  formelTypVonFeld,
  pruefeFormel,
  type FormelTyp,
} from '@morfira/builder-shared';
import type { CollectionRule, CollectionSchemaInput } from '@morfira/zod-schemas';

import { columnIdent, constraintName } from './collection-table.js';
import { RecordValidationError } from './record-schema.js';

/**
 * Rules on the record (ADR 0405, U13): a formula that must hold for every row becomes the `CHECK`
 * of the table — so it applies on every write path (form, action, import, console, assistant).
 * The language is that of the formulas (`@morfira/builder-shared`, `formel-sql.ts`), the identifiers are inserted by
 * `columnIdent`, text by `pg.escapeLiteral` — nothing else from the formula reaches the SQL.
 */

type Db = Pick<PoolClient, 'query'>;

/** The fields of a table as a formula sees them (`null` = not readable, e.g. multi-select). */
export function regelFelder(
  schema: Pick<CollectionSchemaInput, 'fields'>
): Map<string, FormelTyp | null> {
  return new Map(schema.fields.map((f) => [f.name, formelTypVonFeld(f.type)] as const));
}

const BAUSTEINE = {
  spalte: (name: string) => columnIdent(name),
  text: (wert: string) => pg.escapeLiteral(wert),
};

/** The name of a rule's constraint — like all constraints from table, name and kind. */
export function regelConstraint(collection: string, rule: Pick<CollectionRule, 'name'>): string {
  return constraintName(collection, rule.name, 'regel');
}

/** Where a rule's message appears: named fields, otherwise the fields from `check`. */
export function regelMeldungsFelder(rule: CollectionRule): string[] {
  return rule.fields && rule.fields.length > 0 ? rule.fields : formelFelder(rule.check);
}

/**
 * Checks the formulas of all rules against the fields — `when` and `check` must yield true/false.
 * Throws a `RecordValidationError` with one finding per error (code `rule_invalid`, rule in
 * `bound`), so that editor and assistant can name the rule and the place.
 */
export function assertRegelnGueltig(schema: CollectionSchemaInput): void {
  const felder = regelFelder(schema);
  const meldungen: string[] = [];
  const issues: Array<{ field?: string; code: string; message: string; bound: string }> = [];
  for (const rule of schema.rules ?? []) {
    for (const [teil, text] of [
      ['when', rule.when],
      ['check', rule.check],
    ] as const) {
      if (text === undefined) continue;
      const r = pruefeFormel(text, felder);
      const befunde = r.ok
        ? r.typ === 'wahrheit'
          ? []
          : [{ meldung: `must give true/false, it gives ${r.typ}`, feld: undefined }]
        : r.befunde;
      for (const b of befunde) {
        const message = `rule '${rule.name}' (${teil}): ${b.meldung}`;
        meldungen.push(message);
        issues.push({
          ...(b.feld ? { field: b.feld } : {}),
          code: 'rule_invalid',
          message,
          bound: rule.name,
        });
      }
    }
  }
  if (issues.length > 0) throw new RecordValidationError(meldungen, issues);
}

/**
 * The constraint of a rule: `NOT (when) OR (check)` — violated only if the result is explicitly FALSE
 * (an empty comparison violates nothing, as with `CHECK` and in the browser).
 */
export function regelCheckSql(
  rule: CollectionRule,
  schema: Pick<CollectionSchemaInput, 'fields'>
): string {
  const felder = regelFelder(schema);
  const check = formelAlsSql(rule.check, felder, BAUSTEINE, 'wahrheit');
  if (rule.when === undefined) return check;
  const when = formelAlsSql(rule.when, felder, BAUSTEINE, 'wahrheit');
  return `(NOT ${when} OR ${check})`;
}

/**
 * Creates the constraints of all rules. Existing data that violates a rule is counted **beforehand** and
 * rejected — with the number and the admin's message (like the value limits, ADR 0300): after a
 * failed `ALTER` the transaction would be aborted and no information would be possible anymore.
 */
export async function addRegeln(
  db: Db,
  table: string,
  collection: string,
  schema: CollectionSchemaInput
): Promise<void> {
  for (const rule of schema.rules ?? []) {
    const bedingung = regelCheckSql(rule, schema);
    const verstoss = await db.query<{ n: string }>(
      `SELECT count(*) AS n FROM ${table} WHERE NOT ${bedingung}`
    );
    const count = Number(verstoss.rows?.[0]?.n ?? 0);
    if (count > 0) {
      const felder = regelMeldungsFelder(rule);
      const message = `rule '${rule.name}': ${count} records break it — fix them first (${rule.message})`;
      throw new RecordValidationError(
        [message],
        [
          {
            ...(felder[0] ? { field: felder[0] } : {}),
            ...(felder.length > 1 ? { fields: felder } : {}),
            code: 'rule_violations',
            message,
            bound: String(count),
          },
        ]
      );
    }
    await db.query(
      `ALTER TABLE ${table} ADD CONSTRAINT ${pg.escapeIdentifier(regelConstraint(collection, rule))} CHECK (${bedingung})`
    );
  }
}

/** Drops the constraints of the named rules (`IF EXISTS` — a removed field already took them along). */
export async function dropRegeln(
  db: Db,
  table: string,
  collection: string,
  rules: readonly CollectionRule[] | undefined
): Promise<void> {
  for (const rule of rules ?? []) {
    await db.query(
      `ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${pg.escapeIdentifier(regelConstraint(collection, rule))}`
    );
  }
}

/**
 * Align status chains with the state of the schema (ADR 0406, `collection_sync_ablauf`, migration 243):
 * trigger `morfira_ablauf` on/off. Reads the schema row — hence always **after** `saveSchemaRow`.
 */
export async function syncAblauf(
  db: Db,
  appId: number,
  dbSchema: string,
  collection: string
): Promise<void> {
  await db.query('SELECT app.collection_sync_ablauf($1, $2, $3)', [appId, dbSchema, collection]);
}
