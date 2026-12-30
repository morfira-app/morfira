import { uniqueGroupKey } from '@morfira/zod-schemas';
import type { CollectionSchemaInput, RecordField } from '@morfira/zod-schemas';

/**
 * Re-defining a table without silent losses (ADR 0642).
 *
 * `define_collection` takes the whole field list, so adding one field means repeating all others. Lock,
 * rules and unit stayed when a call left them out; default values, the key field and unique
 * combinations did not. The assistant could not even see the defaults, and neither its answer nor
 * `check_app` said a word. Two of two runs were hit: the VAT rate lost its 19 %, the projects their key.
 *
 * What a call does not name now stays, and what it does take away stands in the result. Removing is
 * said explicitly: `default: null`, `indexed: false`, `keyField: ""`, `uniqueGroups: []`. Pure.
 */

/** The table before the call — what of it can be lost by leaving it out. */
export type TabelleVorher = Pick<CollectionSchemaInput, 'fields' | 'keyField' | 'uniqueGroups'>;

export interface NeuDefiniert {
  schema: CollectionSchemaInput;
  /** Left out by the call and kept. */
  kept: string[];
}

/** Can the old default still apply to the field as it is described now? */
function vorgabePasst(alt: RecordField, neu: RecordField): boolean {
  if (alt.type !== neu.type || neu.auto) return false;
  return neu.type !== 'select' || (neu.options ?? []).includes(String(alt.default));
}

/**
 * Adds to `schema` what `eingabe` did not name. `eingabe` is the raw tool input: only there is
 * “not named” different from “named as empty”.
 */
export function behalteUngenanntes(
  schema: CollectionSchemaInput,
  eingabe: Record<string, unknown>,
  vorher: TabelleVorher | null
): NeuDefiniert {
  const kept: string[] = [];
  const alteFelder = new Map((vorher?.fields ?? []).map((f) => [f.name, f]));
  const fields = schema.fields.map((f) => {
    const alt = alteFelder.get(f.name);
    const { default: vorgabe, ...rest } = f;
    const neu: RecordField = { ...rest };
    if (vorgabe !== undefined && vorgabe !== null) {
      neu.default = vorgabe;
    } else if (
      vorgabe === undefined &&
      alt?.default !== undefined &&
      alt.default !== null &&
      vorgabePasst(alt, f)
    ) {
      neu.default = alt.default;
      kept.push(`${f.name}: default`);
    }
    if (f.indexed === undefined && alt?.indexed === true) {
      neu.indexed = true;
      kept.push(`${f.name}: indexed`);
    }
    return neu;
  });
  const namen = new Set(fields.map((f) => f.name));
  const out: CollectionSchemaInput = { ...schema, fields };

  if (eingabe['keyField'] === undefined && vorher?.keyField && namen.has(vorher.keyField)) {
    out.keyField = vorher.keyField;
    kept.push('keyField');
  }
  if (eingabe['uniqueGroups'] === undefined) {
    const gruppen = (vorher?.uniqueGroups ?? []).filter((g) => g.fields.every((n) => namen.has(n)));
    if (gruppen.length > 0) {
      out.uniqueGroups = gruppen;
      kept.push('uniqueGroups');
    }
  }
  return { schema: out, kept };
}

/** Statements of a field whose disappearance changes what the table does or shows. */
const FELD_ANGABEN = [
  'label',
  'required',
  'unique',
  'indexed',
  'default',
  'auto',
  'min',
  'max',
  'maxLength',
] as const satisfies ReadonlyArray<keyof RecordField>;

const wert = (v: unknown): string => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 60 ? `${s.slice(0, 60)}…` : s;
};

/**
 * What the table had before and has no longer — for the result of the tool. A changed value is not a
 * loss, a field that is gone is. The meaning (ADR 0245) is not part of it: the assistant cannot take
 * it away.
 */
export function weggefallen(vorher: TabelleVorher | null, nachher: TabelleVorher): string[] {
  if (!vorher) return [];
  const out: string[] = [];
  const neueFelder = new Map(nachher.fields.map((f) => [f.name, f]));
  for (const alt of vorher.fields) {
    const neu = neueFelder.get(alt.name);
    if (!neu) {
      out.push(`field ${alt.name}`);
      continue;
    }
    for (const k of FELD_ANGABEN) {
      const v = alt[k];
      if (v === undefined || v === null || v === false || v === '') continue;
      // `describe_collection` does not show a label that only repeats the name.
      if (k === 'label' && v === alt.name) continue;
      if (neu[k] !== undefined && neu[k] !== null && neu[k] !== false && neu[k] !== '') continue;
      out.push(`${alt.name}: ${k}${v === true ? '' : ` ${wert(v)}`}`);
    }
    const optionen = (alt.options ?? []).filter((o) => !(neu.options ?? []).includes(o));
    if (optionen.length > 0) out.push(`${alt.name}: options ${wert(optionen.join(', '))}`);
    if (alt.reference?.display && neu.reference && !neu.reference.display) {
      out.push(`${alt.name}: reference.display ${alt.reference.display}`);
    }
  }
  if (vorher.keyField && vorher.keyField !== nachher.keyField) {
    out.push(`keyField ${vorher.keyField}`);
  }
  const gruppen = new Set((nachher.uniqueGroups ?? []).map((g) => uniqueGroupKey(g.fields)));
  for (const g of vorher.uniqueGroups ?? []) {
    if (!gruppen.has(uniqueGroupKey(g.fields))) out.push(`uniqueGroups ${g.fields.join(' + ')}`);
  }
  return out;
}
