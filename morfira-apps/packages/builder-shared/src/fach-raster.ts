/**
 * Width in the compartment (ADR 0370) — how much space a child gets in its tab, step, dialog or
 * container.
 *
 * Until then, tabs, assistant and dialog stacked their children firmly one below the other, each across
 * the full width. On the page “Bücher” (2026-11-01) nine fields and two buttons thus each stood across
 * 1,200 px — a year field as wide as the screen. The width lies on the **child**
 * (`config.slotSpan`, twelfths of the compartment width), not in the data model of the containers: an element has
 * exactly one parent, so exactly one compartment width. Pure, so that viewer, height estimate,
 * design linter and editor read the same calculation.
 */

/** A compartment is twelve columns wide — like the page grid by default. */
export const FACH_SPALTEN = 12;

/**
 * The width of a child in twelfths — or `null` if no (valid) one is set. `null`
 * means “full”, i.e. the behavior from before ADR 0370. Only whole numbers 1–12 count; anything else
 * (text, fraction, 0) is not a wish that one should guess at.
 */
export function slotSpanVon(config: unknown): number | null {
  if (!config || typeof config !== 'object') return null;
  const v = (config as Record<string, unknown>)['slotSpan'];
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= FACH_SPALTEN ? v : null;
}

/**
 * Whether a stacked compartment becomes a grid: only if at least one child is narrower than full.
 * That way every existing page stays as it was by construction — a grid of nothing but full
 * rows would not look exactly the same (a grid with a fixed height stretches its rows).
 */
export function fachHatRaster(spans: ReadonlyArray<number | null>): boolean {
  return spans.some((s) => s !== null && s < FACH_SPALTEN);
}

/**
 * How many columns a child occupies in a grid with `spalten` columns: the same **share** of the
 * width, rounded, at least one. “Half” stays half — also in a container with three
 * columns. Without a width: one column, as the container did so far.
 */
export function rasterSpalten(slotSpan: number | null, spalten: number): number {
  const n = Math.max(1, Math.floor(spalten));
  if (slotSpan === null) return 1;
  return Math.min(n, Math.max(1, Math.round((slotSpan * n) / FACH_SPALTEN)));
}

/**
 * The rows of a compartment: children (as positions) in reading order, a row fills until the
 * next child would exceed twelve columns — exactly as CSS Grid lays them out without `dense`.
 */
export function fachZeilen(spans: ReadonlyArray<number | null>): number[][] {
  const zeilen: number[][] = [];
  let belegt = FACH_SPALTEN;
  spans.forEach((s, i) => {
    const breite = s ?? FACH_SPALTEN;
    if (belegt + breite > FACH_SPALTEN) {
      zeilen.push([i]);
      belegt = breite;
    } else {
      zeilen[zeilen.length - 1]!.push(i);
      belegt += breite;
    }
  });
  return zeilen;
}

/**
 * Below 48 rem compartment width every narrower child becomes at least half width (wrap by
 * compartment width, ADR 0370) — the viewer sets that as `@lg:col-span-*`, here the same rule stands for
 * the calculations that need to know what then stands in a row.
 */
export function umbruchSpan(span: number | null): number | null {
  return span === null ? null : Math.max(span, FACH_SPALTEN / 2);
}

/** A child of a compartment, as far as the alignment needs it. */
export interface FachKind {
  type: string;
  config?: unknown;
}

/** Fields with a label above the input field — measured 24 px (`text-sm` + `gap-1`). */
const BESCHRIFTETE_FELDER = new Set([
  'input',
  'number-input',
  'dropdown',
  'datepicker',
  'multiselect',
  'date-range',
]);

/** Elements without a label above, which next to a field are to meet its input row. */
const OHNE_BESCHRIFTUNG = new Set(['button']);

function beschriftet(kind: FachKind | undefined): boolean {
  if (!kind || !BESCHRIFTETE_FELDER.has(kind.type)) return false;
  const label = (kind.config as Record<string, unknown> | undefined)?.['label'];
  return (
    (typeof label === 'string' && label.trim() !== '') || (!!label && typeof label === 'object')
  );
}

/**
 * Which children move down by the height of a label (ADR 0371): a button that stands in a
 * row with at least one labeled field. Without that, “Daten laden” (load data) on the page “Bücher” stood at the height of the
 * label “ISBN oder EAN scannen” (scan ISBN or EAN) instead of next to the input field.
 * Calculated per arrangement — whoever passes `spans` after the wrap gets the rows from there; a
 * button that slides into a row of its own does not move.
 */
export function beschriftungsVersatz(
  kinder: ReadonlyArray<FachKind | undefined>,
  spans: ReadonlyArray<number | null>
): boolean[] {
  const out = spans.map(() => false);
  for (const zeile of fachZeilen(spans)) {
    if (!zeile.some((i) => beschriftet(kinder[i]))) continue;
    for (const i of zeile) {
      const typ = kinder[i]?.type;
      if (typ && OHNE_BESCHRIFTUNG.has(typ)) out[i] = true;
    }
  }
  return out;
}
