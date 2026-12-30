/**
 * The look of the record form from appearance generation 2 on (ADR 0485) —
 * classes and tokens in one place. Generation 1 carries its classes literally in `RecordFormElement.tsx`.
 */

import { BEDIENELEMENT_RAND } from '../bedienelement.js';

/** Two columns as soon as the field area is 20rem wide ({@link ZWEISPALTIG_AB_PX}). */
export const ZWEI_SPALTEN = '@xs/formular:grid-cols-2';

/**
 * The save bar (generation 2): at the bottom of the form, with a divider and the surface of the card.
 * `sticky bottom-0` makes it stick to the bottom edge of the nearest scroller: on a scrolling page at
 * the screen edge (the grid cell of the form forms no scroll edge for this, `OHNE_SCROLLKANTE_ELEMENT_TYPES`),
 * in the dialog at its bottom edge. In a fixed cell (filling, work surface) only the field area scrolls,
 * the bar sits at the bottom anyway. The corners follow the card, otherwise the surface would cover its
 * rounding by one pixel.
 *
 * A scroller keeps its own padding free below whatever sticks to it — 16 px in the dialog, 24 px on the
 * page — and the fields ran on visibly in that strip. The bar therefore extends its surface downwards
 * (`after:`, as high as the largest of these paddings), and {@link FORM_CLIP} cuts the extension off
 * where the form ends (ADR 0639).
 */
export const FORMULAR_LEISTE =
  'sticky bottom-0 z-[1] flex shrink-0 flex-wrap items-center gap-2 border-t border-edge ' +
  "after:absolute after:inset-x-0 after:top-full after:h-6 after:bg-inherit after:content-[''] " +
  // On a tablet a shadow lifts the bar when it sticks over the fields (mockup).
  'max-lg:shadow-[0_-6px_16px_-6px_rgb(0_0_0/0.12)] ' +
  'bg-[var(--abschnitt-flaeche,var(--surface))] rounded-b-[calc(var(--abschnitt-rundung,6px)-1px)]';

/**
 * Root of the form: cuts vertically at its edge. `clip`, not `hidden` — `hidden` would make the form a
 * scroller of its own, and the bar would no longer stick to the page. Focus rings (4 px) need that much
 * space inside the edge, hence the bottom padding of the bar.
 */
export const FORM_CLIP = 'overflow-y-clip';

/** Button of the bar — 36 px as in the mockup, 44 px on a tablet (same rule as the page header). */
export const KNOPF_G2 =
  'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-[var(--bedienelement-rundung,4px)] ' +
  'border border-transparent text-sm font-medium transition-colors ' +
  'max-lg:min-h-11 pointer-coarse:min-h-11 ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 ' +
  'focus-visible:outline-[var(--accent-linie,var(--app-accent,#2563eb))] disabled:cursor-not-allowed disabled:opacity-50';

/**
 * Message in the bar and “Löschen” (delete) — colors from the tone tokens (ADR 0484), matched for light and dark,
 * instead of fixed red/green classes.
 */
export const MELDUNG_FEHLER_G2 = 'text-[color:var(--ton-kritisch-schrift)]';
export const MELDUNG_ERFOLG_G2 = 'text-[color:var(--ton-gut-schrift)]';
export const LOESCHEN_G2 =
  'text-[color:var(--ton-kritisch-schrift)] hover:bg-[color-mix(in_oklab,var(--ton-kritisch)_8%,transparent)]';

/**
 * Tokens of the form (ADR 0485) — **read only**, fallback = the “sachlich” (plain) style from the mockup
 * (`.fg-t`). The style control (AP 2.4) swaps only values for “weich” (soft): 13.5 px, no capitals, no
 * letter spacing, color `--content-strong`. The guard checks that every token is read with exactly this
 * fallback.
 */
export const FORMULAR_TOKENS = [
  { name: '--formular-gruppe-groesse', rueckfall: '12px', bedeutung: 'Zwischenüberschrift: Größe' },
  {
    name: '--formular-gruppe-gewicht',
    rueckfall: '600',
    bedeutung: 'Zwischenüberschrift: Gewicht',
  },
  {
    name: '--formular-gruppe-versalien',
    rueckfall: 'uppercase',
    bedeutung: 'Zwischenüberschrift: `text-transform` („weich“: `none`)',
  },
  {
    name: '--formular-gruppe-sperrung',
    rueckfall: '0.06em',
    bedeutung: 'Zwischenüberschrift: Sperrsatz („weich“: `0`)',
  },
  {
    name: '--formular-gruppe-farbe',
    rueckfall: 'var(--content-subtle)',
    bedeutung: 'Zwischenüberschrift: Farbe („weich“: `var(--content-strong)`)',
  },
] as const;

/** The subheading of a group (generation 2) — values from the tokens above. */
export const GRUPPE_TITEL_G2 =
  'm-0 pb-2 pt-4 text-[length:var(--formular-gruppe-groesse,12px)] leading-4 ' +
  '[font-weight:var(--formular-gruppe-gewicht,600)] [text-transform:var(--formular-gruppe-versalien,uppercase)] ' +
  'tracking-[var(--formular-gruppe-sperrung,0.06em)] text-[color:var(--formular-gruppe-farbe,var(--content-subtle))]';

/**
 * The input field from generation 2 on (ADR 0485) — input, choice and date of equal height and equally
 * framed: 36 px (44 px on a tablet like every hit area), rounding of the controls, card surface
 * (mockup `.inp`). The border is that of a control (`BEDIENELEMENT_RAND`, step 500, 3:1 per
 * WCAG 1.4.11 — ADR 0495; before that `--edge-strong`, light 1.47:1). Border and ring of the focus in the accent
 * (`akzent('fokus')`), a missing mandatory field framed in red (`aria-invalid`).
 */
export const EINGABE_G2 =
  `w-full rounded-[var(--bedienelement-rundung,4px)] border ${BEDIENELEMENT_RAND} bg-surface px-2.5 ` +
  'text-sm text-content placeholder:text-content-faint focus:outline-none focus:ring-2 ' +
  'focus:border-[var(--accent-linie,var(--app-accent,#2563eb))] disabled:opacity-50 ' +
  'aria-[invalid=true]:border-[color:var(--ton-kritisch)] ' +
  // On focus via Tab the page scrolls the field above the sticky save bar, not below it.
  'scroll-mb-20';
/** Fixed height for single-line fields (input, choice, date, number). */
export const EINZEILIG_G2 = 'h-9 max-lg:h-11 pointer-coarse:h-11';

/** Mandatory asterisk from generation 2 on. */
export const PFLICHT_G2 = 'text-[color:var(--ton-kritisch-schrift)]';

/** Room for the arrow and no system arrow (generation 2). */
export const AUSWAHL_G2 = 'appearance-none pr-8';
