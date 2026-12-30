import { useCallback } from 'react';
import { useOptikGeneration } from '../shell/optik-generation.js';

/**
 * The app's accent on the elements (ADR 0475).
 *
 * **One place for the accent classes of the page elements.** Until now every element carried its
 * own fixed blue (`bg-blue-600` on the form's save button, `text-blue-600` on the link,
 * `bg-blue-50` on the selected row …); only the button and the table actions read the
 * accent color. In an amber app, blue buttons thus stood next to amber ones.
 *
 * **Two versions per role:** Generation 1 is **literally** the class the element carried so far
 * — an app without a choice renders pixel-identical (E2, ADR 0474). Generation 2 reads the tokens of the
 * appearance: `--app-accent`/`--accent-contrast` for surfaces (like `button/ButtonElement.tsx`),
 * `--accent-text` for text (computed to 4.5:1, ADR 0475), tints via `color-mix` from the
 * accent. Without an appearance the fallback values apply — the previous blue.
 *
 * **Why classes via the context and not one token per generation:** A color token that switches on the
 * attribute `data-optik-generation` would have to know its generation 1 value light and dark.
 * The color scheme is a class (`.dark`) that can also sit **below** the attribute (the
 * dark panel of the appearance preview); a custom property that points via `var()` at
 * another value, however, is computed where it is declared — the dark panel would get
 * the light blue. The class, in contrast, decides on the element itself.
 *
 * This file is the **only** one under `features/elements/` that may newly carry a `blue-<step>`
 * (guard `akzent-ohne-blau.test.ts`): It holds the grandfathering of generation 1 in one place,
 * instead of distributing it across the elements. If generation 1 falls one day, this column falls.
 */

/** The primary surface of an element — classes like the `primary` variant of `ButtonElement`. */
export const PRIMAER_KNOPF =
  'bg-[var(--app-accent,#2563eb)] text-[var(--accent-contrast,#fff)] hover:opacity-90';

/**
 * The edge of an accent surface (ADR 0543): an **inner** border in the color
 * `--accent-kante`. If the surface itself holds 3:1 against the card, it is transparent — that applies to all
 * curated presets, their buttons stay pixel-identical. A light accent (amber) thereby gets the
 * darker border that sets it off against the card. `inset-ring` instead of `border`: not a pixel of layout, and
 * the focus ring (`ring-*`) stays untouched. Only from generation 2 (role `kante`).
 */
const KANTE = 'inset-ring inset-ring-[var(--accent-kante,transparent)]';

/**
 * Per role `[generation 1, generation 2]`. Generation 1 is exactly the previous class on the respective
 * element (location in the comment) — “improving” it would mean changing existing behavior without a choice.
 */
const ROLLEN = {
  /** Primary button — save in the form (`record-form`, `form`), dialog “Neue Zeile” (new row), link as a button. */
  knopf: ['bg-blue-600 text-white hover:bg-blue-700', `${PRIMAER_KNOPF} ${KANTE}`],
  /** Primary button that carried one step lighter blue — “Weiter” (`wizard`), save per property (`property-grid`). */
  knopfHell: ['bg-blue-500 text-white hover:bg-blue-600', `${PRIMAER_KNOPF} ${KANTE}`],
  /** Primary button with border — “Übernehmen” (apply) of the draft row in the table bar. */
  knopfMitRand: [
    'border-blue-600 bg-blue-600 text-white hover:bg-blue-700',
    'border-[var(--accent-linie,var(--app-accent,#2563eb))] bg-[var(--app-accent,#2563eb)] text-[var(--accent-contrast,#fff)] hover:opacity-90',
  ],
  /** Secondary button in the accent — “Neue Zeile” (new row) in the table bar. */
  zweitKnopf: [
    'text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 border-blue-200 dark:border-blue-900',
    'text-[var(--accent-text)] hover:opacity-80 border-[color-mix(in_oklab,var(--app-accent,#2563eb)_35%,transparent)]',
  ],
  /** Link as text — link element, link formatter, links in text and markdown. */
  verweis: [
    'text-blue-600 dark:text-blue-400',
    // Underline if the link color is too close to the body text (ADR 0544) — otherwise `none`.
    'text-[var(--accent-text)] [text-decoration-line:var(--verweis-unterstrich,none)]',
  ],
  /** Call to action in the empty state (`EmptyState`). */
  verweisKnopf: [
    'text-blue-600 hover:border-blue-400 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40',
    'text-[var(--accent-text)] hover:border-[var(--accent-linie,var(--app-accent,#2563eb))] hover:bg-[color-mix(in_oklab,var(--app-accent,#2563eb)_8%,transparent)]',
  ],
  /** Selected row of the table. */
  gewaehlteZeile: [
    'bg-blue-50 dark:bg-blue-950/40',
    'bg-[color-mix(in_oklab,var(--app-accent,#2563eb)_12%,transparent)]',
  ],
  /** Selected card of the card view. */
  gewaehlteKarte: [
    'border-blue-500 ring-2 ring-blue-500/40',
    'border-[var(--accent-linie,var(--app-accent,#2563eb))] ring-2 ring-[color-mix(in_oklab,var(--app-accent,#2563eb)_40%,transparent)]',
  ],
  /** Hover of a clickable card. */
  karteHover: [
    'hover:border-blue-300 dark:hover:border-blue-700',
    'hover:border-[color-mix(in_oklab,var(--app-accent,#2563eb)_50%,transparent)]',
  ],
  /** Selection checkmark (row selection, multi-filter, yes/no cell). */
  haken: ['accent-blue-600', 'accent-[var(--accent-linie,var(--app-accent,#2563eb))]'],
  /** Checkmark in the column menu of the table (previously set as text color). */
  hakenMenue: [
    'text-blue-600 dark:text-blue-400',
    'accent-[var(--accent-linie,var(--app-accent,#2563eb))]',
  ],
  /** Focus ring of the form fields and of the switch. */
  fokus: ['focus:ring-blue-500', 'focus:ring-[var(--accent-linie,var(--app-accent,#2563eb))]'],
  /** Focus ring of the filter fields (table header, card view, dialog “Neue Zeile”). */
  fokusFilter: [
    'focus:ring-blue-400',
    'focus:ring-[var(--accent-linie,var(--app-accent,#2563eb))]',
  ],
  /** Input field of the draft row. */
  entwurfFeld: [
    'border-blue-300 dark:border-blue-800 focus:ring-blue-400',
    'border-[color-mix(in_oklab,var(--app-accent,#2563eb)_45%,transparent)] focus:ring-[var(--accent-linie,var(--app-accent,#2563eb))]',
  ],
  /** The draft row of the table. */
  entwurfZeile: [
    'border-blue-200 dark:border-blue-900 bg-blue-50/60 dark:bg-blue-950/30',
    'border-[color-mix(in_oklab,var(--app-accent,#2563eb)_30%,transparent)] bg-[color-mix(in_oklab,var(--app-accent,#2563eb)_7%,transparent)]',
  ],
  /** Pinned cells of the draft row — opaque, otherwise the content would show through when scrolling sideways. */
  entwurfFest: [
    'bg-blue-50 dark:bg-blue-950',
    'bg-[color-mix(in_oklab,var(--app-accent,#2563eb)_10%,var(--surface))]',
  ],
  /** Handle for dragging the column width. */
  spaltenGriff: [
    'hover:bg-blue-400/60',
    'hover:bg-[color-mix(in_oklab,var(--app-accent,#2563eb)_60%,transparent)]',
  ],
  /** Eingeschalteter Schalter (`toggle`). */
  schalterAn: ['bg-blue-600', 'bg-[var(--accent-linie,var(--app-accent,#2563eb))]'],
  /** Aktiver Reiter (`tabs`). */
  reiterAktiv: [
    'border-blue-500 text-blue-600 dark:text-blue-400',
    'border-[var(--accent-linie,var(--app-accent,#2563eb))] text-[var(--accent-text)]',
  ],
  /**
   * Keyboard focus of a fully clickable building block — the tile with a click target (ADR 0484). Only on
   * focus via the keyboard, not after a mouse click.
   */
  fokusSichtbar: [
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-linie,var(--app-accent,#2563eb))]',
  ],
  /** Bar of the progress formatter (without its own color). */
  fortschritt: ['bg-blue-500', 'bg-[var(--accent-linie,var(--app-accent,#2563eb))]'],
} as const satisfies Record<string, readonly [string, string]>;

export type AkzentRolle = keyof typeof ROLLEN;

/**
 * Places that already carry the accent in generation 1 — unlike the roles above, whose
 * generation 1 is the fixed blue (ADR 0543). Generation 1 is here as well **literally** the existing state; from
 * generation 2 they read the line (`--accent-linie`, computed to 3:1) or get the edge.
 */
const STELLEN = {
  /** The edge alone — for surfaces that carry `PRIMAER_KNOPF` in every generation (`ButtonElement`, page header). */
  kante: ['', KANTE],
  /** Focus ring of the primary button (`ButtonElement`) — generation 1 the raw accent as before. */
  knopfFokus: [
    'focus:ring-[var(--app-accent,#2563eb)]',
    'focus:ring-[var(--accent-linie,var(--app-accent,#2563eb))]',
  ],
  /** Primary action in the table header — surface with its own border. */
  kopfAktion: [
    'bg-[var(--app-accent,#2563eb)] text-[var(--accent-contrast,#fff)] hover:opacity-90 border-[var(--app-accent,#2563eb)]',
    'bg-[var(--app-accent,#2563eb)] text-[var(--accent-contrast,#fff)] hover:opacity-90 border-[var(--accent-linie,var(--app-accent,#2563eb))]',
  ],
  /** Keyboard focus of a tab (`tabs`). */
  reiterFokus: [
    'focus-visible:outline-[var(--app-accent,#2563eb)]',
    'focus-visible:outline-[var(--accent-linie,var(--app-accent,#2563eb))]',
  ],
  /**
   * Active view in the calendar's view switcher (month / week / resources, finding BA12). Generation 1
   * keeps the dark gray it always had — it is no blue, hence a place and not a role; from generation 2
   * the accent surface with its edge, like the primary button.
   */
  ansichtAktiv: [
    'bg-gray-700 text-white dark:bg-gray-200 dark:text-gray-900',
    `bg-[var(--app-accent,#2563eb)] text-[var(--accent-contrast,#fff)] ${KANTE}`,
  ],
} as const satisfies Record<string, readonly [string, string]>;
export type AkzentStelle = keyof typeof STELLEN;
export const AKZENT_STELLEN = Object.keys(STELLEN) as AkzentStelle[];

/** The class of a place in a generation (pure). */
export function akzentStelle(stelle: AkzentStelle, generation: number): string {
  return STELLEN[stelle][generation >= 2 ? 1 : 0];
}

/** Like {@link useAkzent}, for the places. */
export function useAkzentStelle(): (stelle: AkzentStelle) => string {
  const generation = useOptikGeneration();
  return useCallback((stelle: AkzentStelle) => akzentStelle(stelle, generation), [generation]);
}

/** All roles — for tests and the measurement. */
export const AKZENT_ROLLEN = Object.keys(ROLLEN) as AkzentRolle[];

/** The class of a role in a generation (pure — from 2 the accent, otherwise the existing state). */
export function akzentKlasse(rolle: AkzentRolle, generation: number): string {
  return ROLLEN[rolle][generation >= 2 ? 1 : 0];
}

/**
 * The accent classes for the place where the element stands — reads the look generation from the
 * context (ADR 0474; without a provider 1, i.e. administration and tests on the old path). The function stays
 * stable as long as the generation stays the same — it may stand in dependency lists of `useMemo`.
 */
export function useAkzent(): (rolle: AkzentRolle) => string {
  const generation = useOptikGeneration();
  return useCallback((rolle: AkzentRolle) => akzentKlasse(rolle, generation), [generation]);
}
