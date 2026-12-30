/**
 * What an AI actor sees of an app (ADR 0244).
 *
 * The baseline (ADR 0243) showed where answers fail: **not** at the structure — references
 * and joins the assistant found itself —, but at meanings that have long been maintained and just
 * do not reach it. “Revenue without cancellations” and “open items = gross” stood in the app description,
 * the saved query `umsatz_monat` calculated correctly; four of five errors were exactly that.
 *
 * Therefore this module holds the **one** shape in which tools and the MCP catalog output fields,
 * descriptions, and saved queries. Two output points with shapes of their own drifted — one showed
 * option values, the other did not, and which one happened to ask decided the answer.
 */
import { pool } from '../../db/pool.js';

/** A field as an actor needs it: name, type, label, option values, reference target. */
export interface FeldSicht {
  name: string;
  type: string;
  /** The label users see — often the word they ask with (“customer number”). */
  label?: string;
  required?: true;
  unique?: true;
  /** Allowed values of a choice field — without them `status = ?` stays a guess. */
  options?: string[];
  /** Reference target: the collection whose key is stored here, and its display field. */
  reference?: { collection: string; display?: string };
  /** Value the database assigns on creation (ADR 0259) — do not send along, do not invent. */
  /** Value limits (ADR 0300). */
  min?: number | string;
  max?: number | string;
  maxLength?: number;
  auto?: Record<string, unknown>;
  /** Default value of a new record — without it a re-definition removed it unseen (ADR 0642). */
  default?: unknown;
  // Meaning (ADR 0245) — maintained by people, for the AI the key to abbreviations and metrics.
  description?: string;
  synonyms?: string[];
  /** `{ "X": "storniert" }` — the gap where the baseline last failed. */
  valueMeanings?: Record<string, string>;
  unit?: string;
  /** Confidential: values of this field never appear as an example or profile (E8). */
  sensitivity?: 'personal' | 'confidential';
}

/**
 * The fields of a collection schema in full view. Until ADR 0244 the build assistant reduced
 * every field to `{name, type, required}` (`schemaFieldList`) and lost label,
 * option values and references, although everything was in the schema.
 *
 * Empty entries are dropped: every word in the output costs tokens in every following step.
 */
export function feldSicht(fields: unknown): FeldSicht[] {
  if (!Array.isArray(fields)) return [];
  return (fields as Array<Record<string, unknown>>)
    .filter((f) => typeof f['name'] === 'string')
    .map((f) => {
      const name = f['name'] as string;
      const sicht: FeldSicht = {
        name,
        type: typeof f['type'] === 'string' ? (f['type'] as string) : 'text',
      };
      const label = f['label'];
      if (typeof label === 'string' && label.trim() && label !== name) sicht.label = label;
      if (f['required'] === true) sicht.required = true;
      if (f['unique'] === true) sicht.unique = true;
      const options = f['options'];
      if (Array.isArray(options) && options.length > 0) {
        sicht.options = options.filter((o): o is string => typeof o === 'string');
      }
      if (typeof f['description'] === 'string' && f['description'])
        sicht.description = f['description'];
      if (Array.isArray(f['synonyms']) && f['synonyms'].length > 0)
        sicht.synonyms = f['synonyms'].filter((x): x is string => typeof x === 'string');
      const vm = f['valueMeanings'];
      if (vm && typeof vm === 'object' && !Array.isArray(vm) && Object.keys(vm).length > 0)
        sicht.valueMeanings = vm as Record<string, string>;
      if (typeof f['unit'] === 'string' && f['unit']) sicht.unit = f['unit'];
      if (f['sensitivity'] === 'personal' || f['sensitivity'] === 'confidential')
        sicht.sensitivity = f['sensitivity'];
      // Auto value (ADR 0259): the assistant should neither invent it nor lose it when redefining.
      const auto = f['auto'];
      if (auto && typeof auto === 'object' && !Array.isArray(auto)) {
        sicht.auto = auto as Record<string, unknown>;
      }
      // Value limits (ADR 0300): otherwise a redefinition would silently lose them — like the auto value.
      for (const k of ['min', 'max'] as const) {
        const v = f[k];
        if (typeof v === 'number' || typeof v === 'string') sicht[k] = v;
      }
      if (typeof f['maxLength'] === 'number') sicht.maxLength = f['maxLength'];
      if (f['default'] !== undefined && f['default'] !== null && f['default'] !== '')
        sicht.default = f['default'];
      const ref = f['reference'] as { collection?: unknown; display?: unknown } | undefined;
      if (ref && typeof ref.collection === 'string') {
        sicht.reference = {
          collection: ref.collection,
          ...(typeof ref.display === 'string' ? { display: ref.display } : {}),
        };
      }
      return sicht;
    });
}

/**
 * Shortens a text for an overview and says that it is shortened. A page help may have 20,000
 * characters; in an overview the assistant reads first, that would be new in every step.
 */
export function gekuerzt(text: unknown, max: number): string | undefined {
  if (typeof text !== 'string') return undefined;
  const t = text.trim();
  if (!t) return undefined;
  return t.length <= max ? t : `${t.slice(0, max).trimEnd()} … [truncated, ${t.length} characters]`;
}

/** A saved query (ADR 0219) — a view in the app's schema, queryable like a table. */
export interface GespeicherteAbfrage {
  name: string;
  beschreibung?: string;
  sql?: string;
}

/**
 * The saved queries of an app. In the baseline `umsatz_monat` calculated exactly the requested
 * number correctly — and the assistant calculated it itself, wrongly, because no tool named it.
 * `mitSql` supplies the SQL for it; the overview needs only name and description.
 */
export async function gespeicherteAbfragen(
  appId: number,
  mitSql = false
): Promise<GespeicherteAbfrage[]> {
  const res = await pool.query<{ name: string; beschreibung: string | null; sql: string }>(
    'SELECT name, beschreibung, sql FROM app.application_saved_query WHERE app_id = $1 ORDER BY name',
    [appId]
  );
  return res.rows.map((r) => ({
    name: r.name,
    ...(r.beschreibung?.trim() ? { beschreibung: r.beschreibung.trim() } : {}),
    ...(mitSql ? { sql: r.sql } : {}),
  }));
}

/** The meaning entries of a field (ADR 0245) — the same list as in the DDL service. */
const BEDEUTUNG = ['description', 'synonyms', 'valueMeanings', 'unit', 'sensitivity'] as const;

/** A schema without meaning — for paths that must not set it. */
export function ohneBedeutung<S extends { fields: Array<Record<string, unknown>> }>(schema: S): S {
  return {
    ...schema,
    fields: schema.fields.map((f) => {
      const rest = { ...f };
      for (const k of BEDEUTUNG) delete rest[k];
      return rest;
    }),
  };
}

/**
 * What `define_collection` may set of the meaning: **only the unit** (ADR 0496, C1).
 *
 * Description, synonyms, value meanings and confidentiality are interpretation — they apply only
 * after approval by a human (E3, ADR 0245). The unit is not interpretation but a statement
 * about the stored value (“€”, “%”, “hours”), and since ADR 0477/0485 column format and
 * form read it. Until now the tool silently discarded it: the assistant could not produce
 * the format that the guide recommended to it.
 *
 * If a field carries a unit, it takes over the **remaining** meaning of its predecessor itself — the
 * DDL service inherits it only for fields with no meaning at all (`behalteBedeutung`), and a unit
 * must not take away a maintained description. Without a unit everything stays with the predecessor, the old
 * unit included. Only the human in the data model editor can remove a unit. Pure.
 */
export function bedeutungVomAssistenten<S extends { fields: Array<Record<string, unknown>> }>(
  schema: S,
  vorher: unknown
): S {
  const vorgaenger = new Map(
    (Array.isArray(vorher) ? (vorher as unknown[]) : [])
      .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object')
      .map((f) => [f['name'], f])
  );
  return {
    ...schema,
    fields: schema.fields.map((f) => {
      const unit = typeof f['unit'] === 'string' ? f['unit'].trim() : '';
      const rest = { ...f };
      for (const k of BEDEUTUNG) delete rest[k];
      if (unit === '') return rest;
      const alt = vorgaenger.get(f['name']);
      const geerbt: Record<string, unknown> = {};
      for (const k of BEDEUTUNG) {
        if (k !== 'unit' && alt?.[k] !== undefined) geerbt[k] = alt[k];
      }
      return { ...rest, ...geerbt, unit };
    }),
  };
}

/** Names of the fields of type `datetime` — the model sees their values in local time (ADR 0408). */
export function zeitpunktFelder(fields: unknown): string[] {
  return feldSicht(fields)
    .filter((f) => f.type === 'datetime')
    .map((f) => f.name);
}

/** Names of the confidential fields of a schema — no example and no profile shows their values (E8). */
export function vertraulicheFelder(fields: unknown): Set<string> {
  return new Set(
    feldSicht(fields)
      .filter((f) => f.sensitivity !== undefined)
      .map((f) => f.name)
  );
}
