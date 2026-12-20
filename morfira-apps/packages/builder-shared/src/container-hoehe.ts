import { kindKennungen } from './container-kinder.js';
import { fachZeilen, slotSpanVon } from './fach-raster.js';
import { feldIstLang, formularAbschnitte, type RasterFeld } from './formular-aufbau.js';

/**
 * How many grid rows a tabs element needs so that its tallest tab is visible **without an inner
 * scroll edge** — estimated from the children.
 *
 * Occasion: on the page “Bücher” (books) (2026-10-30) the tabs block got the default height 6 (≈ 400 px).
 * The tab “Neues Buch” (new book) with nine fields needed a good 650 px; year, owner, location and
 * “Buch speichern” (save book) lay below an inner scroll edge. The assistant reported “all fields
 * fully visible” — it does not see heights, and no check told it.
 *
 * Only what has a fixed height is estimated (input fields, buttons, switches). A tab with a
 * table, a chart or the like adapts — it scrolls inside, as it should — and does not count.
 * The pixel values were measured in the browser (1280 px width); a help text can wrap longer in
 * narrow columns, so the estimate is a lower bound. Pure.
 */

/** Height of a field including its label (`label` 20 px + gap + input 38 px). */
const FELD_PX = 62;
/** Label including gap — if it is missing, the field is that much shorter. */
const BESCHRIFTUNG_PX = 24;
/** A help text under the field (two lines). */
const HILFE_PX = 36;

const FESTE_HOEHE: Readonly<Record<string, number>> = {
  input: FELD_PX,
  'number-input': FELD_PX,
  dropdown: FELD_PX,
  datepicker: FELD_PX,
  multiselect: FELD_PX,
  toggle: 40,
  button: 38,
  link: 24,
};

/**
 * Frame per container type: header + padding; the rows stack with an 8 px gap.
 * Only tabs — measured. The assistant (`wizard`) stacks the same way, its frame is not measured;
 * it will be added when someone misses it, instead of being guessed.
 */
const RAHMEN_PX: Readonly<Record<string, number>> = { tabs: 34 + 12 };
const KIND_ABSTAND_PX = 8;

export interface HoehenElement {
  id: number;
  type: string;
  config?: unknown;
}

function kindPx(el: HoehenElement): number | null {
  const basis = FESTE_HOEHE[el.type];
  if (basis === undefined) return null;
  if (basis !== FELD_PX) return basis;
  const c = (el.config ?? {}) as Record<string, unknown>;
  const text = (v: unknown) =>
    (typeof v === 'string' && v.trim() !== '') || (v !== null && typeof v === 'object');
  return basis - (text(c['label']) ? 0 : BESCHRIFTUNG_PX) + (text(c['helpText']) ? HILFE_PX : 0);
}

/**
 * Needed grid rows for `container` (type `tabs`) — or `null` when nothing fixed can be
 * estimated (other type, only tabs with adaptable content).
 */
export function containerZeilenbedarf(
  container: HoehenElement,
  elemente: ReadonlyMap<number, HoehenElement>,
  raster: { rowHeight: number; gap: number }
): number | null {
  const rahmen = RAHMEN_PX[container.type];
  if (rahmen === undefined) return null;
  const c = (container.config ?? {}) as Record<string, unknown>;
  const gruppen = Array.isArray(c['tabs'])
    ? (c['tabs'] as unknown[])
    : Array.isArray(c['steps'])
      ? (c['steps'] as unknown[])
      : [];
  let hoechste: number | null = null;
  for (const gruppe of gruppen) {
    const kinder = kindKennungen({ children: (gruppe as { children?: unknown })?.children });
    if (kinder.length === 0) continue;
    const hoehen: number[] = [];
    for (const id of kinder) {
      const kind = elemente.get(id);
      const px = kind ? kindPx(kind) : null;
      if (px === null) break;
      hoehen.push(px);
    }
    if (hoehen.length < kinder.length) continue;
    // Children standing side by side (ADR 0370) share a row — it counts as tall as its
    // tallest. Without `slotSpan` every row is one child, so the sum is that of before.
    const zeilen = fachZeilen(kinder.map((id) => slotSpanVon(elemente.get(id)?.config)));
    const summe = zeilen.reduce((s, zeile) => s + Math.max(...zeile.map((i) => hoehen[i]!)), 0);
    const px = rahmen + summe + KIND_ABSTAND_PX * (zeilen.length - 1);
    hoechste = Math.max(hoechste ?? 0, px);
  }
  if (hoechste === null) return null;
  // h rows are h·rowHeight + (h−1)·gap tall.
  return Math.ceil((hoechste + raster.gap) / (raster.rowHeight + raster.gap));
}

/** A field as `record-form` shows it — the type suffices for the height. */
export interface FormularFeld {
  type?: string;
  /** Sits small under the field (`text-xs`) and wraps several times in narrow grid columns. */
  helpText?: string;
}

/** Mehrzeilige Felder: Beschriftung + Abstand + drei Zeilen Text (`rows={3}`, 78 px). */
const MEHRZEILIG_PX = 102;
/** A checkbox sits with its label in one row. */
const HAEKCHEN_PX = 24;
/** Padding + border (2 × 16 + 2), gap before the buttons (12), button row (44 + 4). */
const FORMULAR_RAHMEN_PX = 34 + 12 + 48;
const FORMULAR_TITEL_PX = 20 + 12;
const FORMULAR_ABSTAND_PX = 12;

/** Hilfetext: Abstand (`gap-1`) + 16 px je Zeile. */
const HILFE_ABSTAND_PX = 4;
const HILFE_ZEILE_PX = 16;
/**
 * Characters per help-text line across the full form width. The actual width is only known after
 * layout; so the estimate is rather tight (a form over ⅔ of the page on a tablet), because too
 * tight means an inner scroll edge, too generous only a few pixels of air.
 */
const HILFE_ZEICHEN_JE_ZEILE = 90;

function formularFeldPx(f: FormularFeld, spalten: number): number {
  const basis =
    f.type === 'textarea' || f.type === 'json'
      ? MEHRZEILIG_PX
      : f.type === 'boolean'
        ? HAEKCHEN_PX
        : FELD_PX;
  const hilfe = typeof f.helpText === 'string' ? f.helpText.trim().length : 0;
  if (hilfe === 0) return basis;
  const zeilen = Math.ceil(hilfe / Math.max(10, Math.floor(HILFE_ZEICHEN_JE_ZEILE / spalten)));
  return basis + HILFE_ABSTAND_PX + zeilen * HILFE_ZEILE_PX;
}

/**
 * Needed grid rows for a `record-form` with these fields (demo finding EL7).
 *
 * Until now every form got the default of 7 rows (≈ 470 px), and `layout_page` could only enlarge
 * it: a cooling log with three fields side by side left a blank area below, which the element view
 * reported on four pages of the Dorfladen — and which the assistant considered unfixable. `spalten`
 * (columns) > 1 means grid (`layout: grid`, `gridCols`); a row is as tall as its tallest field. Pure;
 * the pixel values are those from above, the button row has finger size. Help texts count too
 * (maintenance run 925): without them the cooling log with a 113-character hint sat in a third
 * column behind an inner scroll edge.
 */
export function formularZeilenbedarf(
  felder: readonly FormularFeld[],
  spalten: number,
  raster: { rowHeight: number; gap: number },
  mitTitel = false
): number {
  const breite = Math.max(1, Math.floor(spalten));
  const zeilen: number[] = [];
  for (let i = 0; i < felder.length; i += breite) {
    zeilen.push(Math.max(...felder.slice(i, i + breite).map((f) => formularFeldPx(f, breite))));
  }
  const inhalt =
    zeilen.reduce((s, z) => s + z, 0) + FORMULAR_ABSTAND_PX * Math.max(0, zeilen.length - 1);
  const px = FORMULAR_RAHMEN_PX + (mitTitel ? FORMULAR_TITEL_PX : 0) + inhalt;
  return Math.ceil((px + raster.gap) / (raster.rowHeight + raster.gap));
}

/**
 * Subheading of a group in generation 2 (`GRUPPE_TITEL_G2`: `pt-4` + `leading-4` + `pb-2`).
 */
const FORMULAR_GRUPPE_PX = 16 + 16 + 8;

/**
 * Needed grid rows for a `record-form` that is **by itself** two-column (`layout` is missing from
 * appearance generation 2, or `layout: "auto"`; ADR 0485/0491). The same rule as the form
 * ({@link feldIstLang}, {@link formularAbschnitte}): short fields in pairs, long ones alone, a short
 * field before a long one alone, a subheading per group. The wide case is assumed (field area
 * from 320 px — on desktop also in the detail column); if the form is narrower, it stands in one column and
 * from generation 2 grows with its content on the scrolling page (`NACH_INHALT_ELEMENT_TYPES`).
 *
 * Until ADR 0491, `layout_page` calculated every form without `grid` as one column — a form with
 * eight short fields got the height of eight rows and carried a blank area of four below it.
 */
export function formularZeilenbedarfAuto(
  felder: readonly (FormularFeld & RasterFeld)[],
  gruppen: unknown,
  raster: { rowHeight: number; gap: number },
  mitTitel = false
): number {
  const zeilen: number[] = [];
  let ueberschriften = 0;
  for (const abschnitt of formularAbschnitte(felder, gruppen)) {
    if (abschnitt.titel !== null) ueberschriften += 1;
    let offen: (FormularFeld & RasterFeld) | null = null;
    for (const f of abschnitt.felder) {
      if (feldIstLang(f)) {
        if (offen) zeilen.push(formularFeldPx(offen, 2));
        offen = null;
        zeilen.push(formularFeldPx(f, 1));
      } else if (offen) {
        zeilen.push(Math.max(formularFeldPx(offen, 2), formularFeldPx(f, 2)));
        offen = null;
      } else {
        offen = f;
      }
    }
    if (offen) zeilen.push(formularFeldPx(offen, 2));
  }
  const inhalt =
    zeilen.reduce((s, z) => s + z, 0) +
    FORMULAR_ABSTAND_PX * Math.max(0, zeilen.length - 1) +
    FORMULAR_GRUPPE_PX * ueberschriften;
  const px = FORMULAR_RAHMEN_PX + (mitTitel ? FORMULAR_TITEL_PX : 0) + inhalt;
  return Math.ceil((px + raster.gap) / (raster.rowHeight + raster.gap));
}

/** A field of the task contract (ADR 0415) — the type suffices for the height. */
export interface AufgabeFeld {
  type?: string;
}

/**
 * What a task always shows, measured in the browser (walkthrough offer approval, 1400 px): frame and
 * padding, header row with “Aktualisieren” (refresh), message, deadline, “Übernehmen” (accept), reason
 * field and the button row with divider — a good 240 px.
 */
const AUFGABE_RAHMEN_PX = 240;
/** Label + input or value + gap; a file row is equally tall. */
const AUFGABE_FELD_PX = 54;
const AUFGABE_MEHRZEILIG_PX = 84;
const AUFGABE_HAEKCHEN_PX = 30;
/** A grid shows a few rows and then scrolls inside. */
const AUFGABE_RASTER_PX = 220;

function aufgabeFeldPx(f: AufgabeFeld): number {
  if (f.type === 'textarea') return AUFGABE_MEHRZEILIG_PX;
  if (f.type === 'checkbox') return AUFGABE_HAEKCHEN_PX;
  if (f.type === 'rows') return AUFGABE_RASTER_PX;
  return AUFGABE_FELD_PX;
}

/**
 * Needed grid rows for a `workflow-interaction` with these contract fields (demo finding EA2).
 *
 * The type's default is five rows (332 px). The task “Angebot prüfen” (check offer) in the Elektro app with
 * five fields needed a good 500 px: the fields ran out of the card, the reason and the buttons
 * “Freigeben” (approve)/“Zurückgeben” (return) could not be reached. Same build form as `formularZeilenbedarf`. Pure.
 */
export function aufgabeZeilenbedarf(
  felder: readonly AufgabeFeld[],
  raster: { rowHeight: number; gap: number }
): number {
  const px = AUFGABE_RAHMEN_PX + felder.reduce((s, f) => s + aufgabeFeldPx(f), 0);
  return Math.ceil((px + raster.gap) / (raster.rowHeight + raster.gap));
}
