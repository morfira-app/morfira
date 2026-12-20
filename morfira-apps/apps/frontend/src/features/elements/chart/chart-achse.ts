/**
 * Label of the chart axis (ADR 0457, P3).
 *
 * The `chart` element put the value of the label column raw on axis and tooltip — a time
 * series from the core stood there as `2026-11-13T20:00:00+00:00`. This calculation turns it into something
 * readable, **without** falsifying a category: `auto` formats only if **every** value is a
 * strict ISO 8601 point in time (or a pure date). “2024”, “Modell 1”, numbers and a
 * mixture stay as they are. Deliberately not via `parseCellDate`: It reads generously (also
 * `13.11.2026`), and an axis with categories must not accidentally become a time axis.
 *
 * Axis and tooltip use the same formatter — the element inserts the formatted text as the
 * label of each point.
 */

export type ChartLabelFormat = 'auto' | 'date' | 'datetime' | 'time' | 'none';

/** The granularity with which `auto` labels. */
export type Feinheit = 'date' | 'datetime' | 'time';

/** YYYY-MM-DD, optionally with time of day (`T` or space, RFC 3339) and offset. */
const ISO_RE =
  /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?:[T ]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.\d{1,9})?)?(Z|[+-](?:[01]\d|2[0-3])(?::?[0-5]\d)?)?)?$/;

interface IsoWert {
  /** Point in time in milliseconds (a pure date counts as midnight UTC). */
  ms: number;
  /** Pure date or a time of day that literally stands at midnight. */
  mitternacht: boolean;
  /** Only the date (without time of day) — is never shifted into a time zone. */
  nurDatum: boolean;
  /** Year, month, day as they stand in the text. */
  tag: { y: number; m: number; d: number };
}

/** Reads a strict ISO 8601 value — `null` for everything else. */
export function parseIso(value: unknown): IsoWert | null {
  if (typeof value !== 'string') return null;
  const m = ISO_RE.exec(value.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  // A 31 February fits the pattern, but is no day.
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null;
  const nurDatum = m[4] === undefined;
  let ms: number;
  if (nurDatum) ms = probe.getTime();
  else {
    // `Date` does not understand a space as separator everywhere, and `+0100` without a colon neither
    // — both are brought into the strict notation before reading.
    let text = value.trim().replace(' ', 'T');
    text = text.replace(/([+-]\d{2})(\d{2})$/, '$1:$2').replace(/([+-]\d{2})$/, '$1:00');
    ms = Date.parse(text);
    if (Number.isNaN(ms)) return null;
  }
  const mitternacht =
    nurDatum || (m[4] === '00' && m[5] === '00' && (m[6] === undefined || m[6] === '00'));
  return { ms, mitternacht, nurDatum, tag: { y, m: mo, d } };
}

const ZWEI_TAGE_MS = 2 * 24 * 60 * 60 * 1000;

/**
 * The granularity from the data: If every value stands at midnight (or is a pure date), it is
 * a series of days; if all lie within two days, only the time of day counts; otherwise date and
 * time of day. `null` if not **all** values are strict ISO 8601 — then the axis stays raw.
 */
export function feinheitAusDaten(values: readonly unknown[]): Feinheit | null {
  if (values.length === 0) return null;
  const gelesen: IsoWert[] = [];
  for (const v of values) {
    const w = parseIso(v);
    if (!w) return null;
    gelesen.push(w);
  }
  if (gelesen.every((w) => w.mitternacht)) return 'date';
  const zeiten = gelesen.map((w) => w.ms);
  const spanne = Math.max(...zeiten) - Math.min(...zeiten);
  return spanne < ZWEI_TAGE_MS ? 'time' : 'datetime';
}

/** A formatter per granularity and language. */
function formatierer(feinheit: Feinheit, locale: string): (w: IsoWert) => string {
  if (feinheit === 'date') {
    // The date stands in the text — it is never shifted into a time zone (otherwise
    // `2026-11-13T00:00:00+00:00` would become the 12th in New York).
    const f = new Intl.DateTimeFormat(locale, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      timeZone: 'UTC',
    });
    return (w) => f.format(new Date(Date.UTC(w.tag.y, w.tag.m - 1, w.tag.d)));
  }
  const f = new Intl.DateTimeFormat(
    locale,
    feinheit === 'time'
      ? { hour: '2-digit', minute: '2-digit' }
      : { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }
  );
  // A pure date has no time of day: In a time axis it shows its day.
  const tag = formatierer('date', locale);
  return (w) => (w.nurDatum ? tag(w) : f.format(new Date(w.ms)));
}

/** Axis and tooltip — separate, since the axis names the date at times of day only at the day change. */
export interface DiagrammBeschriftungen {
  /** Short, for the axis (and the legend of a pie chart). */
  achse: string[];
  /** Full, for the tooltip: for points in time always date and time of day. */
  tooltip: string[];
  /** The granularity with which it was labeled — `null` means raw. */
  feinheit: Feinheit | null;
  /**
   * For times of day: where a new day begins (without the first value) and which. The chart draws
   * a line with the date there — the axis thins out its labels if they do not all
   * fit, and a longer one (“15.11., 00:00”) would drop out first.
   */
  tageswechsel: { index: number; datum: string }[];
}

/** The calendar day of a point in time in the time zone in which `Intl` also shows it. */
function ortsTag(w: IsoWert): string {
  if (w.nurDatum) return `${w.tag.y}-${w.tag.m}-${w.tag.d}`;
  const d = new Date(w.ms);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/**
 * The labels of a chart — **one** formatter per granularity for axis and tooltip.
 *
 * `auto`: only if all values are strict ISO 8601, granularity from the data. `date`/`datetime`/
 * `time`: explicitly, for every ISO value; what is no ISO value stays raw. `none`: always raw.
 *
 * **Times of day and the day** (ADR 0459, addendum to ADR 0457): A series of times of day does not say
 * on which day it lies — and if it crosses midnight, one reads “23:00, 00:00, 01:00” without
 * a change. Therefore on the axis the **first** value and **every day change** carry date and time of day
 * (“14.11., 23:00”, then “15.11., 00:00”), the others only the time of day; the tooltip names both at every
 * point in time.
 */
export function diagrammBeschriftungen(
  values: readonly unknown[],
  format: ChartLabelFormat | undefined,
  locale: string
): DiagrammBeschriftungen {
  const roh = values.map((v) => (v === null || v === undefined ? '' : String(v)));
  const wahl = format ?? 'auto';
  const ohne = { achse: roh, tooltip: roh, feinheit: null, tageswechsel: [] };
  if (wahl === 'none') return ohne;
  const feinheit = wahl === 'auto' ? feinheitAusDaten(values) : wahl;
  if (!feinheit) return ohne;
  const gelesen = values.map(parseIso);
  if (feinheit !== 'time') {
    const f = formatierer(feinheit, locale);
    const texte = gelesen.map((w, i) => (w ? f(w) : (roh[i] ?? '')));
    return { achse: texte, tooltip: texte, feinheit, tageswechsel: [] };
  }
  const uhrzeit = formatierer('time', locale);
  const voll = formatierer('datetime', locale);
  const tagUndZeit = new Intl.DateTimeFormat(locale, {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  const nurTag = new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit' });
  const achse: string[] = [];
  const tageswechsel: { index: number; datum: string }[] = [];
  let vorigerTag: string | null = null;
  gelesen.forEach((w, i) => {
    if (!w) {
      achse.push(roh[i] ?? '');
      return;
    }
    const tag = ortsTag(w);
    const wechsel = tag !== vorigerTag;
    if (wechsel && vorigerTag !== null && !w.nurDatum) {
      tageswechsel.push({ index: i, datum: nurTag.format(new Date(w.ms)) });
    }
    vorigerTag = tag;
    // A pure date shows its day (as before); otherwise at the change day and time of day.
    achse.push(w.nurDatum ? uhrzeit(w) : wechsel ? tagUndZeit.format(new Date(w.ms)) : uhrzeit(w));
  });
  const tooltip = gelesen.map((w, i) => (w ? voll(w) : (roh[i] ?? '')));
  return { achse, tooltip, feinheit, tageswechsel };
}

/** Only the axis — see {@link diagrammBeschriftungen}. */
export function achsenBeschriftungen(
  values: readonly unknown[],
  format: ChartLabelFormat | undefined,
  locale: string
): string[] {
  return diagrammBeschriftungen(values, format, locale).achse;
}
