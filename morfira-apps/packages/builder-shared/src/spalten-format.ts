/**
 * Format from the data model (ADR 0477).
 *
 * In the five demo apps built by agents, 390 of 551 visible columns had no format: `neubau`
 * instead of a badge, `0.65` instead of `0,65 €`, `2026-11-03` instead of `03.11.2026`. What is meant
 * is in the data model, though — field type, choice values, the unit in `unit` or in the label
 * ("Angebot netto (EUR)").
 *
 * This file is the **one** rule field → display format. Three places apply it:
 * - `deriveColumn` (backend) — the CRUD generator and "Spalten aus Tabelle lesen",
 * - `add_element`/`update_element` (backend) — the build assistant, at build time, not at runtime,
 * - the button "Formate aus dem Datenmodell übernehmen" in the column editor (frontend).
 *
 * **At build time, not at runtime:** The result is ordinary column configuration, visible and
 * changeable. An existing page does not change by itself because of it.
 *
 * Pure and without dependencies: frontend and backend compute the same.
 */

/** A field of the data model, as far as the derivation needs it (`RecordField` fits in). */
export interface FormatFeld {
  name: string;
  /** Field type (`text`, `number`, `select` …). An unknown or missing type gets no format. */
  type?: string | undefined;
  label?: string | undefined;
  options?: readonly string[] | undefined;
  /** Unit of the values (`€`, `EUR netto`, `%`, `Stunden`) — ADR 0245. */
  unit?: string | undefined;
  /** Meaning of individual values (`{ "X": "storniert" }`) — short entries serve as the label. */
  valueMeanings?: Readonly<Record<string, string>> | undefined;
  /** Target of a `reference` field: the table and the field a person knows its records by. */
  reference?: { collection?: string | undefined; display?: string | undefined } | undefined;
}

/** A column format in the form the table reads (`columns[].formatter`). */
export interface SpaltenFormat {
  type: string;
  params?: Record<string, unknown>;
}

/**
 * What the data model does not provide for display — reported, not guessed:
 * - `auswahl_ohne_beschriftung`: the choice values look like identifiers (`in_arbeit`, `stoerung`),
 *   and the field names no label. The badge shows them as they are stored.
 * - `geld_ohne_einheit`: a number is named like an amount (`einheitspreis`), but neither `unit` nor the
 *   label names a currency. It is formatted as a number, not as money.
 */
export type FormatHinweisArt = 'auswahl_ohne_beschriftung' | 'geld_ohne_einheit';

export interface FormatHinweis {
  feld: string;
  art: FormatHinweisArt;
  /** For `auswahl_ohne_beschriftung`: the values without a label (at most five). */
  werte?: string[];
}

/** The derived format of a field — every part optional. */
export interface FeldFormat {
  formatter?: SpaltenFormat;
  /** Numbers right (comparable), yes/no centered — as in the CRUD generator since ADR 0080. */
  align?: 'right' | 'center';
  hinweis?: FormatHinweis;
}

const BOOLEAN_FORMAT: SpaltenFormat = { type: 'tickCross', params: { allowEmpty: true } };
const DATE_FORMAT: SpaltenFormat = { type: 'datetime', params: { dateStyle: 'medium' } };
const DATETIME_FORMAT: SpaltenFormat = {
  type: 'datetime',
  params: { dateStyle: 'medium', timeStyle: 'short' },
};
// Used only when unit or label name the euro (`istGeld`) — then EUR is stated, not assumed.
const MONEY_FORMAT: SpaltenFormat = { type: 'money', params: { currency: 'EUR', precision: 2 } }; // format-locale: ok (the field names the euro)
const PERCENT_FORMAT: SpaltenFormat = { type: 'percent', params: { factor: false } };

/** A label is short; a longer `valueMeanings` entry is an explanation. */
const BESCHRIFTUNG_MAX = 40;

/** A hint names at most this many values — the rest is the same pattern. */
const HINWEIS_WERTE_MAX = 5;

/** The unit that a label carries at the end in parentheses: "Netto (EUR)" → `EUR`. */
function einheitAusBeschriftung(label: string | undefined): string | undefined {
  const m = /\(([^()]{1,30})\)\s*$/.exec(label ?? '');
  return m?.[1]?.trim() || undefined;
}

/** The parts of a unit statement: "netto, €" → `netto`, `€`; "EUR/Std" → `EUR`, `Std`. */
const teile = (einheit: string): string[] =>
  einheit
    .toLowerCase()
    .split(/[\s,/;]+/)
    .filter((t) => t !== '');

const istGeld = (einheit: string): boolean =>
  teile(einheit).some((t) => t === '€' || t === 'eur' || t === 'euro');

const istProzent = (einheit: string): boolean =>
  teile(einheit).some((t) => t === '%' || t === 'prozent');

/**
 * A number that is an identifier or a year: `baujahr` 2005 would read "2.005" with a thousands separator,
 * `pos_nr` 1001 "1.001". Such numbers stay raw — that is correct, not an omission.
 */
function istKennungsZahl(feld: FormatFeld): boolean {
  if (/(^|_)(nr|no|nummer|id|plz|pos)(_|$)|jahr/i.test(feld.name)) return true;
  return /\bnr\b|nummer|jahr|\bplz\b/i.test(feld.label ?? '');
}

/** A name that sounds like money — only a reason for a hint, never for a money format. */
const KLINGT_NACH_GELD = /preis|betrag|summe|netto|brutto|honorar|kosten|geb(ue|ü)hr|umsatz|lohn/i;

/** A choice value as a program writes it: lowercase, without spaces, umlauts and special characters. */
const KENNUNG = /^[a-z][a-z0-9_]*$/;

/**
 * An umlaut in ASCII transcription (`stoerung`, `buero`, `ungueltig`, `geraeteraum`) — that is how a
 * program writes, not a human. Excluded are the German words in which the letter sequence is genuine:
 * `neue`/`Feuer`/`Bauer` (vowel before), `Quelle` (`qu`), `aktuell`/`manuell` (`-uell`), `Michael`
 * (`ael`), `Aloe` (at the end of the word).
 */
const UMSCHRIFT = /(?<![aeiouq])ue(?!ll)|(?<![aeiou])oe(?!$)|(?<![aeiou])ae(?!l)/;

/** A real umlaut or a ß — then a human wrote the list, and transcription is chance. */
const UMLAUT = /[äöüß]/i;

/**
 * Do the choice values look like identifiers (ADR 0477, sharpened with ADR 0486)? Yes if a value is
 * written the way only a program does — lowercase and without spaces **and** with a
 * feature: underscore (`in_arbeit`, `vor_ort`), digit on the word (`stufe1`) or umlaut in transcription
 * (`stoerung`, `buero`), the latter only if no value of the list carries a real umlaut.
 *
 * "Written in lowercase" alone is **not** enough: `morgens`/`abends` and `offen`/`erledigt` are readable
 * German, written the way users read it (false alarms from AP 1.4). The price: lowercase
 * nouns without one of the features (`entwurf`, `gewerbe`) count as readable — the rule cannot tell a
 * noun from an adjective and does not guess.
 */
function siehtNachKennungenAus(werte: readonly string[]): boolean {
  if (werte.length === 0) return false;
  const echteUmlaute = werte.some((w) => UMLAUT.test(w));
  return werte.some(
    (w) =>
      KENNUNG.test(w) &&
      (w.includes('_') || /[a-z][0-9]|[0-9][a-z]/.test(w) || (!echteUmlaute && UMSCHRIFT.test(w)))
  );
}

/**
 * The labels from `valueMeanings`, as far as they are short enough for a badge: value → label. A longer
 * entry is an explanation, not a name — its value keeps showing as stored. The one rule for the table's
 * badge and the form's choice (finding BA18): `in_arbeit` reads "In Arbeit" in both places, or in neither.
 */
export function auswahlBeschriftungen(
  valueMeanings: Readonly<Record<string, unknown>> | null | undefined
): Record<string, string> {
  const aus: Record<string, string> = {};
  for (const [wert, text] of Object.entries(valueMeanings ?? {})) {
    const t = typeof text === 'string' ? text.trim() : '';
    if (t !== '' && t.length <= BESCHRIFTUNG_MAX && !t.includes('\n')) aus[wert] = t;
  }
  return aus;
}

/**
 * A select field that chooses a **unit** ("Stk", "m", "kg") — name or label "Einheit",
 * "Mengeneinheit", "Unit". As a badge it reads worse than as text (AP 1.4, conclusion d;
 * ADR 0491); it stands next to the quantity and belongs there as a `suffixField`.
 */
const EINHEITEN_FELD = /^(mengen|mass|maß)?einheit$|^me$|^unit$/i;

function istEinheitenFeld(feld: FormatFeld): boolean {
  return EINHEITEN_FELD.test(feld.name) || EINHEITEN_FELD.test((feld.label ?? '').trim());
}

function auswahlFormat(feld: FormatFeld): FeldFormat {
  // A unit stays text — without format, without badge (ADR 0491).
  if (istEinheitenFeld(feld)) return {};
  const werte = (feld.options ?? []).filter((w): w is string => typeof w === 'string');
  const labels = auswahlBeschriftungen(feld.valueMeanings);
  const formatter: SpaltenFormat =
    Object.keys(labels).length > 0 ? { type: 'badge', params: { labels } } : { type: 'badge' };
  if (!siehtNachKennungenAus(werte)) return { formatter };
  const ohne = werte.filter((w) => labels[w] === undefined);
  if (ohne.length === 0) return { formatter };
  return {
    formatter,
    hinweis: {
      feld: feld.name,
      art: 'auswahl_ohne_beschriftung',
      werte: ohne.slice(0, HINWEIS_WERTE_MAX),
    },
  };
}

/**
 * Does this select field store identifiers instead of readable values (E7, stage 1)? The hint with the
 * values without a label — or `null` if the field is not a select, looks readable or every
 * identifier carries a short label in `valueMeanings`. The same detection as when building
 * (`formatAusFeld`), read by the interface linter (ADR 0486).
 */
export function auswahlMitKennungen(feld: FormatFeld): FormatHinweis | null {
  if (feld.type !== 'select') return null;
  return auswahlFormat(feld).hinweis ?? null;
}

function zahlFormat(feld: FormatFeld): FeldFormat {
  const align = 'right' as const;
  // An explicit unit on the field applies entirely (ADR 0389): money, percent, otherwise as a suffix.
  const unit = feld.unit?.trim();
  if (unit) {
    if (istGeld(unit)) return { formatter: MONEY_FORMAT, align };
    if (istProzent(unit)) return { formatter: PERCENT_FORMAT, align };
    return { formatter: { type: 'number', params: { suffix: ` ${unit}` } }, align };
  }
  // The unit in the label is carried only by money and percent: "(Monate)" would be right as a suffix,
  // "Restmenge (Charge)" and "Wochenstunden (Soll)" would not — the parenthesis is not a unit there.
  const ausLabel = einheitAusBeschriftung(feld.label);
  if (ausLabel && istGeld(ausLabel)) return { formatter: MONEY_FORMAT, align };
  if (ausLabel && istProzent(ausLabel)) return { formatter: PERCENT_FORMAT, align };
  if (istKennungsZahl(feld)) return { align };
  const geldName = KLINGT_NACH_GELD.test(feld.name) || KLINGT_NACH_GELD.test(feld.label ?? '');
  return {
    formatter: { type: 'number' },
    align,
    ...(geldName ? { hinweis: { feld: feld.name, art: 'geld_ohne_einheit' as const } } : {}),
  };
}

/**
 * The display format of a field:
 * - select → `badge` (labels from short `valueMeanings`),
 * - number → `money` or `percent` if `unit` or the label names euro or `%`; another
 *   `unit` as a suffix on `number`; years and numbers without a format; otherwise `number` (separator of the
 *   display language),
 * - date → `datetime` (day), timestamp → `datetime` (day and time), yes/no → `tickCross`.
 * Text, relation and unknown types get none — there the cell shows its value.
 */
export function formatAusFeld(feld: FormatFeld): FeldFormat {
  switch (feld.type) {
    case 'select':
      return auswahlFormat(feld);
    case 'number':
      return zahlFormat(feld);
    case 'date':
      return { formatter: DATE_FORMAT };
    case 'datetime':
      return { formatter: DATETIME_FORMAT };
    case 'boolean':
      return { formatter: BOOLEAN_FORMAT, align: 'center' };
    default:
      return {};
  }
}

/** The unit of an input field — on the right in the field instead of in the label (ADR 0485). */
export interface FeldEinheit {
  /** What stands on the right in the field: `€`, `%`, `€/Std`, `Stunden` … */
  zusatz: string;
  /** The label without the parenthesis, if the unit comes from it — otherwise the key is missing. */
  beschriftung?: string;
}

/** `EUR`/`Euro` as the symbol, the rest of the statement stays: "EUR/Std" → "€/Std". */
const alsZeichen = (einheit: string): string =>
  einheit
    .replace(/\b(eur|euro)\b/gi, '€')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * The unit that a **number field** shows on the right in the field in the form (ADR 0485)
 * — the same detection as the column format above, not a second one:
 *
 * - `unit` on the field applies entirely; `EUR`/`Euro` becomes the symbol (`EUR netto` → `€ netto`).
 * - From the label only money and percent ("Netto (EUR)" → `€`, label "Netto"; "Kostensatz
 *   (EUR/Std)" → `€/Std`). Other parentheses stay as they are: "Wochenstunden (Soll)" and
 *   "Stunden (leer = 8)" name no unit — the rule does not know the difference, so it does not guess.
 *
 * Other field types and numbers without a unit: `null`.
 */
export function einheitAlsZusatz(feld: FormatFeld): FeldEinheit | null {
  if (feld.type !== 'number') return null;
  const unit = feld.unit?.trim();
  if (unit) return { zusatz: alsZeichen(unit) };
  const ausLabel = einheitAusBeschriftung(feld.label);
  if (!ausLabel || !(istGeld(ausLabel) || istProzent(ausLabel))) return null;
  const beschriftung = (feld.label ?? '').replace(/\s*\([^()]{1,30}\)\s*$/, '').trim();
  return {
    zusatz: alsZeichen(ausLabel),
    ...(beschriftung !== '' ? { beschriftung } : {}),
  };
}

/** A column, as far as the supplement reads it. Everything else travels along unchanged. */
export interface FormatSpalte {
  field?: unknown;
  formatter?: unknown;
  align?: unknown;
  computed?: unknown;
}

/** What a supplement has set: field and format kind. */
export interface FormatErgaenzung {
  feld: string;
  format: string;
}

export interface FormateErgebnis<C> {
  spalten: C[];
  ergaenzt: FormatErgaenzung[];
  hinweise: FormatHinweis[];
}

export interface FormateOptionen {
  /**
   * Touch only these columns (by field name). `update_element` gives here the columns that the
   * call newly adds — an existing column never silently gets a format added afterward.
   */
  nur?: (feld: string) => boolean;
}

/**
 * Supplements every column **without** a format whose field is in the data model with the format of that field.
 *
 * Left untouched: a column with `formatter` (also `null` or an empty object — that is a statement),
 * a computed column (`computed`, its value is not the field's), a column whose field the
 * data model does not know (SQL alias, `record_key`, `<verweis>_label`), and every column that `nur`
 * excludes. A set alignment stays; if it is missing, that of the format is added.
 */
export function formateAusDatenmodell<C extends FormatSpalte>(
  spalten: readonly C[],
  felder: readonly FormatFeld[],
  opts: FormateOptionen = {}
): FormateErgebnis<C> {
  const nachName = new Map(felder.map((f) => [f.name, f]));
  const ergaenzt: FormatErgaenzung[] = [];
  const hinweise: FormatHinweis[] = [];
  const gemeldet = new Set<string>();
  const aus = spalten.map((spalte) => {
    const name = spalte.field;
    if (typeof name !== 'string' || name === '') return spalte;
    if (opts.nur && !opts.nur(name)) return spalte;
    // `null` is also a statement: "no format" (that is how `update_element` removes one, ADR 0404).
    if (spalte.formatter !== undefined) return spalte;
    if (spalte.computed !== undefined && spalte.computed !== null) return spalte;
    const feld = nachName.get(name);
    if (!feld) return spalte;
    const abgeleitet = formatAusFeld(feld);
    if (abgeleitet.hinweis && !gemeldet.has(name)) {
      gemeldet.add(name);
      hinweise.push(abgeleitet.hinweis);
    }
    if (!abgeleitet.formatter) return spalte;
    ergaenzt.push({ feld: name, format: abgeleitet.formatter.type });
    return {
      ...spalte,
      formatter: abgeleitet.formatter,
      ...(spalte.align === undefined && abgeleitet.align ? { align: abgeleitet.align } : {}),
    };
  });
  return { spalten: aus, ergaenzt, hinweise };
}

/**
 * The table of the data model whose fields the columns of a table show — only for a
 * `record` source. A SQL column does not know its field: `status` can come from the table of the source
 * or from a join; no guessing (ADR 0477).
 */
export function spaltenTabelle(dataSource: unknown): string | null {
  if (typeof dataSource !== 'object' || dataSource === null) return null;
  const ds = dataSource as { type?: unknown; collection?: unknown };
  if (ds.type !== 'record' || typeof ds.collection !== 'string') return null;
  const c = ds.collection.trim();
  return c === '' ? null : c;
}

/** The hint as a sentence for the assistant's tool result (English like all tool texts). */
export function formatHinweisText(h: FormatHinweis): string {
  if (h.art === 'auswahl_ohne_beschriftung') {
    return (
      `${h.feld}: select values look like codes (${(h.werte ?? []).join(', ')}) and the data model ` +
      'has no labels — form, filter and badge show them as stored. Existing data keeps its values: set ' +
      'formatter.params.labels { "<value>": "<readable text>" } on this column (value meanings in the ' +
      'data-model editor are maintained by a human). For a NEW field, define readable options instead ' +
      '("In Arbeit", not "in_arbeit") — design.feinschliff #1.'
    );
  }
  return (
    `${h.feld}: sounds like money, but neither the field's unit nor its label names a currency — ` +
    'formatted as a plain number. If it is money, set formatter { "type": "money" }, or give the ' +
    'field its unit via define_collection ({ "name": "einzelpreis", "type": "number", "unit": "€" }) ' +
    '— then every new table column and form derives the format from it (ADR 0496).'
  );
}
