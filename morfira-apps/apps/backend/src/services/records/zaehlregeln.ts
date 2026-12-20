import type { PoolClient } from 'pg';
import pg from 'pg';
import { formelAlsSql, formelFelder, pruefeFormel } from '@morfira/builder-shared';
import type { CollectionGroupRule, CollectionSchemaInput, RecordField } from '@morfira/zod-schemas';

import { columnIdent, constraintName } from './collection-table.js';
import { RecordValidationError } from './record-schema.js';
import { regelFelder } from './regeln.js';

/**
 * Rules over several rows (ADR 0412, U31): only once, never overlapping, at most n.
 *
 * A rule on the record is a `CHECK` and sees only its row (ADR 0405). These rules count
 * the **other** rows of the same group — as trigger `app.collection_zaehlregel` (migration 245) on
 * every write path. Here the parts of its condition come into being: from checked formulas (`when`) and
 * field names via `columnIdent`, text via `pg.escapeLiteral` — nothing else from the rule reaches
 * the SQL. Table names are inserted only by the trigger (`TG_TABLE_NAME`), so that renaming the
 * table does not break the rule.
 *
 * Each part is built for an **alias** of the new row: in the trigger `($1)` (the row `NEW`),
 * when counting existing data `a` (every existing row). So trigger and existing data check the same thing.
 */

type Db = Pick<PoolClient, 'query'>;

/** Name of a rule's trigger — only from the rule name, not from the table (a rename survives). */
export function zaehlTrigger(rule: Pick<CollectionGroupRule, 'name'>): string {
  return constraintName('*', rule.name, 'zaehlen');
}

/** The fields at which a rule's message appears. */
export function zaehlregelFelder(rule: CollectionGroupRule): string[] {
  const out = [
    ...(rule.groupBy ?? []),
    ...(rule.start ? [rule.start] : []),
    ...(rule.end ? [rule.end] : []),
  ];
  return [...new Set(out)];
}

/** All fields whose change triggers a recount — group, period, reference and those from `when`. */
function relevanteSpalten(rule: CollectionGroupRule): string[] {
  return [
    ...new Set([
      ...zaehlregelFelder(rule),
      ...(rule.max !== undefined && typeof rule.max === 'object' ? [rule.max.via] : []),
      ...(rule.when ? formelFelder(rule.when) : []),
    ]),
  ];
}

interface Teile {
  /** Does the row `neu` take part in the rule? */
  teil: string;
  /** Text that names the group of the row `neu` — key of the lock. */
  schluessel: string;
  /** Condition for another row `r` that counts together with `neu`. */
  wo: string;
}

function feldTyp(schema: Pick<CollectionSchemaInput, 'fields'>, name: string | undefined) {
  return schema.fields.find((f) => f.name === name)?.type;
}

/** The parts of the condition for the alias `neu` of the new row. */
function teile(
  rule: CollectionGroupRule,
  schema: Pick<CollectionSchemaInput, 'fields'>,
  neu: string
): Teile {
  const spalte = (alias: string) => (name: string) => `${alias}.${columnIdent(name)}`;
  const n = spalte(neu);
  const r = spalte('r');
  const felder = regelFelder(schema);
  const formel = (text: string, alias: string) =>
    formelAlsSql(
      text,
      felder,
      { spalte: spalte(alias), text: (w) => pg.escapeLiteral(w) },
      'wahrheit'
    );
  const gruppe = rule.groupBy ?? [];
  // Empty violates nothing: without group value, start or end a row does not count. An empty
  // text counts as empty like everywhere in the rules.
  const gefuellt = (f: (x: string) => string) => (name: string) =>
    `NULLIF(${f(name)}::text, '') IS NOT NULL`;
  const bedingungen = (f: (x: string) => string, alias: string): string[] => {
    const out = gruppe.map(gefuellt(f));
    if (rule.kind === 'no_overlap' && rule.start && rule.end) {
      // End before start is a matter for the rule “Ende nach Beginn” (end after start) (ADR 0405) — here the row does not count,
      // instead of aborting with an incomprehensible period error.
      out.push(`${f(rule.start)} IS NOT NULL`, `${f(rule.end)} IS NOT NULL`);
      out.push(`${f(rule.end)} >= ${f(rule.start)}`);
    }
    if (rule.max !== undefined && typeof rule.max === 'object') out.push(gefuellt(f)(rule.max.via));
    if (rule.when) out.push(`(${formel(rule.when, alias)}) IS TRUE`);
    return out;
  };
  const teil = bedingungen(n, neu);
  const wo = [...gruppe.map((g) => `${r(g)} = ${n(g)}`), ...bedingungen(r, 'r')];
  if (rule.kind === 'no_overlap' && rule.start && rule.end) {
    const datum = feldTyp(schema, rule.start) === 'date';
    const bereich = (f: (x: string) => string) =>
      datum
        ? `daterange(${f(rule.start!)}, ${f(rule.end!)}, '[]')`
        : `tstzrange(${f(rule.start!)}, ${f(rule.end!)}, '[)')`;
    wo.push(`${bereich(r)} && ${bereich(n)}`);
  }
  return {
    teil: teil.length > 0 ? teil.join(' AND ') : 'TRUE',
    schluessel:
      gruppe.length > 0
        ? `concat_ws(chr(31), ${gruppe.map((g) => `${n(g)}::text`).join(', ')})`
        : `''`,
    wo: wo.length > 0 ? wo.join(' AND ') : 'TRUE',
  };
}

/** The target of a maximum count from the referenced record: table and number field. */
interface Ziel {
  via: string;
  collection: string;
  field: string;
}

function zielDerGrenze(
  rule: CollectionGroupRule,
  schema: Pick<CollectionSchemaInput, 'fields'>
): Ziel | null {
  if (rule.max === undefined || typeof rule.max !== 'object') return null;
  const via = schema.fields.find((f) => f.name === (rule.max as { via: string }).via) as
    | RecordField
    | undefined;
  const collection = via?.reference?.collection;
  if (!collection) return null;
  return { via: rule.max.via, collection, field: rule.max.field };
}

/** The configuration of the trigger (`app.collection_zaehlregel`, migration 245). */
export function zaehlregelCfg(
  rule: CollectionGroupRule,
  schema: Pick<CollectionSchemaInput, 'fields'>
): Record<string, unknown> {
  const t = teile(rule, schema, '($1)');
  const ziel = zielDerGrenze(rule, schema);
  return {
    name: rule.name,
    meldung: rule.message,
    spalten: relevanteSpalten(rule),
    teil: `SELECT ${t.teil}`,
    schluessel: `SELECT ${t.schluessel}`,
    wo: t.wo,
    ...(ziel
      ? { via: ziel }
      : { max: rule.kind === 'max_count' && typeof rule.max === 'number' ? rule.max : 1 }),
  };
}

/**
 * Checks the rules against the fields and the tables of the app: `when` yields true/false, and a
 * maximum count from the referenced record reads a number field there. Throws a
 * `RecordValidationError` with one finding per error (code `group_rule_invalid`).
 */
export async function assertZaehlregelnGueltig(
  db: Db,
  appId: number,
  schema: CollectionSchemaInput
): Promise<void> {
  const felder = regelFelder(schema);
  const issues: Array<{ field?: string; code: string; message: string; bound: string }> = [];
  for (const rule of schema.groupRules ?? []) {
    if (rule.when !== undefined) {
      const r = pruefeFormel(rule.when, felder);
      const befunde = r.ok
        ? r.typ === 'wahrheit'
          ? []
          : [{ meldung: `must give true/false, it gives ${r.typ}`, feld: undefined }]
        : r.befunde;
      for (const b of befunde) {
        issues.push({
          ...(b.feld ? { field: b.feld } : {}),
          code: 'group_rule_invalid',
          message: `group rule '${rule.name}' (when): ${b.meldung}`,
          bound: rule.name,
        });
      }
    }
    if (rule.max !== undefined && typeof rule.max === 'object') {
      const via = rule.max.via;
      const fehlt = (message: string) =>
        issues.push({
          field: via,
          code: 'group_rule_invalid',
          message: `group rule '${rule.name}' (max): ${message}`,
          bound: rule.name,
        });
      const ziel = zielDerGrenze(rule, schema);
      if (!ziel) {
        fehlt(`'${via}' must be a reference field with a target collection`);
        continue;
      }
      const res = await db.query<{ fields: unknown }>(
        'SELECT fields FROM app.application_record_schema WHERE app_id = $1 AND collection = $2',
        [appId, ziel.collection]
      );
      if (!res.rows?.[0]) {
        fehlt(`the referenced table '${ziel.collection}' does not exist yet — define it first`);
        continue;
      }
      const zielFelder = Array.isArray(res.rows[0].fields)
        ? (res.rows[0].fields as RecordField[])
        : [];
      const f = zielFelder.find((x) => x.name === ziel.field);
      if (!f || f.type !== 'number') {
        fehlt(`'${ziel.collection}.${ziel.field}' must be a number field of the referenced table`);
      }
    }
  }
  if (issues.length > 0) {
    throw new RecordValidationError(
      issues.map((i) => i.message),
      issues
    );
  }
}

/**
 * Creates the triggers of all rules. Existing data that violates a rule is **counted beforehand** and
 * rejected — with the number and the admin's message (like the rules on the record, ADR 0405).
 */
export async function addZaehlregeln(
  db: Db,
  dbSchema: string,
  table: string,
  schema: CollectionSchemaInput,
  {
    bestandZaehlen = true,
  }: { bestandZaehlen?: boolean | ((rule: CollectionGroupRule) => boolean) } = {}
): Promise<void> {
  for (const rule of schema.groupRules ?? []) {
    const zaehlen = typeof bestandZaehlen === 'function' ? bestandZaehlen(rule) : bestandZaehlen;
    if (zaehlen) await assertBestand(db, dbSchema, table, schema, rule);
    await db.query(
      `CREATE TRIGGER ${pg.escapeIdentifier(zaehlTrigger(rule))} BEFORE INSERT OR UPDATE ON ${table}
         FOR EACH ROW EXECUTE FUNCTION app.collection_zaehlregel(${pg.escapeLiteral(
           JSON.stringify(zaehlregelCfg(rule, schema))
         )})`
    );
  }
}

/** Counts the existing data that violates a rule — counted with the same parts as the trigger. */
async function assertBestand(
  db: Db,
  dbSchema: string,
  table: string,
  schema: CollectionSchemaInput,
  rule: CollectionGroupRule
): Promise<void> {
  {
    const a = teile(rule, schema, 'a');
    const ziel = zielDerGrenze(rule, schema);
    const grenze = ziel
      ? `(SELECT z.${columnIdent(ziel.field)} FROM ${pg.escapeIdentifier(dbSchema)}.${pg.escapeIdentifier(ziel.collection)} z WHERE z.record_key = a.${columnIdent(ziel.via)})`
      : String(rule.kind === 'max_count' && typeof rule.max === 'number' ? rule.max : 1);
    const verstoss = await db.query<{ n: string }>(
      `SELECT count(*) AS n FROM ${table} a
        WHERE ${a.teil}
          AND (SELECT count(*) FROM ${table} r WHERE r.record_key <> a.record_key AND ${a.wo})
              >= ${grenze}`
    );
    const count = Number(verstoss.rows?.[0]?.n ?? 0);
    if (count > 0) {
      const felder = zaehlregelFelder(rule);
      const message = `group rule '${rule.name}': ${count} records break it — fix them first (${rule.message})`;
      throw new RecordValidationError(
        [message],
        [
          {
            ...(felder[0] ? { field: felder[0] } : {}),
            ...(felder.length > 1 ? { fields: felder } : {}),
            code: 'group_rule_violations',
            message,
            bound: String(count),
          },
        ]
      );
    }
  }
}

/** A rule in fixed key order — for before/after comparison. */
export function zaehlregelSchluessel(rule: CollectionGroupRule): string {
  const kanon = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(kanon)
      : v !== null && typeof v === 'object'
        ? Object.fromEntries(
            Object.entries(v)
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([k, x]) => [k, kanon(x)])
          )
        : v;
  return JSON.stringify(kanon(rule));
}

/** Drops the triggers of the named rules (`IF EXISTS`). */
export async function dropZaehlregeln(
  db: Db,
  table: string,
  rules: readonly CollectionGroupRule[] | undefined
): Promise<void> {
  for (const rule of rules ?? []) {
    await db.query(`DROP TRIGGER IF EXISTS ${pg.escapeIdentifier(zaehlTrigger(rule))} ON ${table}`);
  }
}
