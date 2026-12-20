import type { FeldSicht } from '../ai/app-sicht.js';
import { instanceDefaultLocale } from '../locale.js';
import { datum, text as katalogText, zahl as katalogZahl } from '../texte/index.js';

/**
 * The data profiler of the interview (Knowledge expansion M8, K15; ADR 0351).
 *
 * Spike V8 (2026-08-20) showed what good interview questions depend on: **not on the model,
 * but on every finding being available individually.** Only the schema → 12 of 12 questions generic;
 * the profile as a block → 3 of 12 specific; exactly one question per finding → 8 of 8. So
 * this profiler collects the findings **deterministically** — like the gardener (K9) — and the model
 * only formulates the question per finding. How many good questions there are is decided by the profiler.
 *
 * The classes are those from V8, each a simple rule over the values of a field:
 *
 * - `format` — values deviate from the usual pattern (“21.10.18” next to “21.10.2018”).
 * - `key_gaps` — numbers are missing in the numbering.
 * - `date_cluster` — a date appears conspicuously often (bulk purchase, cutoff date, import).
 * - `codes` — short codes without an explained meaning (`X`, `B2`).
 * - `negative` — isolated negative numbers where there are otherwise none.
 * - `duplicates` — almost every value is unique, but some are doubled.
 * - `sparse` — the field is mostly empty.
 *
 * **Confidential fields** (`sensitivity`, ADR 0245/E8) get only numbers, never values: their values
 * are not even loaded by the caller, only the fill level arrives here.
 */

export type BefundArt =
  | 'format'
  | 'key_gaps'
  | 'date_cluster'
  | 'codes'
  | 'negative'
  | 'duplicates'
  | 'sparse';

export interface Befund {
  /** `<art>:<feld>` — stays the same as long as it is the same field and the same kind. */
  key: string;
  kind: BefundArt;
  field: string;
  fieldLabel: string;
  /**
   * The finding as a sentence with its numbers — in the language of the person interviewed: they
   * read it, and the model quotes it in its question (data, not an instruction).
   */
  facts: string;
  /** Up to three values as an example — never for confidential fields. */
  examples: string[];
}

export interface Profileingabe {
  fields: FeldSicht[];
  /** Sample of the rows: field name → value (confidential fields are missing). */
  rows: ReadonlyArray<Record<string, unknown>>;
  /** Rows of the table in total. */
  total: number;
  /** Filled values per field over the whole table. */
  filled: Record<string, number>;
  keyField?: string | null | undefined;
  /** The language of the person interviewed (ADR 0589); without one the instance's. */
  sprache?: string | undefined;
}

/** Nobody answers more questions in one session; the rest come next time. */
export const MAX_BEFUNDE = 12;
/** The profiler reads at most this many rows — above that it is a sample and says so. */
export const STICHPROBE = 5000;

const REIHENFOLGE: BefundArt[] = [
  'format',
  'key_gaps',
  'date_cluster',
  'codes',
  'negative',
  'duplicates',
  'sparse',
];

/** Numbers, quotes and percentages in the language of the person (pure). */
interface Format {
  sprache: string;
  zahl: (n: number) => string;
  prozent: (teil: number, ganz: number) => string;
  zitat: (v: string) => string;
}

function format(sprache: string): Format {
  return {
    sprache,
    zahl: (n) => katalogZahl(sprache, n),
    prozent: (teil, ganz) =>
      katalogZahl(sprache, ganz > 0 ? Math.round((teil / ganz) * 100) / 100 : 0, {
        style: 'percent',
      }),
    zitat: (v) =>
      katalogText(sprache, 'wissen.zitat', { wert: v.length > 60 ? `${v.slice(0, 57)}…` : v }),
  };
}

/** A value as text — empty for missing (pure). */
function text(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '';
}

/**
 * The pattern of a value: digit → 9, letter sequence → a, whitespace → one space, everything else
 * stays. “21.10.18” → `99.99.99`, “Bäckerei Hahn” → `a a` (pure).
 */
export function muster(wert: string): string {
  return wert
    .replace(/\d/g, '9')
    .replace(/\p{L}+/gu, 'a')
    .replace(/\s+/g, ' ');
}

function haeufigkeit(werte: readonly string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const w of werte) m.set(w, (m.get(w) ?? 0) + 1);
  return m;
}

function absteigend(m: Map<string, number>): Array<[string, number]> {
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

function befund(kind: BefundArt, f: FeldSicht, facts: string, examples: string[] = []): Befund {
  return {
    key: `${kind}:${f.name}`,
    kind,
    field: f.name,
    fieldLabel: f.label ?? f.name,
    facts,
    examples: examples.slice(0, 3),
  };
}

/** Values that deviate from the prevailing pattern — only for patterns with digits (dates, codes). */
function formatBefund(f: FeldSicht, werte: string[], fmt: Format): Befund | null {
  if (werte.length < 10) return null;
  const formen = absteigend(haeufigkeit(werte.map(muster)));
  const [haupt, n] = formen[0]!;
  if (!/9/.test(haupt) || n / werte.length < 0.8 || n === werte.length) return null;
  const abweichend = werte.filter((w) => muster(w) !== haupt);
  if (abweichend.length / werte.length > 0.1) return null;
  const beispiel = werte.find((w) => muster(w) === haupt)!;
  return befund(
    'format',
    f,
    katalogText(fmt.sprache, 'wissen.befundFormat', {
      abweichend: fmt.zahl(abweichend.length),
      gesamt: fmt.zahl(werte.length),
      feld: f.label ?? f.name,
      beispiel: fmt.zitat(beispiel),
    }),
    [...new Set(abweichend)].map(fmt.zitat)
  );
}

/** Gaps in a numbering — numbers or a fixed prefix with a number (`A-1042`). */
function luecken(f: FeldSicht, werte: string[], fmt: Format): Befund | null {
  if (werte.length < 10) return null;
  const teile = werte.map((w) => /^(\D*?)(\d+)$/.exec(w));
  if (teile.some((t) => t === null)) return null;
  const vorsaetze = new Set(teile.map((t) => t![1]));
  if (vorsaetze.size !== 1) return null;
  const nummern = [...new Set(teile.map((t) => Number(t![2])))].sort((a, b) => a - b);
  const min = nummern[0]!;
  const max = nummern.at(-1)!;
  const spanne = max - min + 1;
  if (spanne > 1_000_000) return null;
  const fehlend = spanne - nummern.length;
  if (fehlend < 3 || fehlend / spanne < 0.05) return null;
  const vorsatz = [...vorsaetze][0]!;
  const vorhanden = new Set(nummern);
  const beispiele: string[] = [];
  for (let n = min; n <= max && beispiele.length < 3; n++) {
    if (!vorhanden.has(n)) beispiele.push(`${vorsatz}${n}`);
  }
  return befund(
    'key_gaps',
    f,
    katalogText(fmt.sprache, 'wissen.befundLuecken', {
      feld: f.label ?? f.name,
      fehlend: fmt.zahl(fehlend),
      spanne: fmt.zahl(spanne),
      von: `${vorsatz}${min}`,
      bis: `${vorsatz}${max}`,
    }),
    beispiele.map(fmt.zitat)
  );
}

/** A date that appears conspicuously often. */
function datumsHaeufung(f: FeldSicht, werte: string[], fmt: Format): Befund | null {
  if (werte.length < 10) return null;
  const tage = werte.map((w) => w.slice(0, 10)).filter((w) => /^\d{4}-\d{2}-\d{2}$/.test(w));
  const [tag, n] = absteigend(haeufigkeit(tage))[0] ?? ['', 0];
  if (n < 5 || n / tage.length < 0.05 || haeufigkeit(tage).size < 3) return null;
  return befund(
    'date_cluster',
    f,
    katalogText(fmt.sprache, 'wissen.befundDatum', {
      n: fmt.zahl(n),
      gesamt: fmt.zahl(tage.length),
      feld: f.label ?? f.name,
      // Noon UTC: the calendar day stays the same in every time zone of the format.
      datum: datum(fmt.sprache, `${tag}T12:00:00Z`, {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        timeZone: 'UTC',
      }),
    })
  );
}

/** A value looks like a short code: short, capital letters or digits. */
const KUERZEL = /^(?=.*[A-Z0-9])[A-Z0-9]{1,4}$/;

/** Short codes whose meaning is stated nowhere (`valueMeanings` is missing). */
function kuerzel(f: FeldSicht, werte: string[], fmt: Format): Befund | null {
  if (werte.length < 10) return null;
  const verteilung = haeufigkeit(werte);
  if (verteilung.size < 2 || verteilung.size > 12) return null;
  const erklaert = f.valueMeanings ?? {};
  const offen = absteigend(verteilung).filter(([w]) => KUERZEL.test(w) && !erklaert[w]);
  if (offen.length === 0) return null;
  return befund(
    'codes',
    f,
    katalogText(fmt.sprache, 'wissen.befundKuerzel', {
      feld: f.label ?? f.name,
      kuerzel: offen
        .slice(0, 5)
        .map(([w, n]) => `${fmt.zitat(w)} (${fmt.zahl(n)}×)`)
        .join(', '),
    }),
    offen.map(([w]) => fmt.zitat(w))
  );
}

/** Isolated negative numbers in a field that otherwise has none. */
function negativ(f: FeldSicht, werte: string[], fmt: Format): Befund | null {
  const zahlen = werte.map(Number).filter((n) => Number.isFinite(n));
  if (zahlen.length < 10) return null;
  const neg = zahlen.filter((n) => n < 0);
  if (neg.length === 0 || neg.length / zahlen.length > 0.2) return null;
  return befund(
    'negative',
    f,
    katalogText(fmt.sprache, 'wissen.befundNegativ', {
      n: fmt.zahl(neg.length),
      gesamt: fmt.zahl(zahlen.length),
      feld: f.label ?? f.name,
      anteil: fmt.prozent(neg.length, zahlen.length),
    }),
    [...new Set(neg)].map((n) => fmt.zitat(String(n)))
  );
}

/** Almost every value is unique — but some are not. */
function doppelt(f: FeldSicht, werte: string[], fmt: Format): Befund | null {
  if (werte.length < 20) return null;
  const verteilung = haeufigkeit(werte);
  if (verteilung.size / werte.length < 0.8 || verteilung.size === werte.length) return null;
  const mehrfach = absteigend(verteilung).filter(([, n]) => n > 1);
  return befund(
    'duplicates',
    f,
    katalogText(fmt.sprache, 'wissen.befundDoppelt', {
      feld: f.label ?? f.name,
      n: fmt.zahl(mehrfach.length),
      beispiele: mehrfach
        .slice(0, 3)
        .map(([w, n]) => `${fmt.zitat(w)} (${n}×)`)
        .join(', '),
    }),
    mehrfach.map(([w]) => fmt.zitat(w))
  );
}

/** The field is mostly empty — not a required field, and yet created. */
function duenn(f: FeldSicht, total: number, filled: number, fmt: Format): Befund | null {
  if (total < 10 || f.required || filled / total >= 0.4) return null;
  return befund(
    'sparse',
    f,
    katalogText(fmt.sprache, 'wissen.befundDuenn', {
      feld: f.label ?? f.name,
      leer: fmt.zahl(total - filled),
      gesamt: fmt.zahl(total),
      anteil: fmt.prozent(total - filled, total),
    })
  );
}

/** All findings of a table, the most important first, at most `MAX_BEFUNDE` (pure). */
export function profileTable(input: Profileingabe): Befund[] {
  const fmt = format(input.sprache ?? instanceDefaultLocale());
  const out: Befund[] = [];
  for (const f of input.fields) {
    const kandidaten: Array<Befund | null> = [];
    // A confidential field (E8) gets only the fill level: no rule that reads or names values.
    if (!f.sensitivity) {
      const werte = input.rows.map((r) => text(r[f.name])).filter(Boolean);
      if (f.type === 'text' || f.type === 'select') {
        kandidaten.push(formatBefund(f, werte, fmt), kuerzel(f, werte, fmt));
        if (f.name !== input.keyField && f.type === 'text') kandidaten.push(doppelt(f, werte, fmt));
      }
      if (f.name === input.keyField || f.auto) kandidaten.push(luecken(f, werte, fmt));
      if (f.type === 'date' || f.type === 'datetime') {
        kandidaten.push(datumsHaeufung(f, werte, fmt));
      }
      if (f.type === 'number') kandidaten.push(negativ(f, werte, fmt));
    }
    kandidaten.push(duenn(f, input.total, input.filled[f.name] ?? 0, fmt));
    for (const b of kandidaten) if (b) out.push(b);
  }
  return out
    .sort((a, b) => REIHENFOLGE.indexOf(a.kind) - REIHENFOLGE.indexOf(b.kind))
    .slice(0, MAX_BEFUNDE);
}
