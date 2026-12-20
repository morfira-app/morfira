import { z } from 'zod';
import { autoValueIssues, recordAutoValueSchema } from './auto-value.js';
import { fieldLimitIssues, type FieldLimitIssueCode } from './field-limits.js';
import { dependentQueriesModeSchema } from './saved-query.js';

/**
 * Format settings of a file parser (separator, header row, sheet …).
 *
 * Deliberately an **open** key-value set and not a union per format: which switches exist
 * is declared by the parser (`FileParser.options`, rule 15g) — if the list were here, every
 * new parser would have to touch the shared schema, and the seam would no longer be one. What is checked is the
 * **type** of the values; the meaning is known to the parser alone.
 */
export const fileFormatOptionsSchema = z.record(
  z.string().min(1).max(50),
  z.union([z.string().max(200), z.number(), z.boolean()])
);
export type FileFormatOptions = z.infer<typeof fileFormatOptionsSchema>;

/**
 * App record store import (ADR 0030 + file parser seam). Admin uploads structured file text
 * (`content`) of a registered `format`. `keyField` promotes a data field to the natural
 * `record_key` — with `mode: 'upsert'` it is the requirement, not the nicety (ADR 0077).
 */
/**
 * Mapping file column → field of the data model. The empty target value is the explicit
 * decision “do not import this column”; a column that does not occur at all travels along
 * unchanged (the record store is additive).
 */
export const columnMappingSchema = z.record(z.string().min(1).max(200), z.string().max(100));
export type ColumnMappingInput = z.infer<typeof columnMappingSchema>;

/**
 * How the import meets existing records (ADR 0077).
 *
 * `upsert` — create new rows, update known ones via the key field, **leave those not included
 * untouched**. The normal case: a list from Excel comes back, next month, with thirty
 * new and five changed rows.
 * `replace` — the previous behavior: the collection is emptied and refilled.
 *
 * **The default is deliberately only on the UI path** (here, in the request schema), not in the service. The
 * `import_file` action step calls without a mode and thus keeps its behavior — otherwise this
 * change would silently flip an action in existing customer apps.
 */
export const importModeSchema = z.enum(['upsert', 'replace']);
export type ImportMode = z.infer<typeof importModeSchema>;

/**
 * What happens to a record that does not fit the data model.
 *
 * `abort` — nothing is written (the previous behavior). `skip` — the valid rows are
 * taken over, the faulty ones left out and named in the report. Both run in **one**
 * transaction; the choice only decides whether a violation aborts or leaves out the row.
 */
export const onInvalidSchema = z.enum(['abort', 'skip']);
export type OnInvalid = z.infer<typeof onInvalidSchema>;

/**
 * Source formatting per field on import (ADR 0079). `de-number` reads “1.234,56 €” as a number,
 * `de-date` “15.03.2026” as a date. It applies **to the field**, not per row: a source has one
 * format, and rows that do not fit are errors in the report — no special treatment.
 */
export const sourceFormatSchema = z.enum([
  'none',
  'de-number',
  'de-date',
  'de-datetime',
  'de-boolean',
]);
export type SourceFormatInput = z.infer<typeof sourceFormatSchema>;
export const sourceFormatsSchema = z.record(z.string().min(1).max(100), sourceFormatSchema);

export const importRecordsSchema = z.object({
  collection: z.string().min(1).max(100),
  format: z.string().min(1).max(20),
  content: z.string().min(1),
  keyField: z.string().min(1).max(100).optional(),
  options: fileFormatOptionsSchema.optional(),
  columnMapping: columnMappingSchema.optional(),
  mode: importModeSchema.default('upsert'),
  onInvalid: onInvalidSchema.default('abort'),
  sourceFormats: sourceFormatsSchema.optional(),
});
export type ImportRecordsInput = z.infer<typeof importRecordsSchema>;

/**
 * Import **preview**: the same file, the same settings — but without writing and without a
 * target collection. It answers the question the import itself does not answer: does the
 * parser see what I see? A wrong separator yields a **successful** import with
 * exactly one column; only a look at the detected fields makes that visible.
 */
export const previewImportSchema = z.object({
  format: z.string().min(1).max(20),
  content: z.string().min(1),
  options: fileFormatOptionsSchema.optional(),
  /** Target table: without it the preview can only show the file, not how well it fits. */
  collection: z.string().min(1).max(100).optional(),
  columnMapping: columnMappingSchema.optional(),
  /** Mode and key field travel along so that the preview can compute the **balance** (ADR 0077). */
  mode: importModeSchema.default('upsert'),
  keyField: z.string().min(1).max(100).optional(),
  /** So that the preview can show raw value **and** result side by side (ADR 0079). */
  sourceFormats: sourceFormatsSchema.optional(),
});
export type PreviewImportInput = z.infer<typeof previewImportSchema>;

/**
 * Operator filter of the `record` data queue (generality extension). Besides the old
 * equality `filters` map (`{ field: '${token}' }`), `where` allows typical app filter patterns:
 * ranges, sets, text search, NULL checks. `value` is a token template (string) or an
 * array of them for `in`/`nin`/`between` — values are resolved before the parameterized binding.
 */
export const recordFilterOps = [
  'eq',
  'ne',
  'gt',
  'gte',
  'lt',
  'lte',
  'in',
  'nin',
  'like',
  'ilike',
  'between',
  'is_null',
  'not_null',
] as const;
export type RecordFilterOp = (typeof recordFilterOps)[number];

export const recordFilterSchema = z.object({
  field: z.string().min(1).max(100),
  op: z.enum(recordFilterOps),
  /** String/number/boolean/null or array (for in/nin/between). String values are token templates. */
  value: z.unknown().optional(),
});
export type RecordFilter = z.infer<typeof recordFilterSchema>;

/**
 * Declarative collection lookup (relations without a join DSL): for every source row fetches a
 * record from another collection. `field` is the foreign key of the source row,
 * `collection` the target collection, `on` the target match field (default: the natural `record_key`),
 * `as` the target key on the row, `fields` optionally projects only individual fields.
 */
export const recordLookupSchema = z.object({
  field: z.string().min(1).max(100),
  collection: z.string().min(1).max(100),
  on: z.string().min(1).max(100).optional(),
  as: z.string().min(1).max(100),
  fields: z.array(z.string().min(1).max(100)).optional(),
});
export type RecordLookup = z.infer<typeof recordLookupSchema>;

/**
 * Collection schema (typed fields) — turns the free JSONB record store into a
 * validated app data model. Optional per collection; if one is stored, the write path
 * (`upsert_record`, file import) validates/coerces the fields, enforces `required`/`unique` and sets
 * `default`s. `keyField` promotes a data field to the natural `record_key`.
 */
export const recordFieldTypes = [
  'text',
  'number',
  'boolean',
  'date',
  'datetime',
  'select',
  'reference',
] as const;
export type RecordFieldType = (typeof recordFieldTypes)[number];

/**
 * Target of a reference (`type: 'reference'`) — the **relationship as part of the data model**.
 *
 * Until now relationships existed only at read time as `lookups` in the data source of **each
 * single element**: that `kunde_id` points to `kunden` had to be configured anew by hand at every
 * place, and the schema knew nothing about it. If it is stated here, it is said once —
 * the form can offer a select field instead of typing in an ID.
 *
 * What is stored is the **`record_key` of the target record**; `display` names the field that is shown to
 * the human (without it, the key itself).
 */
export const recordReferenceSchema = z.object({
  collection: z.string().min(1).max(100),
  display: z.string().min(1).max(100).optional(),
  /**
   * Enforce integrity (ADR 0211, O2): foreign key in the database. Default **on** — a
   * reference to nothing is rejected on write. `false` = without foreign key (as before).
   */
  enforce: z.boolean().optional(),
  /** What happens when the target is deleted (only with `enforce`): prevent (default), clear, delete along. */
  onDelete: z.enum(['restrict', 'set_null', 'cascade']).optional(),
});
export type RecordReference = z.infer<typeof recordReferenceSchema>;

/** Meaning text — short enough to travel along in every overview (ADR 0245). */
const recordMeaningTextSchema = z.string().min(1).max(1000);

export const recordFieldSchema = z.object({
  name: z.string().min(1).max(100),
  label: z.string().max(200).optional(),
  type: z.enum(recordFieldTypes),
  required: z.boolean().optional(),
  unique: z.boolean().optional(),
  /**
   * Index on the field: faster searching, filtering and
   * sorting on large tables. A unique field (also the key field) has one anyway.
   */
  indexed: z.boolean().optional(),
  default: z.unknown().optional(),
  /** Allowed values for `type: 'select'`. */
  options: z.array(z.string()).optional(),
  /** Target collection + display field for `type: 'reference'`. */
  reference: recordReferenceSchema.optional(),
  /**
   * Value that the database assigns itself on creation — running number, formatted on request
   * (ADR 0259, `auto-value.ts`). An entered value remains allowed and advances the counter.
   */
  auto: recordAutoValueSchema.optional(),
  /**
   * Value limits (ADR 0300): `min`/`max` for number (as a number), date (`YYYY-MM-DD`) and point in time
   * (ISO), `maxLength` for text. The database holds them as `CHECK` for every write path; the
   * write check reports a violation beforehand with the limit (`field-limits.ts`).
   */
  min: z.union([z.number(), z.string().min(1).max(40)]).optional(),
  max: z.union([z.number(), z.string().min(1).max(40)]).optional(),
  maxLength: z.number().int().min(1).max(1_000_000).optional(),
  // ── Meaning (ADR 0245) ────────────────────────────────────────────────────────────────
  // What a field *means*, not how it is stored. Structurally without effect: the DDL service
  // changes no column for it, only mirrors the description as `COMMENT ON`. It is read by
  // the AI actors (build assistant, MCP catalog); it is written by humans — an AI suggestion
  // becomes a statement only on saving in the editor (E3: interpretation after approval).
  /** Business description: what is here, in what form, what does not apply. */
  description: recordMeaningTextSchema.optional(),
  /** Other words with which users ask about this field (“Auftraggeber” (client) for `kunde`). */
  synonyms: z.array(z.string().min(1).max(100)).max(20).optional(),
  /**
   * Meaning of individual values: `{ "X": "storniert" }`. The baseline (ADR 0243) failed exactly
   * here — `X` could not be guessed, and an assistant that had seen the other abbreviations explained
   * could no longer guess `L` either. For select fields per allowed value, otherwise for known abbreviations.
   */
  valueMeanings: z.record(z.string().min(1).max(100), z.string().min(1).max(300)).optional(),
  /** Unit of the values (`EUR netto`, `Stunden`, `%`). */
  unit: z.string().min(1).max(50).optional(),
  /**
   * Confidentiality: `personal` (personal data) or `confidential` (trade secret). Values
   * of such fields never appear as an example or profile in the AI context (E8). An explicit
   * query (`query_database`) still delivers what the role may read — there PII protection applies
   * at the choke point `llm-client.ts`, not this setting.
   */
  sensitivity: z.enum(['personal', 'confidential']).optional(),
});
export type RecordField = z.infer<typeof recordFieldSchema>;

/**
 * Uniqueness across several fields (ADR 0302): the combination of values may occur only once —
 * “one time entry per employee, day and order”. Empty values count as equal here
 * (`UNIQUE NULLS NOT DISTINCT`), otherwise the rule would have no effect on an optional
 * field. The order of the fields means nothing.
 */
export const uniqueGroupSchema = z.object({
  fields: z.array(z.string().min(1).max(100)).min(2).max(8),
});
export type UniqueGroup = z.infer<typeof uniqueGroupSchema>;

/**
 * Lock (ADR 0320): rows whose field `field` carries one of the `values`
 * are locked — the database then allows changing only `field` (within the `values`,
 * i.e. e.g. “festgeschrieben” (locked) → “versendet” (sent) → “storniert” (canceled)) and the `editable` fields (e.g. the
 * proof of dispatch). Deleting is not possible as long as a retention obligation runs; without an obligation
 * never. A correction is a new record (cancellation), not a change.
 */
export const collectionLockSchema = z.object({
  field: z.string().min(1).max(100),
  values: z.array(z.string().min(1).max(200)).min(1).max(20),
  editable: z.array(z.string().min(1).max(100)).max(50).optional(),
});
export type CollectionLock = z.infer<typeof collectionLockSchema>;

/**
 * Locked together with the parent record (ADR 0501, GaLaBau demo GL6): rows of this table — the
 * line items of an invoice — can be neither created nor changed nor deleted as long as the record
 * that the reference field `via` points to is locked according to **its** rule (`lock`). A separate
 * lock on the child table (`lock` on a status copy) protects only existing rows; a **new**
 * line item starts with the initial value and was therefore always free — a row could be appended to an issued
 * invoice while the total stayed old. Demo parent records (ADR 0394) lock nothing.
 */
export const collectionParentLockSchema = z.object({
  via: z.string().min(1).max(100),
});
export type CollectionParentLock = z.infer<typeof collectionParentLockSchema>;

/**
 * Retention obligation (ADR 0320, L7): rows are kept until the end of the calendar year “year of
 * creation + `years`” (§ 147 para. 4 AO counts from the end of the calendar year) — no deletion path of the
 * platform gets past it. With lock it applies to locked rows (a draft is
 * not yet a receipt), without it to every row.
 */
export const collectionRetentionSchema = z.object({
  years: z.number().int().min(1).max(30),
});
export type CollectionRetention = z.infer<typeof collectionRetentionSchema>;

/**
 * Who sees which rows (ADR 0625). The database enforces it (row-level security): a person sees the
 * rows whose `own` field points at them, and the roles in `roles` see every row. The manager of the
 * app and the instance admin always see everything; runs without a human (workflows, schedule jobs,
 * webhooks) too.
 *
 * `own.field` is either a reference to the app's people table (`meta.persons`, compared with
 * `${user.RECORD}`) or a text field holding the login. `inherit.field` (ADR 0628) is a reference to
 * another table of the app with a rule of its own: a row is visible when the row it points at is
 * (the tasks of a project, the treatments of a patient).
 *
 * Two places (decision E3): `see` says who sees a row; `change` (ADR 0628), if set, says who may
 * create, change and delete one — “everyone sees the holiday plan, only the own entries can be
 * changed”. Without `change` whoever sees a row may change it within their level.
 */
const rowAccessFieldSchema = z.object({ field: z.string().min(1).max(100) });
const rowAccessRolesSchema = z
  .array(z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/))
  .max(20)
  .optional();
export const collectionRowAccessSeeSchema = z.object({
  own: rowAccessFieldSchema.optional(),
  inherit: rowAccessFieldSchema.optional(),
  roles: rowAccessRolesSchema,
});
export const collectionRowAccessChangeSchema = z.object({
  own: rowAccessFieldSchema.optional(),
  roles: rowAccessRolesSchema,
});
export const collectionRowAccessSchema = z.object({
  see: collectionRowAccessSeeSchema,
  change: collectionRowAccessChangeSchema.optional(),
});
export type CollectionRowAccess = z.infer<typeof collectionRowAccessSchema>;

/** Does the `change` place restrict anything? */
export function rowAccessChangeActive(r: CollectionRowAccess | undefined): boolean {
  return Boolean(r?.change && (r.change.own || (r.change.roles && r.change.roles.length > 0)));
}

/** Does a row access setting restrict anything? `see: {}` is the explicit way to remove it. */
export function rowAccessActive(r: CollectionRowAccess | undefined): r is CollectionRowAccess {
  return Boolean(
    r &&
    (r.see.own ||
      r.see.inherit ||
      (r.see.roles && r.see.roles.length > 0) ||
      rowAccessChangeActive(r))
  );
}

/**
 * The stored form of a setting (ADR 0628): only the parts that restrict something, fields renamed
 * along `rename`. `undefined` when nothing restricts — one spelling for meta, takeover and editor.
 */
export function rowAccessStored(
  r: CollectionRowAccess | undefined,
  rename: (field: string) => string = (f) => f
): CollectionRowAccess | undefined {
  if (!rowAccessActive(r)) return undefined;
  const feld = (f: { field: string } | undefined) => (f ? { field: rename(f.field) } : undefined);
  const rollen = (x: string[] | undefined) => (x && x.length > 0 ? [...x] : undefined);
  const see = {
    ...(r.see.own ? { own: feld(r.see.own)! } : {}),
    ...(r.see.inherit ? { inherit: feld(r.see.inherit)! } : {}),
    ...(rollen(r.see.roles) ? { roles: rollen(r.see.roles)! } : {}),
  };
  if (!rowAccessChangeActive(r)) return { see };
  const change = {
    ...(r.change!.own ? { own: feld(r.change!.own)! } : {}),
    ...(rollen(r.change!.roles) ? { roles: rollen(r.change!.roles)! } : {}),
  };
  return { see, change };
}

/** Every field a setting names — none of them may be removed while it does (ADR 0625/0628). */
export function rowAccessFields(r: CollectionRowAccess | undefined): string[] {
  if (!r) return [];
  return [r.see.own?.field, r.see.inherit?.field, r.change?.own?.field].filter(
    (f): f is string => typeof f === 'string'
  );
}

/**
 * Rule on the record (ADR 0405, U13): a formula that must hold for every row — as `CHECK` on
 * every write path. `when` (optional) narrows, `check` must then hold; the rule is violated
 * only if the result is explicitly FALSE (empty violates nothing, as with `CHECK`). A
 * conditional obligation is `{ when: "temperatur > 7", check: "NICHT(ISTLEER(massnahme))" }`.
 * `fields` names at which fields the message appears (default: the fields from `check`);
 * `message` is the admin's text, like a field description.
 */
export const collectionRuleSchema = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]{0,62}$/),
  when: z.string().min(1).max(2000).optional(),
  check: z.string().min(1).max(2000),
  fields: z.array(z.string().min(1).max(100)).max(20).optional(),
  message: z.string().min(1).max(300),
});
export type CollectionRule = z.infer<typeof collectionRuleSchema>;

/**
 * Status chain (ADR 0406, U13): per select field, which value may change into which —
 * `{ "status": { "": ["offen"], "offen": ["bestellt", "storniert"], "bestellt": ["eingetroffen"] } }`.
 * The key `""` names the values with which a record may begin (if missing, the start
 * is free). A value without an entry is an end state. A set value cannot be cleared. The
 * database holds this as a trigger (`morfira_ablauf`), because a `CHECK` does not see the old value.
 */
export const collectionTransitionsSchema = z.record(
  z.string().min(1).max(100),
  z.record(z.string().max(200), z.array(z.string().min(1).max(200)).max(50))
);
export type CollectionTransitions = z.infer<typeof collectionTransitionsSchema>;

/**
 * Rule across several rows (ADR 0412, U31): what a rule on the record (ADR 0405) cannot
 * express because it sees only its own row — physio demo PH5: “a therapist never double-booked”,
 * “a prescription billed only once”, “no more appointments than prescribed”. Counting is per group
 * (`groupBy`: rows with equal values of these fields), only over rows for which `when` holds:
 *
 * - `unique` — at most one row in the group (“only once”).
 * - `no_overlap` — the periods `start`–`end` of the group do not overlap (“never double
 *   booked”). With a time of day the next may begin when the previous ends; a date counts in full.
 * - `max_count` — at most `max` rows per group: a number or a number field of the record
 *   that the reference field `via` points to (`{ via: "verordnung", field: "anzahl" }`).
 *
 * Empty violates nothing: a row with an empty group field, start or end does not count. The
 * database holds this as a trigger on every write path (`app.collection_zaehlregel`, migration 245).
 */
export const collectionGroupRuleSchema = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]{0,62}$/),
  kind: z.enum(['unique', 'no_overlap', 'max_count']),
  groupBy: z.array(z.string().min(1).max(100)).max(8).default([]),
  start: z.string().min(1).max(100).optional(),
  end: z.string().min(1).max(100).optional(),
  max: z
    .union([
      z.number().int().min(1).max(1_000_000),
      z.object({ via: z.string().min(1).max(100), field: z.string().min(1).max(100) }),
    ])
    .optional(),
  when: z.string().min(1).max(2000).optional(),
  message: z.string().min(1).max(300),
});
export type CollectionGroupRule = z.infer<typeof collectionGroupRuleSchema>;

export const collectionSchemaSchema = z.object({
  fields: z.array(recordFieldSchema),
  keyField: z.string().min(1).max(100).optional(),
  /** Unique field combinations (ADR 0302). A single field stays `fields[].unique`. */
  uniqueGroups: z.array(uniqueGroupSchema).max(20).optional(),
  /** Lock (ADR 0320). */
  lock: collectionLockSchema.optional(),
  /** Locked together with the parent record (ADR 0501): via a reference field to a table with `lock`. */
  parentLock: collectionParentLockSchema.optional(),
  /** Retention obligation (ADR 0320). */
  retention: collectionRetentionSchema.optional(),
  /**
   * Append only (ADR 0406): rows can be created, but never changed or deleted — logs
   * (HACCP, inspections under DGUV V3). Like lock for every row; with a retention obligation
   * a row may go after the period has expired.
   */
  appendOnly: z.boolean().optional(),
  /** Rules on the record (ADR 0405). */
  rules: z.array(collectionRuleSchema).max(30).optional(),
  /** Status chains per select field (ADR 0406). */
  transitions: collectionTransitionsSchema.optional(),
  /** Rules across several rows (ADR 0412): only once, never overlapping, at most n. */
  groupRules: z.array(collectionGroupRuleSchema).max(20).optional(),
  /** Who sees which rows (ADR 0625). `{ see: {} }` removes it; a path that does not name it keeps it. */
  rowAccess: collectionRowAccessSchema.optional(),
  /** What the table contains in business terms (ADR 0245) — one row per …, what does not belong in it. */
  description: recordMeaningTextSchema.optional(),
  /** Other words for this table (“Einsätze” (jobs) for `auftraege`). */
  synonyms: z.array(z.string().min(1).max(100)).max(20).optional(),
});
export type CollectionSchemaInput = z.infer<typeof collectionSchemaSchema>;

/**
 * Semantic checks of a collection schema that Zod alone does not express — **one source**
 * for all write paths (agent tool `define_collection`, admin endpoint, draft editor). Without
 * it both cases go wrong **silently**: a `select` without options renders an empty dropdown,
 * and a `keyField` that names no declared field silently falls back to a uuid key.
 * Pure and without dependencies, so that backend and editor show the same text.
 *
 * The return value is the list of objections — empty means “all good”.
 */
export interface CollectionSchemaIssue {
  /** Affected field (missing for schema-wide findings such as an unknown `keyField`). */
  field?: string;
  code:
    | 'select_without_options'
    | 'unknown_key_field'
    | 'duplicate_field'
    | 'invalid_field_name'
    | 'reference_without_collection'
    | 'parent_lock_via'
    | 'row_access_unknown_field'
    | 'row_access_field_type'
    | 'row_access_duplicate_role'
    | 'row_access_inherit_type'
    | 'auto_type'
    | 'auto_format_number'
    | 'auto_format_counter'
    | 'auto_format_braces'
    | 'auto_reset_period'
    | 'auto_with_default'
    | FieldLimitIssueCode
    | 'unique_group_unknown_field'
    | 'unique_group_duplicate'
    | 'lock_unknown_field'
    | 'lock_field_type'
    | 'lock_value_unknown'
    | 'lock_editable_unknown'
    | 'auto_assign_on_unknown'
    | 'auto_assign_on_key'
    | 'rule_duplicate_name'
    | 'rule_unknown_field'
    | 'transitions_unknown_field'
    | 'transitions_field_type'
    | 'transitions_value_unknown'
    | 'group_rule_duplicate_name'
    | 'group_rule_unknown_field'
    | 'group_rule_shape';
  /**
   * `error` blocks saving, `warning` is advisory. Since ADR 0211 the naming rule is an
   * `error`: the field name is the column name of the collection table. Existing schemas with other
   * names were reported by migration 170 before the move (it aborts otherwise).
   */
  severity: 'error' | 'warning';
  /**
   * Message at the **API boundary** (English, like every `AppError` message) — it goes to the
   * agent and into HTTP responses. The UI translates via `code` instead; a display text
   * hard-coded here would undermine rule 14 (i18n).
   */
  message: string;
}

/**
 * Field and collection names (ADR 0211, O4): they are column and table names of a real table
 * and appear in tokens (`${row.kunden_nr}`). Since the real tables the rule is **hard**.
 */
const FIELD_NAME_RE = /^[a-z][a-z0-9_]{0,62}$/;
/** Field types that can carry a state on which lock depends (ADR 0320). */
const LOCK_FIELD_TYPES = new Set<string>(['select', 'text', 'boolean']);

/** Fixed columns of every collection table — no field may be named like that. */
const RESERVED_FIELD_NAMES = new Set(['record_key', '_erstellt', '_geaendert', '_anonymisiert']);

/** API messages of the auto-value check (English like every API message; the UI translates via `code`). */
const AUTO_ISSUE_MESSAGES: Record<ReturnType<typeof autoValueIssues>[number], string> = {
  auto_type: 'an automatic value needs type "number" or "text"',
  auto_format_number: 'a formatted automatic value is text — use type "text" or drop the format',
  auto_format_counter:
    'the format needs exactly one number placeholder like {0000} (zeros = minimum digits)',
  auto_format_braces:
    'the format contains a brace that is no placeholder ({YYYY}, {YY}, {MM}, {0…0})',
  auto_reset_period:
    'restarting yearly/monthly needs the period in the format ({YYYY} or {YY}, and {MM} for monthly) — otherwise every period produces the same values',
  auto_with_default: 'an automatic value cannot have a fixed default as well',
};

/** API messages of the limit check (ADR 0300). */
const LIMIT_ISSUE_MESSAGES: Record<FieldLimitIssueCode, string> = {
  limit_type: 'min/max apply to number, date and datetime fields, maxLength to text fields',
  limit_value:
    'min/max must match the field type (a number, a date YYYY-MM-DD or an ISO timestamp); maxLength must be a whole number of at least 1',
  limit_order: 'min is greater than max',
};

/** The identifier of a field combination — sorted, because the order of the fields means nothing. */
export function uniqueGroupKey(fields: readonly string[]): string {
  return [...fields].sort().join('+');
}

export function collectionSchemaIssues(schema: CollectionSchemaInput): CollectionSchemaIssue[] {
  const issues: CollectionSchemaIssue[] = [];
  const seen = new Set<string>();

  for (const field of schema.fields) {
    if (field.type === 'select' && (field.options ?? []).length === 0) {
      issues.push({
        field: field.name,
        code: 'select_without_options',
        severity: 'error',
        message: `field '${field.name}': type 'select' requires a non-empty "options" list`,
      });
    }
    // A reference without a target is not a field but a text field with a misleading type: the
    // form could offer no selection and would not know what to check against.
    if (field.type === 'reference' && !field.reference?.collection) {
      issues.push({
        field: field.name,
        code: 'reference_without_collection',
        severity: 'error',
        message: `field '${field.name}': type 'reference' requires a target collection`,
      });
    }
    // Value limits (ADR 0300): the same check for editor, admin endpoint and assistant.
    for (const code of fieldLimitIssues(field)) {
      issues.push({
        field: field.name,
        code,
        severity: 'error',
        message: `field '${field.name}': ${LIMIT_ISSUE_MESSAGES[code]}`,
      });
    }
    // Auto value (ADR 0259): the same check for editor, admin endpoint and assistant.
    for (const code of autoValueIssues(field)) {
      issues.push({
        field: field.name,
        code,
        severity: 'error',
        message: `field '${field.name}': ${AUTO_ISSUE_MESSAGES[code]}`,
      });
    }
    if (seen.has(field.name)) {
      issues.push({
        field: field.name,
        code: 'duplicate_field',
        severity: 'error',
        message: `field '${field.name}' is declared more than once`,
      });
    }
    seen.add(field.name);
    if (!FIELD_NAME_RE.test(field.name) || RESERVED_FIELD_NAMES.has(field.name)) {
      issues.push({
        field: field.name,
        code: 'invalid_field_name',
        severity: 'error',
        message: `field name '${field.name}': use lowercase letters, digits and '_' (starting with a letter, at most 63 characters, not record_key) — it is the column name of the collection table`,
      });
    }
  }

  // Unique combinations (ADR 0302): every field must exist, each only once per group, and
  // the same group not twice (the order of the fields does not count).
  const names = new Set(schema.fields.map((f) => f.name));
  const gesehen = new Set<string>();
  for (const group of schema.uniqueGroups ?? []) {
    for (const name of group.fields.filter((n) => !names.has(n))) {
      issues.push({
        field: name,
        code: 'unique_group_unknown_field',
        severity: 'error',
        message: `unique combination (${group.fields.join(', ')}): field '${name}' is not declared`,
      });
    }
    const key = uniqueGroupKey(group.fields);
    if (new Set(group.fields).size !== group.fields.length || gesehen.has(key)) {
      issues.push({
        code: 'unique_group_duplicate',
        severity: 'error',
        message: `unique combination (${group.fields.join(', ')}) repeats a field or another combination`,
      });
    }
    gesehen.add(key);
  }

  // Lock (ADR 0320): the lock field exists and carries a state (select, text, yes/no);
  // for a select the locked values are allowed values, for yes/no locked means “true”.
  // Otherwise the rule would never lock anything — and nobody would notice.
  if (schema.lock) {
    const lock = schema.lock;
    const feld = schema.fields.find((f) => f.name === lock.field);
    if (!feld) {
      issues.push({
        field: lock.field,
        code: 'lock_unknown_field',
        severity: 'error',
        message: `lock: field '${lock.field}' is not declared`,
      });
    } else if (!LOCK_FIELD_TYPES.has(feld.type)) {
      issues.push({
        field: lock.field,
        code: 'lock_field_type',
        severity: 'error',
        message: `lock: field '${lock.field}' must be a select, text or boolean field`,
      });
    } else {
      const erlaubt =
        feld.type === 'select'
          ? new Set(feld.options ?? [])
          : feld.type === 'boolean'
            ? new Set(['true'])
            : null;
      for (const v of lock.values.filter((x) => erlaubt && !erlaubt.has(x))) {
        issues.push({
          field: lock.field,
          code: 'lock_value_unknown',
          severity: 'error',
          message: `lock: '${v}' is not a value of field '${lock.field}'`,
        });
      }
    }
    for (const name of (lock.editable ?? []).filter((n) => !names.has(n) || n === lock.field)) {
      issues.push({
        field: name,
        code: 'lock_editable_unknown',
        severity: 'error',
        message: `lock: editable field '${name}' is not declared (or is the lock field itself)`,
      });
    }
  }

  // “Erst beim Übergang vergeben” (assign only at transition) (ADR 0394): the field on which the transition depends must exist — and
  // a key field needs its value on creation, as `record_key`.
  for (const field of schema.fields) {
    const assignOn = field.auto?.assignOn;
    if (!assignOn) continue;
    if (!schema.fields.some((f) => f.name === assignOn.field && f.name !== field.name)) {
      issues.push({
        field: field.name,
        code: 'auto_assign_on_unknown',
        severity: 'error',
        message: `field '${field.name}': auto.assignOn.field '${assignOn.field}' is not another declared field`,
      });
    }
    if (schema.keyField === field.name) {
      issues.push({
        field: field.name,
        code: 'auto_assign_on_key',
        severity: 'error',
        message: `field '${field.name}': the key field needs its value when the record is created — drop auto.assignOn or choose another keyField`,
      });
    }
  }

  // Rules (ADR 0405): unique names, message fields that exist. The formula itself is checked by the
  // DDL service against the fields (`@morfira/builder-shared`, `pruefeFormel`) — this package does not know the
  // formula language.
  const regelNamen = new Set<string>();
  for (const rule of schema.rules ?? []) {
    if (regelNamen.has(rule.name)) {
      issues.push({
        code: 'rule_duplicate_name',
        severity: 'error',
        message: `rule '${rule.name}' is declared more than once`,
      });
    }
    regelNamen.add(rule.name);
    for (const name of (rule.fields ?? []).filter((n) => !names.has(n))) {
      issues.push({
        field: name,
        code: 'rule_unknown_field',
        severity: 'error',
        message: `rule '${rule.name}': field '${name}' is not declared`,
      });
    }
  }

  // Status chains (ADR 0406): only on select fields, and every value — before as well as after — is an
  // allowed choice (`""` = the start). Otherwise the trigger would reject values that do not exist at all.
  for (const [name, kette] of Object.entries(schema.transitions ?? {})) {
    const feld = schema.fields.find((f) => f.name === name);
    if (!feld) {
      issues.push({
        field: name,
        code: 'transitions_unknown_field',
        severity: 'error',
        message: `transitions: field '${name}' is not declared`,
      });
      continue;
    }
    if (feld.type !== 'select') {
      issues.push({
        field: name,
        code: 'transitions_field_type',
        severity: 'error',
        message: `transitions: field '${name}' must be a select field`,
      });
      continue;
    }
    const erlaubt = new Set(feld.options ?? []);
    const unbekannt = new Set<string>();
    for (const [von, nach] of Object.entries(kette)) {
      if (von !== '' && !erlaubt.has(von)) unbekannt.add(von);
      for (const n of nach) if (!erlaubt.has(n)) unbekannt.add(n);
    }
    for (const v of unbekannt) {
      issues.push({
        field: name,
        code: 'transitions_value_unknown',
        severity: 'error',
        message: `transitions: '${v}' is not an option of field '${name}'`,
      });
    }
  }

  // Rules across several rows (ADR 0412): fields that exist, and the details the kind needs.
  // The formula in `when` and the target of `max.via` are checked by the DDL service (it knows formulas and the
  // other tables).
  const zeilenNamen = new Set<string>();
  for (const rule of schema.groupRules ?? []) {
    if (zeilenNamen.has(rule.name)) {
      issues.push({
        code: 'group_rule_duplicate_name',
        severity: 'error',
        message: `group rule '${rule.name}' is declared more than once`,
      });
    }
    zeilenNamen.add(rule.name);
    const genannt = [
      ...(rule.groupBy ?? []),
      ...(rule.start ? [rule.start] : []),
      ...(rule.end ? [rule.end] : []),
      ...(rule.max && typeof rule.max === 'object' ? [rule.max.via] : []),
    ];
    for (const name of genannt.filter((n) => !names.has(n))) {
      issues.push({
        field: name,
        code: 'group_rule_unknown_field',
        severity: 'error',
        message: `group rule '${rule.name}': field '${name}' is not declared`,
      });
    }
    const form = (message: string) =>
      issues.push({
        code: 'group_rule_shape',
        severity: 'error',
        message: `group rule '${rule.name}': ${message}`,
      });
    const typ = (n: string | undefined) => schema.fields.find((f) => f.name === n)?.type;
    if (rule.kind === 'unique' && (rule.groupBy ?? []).length === 0) {
      form('unique needs groupBy — the fields whose values may occur only once together');
    }
    if (rule.kind === 'no_overlap') {
      if (!rule.start || !rule.end) form('no_overlap needs start and end');
      else if (
        !['date', 'datetime'].includes(typ(rule.start) ?? '') ||
        typ(rule.start) !== typ(rule.end)
      ) {
        form('start and end must both be date or both be datetime fields');
      }
    } else if (rule.start || rule.end) {
      form('start/end only belong to no_overlap');
    }
    if (rule.kind === 'max_count') {
      if (rule.max === undefined) form('max_count needs max — a number or { via, field }');
      else if (typeof rule.max === 'object') {
        const via = schema.fields.find((f) => f.name === (rule.max as { via: string }).via);
        if (via && via.type !== 'reference')
          form(`max.via '${via.name}' must be a reference field`);
      }
    } else if (rule.max !== undefined) {
      form('max only belongs to max_count');
    }
  }

  // Locked together with the parent record (ADR 0501): `via` is a reference field of this table. If the
  // target table carries no `lock`, the setting locks nothing — the trigger reads its rule at runtime.
  if (schema.parentLock) {
    const via = schema.fields.find((f) => f.name === schema.parentLock!.via);
    if (!via || via.type !== 'reference' || !via.reference?.collection) {
      issues.push({
        field: schema.parentLock.via,
        code: 'parent_lock_via',
        severity: 'error',
        message: `parentLock.via '${schema.parentLock.via}' must be a reference field of this table`,
      });
    }
  }

  // Row access (ADR 0625, 0628): the fields that name the person exist and can name one; the field
  // a row inherits through is a reference.
  for (const [ort, eigen] of [
    ['see.own', schema.rowAccess?.see.own?.field],
    ['change.own', schema.rowAccess?.change?.own?.field],
  ] as const) {
    if (eigen === undefined) continue;
    const f = schema.fields.find((x) => x.name === eigen);
    if (!f) {
      issues.push({
        field: eigen,
        code: 'row_access_unknown_field',
        severity: 'error',
        message: `rowAccess.${ort}.field '${eigen}' is not among the declared fields`,
      });
    } else if (f.type !== 'reference' && f.type !== 'text') {
      issues.push({
        field: eigen,
        code: 'row_access_field_type',
        severity: 'error',
        message: `rowAccess.${ort}.field '${eigen}' must be a reference to the people table or a text field with the login`,
      });
    }
  }
  const erbe = schema.rowAccess?.see.inherit?.field;
  if (erbe !== undefined) {
    const f = schema.fields.find((x) => x.name === erbe);
    if (!f) {
      issues.push({
        field: erbe,
        code: 'row_access_unknown_field',
        severity: 'error',
        message: `rowAccess.see.inherit.field '${erbe}' is not among the declared fields`,
      });
    } else if (f.type !== 'reference') {
      issues.push({
        field: erbe,
        code: 'row_access_inherit_type',
        severity: 'error',
        message: `rowAccess.see.inherit.field '${erbe}' must be a reference to another table of the app`,
      });
    }
  }
  for (const [ort, rollen] of [
    ['see', schema.rowAccess?.see.roles ?? []],
    ['change', schema.rowAccess?.change?.roles ?? []],
  ] as const) {
    if (new Set(rollen).size !== rollen.length) {
      issues.push({
        code: 'row_access_duplicate_role',
        severity: 'error',
        message: `rowAccess.${ort}.roles names a role twice`,
      });
    }
  }

  if (schema.keyField && !schema.fields.some((f) => f.name === schema.keyField)) {
    issues.push({
      code: 'unknown_key_field',
      severity: 'error',
      message: `keyField '${schema.keyField}' is not among the declared fields`,
    });
  }
  return issues;
}

/**
 * Request of the schema derivation (data model assistant, phase 1): from what should a schema
 * be **suggested**? Three sources, one result format — nothing is written, adopting
 * remains a separate `PUT …/records/schemas/:collection`.
 *
 * - `file` — uploaded file text of a registered format (binary formats base64, convention
 *   of the parser seam), as with the import.
 * - `table` — columns of a table of the platform DB or of a connector (`introspectSchema`).
 * - `collection` — the **existing records** of a collection that still has no schema: the existing data is
 *   the best description of itself.
 */
export const inferSchemaRequestSchema = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('file'),
    format: z.string().min(1).max(20),
    content: z.string().min(1),
  }),
  z.object({
    source: z.literal('table'),
    table: z.string().min(1).max(200),
    /** DB schema of the table (ambiguous names); without it the first hit counts. */
    dbSchema: z.string().min(1).max(200).optional(),
    /** External connector; without it the platform DB. */
    connectorId: z.number().int().positive().optional(),
  }),
  z.object({
    source: z.literal('collection'),
    collection: z.string().min(1).max(100),
  }),
]);
export type InferSchemaRequest = z.infer<typeof inferSchemaRequestSchema>;

/**
 * Body of the direct record write path (record-form element, A1): `POST /api/apps/:appId/records/
 * :collection`. Writes a record without a built action; if `recordKey` is missing, it is created
 * (insert), otherwise patch update. The values are validated/coerced server-side against the collection
 * schema — here only the coarse structure.
 */
export const writeRecordSchema = z.object({
  recordKey: z.string().min(1).max(200).optional(),
  data: z.record(z.string(), z.unknown()),
});
export type WriteRecordInput = z.infer<typeof writeRecordSchema>;

/** Restore a table snapshot (ADR 0232): under which — free — name. */
export const restoreSnapshotSchema = z.object({
  target: z.string().min(1).max(100),
});
export type RestoreSnapshotInput = z.infer<typeof restoreSnapshotSchema>;

/** Duplicate a table (ADR 0234): name, target app (without = the same), with or without data. */
export const duplicateCollectionSchema = z.object({
  target: z.string().min(1).max(100),
  targetAppId: z.number().int().positive().optional(),
  withData: z.boolean().default(false),
});
export type DuplicateCollectionInput = z.infer<typeof duplicateCollectionSchema>;

/** Rename a table (ADR 0235): `dryRun` delivers only the plan — what moves along, what blocks. */
export const renameCollectionSchema = z.object({
  to: z.string().min(1).max(100),
  dryRun: z.boolean().default(false),
});
export type RenameCollectionInput = z.infer<typeof renameCollectionSchema>;

/**
 * DDL script (ADR 0237): translated into schema changes; `dryRun` delivers only the plan. Losses
 * need `confirmLoss`, dependent queries `dependentQueries` — as with the form.
 */
export const ddlScriptSchema = z.object({
  sql: z.string().min(1).max(100_000),
  dryRun: z.boolean().default(false),
  confirmLoss: z.boolean().optional(),
  dependentQueries: dependentQueriesModeSchema.optional(),
});
export type DdlScriptInput = z.infer<typeof ddlScriptSchema>;

/**
 * Writing in the console (ADR 0238): exactly one `INSERT`/`UPDATE`/`DELETE` statement. `dryRun` delivers
 * the preview (executed and rolled back); if it hits all rows, the execution needs the
 * typed table name (`confirmTable`).
 */
export const consoleWriteSchema = z.object({
  sql: z.string().min(1).max(100_000),
  dryRun: z.boolean().default(false),
  confirmTable: z.string().max(200).optional(),
});
export type ConsoleWriteInput = z.infer<typeof consoleWriteSchema>;

/** Partial restore (ADR 0240): fetch a table from a backup as a snapshot. */
export const backupLoadSchema = z.object({ collection: z.string().min(1).max(100) });
export type BackupLoadInput = z.infer<typeof backupLoadSchema>;

/** Restore selected rows to the state of a snapshot (ADR 0240). */
export const restoreRowsSchema = z.object({
  recordKeys: z.array(z.string().min(1).max(500)).min(1).max(10_000),
});
export type RestoreRowsInput = z.infer<typeof restoreRowsSchema>;
