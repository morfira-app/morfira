/**
 * The layout of a record form (ADR 0485) — pure, so the rule
 * can be tested without a browser. Here instead of in the frontend since ADR 0491: `layout_page` uses
 * the same rule to compute the height a form needs (`formularZeilenbedarfAuto`), otherwise it would
 * reserve the height of a single-column form for a two-column one.
 *
 * **Two columns by itself.** From look generation 2 on (or with `layout: 'auto'` in any), the form
 * places short fields side by side as soon as **its field area** is wide enough — measured on the
 * element through a container query, not on the window.
 *
 * **Long fields span the full width.** Textarea, JSON, multiselect, text with a large maximum length
 * or a name that sounds like running text (note, address …), a select with long values and every long
 * label take the whole row. `fields[].fullWidth` decides explicitly.
 *
 * **Reading order = keyboard order.** The grid flows row by row in field order, without `dense`: A
 * short field before a long one then stands alone in its row, but never jumps ahead.
 */

/** How the fields are placed: one column, by itself, or a fixed grid from `gridCols`. */
export type FormularArt = 'spalte' | 'auto' | 'raster';

/**
 * From this width of the field area (content, without padding) short fields stand in pairs — two
 * fields of a good 150 px. The mockup (`app-optik-mockup.html`, master data page) shows its 360 px wide
 * form card with 157 px wide fields in two columns. In code as the container query `@xs` (20rem).
 */
export const ZWEISPALTIG_AB_PX = 320;

/** From this many characters a label needs the full width (in half of it, it would wrap). */
export const LANGE_BESCHRIFTUNG = 28;
/** A text with a larger maximum length is running text. */
export const LANGER_TEXT = 80;
/** A select value of this length or more does not fit in half a field. */
export const LANGE_AUSWAHL = 24;

/** Names and labels that running text or an address stands behind. */
const KLINGT_LANG =
  /notiz|bemerkung|beschreibung|kommentar|hinweis|anmerkung|adresse|anschrift|stra(ss|ß)e|bezeichnung/i;

/** A field, as far as the layout reads it. */
export interface RasterFeld {
  name: string;
  type: string;
  label?: string | undefined;
  maxLength?: number | undefined;
  options?: readonly string[] | undefined;
  fullWidth?: boolean | undefined;
}

/** Subheading before a field (`config.groups`). */
export interface FormularGruppe {
  field: string;
  title: string;
}

export interface FormularAbschnitt<F> {
  /** The subheading — `null` for the fields before the first group. */
  titel: string | null;
  felder: F[];
}

/**
 * The kind of form. `grid` stays the fixed grid, `column` the explicit single column, `auto` applies
 * in every generation. **Without a value** the generation decides: from 2 on by itself, otherwise a
 * single column as before (E2: without a choice, not a pixel changes).
 */
export function formularArt(layout: unknown, generation: number): FormularArt {
  if (layout === 'grid') return 'raster';
  if (layout === 'auto') return 'auto';
  if (layout === 'column') return 'spalte';
  return generation >= 2 ? 'auto' : 'spalte';
}

/** Does the field need the full width? An explicit value wins. */
export function feldIstLang(f: RasterFeld): boolean {
  if (typeof f.fullWidth === 'boolean') return f.fullWidth;
  if (f.type === 'textarea' || f.type === 'json' || f.type === 'multiselect') return true;
  if ((f.label ?? '').trim().length > LANGE_BESCHRIFTUNG) return true;
  if (f.type === 'text') {
    if (typeof f.maxLength === 'number') return f.maxLength > LANGER_TEXT;
    return KLINGT_LANG.test(f.name) || KLINGT_LANG.test(f.label ?? '');
  }
  if (f.type === 'select') {
    return (f.options ?? []).some((o) => typeof o === 'string' && o.length >= LANGE_AUSWAHL);
  }
  return false;
}

/**
 * Does the field take the full row in this form? In a single column the question does not arise. The
 * **fixed grid** (`layout: 'grid'`) is an explicit choice and stays as it was built — only
 * `fields[].fullWidth` applies there, in every generation. Applying the rule to a fixed grid would
 * make it taller: in the dialog on `/dach/einsatzplanung` (2 columns, 8 fields) "Titel" and "Notiz"
 * would span the full width, "Kunde" and "Kolonne" would stand alone, and the form grew from 402 to
 * 554 px.
 */
export function feldBreiteVoll(f: RasterFeld, art: FormularArt): boolean {
  if (art === 'spalte') return false;
  if (art === 'auto') return feldIstLang(f);
  return f.fullWidth === true;
}

/**
 * The fields split into sections: each group begins before its field. A group whose field the form
 * does not show (deleted, auto field when creating, empty title) is dropped silently — the form shows
 * no heading without fields beneath it. Without groups: one section without a title.
 */
export function formularAbschnitte<F extends { name: string }>(
  felder: readonly F[],
  gruppen: unknown
): FormularAbschnitt<F>[] {
  const titelVor = new Map<string, string>();
  if (Array.isArray(gruppen)) {
    for (const g of gruppen) {
      if (typeof g !== 'object' || g === null) continue;
      const { field, title } = g as Partial<FormularGruppe>;
      if (typeof field !== 'string' || typeof title !== 'string' || title.trim() === '') continue;
      if (!titelVor.has(field)) titelVor.set(field, title.trim());
    }
  }
  const aus: FormularAbschnitt<F>[] = [];
  for (const f of felder) {
    const titel = titelVor.get(f.name);
    if (titel !== undefined || aus.length === 0) aus.push({ titel: titel ?? null, felder: [] });
    aus[aus.length - 1]!.felder.push(f);
  }
  return aus;
}
