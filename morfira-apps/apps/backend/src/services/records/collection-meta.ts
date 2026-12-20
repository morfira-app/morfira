import { formelUmbenennen } from '@morfira/builder-shared';
import {
  collectionGroupRuleSchema,
  collectionSchemaSchema,
  collectionRowAccessSchema,
  collectionRuleSchema,
  collectionTransitionsSchema,
  rowAccessActive,
  rowAccessStored,
  type CollectionGroupRule,
  type CollectionLock,
  type CollectionRetention,
  type CollectionRowAccess,
  type CollectionRule,
  type CollectionSchemaInput,
  type CollectionTransitions,
} from '@morfira/zod-schemas';

/**
 * Meaning of a table in the column `application_record_schema.meta` (ADR 0245, migration 187) — and
 * since ADR 0302 its unique field combinations (`uniqueGroups`), which, like the meaning, belong
 * to the table and not to a field.
 *
 * Its own module, because the DDL service, record store and app transfer all need it and should not
 * import each other.
 */

/** The raw column content, as it comes from the database. */
export type CollectionMetaRaw =
  | {
      description?: unknown;
      synonyms?: unknown;
      uniqueGroups?: unknown;
      lock?: unknown;
      retention?: unknown;
      appendOnly?: unknown;
      parentLock?: unknown;
      rules?: unknown;
      transitions?: unknown;
      groupRules?: unknown;
      rowAccess?: unknown;
    }
  | null
  | undefined;

/** Lock (“Festschreiben”) and retention (ADR 0320) — belong to the table, like the combinations. */
export interface CollectionProtection {
  lock?: CollectionLock | undefined;
  retention?: CollectionRetention | undefined;
  /** Append only (ADR 0406) — lock for every row. */
  appendOnly?: boolean | undefined;
  /** Locked together with the parent record (ADR 0501) — via a reference field. */
  parentLock?: { via: string } | undefined;
}

/** Rules on the record (ADR 0405) and status chains (ADR 0406) — a matter of the table, like the protection. */
export interface CollectionFachregeln {
  rules?: CollectionRule[] | undefined;
  transitions?: CollectionTransitions | undefined;
  /** Rules across several rows (ADR 0412). */
  groupRules?: CollectionGroupRule[] | undefined;
}

/**
 * The meaning of a table as the content of the column `meta` (ADR 0245, migration 187). One place for all
 * write paths (DDL service, app import, schema row without structure) — otherwise one of them would silently lose the
 * description, and which path wrote last would decide whether the AI sees it.
 */
export function collectionMetaJson(schema: {
  description?: string | undefined;
  synonyms?: string[] | undefined;
  uniqueGroups?: Array<{ fields: string[] }> | undefined;
  lock?: CollectionLock | undefined;
  retention?: CollectionRetention | undefined;
  appendOnly?: boolean | undefined;
  parentLock?: { via: string } | undefined;
  rules?: CollectionRule[] | undefined;
  transitions?: CollectionTransitions | undefined;
  groupRules?: CollectionGroupRule[] | undefined;
  rowAccess?: CollectionRowAccess | undefined;
}): string {
  return JSON.stringify({
    ...(schema.description?.trim() ? { description: schema.description.trim() } : {}),
    ...(schema.synonyms && schema.synonyms.length > 0 ? { synonyms: schema.synonyms } : {}),
    ...(schema.uniqueGroups && schema.uniqueGroups.length > 0
      ? { uniqueGroups: schema.uniqueGroups.map((g) => ({ fields: [...g.fields] })) }
      : {}),
    ...(schema.lock
      ? {
          lock: {
            field: schema.lock.field,
            values: [...schema.lock.values],
            ...(schema.lock.editable && schema.lock.editable.length > 0
              ? { editable: [...schema.lock.editable] }
              : {}),
          },
        }
      : {}),
    ...(schema.retention ? { retention: { years: schema.retention.years } } : {}),
    ...(schema.appendOnly === true ? { appendOnly: true } : {}),
    ...(schema.parentLock ? { parentLock: { via: schema.parentLock.via } } : {}),
    ...(schema.rules && schema.rules.length > 0 ? { rules: schema.rules } : {}),
    ...(schema.transitions && Object.keys(schema.transitions).length > 0
      ? { transitions: schema.transitions }
      : {}),
    ...(schema.groupRules && schema.groupRules.length > 0 ? { groupRules: schema.groupRules } : {}),
    // Only a setting that restricts something is stored — `see: {}` removes it (ADR 0625).
    ...(rowAccessActive(schema.rowAccess) ? { rowAccess: rowAccessStored(schema.rowAccess)! } : {}),
  });
}

/** Row access from `meta` (ADR 0625) — only a readable setting that restricts something. */
export function collectionRowAccess(meta: CollectionMetaRaw): CollectionRowAccess | undefined {
  const p = collectionRowAccessSchema.safeParse(meta?.rowAccess);
  return p.success && rowAccessActive(p.data) ? p.data : undefined;
}

/**
 * Row access that a path does not name stays (ADR 0625) — like the rules: the assistant's
 * `define_collection`, the DDL translator or a takeover would otherwise remove it with the next
 * “add field”, and every row would be open again without anyone having decided it. It is removed
 * only explicitly (`rowAccess: { see: {} }`). A renamed field comes along.
 */
export function keepRowAccess<S extends { rowAccess?: CollectionRowAccess | undefined }>(
  before: CollectionRowAccess | undefined,
  schema: S,
  renames: ReadonlyArray<{ from: string; to: string }> = []
): S {
  if (schema.rowAccess !== undefined || !before) return schema;
  const neu = (n: string) => renames.find((r) => r.from === n)?.to ?? n;
  const regel = rowAccessStored(before, neu);
  return regel ? { ...schema, rowAccess: regel } : schema;
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : [];

/** Lock and retention from `meta` — only what the database also reads that way (migration 211). */
export function collectionProtection(meta: CollectionMetaRaw): CollectionProtection {
  const m = meta ?? {};
  const out: CollectionProtection = {};
  const lock = m.lock as { field?: unknown; values?: unknown; editable?: unknown } | undefined;
  if (lock && typeof lock === 'object' && typeof lock.field === 'string') {
    const values = strings(lock.values);
    const editable = strings(lock.editable);
    if (values.length > 0) {
      out.lock = { field: lock.field, values, ...(editable.length > 0 ? { editable } : {}) };
    }
  }
  const years = (m.retention as { years?: unknown } | undefined)?.years;
  if (typeof years === 'number' && Number.isInteger(years) && years > 0) {
    out.retention = { years };
  }
  if (m.appendOnly === true) out.appendOnly = true;
  const via = (m.parentLock as { via?: unknown } | undefined)?.via;
  if (typeof via === 'string' && via) out.parentLock = { via };
  return out;
}

/**
 * Rules and status chains from `meta` — only what the schema also accepts that way (ADR 0405/0406). An
 * unreadable entry is dropped instead of letting the DDL service fail on half a rule.
 */
export function collectionFachregeln(meta: CollectionMetaRaw): CollectionFachregeln {
  const m = meta ?? {};
  const out: CollectionFachregeln = {};
  if (Array.isArray(m.rules)) {
    const rules = m.rules.flatMap((r) => {
      const p = collectionRuleSchema.safeParse(r);
      return p.success ? [p.data] : [];
    });
    if (rules.length > 0) out.rules = rules;
  }
  const t = collectionTransitionsSchema.safeParse(m.transitions);
  if (t.success && Object.keys(t.data).length > 0) out.transitions = t.data;
  if (Array.isArray(m.groupRules)) {
    const g = m.groupRules.flatMap((r) => {
      const p = collectionGroupRuleSchema.safeParse(r);
      return p.success ? [p.data] : [];
    });
    if (g.length > 0) out.groupRules = g;
  }
  return out;
}

/**
 * Rules, status chains and “append only” that a path does not name stay (ADR 0405/0406) — also
 * with `protection: 'replace'`: the data model dialog did not know them for a long time, and saving there
 * would otherwise silently remove them. They are removed only explicitly (`rules: []`, `transitions: {}`,
 * `appendOnly: false`, `groupRules: []`). Renamed fields come along — in the formulas via the
 * syntax tree.
 */
export function keepFachregeln<
  S extends CollectionFachregeln & { appendOnly?: boolean | undefined },
>(
  before: CollectionFachregeln & { appendOnly?: boolean | undefined },
  schema: S,
  renames: ReadonlyArray<{ from: string; to: string }> = []
): S {
  const neu = (n: string) => renames.find((r) => r.from === n)?.to ?? n;
  const out: S = { ...schema };
  if (schema.rules === undefined && before.rules) {
    out.rules = before.rules.map((r) => ({
      ...r,
      ...(r.when !== undefined ? { when: formelUmbenennen(r.when, renames) } : {}),
      check: formelUmbenennen(r.check, renames),
      ...(r.fields ? { fields: r.fields.map(neu) } : {}),
    }));
  }
  if (schema.transitions === undefined && before.transitions) {
    out.transitions = Object.fromEntries(
      Object.entries(before.transitions).map(([feld, kette]) => [neu(feld), kette])
    );
  }
  if (schema.appendOnly === undefined && before.appendOnly) out.appendOnly = true;
  // Rules across several rows (ADR 0412): likewise — fields and `when` come along on renaming.
  if (schema.groupRules === undefined && before.groupRules) {
    out.groupRules = before.groupRules.map((r) => ({
      ...r,
      groupBy: (r.groupBy ?? []).map(neu),
      ...(r.start ? { start: neu(r.start) } : {}),
      ...(r.end ? { end: neu(r.end) } : {}),
      ...(r.max !== undefined && typeof r.max === 'object'
        ? { max: { via: neu(r.max.via), field: r.max.field } }
        : {}),
      ...(r.when !== undefined ? { when: formelUmbenennen(r.when, renames) } : {}),
    }));
  }
  return out;
}

/**
 * Protection that a path does not know stays (ADR 0320) — like the meaning: if the new schema names no
 * rule, the previous one continues to apply, with the new names of renamed fields. Only whoever writes the
 * schema literally can remove it (editor, bundle) — and even then only as long as nothing is protected.
 */
export function keepProtection<S extends CollectionProtection & { fields: unknown }>(
  before: CollectionProtection,
  schema: S,
  renames: ReadonlyArray<{ from: string; to: string }> = []
): S {
  const neu = (n: string) => renames.find((r) => r.from === n)?.to ?? n;
  return {
    ...schema,
    ...(!schema.lock && before.lock
      ? {
          lock: {
            ...before.lock,
            field: neu(before.lock.field),
            ...(before.lock.editable ? { editable: before.lock.editable.map(neu) } : {}),
          },
        }
      : {}),
    ...(!schema.retention && before.retention ? { retention: before.retention } : {}),
    ...(schema.appendOnly === undefined && before.appendOnly ? { appendOnly: true } : {}),
    ...(!schema.parentLock && before.parentLock
      ? { parentLock: { via: neu(before.parentLock.via) } }
      : {}),
  };
}

/** `meta` of a schema row → the meaning details of the `CollectionSchemaInput`. */
export function collectionMetaFields(meta: CollectionMetaRaw): {
  description?: string;
  synonyms?: string[];
  uniqueGroups?: Array<{ fields: string[] }>;
  rowAccess?: CollectionRowAccess;
} & CollectionProtection &
  CollectionFachregeln {
  const m = meta ?? {};
  const groups = Array.isArray(m.uniqueGroups)
    ? m.uniqueGroups
        .map((g) =>
          g && typeof g === 'object' && Array.isArray((g as { fields?: unknown }).fields)
            ? {
                fields: (g as { fields: unknown[] }).fields.filter(
                  (x): x is string => typeof x === 'string'
                ),
              }
            : null
        )
        .filter((g): g is { fields: string[] } => g !== null && g.fields.length >= 2)
    : [];
  return {
    ...(typeof m.description === 'string' && m.description ? { description: m.description } : {}),
    ...(Array.isArray(m.synonyms) && m.synonyms.length > 0
      ? { synonyms: m.synonyms.filter((x): x is string => typeof x === 'string') }
      : {}),
    ...(groups.length > 0 ? { uniqueGroups: groups } : {}),
    ...collectionProtection(meta),
    ...collectionFachregeln(meta),
    ...(collectionRowAccess(meta) ? { rowAccess: collectionRowAccess(meta)! } : {}),
  };
}

/** The meaning details of a field (ADR 0245) — structurally without effect. */
export const FELD_BEDEUTUNG = [
  'description',
  'synonyms',
  'valueMeanings',
  'unit',
  'sensitivity',
] as const;

type MitBedeutung = Partial<Record<(typeof FELD_BEDEUTUNG)[number], unknown>> & { name: string };
type SchemaMitBedeutung<F extends MitBedeutung> = {
  fields: F[];
  description?: string | undefined;
  synonyms?: string[] | undefined;
};

/**
 * Keeps the meaning that a write path does not know (ADR 0245).
 *
 * Meaning is maintained by a human. But many paths write whole schemas without knowing of it
 * — `define_collection` of the assistant, the DDL translator, the takeover from a foreign
 * database. If they replaced the schema literally, every description would silently be gone after the next
 * “add field”. Therefore: if a field carries **no** meaning detail, it takes over that
 * of its predecessor (across renamings); if it carries one, that one applies. Likewise the table.
 *
 * Whoever sets or empties the meaning deliberately — the data model editor, the version rollback —
 * does not call this (`meanings: 'replace'`).
 */
export function behalteBedeutung<F extends MitBedeutung, S extends SchemaMitBedeutung<F>>(
  vorher: SchemaMitBedeutung<F> | null,
  nachher: S,
  renames: ReadonlyArray<{ from: string; to: string }> = []
): S & { description?: string | undefined; synonyms?: string[] | undefined } {
  if (!vorher) return nachher;
  const alterName = new Map(renames.map((r) => [r.to, r.from]));
  const vorgaenger = new Map(vorher.fields.map((f) => [f.name, f]));
  const fields = nachher.fields.map((f) => {
    if (FELD_BEDEUTUNG.some((k) => f[k] !== undefined)) return f;
    const alt = vorgaenger.get(alterName.get(f.name) ?? f.name);
    if (!alt) return f;
    const geerbt: Record<string, unknown> = {};
    for (const k of FELD_BEDEUTUNG) if (alt[k] !== undefined) geerbt[k] = alt[k];
    return { ...f, ...geerbt };
  });
  const tabelleOhne = nachher.description === undefined && nachher.synonyms === undefined;
  return {
    ...nachher,
    fields,
    ...(tabelleOhne && vorher.description ? { description: vorher.description } : {}),
    ...(tabelleOhne && vorher.synonyms ? { synonyms: vorher.synonyms } : {}),
  };
}

/**
 * The table schema from the body of the schema route — **every** field that the DDL service accepts
 * (`collectionSchemaSchema`), not a fixed list. The list silently lost twice what the editor
 * sent: `lock`/`retention` (ADR 0320), then `parentLock` (I1, ADR 0502) — the route answered 200
 * and wrote the schema without it; with `protection: 'replace'`, every save in the editor even removed a `parentLock`
 * set via `define_collection` (`groupRules` was missing likewise). Derived from the
 * schema, a new field comes along by itself (guard `schema-route-durchreichung.test.ts`).
 *
 * What the body does not name is also missing here — the DDL service then keeps rules, status chains and
 * “append only” (`keepFachregeln`). Empty meaning and empty combinations are no entry (the
 * most compact form, as `collectionMetaJson` writes it); `rules: []`, by contrast, explicitly removes.
 */
const LEER_HEISST_WEG: ReadonlySet<string> = new Set(['description', 'synonyms', 'uniqueGroups']);

export function schemaAusKoerper(body: CollectionSchemaInput): CollectionSchemaInput {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(collectionSchemaSchema.shape)) {
    const wert = (body as Record<string, unknown>)[key];
    if (wert === undefined || wert === null) continue;
    if (LEER_HEISST_WEG.has(key) && (wert === '' || (Array.isArray(wert) && wert.length === 0)))
      continue;
    out[key] = wert;
  }
  return out as CollectionSchemaInput;
}
