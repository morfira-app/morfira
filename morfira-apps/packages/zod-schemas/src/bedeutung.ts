import { z } from 'zod';
import type { CollectionSchemaInput, RecordField } from './record.js';

/**
 * An AI suggestion for the meaning of a table (ADR 0246).
 *
 * **Read leniently:** a language model does not always answer in the requested form. Unknown
 * keys are dropped, texts that are too long are rejected (then only that one statement is missing, not the
 * whole suggestion) — `safeParse` per field, not per answer.
 */
const text = z.string().trim().min(1).max(1000);
const wort = z.string().trim().min(1).max(100);

export const feldVorschlagSchema = z.object({
  description: text.optional(),
  synonyms: z.array(wort).max(20).optional(),
  valueMeanings: z.record(wort, z.string().trim().min(1).max(300)).optional(),
  unit: z.string().trim().min(1).max(50).optional(),
  sensitivity: z.enum(['personal', 'confidential']).optional(),
});
export type FeldVorschlag = z.infer<typeof feldVorschlagSchema>;

export interface BedeutungsVorschlag {
  table: { description?: string; synonyms?: string[] };
  fields: Record<string, FeldVorschlag>;
  /**
   * Per field the values whose suggested meaning is **evidenced** (ADR 0247) — determined by the
   * server (`belegteWerte`), never by the model: a model that guesses also claims an evidence.
   */
  belegt?: Record<string, string[]>;
}

/** Reads a model answer as far as possible — broken parts drop out individually. */
export function readBedeutungsVorschlag(raw: unknown): BedeutungsVorschlag {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const tableRaw = (obj['table'] && typeof obj['table'] === 'object' ? obj['table'] : {}) as Record<
    string,
    unknown
  >;
  const table: BedeutungsVorschlag['table'] = {};
  const d = text.safeParse(tableRaw['description']);
  if (d.success) table.description = d.data;
  const s = z.array(wort).max(20).safeParse(tableRaw['synonyms']);
  if (s.success && s.data.length > 0) table.synonyms = s.data;

  const fields: Record<string, FeldVorschlag> = {};
  const fieldsRaw = (
    obj['fields'] && typeof obj['fields'] === 'object' ? obj['fields'] : {}
  ) as Record<string, unknown>;
  for (const [name, value] of Object.entries(fieldsRaw)) {
    const teil: FeldVorschlag = {};
    const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
    for (const key of Object.keys(feldVorschlagSchema.shape) as Array<keyof FeldVorschlag>) {
      const r = feldVorschlagSchema.shape[key].safeParse(v[key]);
      if (r.success && r.data !== undefined) (teil as Record<string, unknown>)[key] = r.data;
    }
    if (Object.keys(teil).length > 0) fields[name] = teil;
  }
  return { table, fields };
}

/**
 * What a suggested value meaning can be evidenced by (ADR 0247): the app description, the
 * description of the table and what is stated on the field itself.
 */
export interface BelegQuellen {
  collection: string;
  appDescription?: string;
  tableDescription?: string;
}

/** Words by which a meaning can be recognized — short filler words do not count. */
function kennwoerter(bedeutung: string): string[] {
  const woerter = bedeutung.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const lang = woerter.filter((w) => w.length >= 4);
  return lang.length > 0 ? lang : woerter.filter((w) => w.length >= 2);
}

/** Does `wort` appear as a word of its own in `zeile`? (Abbreviations like `O` must not match in “Ort”.) */
function enthaeltWort(zeile: string, wort: string): boolean {
  const e = wort.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}_])${e}($|[^\\p{L}\\p{N}_])`, 'u').test(zeile);
}

/**
 * The values of a field whose suggested meaning is **evidenced** (ADR 0247, spike V2): value and
 * a keyword of the meaning are in the **same line** of a text that refers to this field.
 * What is stated on the field (label, description) always refers to it; a line of the
 * table description only if it names the field name, a line of the app description only with
 * `table.field`. Without this binding, “Offene Posten … Status O” evidenced an invented `O = open`
 * on every other status field.
 *
 * Everything else is **guessed** — in V2 the default model invented exactly such meanings
 * (`L = Lieferung`), and the assistant believed them.
 */
export function belegteWerte(
  feld: { name: string; label?: string; description?: string },
  valueMeanings: Record<string, string>,
  quellen: BelegQuellen
): string[] {
  const zeilen = (text: string | undefined) => (text ?? '').split(/\r?\n/);
  const bezug = [
    ...zeilen(feld.label),
    ...zeilen(feld.description),
    ...zeilen(quellen.tableDescription).filter((z) => enthaeltWort(z, feld.name)),
    ...zeilen(quellen.appDescription).filter((z) =>
      z.includes(`${quellen.collection}.${feld.name}`)
    ),
  ].filter((z) => z.trim());
  return Object.entries(valueMeanings)
    .filter(([wert, bedeutung]) =>
      bezug.some((z) => {
        if (!enthaeltWort(z, wert)) return false;
        const klein = z.toLowerCase();
        return kennwoerter(bedeutung).some((w) => klein.includes(w));
      })
    )
    .map(([wert]) => wert);
}

/** A suggestion that a human must confirm before it applies (ADR 0247). */
export interface OffenerFeldVorschlag {
  /** Per value the meaning and whether it is evidenced — the editor highlights guessed ones. */
  valueMeanings?: Record<string, { bedeutung: string; belegt: boolean }>;
  sensitivity?: 'personal' | 'confidential';
}

/**
 * Takes a suggestion into a schema — **fills only what is empty** (ADR 0246), and only what is bearable without
 * review (ADR 0247).
 *
 * What a human has entered is not overwritten by any suggestion. Description, synonyms and unit
 * are filled directly by the takeover; it marks the fields (`felder`) as unreviewed. **Value meanings and
 * confidentiality it never takes over** — they come back as `offen` (open) and apply only when a human
 * confirms them one by one: a wrong value meaning turns an honest refusal into a
 * confidently wrong number (spike V2), a wrong confidentiality silently hides the field from profile and
 * examples (E8). Meanings for values that a choice field does not allow, for fields that do
 * not exist, and those that merely repeat the value (`Neubau = Neubau`) are dropped.
 */
export function mergeBedeutungsVorschlag<S extends CollectionSchemaInput>(
  schema: S,
  vorschlag: BedeutungsVorschlag
): {
  schema: S & { description?: string; synonyms?: string[]; fields: RecordField[] };
  felder: string[];
  tabelle: boolean;
  offen: Record<string, OffenerFeldVorschlag>;
} {
  const felder: string[] = [];
  const offen: Record<string, OffenerFeldVorschlag> = {};
  const fields = schema.fields.map((f): RecordField => {
    const v = vorschlag.fields[f.name];
    if (!v) return f;
    const next: RecordField = { ...f };
    let geaendert = false;
    if (!f.description && v.description) {
      next.description = v.description;
      geaendert = true;
    }
    if ((!f.synonyms || f.synonyms.length === 0) && v.synonyms && v.synonyms.length > 0) {
      next.synonyms = v.synonyms;
      geaendert = true;
    }
    if (!f.unit && v.unit) {
      next.unit = v.unit;
      geaendert = true;
    }
    const wartet: OffenerFeldVorschlag = {};
    if (!f.sensitivity && v.sensitivity) wartet.sensitivity = v.sensitivity;
    if (v.valueMeanings) {
      const erlaubt = f.type === 'select' ? new Set(f.options ?? []) : null;
      const belegt = new Set(vorschlag.belegt?.[f.name] ?? []);
      for (const [wert, bedeutung] of Object.entries(v.valueMeanings)) {
        if (erlaubt && !erlaubt.has(wert)) continue;
        if (f.valueMeanings?.[wert]) continue;
        if (bedeutung.trim().toLowerCase() === wert.trim().toLowerCase()) continue;
        (wartet.valueMeanings ??= {})[wert] = { bedeutung, belegt: belegt.has(wert) };
      }
    }
    if (Object.keys(wartet).length > 0) offen[f.name] = wartet;
    if (geaendert) felder.push(f.name);
    return next;
  });
  let tabelle = false;
  const extra: { description?: string; synonyms?: string[] } = {};
  if (!schema.description && vorschlag.table.description) {
    extra.description = vorschlag.table.description;
    tabelle = true;
  }
  if ((!schema.synonyms || schema.synonyms.length === 0) && vorschlag.table.synonyms) {
    extra.synonyms = vorschlag.table.synonyms;
    tabelle = true;
  }
  return { schema: { ...schema, ...extra, fields }, felder, tabelle, offen };
}

/** Request to the suggestion endpoint: the draft as it stands in the editor (even unsaved). */
export const bedeutungsVorschlagAnfrageSchema = z.object({
  fields: z.array(z.record(z.string(), z.unknown())).max(200),
  keyField: z.string().max(100).optional(),
  description: z.string().max(1000).optional(),
  synonyms: z.array(z.string().max(100)).max(20).optional(),
  /** Model reference (`@verbindung/modell`); without it the default model for `meaning` applies (ADR 0247). */
  model: z.string().max(200).optional(),
});
export type BedeutungsVorschlagAnfrage = z.infer<typeof bedeutungsVorschlagAnfrageSchema>;
