/**
 * The ten looks of the table (ADR 0202) — each one an assignment of the table token set.
 *
 * **A look is not a stylesheet but tokens.** It sets, on the table's wrapper, the same variables
 * that `DataTable` already reads (ADR 0092), and nothing else. Therefore:
 *
 * - It follows **light and dark** and the **appearance of the app** by itself: the values are
 *   semantic tokens (`--surface-*`, `--edge`, `--content-*`, `--app-accent`) that are resolved at
 *   the wrapper — that is, inside the app shell. A look with fixed grays would look wrong in an
 *   app with "Schiefer" (slate) as its neutral scale.
 * - "Striped" and "compact" on the element still apply and **win**: they sit as an inline style
 *   on the same wrapper, and that beats a class.
 * - Without a look ("standard") the table sets no class; `DataTable` reads every new token with
 *   the previous default as its fallback value — without a choice, not a pixel changes.
 *
 * The classes are arbitrary properties (`[--table-…:…]`) and appear **verbatim** in this file so
 * that Tailwind finds them at build time; underscores there are spaces.
 */

export const TABLE_LOOKS = [
  'standard',
  'minimal',
  'zebra',
  'grid',
  'dense',
  'airy',
  'contrast',
  'accent',
  'card',
  'ledger',
] as const;
export type TableLook = (typeof TABLE_LOOKS)[number];

/**
 * The assignment per look. Each line sets exactly one token — that keeps visible what makes a look
 * what it is, and the guard can check that every token that is set is read by `DataTable`.
 */
export const TABLE_LOOK_CLASSES: Readonly<Record<TableLook, readonly string[]>> = {
  standard: [],
  // Schlicht (plain): no header background, quiet capitals, no row lines — the data carries the order.
  minimal: [
    '[--table-header-bg:var(--surface)]',
    '[--table-header-fg:var(--content-faint)]',
    '[--table-header-case:uppercase]',
    '[--table-header-tracking:0.05em]',
    '[--table-header-size:0.6875rem]',
    '[--table-header-line:var(--edge)]',
    '[--table-row-line:transparent]',
    '[--table-hover:var(--surface-sunken)]',
  ],
  // Gestreift (striped): distinct rows instead of lines, strong header.
  zebra: [
    // Own background: on the sunken page background the stripes would otherwise be invisible.
    '[--table-bg:var(--surface)]',
    '[--table-zebra-on:var(--surface-sunken)]',
    '[--table-zebra:var(--table-zebra-on)]',
    '[--table-row-line:transparent]',
    '[--table-header-bg:var(--surface-muted)]',
    '[--table-header-fg:var(--content-strong)]',
    '[--table-hover:var(--surface-muted)]',
  ],
  // Raster (grid): every cell outlined, with a border — like a spreadsheet.
  grid: [
    '[--table-bg:var(--surface)]',
    '[--table-row-line:var(--edge)]',
    '[--table-col-shadow:inset_-1px_0_0_var(--edge)]',
    '[--table-frame:1px_solid_var(--edge)]',
    '[--table-header-bg:var(--surface-muted)]',
    '[--table-header-fg:var(--content-strong)]',
    '[--table-header-line:var(--edge-strong)]',
  ],
  // Kompakt (compact): a lot in little space, digits in columns.
  dense: [
    '[--table-row-py:0.125rem]',
    '[--table-header-py:0.25rem]',
    '[--table-cell-px:0.5rem]',
    '[--table-font-size:0.8125rem]',
    '[--table-line-height:1.125rem]',
    '[--table-header-size:0.75rem]',
    '[--table-num-font:tabular-nums]',
  ],
  // Luftig (airy): generous rows, calm header without a fill.
  airy: [
    '[--table-row-py:0.875rem]',
    '[--table-header-py:0.75rem]',
    '[--table-cell-px:1rem]',
    '[--table-row-line:var(--surface-muted)]',
    '[--table-header-bg:var(--surface)]',
    '[--table-header-fg:var(--content-subtle)]',
  ],
  // Kontrast (contrast): inverted header — dark in the light scheme, light in the dark one.
  contrast: [
    '[--table-header-bg:var(--content)]',
    '[--table-header-fg:var(--surface)]',
    '[--table-header-line:var(--content)]',
    '[--table-header-weight:600]',
    '[--table-group-bg:var(--surface-muted)]',
    '[--table-row-line:var(--edge)]',
    '[--table-hover:var(--surface-muted)]',
  ],
  // Akzent (accent): header in the app's accent color, rows lightly tinted.
  accent: [
    '[--table-header-bg:var(--app-accent,#2563eb)]',
    '[--table-header-fg:var(--accent-contrast,#fff)]',
    '[--table-header-line:var(--app-accent,#2563eb)]',
    '[--table-header-weight:600]',
    '[--table-group-bg:color-mix(in_oklab,var(--app-accent,#2563eb)_12%,transparent)]',
    '[--table-hover:color-mix(in_oklab,var(--app-accent,#2563eb)_8%,transparent)]',
    '[--table-zebra-on:color-mix(in_oklab,var(--app-accent,#2563eb)_5%,transparent)]',
  ],
  // Karte (card): a raised surface with border, rounding and shadow.
  card: [
    '[--table-frame:1px_solid_var(--edge)]',
    '[--table-radius:0.75rem]',
    '[--table-shadow:0_1px_3px_0_rgb(0_0_0/0.08),0_1px_2px_-1px_rgb(0_0_0/0.06)]',
    '[--table-bg:var(--surface)]',
    '[--table-header-bg:var(--surface)]',
    '[--table-header-fg:var(--content-subtle)]',
    '[--table-row-line:var(--surface-muted)]',
  ],
  // Hauptbuch (ledger): digits in columns, column lines, capitals header, tinted rows.
  ledger: [
    '[--table-bg:var(--surface)]',
    '[--table-num-font:tabular-nums]',
    '[--table-col-shadow:inset_-1px_0_0_var(--surface-muted)]',
    '[--table-header-case:uppercase]',
    '[--table-header-tracking:0.06em]',
    '[--table-header-size:0.6875rem]',
    '[--table-header-bg:var(--surface-sunken)]',
    '[--table-header-line:var(--content-faint)]',
    '[--table-zebra-on:var(--surface-sunken)]',
    '[--table-zebra:var(--table-zebra-on)]',
  ],
};

/** Is this one of the ten looks? Unknown values from old or foreign configurations are not. */
export function isTableLook(value: unknown): value is TableLook {
  return typeof value === 'string' && (TABLE_LOOKS as readonly string[]).includes(value);
}

/** The classes of a look for the wrapper; unknown values and "standard" yield none. */
export function tableLookClass(look: unknown): string {
  return isTableLook(look) ? TABLE_LOOK_CLASSES[look].join(' ') : '';
}
