import type { Ton } from '@morfira/builder-shared';
import { TriangleAlert, OctagonAlert, CircleCheck, Info, type LucideIcon } from 'lucide-react';

/**
 * The tones on the elements (ADR 0484) — **look generation 2 only**.
 *
 * Tile, key-figures group, badge, row format and tab counter get their tone classes from here.
 * The colors are tokens from `index.css` (`--ton-<ton>`, `--ton-<ton>-schrift`, light and dark); the
 * **surface** of a tone is mixed here — base color a few percent into the card surface
 * (`color-mix(in oklab, …)`), on the element itself, so that the neutral scale of the app and the
 * dark preview panel apply (the same lesson as ADR 0475/0479: a `var()` computes where it is
 * declared).
 *
 * **Style tokens with fallback "sachlich" (matter-of-fact) at the consumer** (AP 2.4 assigns them for "weich" (soft)):
 *
 * | Token | sachlich (fallback) | weich | Meaning |
 * |---|---|---|---|
 * | `--ton-toenung` | 7% | 10% | Share of the tone base color in the surface of the tile |
 * | `--ton-kante` | 3px | 0px | Width of the edge on the left of a critical/warning tile |
 * | `--plakette-rundung` | 4px | 999px | Rounding of badge and tab counter (from ADR 0483) |
 *
 * The classes are **written out** per tone — Tailwind only generates classes it finds in the
 * source; a composed class (`bg-[var(--ton-${ton})]`) would never appear.
 */

interface TonKlassen {
  /**
   * Tinted surface and border color of the tile — only critical and warning (good news does not
   * shout). For this the tile takes the surface of the card out (`kachelFlaeche`); the border
   * color is `!important` because the card sets the border as a shorthand (`--abschnitt-rahmen`),
   * whose color would otherwise win depending on the order in the stylesheet.
   */
  kachel: string;
  /** The edge on the left (absolutely positioned) — only critical and warning. */
  kante: string;
  /** The surface of the symbol (icon square) including text color. */
  zeichen: string;
  /** Text color of the tone — emphasized parts of the subline, symbols without a surface. */
  schrift: string;
  /** Badge and tab counter: tint 14 % including text color. */
  plakette: string;
  /** Row format (conditional formatting of the table): tint 8 % and text color. */
  zeile: string;
  /**
   * The base color as a surface — state dot, progress bar, dot in the timeline (ADR 0495).
   * `neutral` takes the quiet tone of the app's scale.
   */
  grund: string;
}

const KLASSEN: Record<Ton, TonKlassen> = {
  kritisch: {
    kachel:
      'bg-[color-mix(in_oklab,var(--ton-kritisch)_var(--ton-toenung,7%),var(--abschnitt-flaeche,var(--surface)))] [border-color:color-mix(in_oklab,var(--ton-kritisch)_30%,var(--edge))]!',
    kante: 'bg-[var(--ton-kritisch)]',
    zeichen:
      'bg-[color-mix(in_oklab,var(--ton-kritisch)_calc(var(--ton-toenung,7%)+8%),var(--abschnitt-flaeche,var(--surface)))] text-[color:var(--ton-kritisch-schrift)]',
    schrift: 'text-[color:var(--ton-kritisch-schrift)]',
    plakette:
      'bg-[color-mix(in_oklab,var(--ton-kritisch)_14%,var(--surface))] text-[color:var(--ton-kritisch-schrift)]',
    zeile:
      'bg-[color-mix(in_oklab,var(--ton-kritisch)_8%,var(--surface))] text-[color:var(--ton-kritisch-schrift)]',
    grund: 'bg-[var(--ton-kritisch)]',
  },
  warnung: {
    kachel:
      'bg-[color-mix(in_oklab,var(--ton-warnung)_var(--ton-toenung,7%),var(--abschnitt-flaeche,var(--surface)))] [border-color:color-mix(in_oklab,var(--ton-warnung)_30%,var(--edge))]!',
    kante: 'bg-[var(--ton-warnung)]',
    zeichen:
      'bg-[color-mix(in_oklab,var(--ton-warnung)_calc(var(--ton-toenung,7%)+8%),var(--abschnitt-flaeche,var(--surface)))] text-[color:var(--ton-warnung-schrift)]',
    schrift: 'text-[color:var(--ton-warnung-schrift)]',
    plakette:
      'bg-[color-mix(in_oklab,var(--ton-warnung)_14%,var(--surface))] text-[color:var(--ton-warnung-schrift)]',
    zeile:
      'bg-[color-mix(in_oklab,var(--ton-warnung)_8%,var(--surface))] text-[color:var(--ton-warnung-schrift)]',
    grund: 'bg-[var(--ton-warnung)]',
  },
  gut: {
    kachel: '',
    kante: '',
    zeichen:
      'bg-[color-mix(in_oklab,var(--ton-gut)_calc(var(--ton-toenung,7%)+8%),var(--abschnitt-flaeche,var(--surface)))] text-[color:var(--ton-gut-schrift)]',
    schrift: 'text-[color:var(--ton-gut-schrift)]',
    plakette:
      'bg-[color-mix(in_oklab,var(--ton-gut)_14%,var(--surface))] text-[color:var(--ton-gut-schrift)]',
    zeile:
      'bg-[color-mix(in_oklab,var(--ton-gut)_8%,var(--surface))] text-[color:var(--ton-gut-schrift)]',
    grund: 'bg-[var(--ton-gut)]',
  },
  info: {
    kachel: '',
    kante: '',
    zeichen:
      'bg-[color-mix(in_oklab,var(--ton-info)_calc(var(--ton-toenung,7%)+8%),var(--abschnitt-flaeche,var(--surface)))] text-[color:var(--ton-info-schrift)]',
    schrift: 'text-[color:var(--ton-info-schrift)]',
    plakette:
      'bg-[color-mix(in_oklab,var(--ton-info)_14%,var(--surface))] text-[color:var(--ton-info-schrift)]',
    zeile:
      'bg-[color-mix(in_oklab,var(--ton-info)_8%,var(--surface))] text-[color:var(--ton-info-schrift)]',
    grund: 'bg-[var(--ton-info)]',
  },
  neutral: {
    kachel: '',
    kante: '',
    zeichen: 'bg-surface-muted text-content-muted',
    schrift: 'text-content-strong',
    plakette: 'bg-surface-muted text-content-muted',
    zeile: 'bg-surface-muted text-content',
    grund: 'bg-[var(--content-faint)]',
  },
};

/** The classes of a tone. */
export function tonKlassen(ton: Ton): TonKlassen {
  return KLASSEN[ton];
}

/** The surface class of the section card (`ABSCHNITT_FLAECHE`), which a tinted tile replaces. */
const KARTEN_GRUND = 'bg-[var(--abschnitt-flaeche,var(--surface))]';

/**
 * The surface classes of a tile with a tone: the card's background out, the tint in. With two
 * `bg-…` on one element the order in the stylesheet decides, not the one in the attribute — the
 * tint stayed white that way (seen on the acceptance page, 2026-11-19).
 */
export function kachelFlaeche(kartenFlaeche: string, ton: Ton | null): string {
  if (!tonMitFlaeche(ton)) return kartenFlaeche;
  return `${kartenFlaeche
    .split(' ')
    .filter((k) => k !== KARTEN_GRUND)
    .join(' ')} ${KLASSEN[ton].kachel}`;
}

/** Does this tone carry surface and edge on the tile? */
export function tonMitFlaeche(ton: Ton | null): ton is 'kritisch' | 'warnung' {
  return ton === 'kritisch' || ton === 'warnung';
}

/**
 * The symbol of a tone — the meaning never hangs on color alone (WCAG 1.4.1; lesson from the
 * mockup, where "Warnung" (warning) in an amber app looked like "gewählt" (selected)). `neutral` has none.
 */
export const TON_ZEICHEN: Readonly<Record<Exclude<Ton, 'neutral'>, LucideIcon>> = {
  kritisch: OctagonAlert,
  warnung: TriangleAlert,
  gut: CircleCheck,
  info: Info,
};

/**
 * The preset names of conditional formatting and of the badge (`red`, `yellow`, …) as a tone — in
 * generation 2 they carry the tone tokens instead of fixed Tailwind steps. Other presets (`bold`,
 * `strike`, `muted`) are not tones and stay as they are.
 */
export const PRESET_TON: Readonly<Record<string, Ton>> = {
  red: 'kritisch',
  yellow: 'warnung',
  green: 'gut',
  blue: 'info',
  gray: 'neutral',
};
