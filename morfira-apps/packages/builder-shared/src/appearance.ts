/**
 * Appearance as a token layer (ADR 0091 — extension of ADR 0007).
 *
 * **The core idea:** the theme builds no second variable system next to `index.css`, it
 * overrides the **same** semantic tokens (`--surface`, `--content`, `--edge` …). Every
 * component that already uses `bg-surface`/`text-content`/`border-edge` becomes themable without a
 * single change — and every component that is still migrated in the course of rule 19b
 * comes along for free.
 *
 * **Why the color values live here as data** and not as `var(--color-slate-50)`: Tailwind v4
 * generates only the theme variables of the palettes that the source actually uses. In the
 * shipped stylesheet `--color-gray-*` exist, but neither `slate`, `zinc`, `stone` nor
 * `neutral` (measured afterwards, spike V2/phase 0). A reference to them would be exactly the silent dummy
 * that `rowFormat[].className` once was: the setting would arrive but have no value. The
 * values come verbatim from `tailwindcss/theme.css` (4.3.0) — the `gray` series is therefore
 * pixel-identical to what `index.css` produces today.
 *
 * **Security boundary (unchanged from ADR 0007):** only values travel into the style that
 * this resolver has formed **itself** — from enumerations, from the hex-checked accent color and
 * from the character-by-character checked font specification. Never free CSS from data.
 */

import { unterscheidbar } from './farbsehen.js';
import { TON_STIL } from './ton.js';
import type { ShellEinstellung } from './shell.js';

export type NeutralRamp = 'slate' | 'gray' | 'zinc' | 'stone';
export type ColorSchemeChoice = 'light' | 'dark' | 'system';

/** The four neutral series, verbatim from `tailwindcss/theme.css` (4.3.0). */
export const NEUTRAL_RAMPS: Record<NeutralRamp, Record<number, string>> = {
  slate: {
    50: 'oklch(98.4% 0.003 247.858)',
    100: 'oklch(96.8% 0.007 247.896)',
    200: 'oklch(92.9% 0.013 255.508)',
    300: 'oklch(86.9% 0.022 252.894)',
    400: 'oklch(70.4% 0.04 256.788)',
    500: 'oklch(55.4% 0.046 257.417)',
    600: 'oklch(44.6% 0.043 257.281)',
    700: 'oklch(37.2% 0.044 257.287)',
    800: 'oklch(27.9% 0.041 260.031)',
    900: 'oklch(20.8% 0.042 265.755)',
    950: 'oklch(12.9% 0.042 264.695)',
  },
  gray: {
    50: 'oklch(98.5% 0.002 247.839)',
    100: 'oklch(96.7% 0.003 264.542)',
    200: 'oklch(92.8% 0.006 264.531)',
    300: 'oklch(87.2% 0.01 258.338)',
    400: 'oklch(70.7% 0.022 261.325)',
    500: 'oklch(55.1% 0.027 264.364)',
    600: 'oklch(44.6% 0.03 256.802)',
    700: 'oklch(37.3% 0.034 259.733)',
    800: 'oklch(27.8% 0.033 256.848)',
    900: 'oklch(21% 0.034 264.665)',
    950: 'oklch(13% 0.028 261.692)',
  },
  zinc: {
    50: 'oklch(98.5% 0 0)',
    100: 'oklch(96.7% 0.001 286.375)',
    200: 'oklch(92% 0.004 286.32)',
    300: 'oklch(87.1% 0.006 286.286)',
    400: 'oklch(70.5% 0.015 286.067)',
    500: 'oklch(55.2% 0.016 285.938)',
    600: 'oklch(44.2% 0.017 285.786)',
    700: 'oklch(37% 0.013 285.805)',
    800: 'oklch(27.4% 0.006 286.033)',
    900: 'oklch(21% 0.006 285.885)',
    950: 'oklch(14.1% 0.005 285.823)',
  },
  stone: {
    50: 'oklch(98.5% 0.001 106.423)',
    100: 'oklch(97% 0.001 106.424)',
    200: 'oklch(92.3% 0.003 48.717)',
    300: 'oklch(86.9% 0.005 56.366)',
    400: 'oklch(70.9% 0.01 56.259)',
    500: 'oklch(55.3% 0.013 58.071)',
    600: 'oklch(44.4% 0.011 73.639)',
    700: 'oklch(37.4% 0.01 67.558)',
    800: 'oklch(26.8% 0.007 34.298)',
    900: 'oklch(21.6% 0.006 56.043)',
    950: 'oklch(14.7% 0.004 49.25)',
  },
};

/**
 * What an operator sets. The fields `logoUrl`/`headerImageUrl` come from ADR 0007 and
 * travel on unchanged — they are images, not tokens, and are not resolved here.
 *
 * **Deliberately not included:** `fontScale` and `radius`. For `radius` there is in this cut
 * no honest consumer — the page elements today carry no common card frame,
 * and two rounded paging buttons are not a setting. `fontScale` fails on something
 * else: Tailwind sizes its fonts in `rem`, i.e. at the
 * root element — a value on the app wrapper does not reach them, and one on the root element would be
 * no longer an app setting but one for the whole instance including administration. That is a
 * decision of its own and not a side effect of this resolver (ADR 0092).
 */
export type Density = 'compact' | 'normal' | 'comfortable';
/**
 * The table style (ADR 0092, building block 3). A **separate** set, because row line, zebra and
 * hover cannot be mapped onto the canonical token set: the divider is lighter than
 * `--edge`, the zebra is semi-transparent and of different strength per scheme, and the hover pairs
 * light “sunken” with dark “muted”. Measured afterwards in spike V5 — 14 of 67 class pairs of the
 * `DataTable` had no place in the canon, and it was exactly these three.
 */
export interface TableAppearance {
  density?: Density;
  zebra?: 'off' | 'rows';
  grid?: 'none' | 'horizontal' | 'both';
  header?: 'plain' | 'filled' | 'strong';
  rowHover?: 'off' | 'subtle' | 'clear';
  numberFont?: 'proportional' | 'tabular';
}

export interface Appearance {
  preset?: string;
  /** Accent color as a hex value — the check lies in the Zod schema, not here. */
  accent?: string;
  /**
   * Accent color in dark mode (ADR 0093). Not a ninth control, but the **answer to a
   * finding**: the contrast checker showed that a color that holds on white can fail on the dark
   * surface — `#2563eb` reaches only 2.8:1 there. The curated presets bring
   * the value along; in the editor the field only appears when the check demands it.
   */
  accentDark?: string;
  neutral?: NeutralRamp;
  colorScheme?: ColorSchemeChoice;
  fontFamily?: string;
  density?: Density;
  table?: TableAppearance;
  logoUrl?: string;
  headerImageUrl?: string;
  /**
   * Appearance generation (ADR 0474) — belongs to the app alone, is never inherited from the instance or a
   * preset. It is read only via {@link optikGeneration}, never raw.
   */
  generation?: number;
  /**
   * The style (ADR 0488): **one** control with ready-made
   * assignments, no individual values. Takes effect only from appearance generation 2 and, like the generation,
   * belongs to the app alone. It is read only via {@link appStil}; if it is missing, “sachlich” applies.
   */
  stil?: Stil;
  /**
   * Menu style and color setting of the shell (ADR 0539) — belongs to the **instance** alone (counterpart to
   * `generation`/`stil`, which belong to the app alone). Read only via `resolveShell`.
   */
  shell?: ShellEinstellung;
}

export interface AppearancePreset {
  key: string;
  accent: string;
  /** The accent for the dark scheme — the same family, lighter step. */
  accentDark: string;
  neutral: NeutralRamp;
  colorScheme: 'light' | 'dark';
  /** When this preset fits — appears like this in the tool description of `set_app_theme`. */
  hint: string;
  /**
   * Text on the accent surface, if the preset wants a specific one (ADR 0543) — applies only as long as it
   * holds 4.5:1; otherwise {@link bestContrastOn} chooses. Without a value, white or `#111827` as before.
   */
  schriftAufAkzent?: string;
}

/**
 * The curated palettes (E2: few controls, checked starting points). Keys and accent values
 * are taken unchanged from `services/ai/theme-presets.ts` — existing apps and the
 * agent path `set_app_theme` keep their result; only the neutral series is new.
 */
export const APPEARANCE_PRESETS: ReadonlyArray<AppearancePreset> = [
  {
    key: 'corporate-blue',
    accentDark: '#51a2ff',
    accent: '#2563eb',
    neutral: 'slate',
    colorScheme: 'light',
    hint: 'business, finance, administration — the safe professional default',
  },
  {
    key: 'clear-teal',
    accentDark: '#00d5be',
    accent: '#0d9488',
    neutral: 'slate',
    colorScheme: 'light',
    hint: 'data, reporting, analytics',
  },
  {
    key: 'fresh-green',
    accentDark: '#00d492',
    accent: '#059669',
    neutral: 'stone',
    colorScheme: 'light',
    hint: 'health, sustainability, approvals/success-oriented apps',
  },
  {
    key: 'warm-amber',
    accentDark: '#ffb900',
    accent: '#b45309',
    neutral: 'stone',
    colorScheme: 'light',
    hint: 'manufacturing, logistics, crafts',
  },
  {
    key: 'calm-violet',
    accentDark: '#a684ff',
    accent: '#7c3aed',
    neutral: 'zinc',
    colorScheme: 'light',
    hint: 'knowledge, creative work, AI assistants',
  },
  {
    key: 'dark-technical',
    // The previous value remains the **dark** accent — in the intended scheme nothing changes.
    // For light a darker step of the same family was added: `#38bdf8` reaches 2.1:1 there.
    accent: '#0069a8',
    accentDark: '#38bdf8',
    neutral: 'slate',
    colorScheme: 'dark',
    hint: 'operations, monitoring, on-call dashboards',
  },
  {
    // The house color of the logo mark (ADR 0544): ink in light mode,
    // a light ink in dark mode. Not amber — that lies ΔE 4.8 from the warning color in light mode and coincides
    // with “good” under red/green weakness (spike V9); amber remains the stroke of the shell.
    key: 'morfira',
    accent: '#1c2541',
    accentDark: '#99aad8',
    neutral: 'slate',
    colorScheme: 'light',
    hint: "Morfira's own ink — calm, dark and formal; matches the Morfira menu frame. For the operator's own apps",
  },
];

export function findAppearancePreset(key: string): AppearancePreset | undefined {
  return APPEARANCE_PRESETS.find((p) => p.key === key);
}

/** A preset as an appearance — starting point that individual values override. */
export function presetToAppearance(key: string | undefined): Appearance {
  const preset = key ? findAppearancePreset(key) : undefined;
  if (!preset) return {};
  return {
    preset: preset.key,
    accent: preset.accent,
    accentDark: preset.accentDark,
    neutral: preset.neutral,
    colorScheme: preset.colorScheme,
  };
}

/**
 * The cascade (building block 2): instance default → app deviation. Field by field, not as a whole —
 * an app that only sets the accent color keeps inheriting series, scheme and font from the instance.
 * A preset acts like a prefill: it fills what the level itself does not say.
 */
export function resolveAppearance(
  instance: Appearance | undefined,
  app: Appearance | undefined
): Appearance {
  const lagen = [
    presetToAppearance(instance?.preset),
    instance,
    presetToAppearance(app?.preset),
    app,
  ];
  const out: Appearance = {};
  for (const lage of lagen) {
    if (!lage) continue;
    for (const [k, v] of Object.entries(lage)) {
      if (v === undefined || v === null || v === '') continue;
      // `table` is merged **one level deep**, not replaced: an app that only turns on
      // the zebra should keep the instance's density and header row. Replacing would be the
      // trap a cascade falls into most easily.
      if (k === 'table') out.table = { ...out.table, ...(v as TableAppearance) };
      else (out as Record<string, unknown>)[k] = v;
    }
  }
  // The appearance generation does **not** cascade (ADR 0474): it describes for which defaults an
  // app was built, not a taste of the instance. If it came from there, a single instance
  // setting would switch every existing app without its choice — which is exactly what E2 rules out.
  delete out.generation;
  if (app?.generation !== undefined) out.generation = app.generation;
  // The style does not cascade for the same reason (ADR 0488): it only takes effect together with the
  // generation of the app, and an instance default “weich” would switch every generation 2 app without
  // its choice.
  delete out.stil;
  if (app?.stil !== undefined) out.stil = app.stil;
  return out;
}

/**
 * The appearance generations (ADR 0474).
 *
 * Every default that would change the look of an **existing** page hangs on a
 * generation: an app without a value stays at 1 and looks as on the day it was built;
 * newly created apps start at {@link OPTIK_GENERATION_AKTUELL}; an existing one switches
 * with one click in the “Erscheinungsbild” (appearance) form (and back).
 *
 * `sichtbar` lists per generation the changes it brings compared with the previous one — as
 * translation keys under `appearance.generation.change.*`. The form derives its statement
 * **from that**: an empty list means “does not change anything visible yet”, and it promises no
 * effect that does not exist. Whoever hangs a default on generation 2 enters it here.
 */
export interface OptikGenerationEintrag {
  nummer: number;
  sichtbar: readonly string[];
  /**
   * The changes, grouped for the form (ADR 0495): the list had grown to
   * sixteen sentences. The form shows **one** short sentence per group
   * (`appearance.generation.gruppe.<name>`), the individual sentences expandable. Every change from `sichtbar`
   * is in exactly one group (guard `optik-generation.test.ts`).
   */
  gruppen?: ReadonlyArray<{ name: string; schluessel: readonly string[] }>;
}

export const OPTIK_GENERATIONEN: ReadonlyArray<OptikGenerationEintrag> = [
  { nummer: 1, sichtbar: [] },
  // AP 1.1 (ADR 0475): buttons, links, selected rows, focus rings and charts in the accent.
  // AP 1.2 (ADR 0476): tables fill the width, bars only when needed, height by content.
  // AP 1.5 (ADR 0478): pages without a header show their title as a heading.
  // AP 1.3 (ADR 0479): data surfaces on the section card, export in the table's header row.
  // AP 2.6 (ADR 0483): tabs tall by content, bar scrolling sideways and by keyboard, counter.
  // AP 2.1 (ADR 0482): a text header at the top left takes on the dimensions of the page header.
  // AP 2.2 (ADR 0484): tile of the second version, tones on tile, badge, row format, counter.
  // AP 2.3 (ADR 0485): form two-column, unit in the field, save bar sticks.
  // AP 2.4 (ADR 0488): table header and lines in the app's series; style “sachlich”/“weich” selectable.
  // Follow-up B (ADR 0495): input border 3:1, state/progress/history with tone, charts light and
  // dark from tokens, tiles grow with their content.
  // Follow-up I (ADR 0502): hidden elements leave no empty grid row; no “Aktionen” (actions)
  // column in which no row shows a button.
  {
    nummer: 2,
    sichtbar: [
      'akzentKnoepfe',
      'akzentVerweise',
      'akzentDiagramme',
      'tabelleBreite',
      'tabelleLeisten',
      'tabelleHoehe',
      // ADR 0494 (follow-up A): header follows the alignment, no stripe under short tables,
      // columns give way to the detail row on a narrow screen.
      'tabelleKopfAusrichtung',
      'tabelleOhneStreifen',
      'tabelleSpaltenWeichen',
      'seitentitel',
      'abschnittskarte',
      'tabelleExportOben',
      'reiter',
      'textKopf',
      'kachel',
      'toene',
      'formular',
      'tabelleReihe',
      'stil',
      'eingabeRand',
      'zustandFortschritt',
      'diagrammDunkel',
      'kachelHoehe',
      'ausgeblendetOhneLuecke',
      'tabelleAktionenLeer',
    ],
    gruppen: [
      {
        name: 'farbe',
        schluessel: [
          'akzentKnoepfe',
          'akzentVerweise',
          'akzentDiagramme',
          'diagrammDunkel',
          'toene',
        ],
      },
      {
        name: 'seite',
        schluessel: ['seitentitel', 'textKopf', 'abschnittskarte', 'ausgeblendetOhneLuecke'],
      },
      {
        name: 'tabellen',
        schluessel: [
          'tabelleBreite',
          'tabelleHoehe',
          'tabelleLeisten',
          'tabelleExportOben',
          'tabelleReihe',
          'tabelleKopfAusrichtung',
          'tabelleOhneStreifen',
          'tabelleSpaltenWeichen',
          'tabelleAktionenLeer',
        ],
      },
      {
        name: 'bausteine',
        schluessel: [
          'kachel',
          'kachelHoehe',
          'reiter',
          'formular',
          'eingabeRand',
          'zustandFortschritt',
        ],
      },
      { name: 'stil', schluessel: ['stil'] },
    ],
  },
];

/** The appearance without a value — every app created before ADR 0474, and every bundle without the field. */
export const OPTIK_GENERATION_GRUND = 1;

/** The highest known generation — the one newly created apps get. */
export const OPTIK_GENERATION_AKTUELL = OPTIK_GENERATIONEN[OPTIK_GENERATIONEN.length - 1]!.nummer;

/**
 * The generation that applies — the **one** way to read it from a theme.
 *
 * If the value is missing or is not a whole number ≥ 1, {@link OPTIK_GENERATION_GRUND} applies: an
 * import or existing data without the field takes the old path. A number higher than the known one (a
 * bundle of a newer version) is capped at {@link OPTIK_GENERATION_AKTUELL} — this version
 * cannot get closer to what was meant.
 */
export function optikGeneration(theme: { generation?: unknown } | null | undefined): number {
  const g = theme?.generation;
  if (typeof g !== 'number' || !Number.isInteger(g) || g < OPTIK_GENERATION_GRUND) {
    return OPTIK_GENERATION_GRUND;
  }
  return Math.min(g, OPTIK_GENERATION_AKTUELL);
}

/** What a generation visibly changes compared with the previous one (empty = nothing). */
export function optikGenerationSichtbar(nummer: number): readonly string[] {
  return OPTIK_GENERATIONEN.find((e) => e.nummer === nummer)?.sichtbar ?? [];
}

/**
 * The changes of a generation in groups (ADR 0495) — without grouping one group per change,
 * so that the form never hides anything.
 */
export function optikGenerationGruppen(
  nummer: number
): ReadonlyArray<{ name: string; schluessel: readonly string[]; text: string }> {
  const eintrag = OPTIK_GENERATIONEN.find((e) => e.nummer === nummer);
  if (!eintrag) return [];
  if (eintrag.gruppen) {
    return eintrag.gruppen.map((g) => ({ ...g, text: `appearance.generation.gruppe.${g.name}` }));
  }
  return eintrag.sichtbar.map((k) => ({
    name: k,
    schluessel: [k],
    text: `appearance.generation.change.${k}`,
  }));
}

/** The ten surface/text/border tokens for a neutral series and a color scheme. */
function rampVars(ramp: NeutralRamp, scheme: 'light' | 'dark'): Record<string, string> {
  const c = NEUTRAL_RAMPS[ramp];
  if (scheme === 'dark') {
    return {
      '--surface': c[800]!,
      '--surface-sunken': c[900]!,
      '--surface-muted': c[700]!,
      '--content': c[100]!,
      '--content-strong': c[200]!,
      '--content-muted': c[300]!,
      '--content-subtle': c[400]!,
      '--content-faint': c[500]!,
      '--edge': c[700]!,
      '--edge-strong': c[600]!,
    };
  }
  return {
    '--surface': '#ffffff',
    '--surface-sunken': c[50]!,
    '--surface-muted': c[100]!,
    '--content': c[900]!,
    '--content-strong': c[700]!,
    '--content-muted': c[600]!,
    '--content-subtle': c[500]!,
    '--content-faint': c[400]!,
    '--edge': c[200]!,
    '--edge-strong': c[300]!,
  };
}

/** The same check as in the Zod schema — here additionally, because this resolver is also called without the
 *  route (editor preview, agent path). Checking twice is intentional here. */
export const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
/** Allowlist for font specifications: only names, commas, quotation marks, dashes — no `;{}()`. */
export const FONT_FAMILY_RE = /^[a-zA-Z0-9 ,'"-]+$/;
/** Row height per density level — the same scale that `py-1`/`py-2`/`py-3` hard-wired so far. */
const DENSITY_PY: Record<Density, string> = {
  compact: '0.25rem',
  normal: '0.5rem',
  comfortable: '0.75rem',
};

/**
 * A color with opacity — in the **same** form that Tailwind generates for its `/60` suffix
 * (`color-mix` in the oklab space). Calculating it ourselves would gain nothing here: it would only be about hitting
 * exactly the result that the build writes anyway.
 */
function withAlpha(farbe: string, prozent: number): string {
  return `color-mix(in oklab, ${farbe} ${prozent}%, transparent)`;
}

/** The table style as CSS variables. Without a value a value is left out and `index.css` applies. */
function tableVars(
  table: TableAppearance | undefined,
  density: Density | undefined,
  ramp: NeutralRamp,
  scheme: 'light' | 'dark'
): Record<string, string> {
  const vars: Record<string, string> = {};
  const c = NEUTRAL_RAMPS[ramp];
  const dunkel = scheme === 'dark';

  const dichte = table?.density ?? density;
  if (dichte && DENSITY_PY[dichte]) vars['--table-row-py'] = DENSITY_PY[dichte];

  if (table?.grid) {
    const linie = table.grid === 'none' ? 'transparent' : dunkel ? c[700]! : c[100]!;
    vars['--table-row-line'] = linie;
    // The column line is a ready-made `box-shadow` value and not a color — and without a line
    // explicitly `none`. A transparent shadow would be invisible, but would appear in every
    // computed style and make “nothing set” distinguishable from “set”.
    vars['--table-col-shadow'] = table.grid === 'both' ? `inset -1px 0 0 ${linie}` : 'none';
  }

  if (table?.zebra) {
    // `--table-zebra-on` **always** stays the zebra color; only `--table-zebra` switches.
    // That way a single element can turn the zebra on without knowing the color.
    vars['--table-zebra-on'] = withAlpha(dunkel ? c[900]! : c[50]!, dunkel ? 40 : 60);
    vars['--table-zebra'] = table.zebra === 'rows' ? 'var(--table-zebra-on)' : 'transparent';
  }

  if (table?.rowHover) {
    vars['--table-hover'] =
      table.rowHover === 'off'
        ? 'transparent'
        : table.rowHover === 'clear'
          ? dunkel
            ? c[600]!
            : c[100]!
          : dunkel
            ? c[700]!
            : c[50]!;
  }

  if (table?.header) {
    vars['--table-header-bg'] =
      table.header === 'plain'
        ? 'var(--surface)'
        : table.header === 'strong'
          ? dunkel
            ? c[800]!
            : c[100]!
          : dunkel
            ? c[900]!
            : c[50]!;
  }

  if (table?.numberFont) {
    vars['--table-num-font'] = table.numberFont === 'tabular' ? 'tabular-nums' : 'normal';
  }

  return vars;
}

const HEX_RE = HEX_COLOR_RE;
const FONT_RE = FONT_FAMILY_RE;

/** Hex (3-, 6- or 8-digit) → RGB channels 0…255. `null` if the form does not match. */
export function hexToRgb(hex: string): [number, number, number] | null {
  if (!HEX_RE.test(hex)) return null;
  let h = hex.slice(1);
  if (h.length === 3)
    h = h
      .split('')
      .map((c) => c + c)
      .join('');
  const n = parseInt(h.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const toHex = (n: number) =>
  Math.round(Math.max(0, Math.min(255, n)))
    .toString(16)
    .padStart(2, '0');

/** Mix two colors proportionally (sRGB) — `anteil` is the share of `a`. */
export function mixHex(a: string, b: string, anteil: number): string | null {
  const ra = hexToRgb(a);
  const rb = hexToRgb(b);
  if (!ra || !rb) return null;
  const m = ra.map((v, i) => v * anteil + rb[i]! * (1 - anteil));
  return `#${toHex(m[0]!)}${toHex(m[1]!)}${toHex(m[2]!)}`;
}

/** Relative luminance according to WCAG 2.1. */
export function luminance(hex: string): number | null {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contrast ratio according to WCAG 2.1 (1…21). `null` if a color is unreadable. */
export function contrastRatio(a: string, b: string): number | null {
  const la = luminance(a);
  const lb = luminance(b);
  if (la === null || lb === null) return null;
  const [hell, dunkel] = la > lb ? [la, lb] : [lb, la];
  return (hell + 0.05) / (dunkel + 0.05);
}

/**
 * `oklch(L% C H)` → hex. Needed as soon as the contrast is to be **calculated** instead of guessed:
 * the neutral series are given as oklch values (that is how Tailwind writes them), but the WCAG formula
 * calculates in sRGB.
 *
 * Conversion after Björn Ottosson (oklch → oklab → linear sRGB → sRGB). Out-of-gamut values
 * are clamped — for the contrast calculation that is right: in the end the screen also shows
 * only the clamped value.
 */
export function oklchToHex(value: string): string | null {
  const m = /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)\s*\)$/i.exec(value.trim());
  if (!m) return null;
  const L = m[2] === '%' ? Number(m[1]) / 100 : Number(m[1]);
  const C = Number(m[3]);
  const Hdeg = Number(m[4]);
  if (!Number.isFinite(L) || !Number.isFinite(C) || !Number.isFinite(Hdeg)) return null;

  const h = (Hdeg * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ * l_ * l_;
  const mm = m_ * m_ * m_;
  const ss = s_ * s_ * s_;

  const linear = [
    4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * ss,
    -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * ss,
    -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * ss,
  ];
  const kanal = (v: number) => {
    const geklemmt = Math.max(0, Math.min(1, v));
    const srgb =
      geklemmt <= 0.0031308 ? 12.92 * geklemmt : 1.055 * Math.pow(geklemmt, 1 / 2.4) - 0.055;
    return toHex(srgb * 255);
  };
  return `#${kanal(linear[0]!)}${kanal(linear[1]!)}${kanal(linear[2]!)}`;
}

/** A color value of the resolver (hex **or** oklch) as hex — `null` if it is neither. */
export function toComparableHex(value: string | undefined): string | null {
  if (!value) return null;
  const v = value.trim();
  if (HEX_COLOR_RE.test(v))
    return v.length === 4 ? `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}` : v;
  return oklchToHex(v);
}

/**
 * The more readable of the two text colors on a surface. Deliberately only this choice and no
 * calculated intermediate color: on an action surface you want black or white, not a gray
 * that is half of both.
 */
export function bestContrastOn(hex: string): string {
  const weiss = contrastRatio(hex, '#ffffff') ?? 0;
  const dunkel = contrastRatio(hex, '#111827') ?? 0;
  return weiss >= dunkel ? '#ffffff' : '#111827';
}

/**
 * Hex → oklch (lightness 0…1, chroma, hue in degrees) — the inverse of {@link oklchToHex}
 * after Björn Ottosson. Only the **hue** is needed: the chart series (ADR 0475) leaves out
 * companion colors that are too close to the accent, and “close” is a question of hue, not of
 * RGB distance — a light and a dark green are the same series in the chart.
 */
export function hexToOklch(hex: string): { l: number; c: number; h: number } | null {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  }) as [number, number, number];
  const l_ = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m_ = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s_ = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
  const A = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
  const B = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;
  const h = (Math.atan2(B, A) * 180) / Math.PI;
  return { l: L, c: Math.sqrt(A * A + B * B), h: h < 0 ? h + 360 : h };
}

/** Smallest distance between two hues on the color wheel (0…180°). */
function farbtonAbstand(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * **Accent as text** (ADR 0475): the accent, darkened (light) or lightened (dark) far enough
 * that as running text it reaches 4.5:1 on **each** of the given surfaces.
 *
 * Why a separate value next to `--app-accent`: the accent is chosen for surfaces, borders and active
 * states and is checked for that at 3:1 (ADR 0093). As text — a link, a tab —
 * WCAG demands 4.5:1, and curated presets fail on that: `#059669` (fresh-green) reaches 3.8:1 on
 * white. If the accent already holds, it stays unchanged; otherwise it is
 * mixed with black or white in 2 % steps — the same hue, just stronger.
 */
export function akzentAlsSchrift(
  akzent: string,
  flaechen: readonly string[],
  scheme: 'light' | 'dark'
): string {
  const basis = toComparableHex(akzent);
  if (!basis) return akzent;
  const ziel = scheme === 'dark' ? '#ffffff' : '#000000';
  const traegt = (farbe: string) =>
    flaechen.every((f) => (contrastRatio(farbe, f) ?? 0) >= AKZENT_SCHRIFT_MINDESTKONTRAST);
  for (let schritt = 0; schritt <= 50; schritt++) {
    const kandidat = schritt === 0 ? basis : mixHex(basis, ziel, 1 - schritt * 0.02);
    if (kandidat && traegt(kandidat)) return kandidat;
  }
  return ziel;
}

/** Running text demands 4.5:1 (WCAG 2.1 AA, 1.4.3) — also in the accent color. */
export const AKZENT_SCHRIFT_MINDESTKONTRAST = 4.5;

/**
 * A link that differs from the surrounding text only by its color needs 3:1 against it (WCAG 2.1,
 * 1.4.1, technique G183) — otherwise a second feature, here the underline.
 */
export const VERWEIS_MINDESTKONTRAST = 3;

/**
 * Whether links in this color need an underline (ADR 0544): if they are below 3:1 against the running text of the series
 * (`--content`, step 900 light or 100 dark). Applies to ink in light mode (1.18:1) and in dark mode to practically every accent, because there link and running text
 * are both light.
 */
export function verweisUnterstrichen(
  verweis: string,
  reihe: NeutralRamp,
  scheme: 'light' | 'dark'
): boolean {
  const text = toComparableHex(NEUTRAL_RAMPS[reihe][scheme === 'dark' ? 100 : 900]);
  const farbe = toComparableHex(verweis);
  if (!text || !farbe) return false;
  return (contrastRatio(farbe, text) ?? 0) < VERWEIS_MINDESTKONTRAST;
}

/** Lines, rings and graphics demand 3:1 (WCAG 2.1 AA, 1.4.11). */
export const AKZENT_LINIE_MINDESTKONTRAST = 3;

/**
 * **Accent as line** (ADR 0543): the accent for borders, focus rings, switches, bars, active tabs and
 * the first chart color — darkened (light) or lightened (dark) far enough that it holds 3:1 on **each** of the
 * given surfaces. If it already holds, it stays unchanged; that applies to all curated
 * presets. Calculated in OKLCH at the same hue and chroma (like the stroke of the shell,
 * ADR 0540), not as a mixture with black: amber thus stays amber and does not turn brownish-gray.
 *
 * At the same time the **edge** of an accent surface (`--accent-kante`): if the surface itself holds 3:1, there is none
 * (transparent); otherwise the line separates the surface from the card.
 */
export function akzentAlsLinie(
  akzent: string,
  flaechen: readonly string[],
  scheme: 'light' | 'dark'
): string {
  const basis = toComparableHex(akzent);
  if (!basis) return akzent;
  const traegt = (farbe: string) =>
    flaechen.every((f) => (contrastRatio(farbe, f) ?? 0) >= AKZENT_LINIE_MINDESTKONTRAST);
  if (traegt(basis)) return basis;
  const o = hexToOklch(basis);
  if (!o) return basis;
  const richtung = scheme === 'dark' ? 1 : -1;
  for (let schritt = 1; schritt <= 100; schritt++) {
    const l = o.l + richtung * schritt * 0.01;
    if (l <= 0 || l >= 1) break;
    const kandidat = oklchToHex(`oklch(${l.toFixed(3)} ${o.c.toFixed(4)} ${o.h.toFixed(2)})`);
    if (kandidat && traegt(kandidat)) return kandidat;
  }
  return scheme === 'dark' ? '#ffffff' : '#000000';
}

/**
 * The text on the accent surface (ADR 0543): a preset's preferred color if it holds 4.5:1 — otherwise
 * the more readable of white and `#111827` ({@link bestContrastOn}).
 */
export function schriftAufAkzent(akzent: string, wunsch?: string): string {
  if (wunsch && HEX_RE.test(wunsch)) {
    const r = contrastRatio(wunsch, akzent);
    if (r !== null && r >= AKZENT_SCHRIFT_MINDESTKONTRAST) return wunsch;
  }
  return bestContrastOn(akzent);
}

/**
 * The companion colors of the chart series (ADR 0475, rearranged in ADR 0495), verbatim from
 * `tailwindcss/theme.css` (4.3.0): in light mode the 600 step, in dark mode the 400 — except where the 400
 * is lighter than L 0.78 (amber, lime, cyan: then the 500, otherwise they glare on the dark
 * card).
 *
 * **Order and selection are measured, not tasted**: all arrangements of the
 * first five places from these eleven tones were checked; the one chosen is one where, in all six
 * presets, light and dark,
 * every **adjacent** pair of the finished series (accent, gray, six companions) is at least ΔE 8.3 apart under red and
 * green weakness (goal ≥ 8) and at least ΔE 15 under normal vision, and
 * every color stands out from the card by ≥ 3:1 (`farbsehen.ts`, guard `diagramm-reihe.test.ts`). The
 * old series (blue, orange, turquoise, violet, lime, rose …) failed there: rose next to lime ΔE 4.6
 * for green-weak people.
 *
 * **No tone colors:** red/rose, green, yellow and blue carry the tones critical, good, warning and info
 * (ADR 0484) — an “info”-blue series next to an info badge would mean two things. Instead of blue there is
 * sky blue (sky) in the series: calmer than the strong blue (chroma 0.16 instead of 0.25), which in an
 * amber app as the third series outshone everything.
 */
const DIAGRAMM_BEGLEITER: ReadonlyArray<{ light: string; dark: string }> = [
  { light: 'oklch(64.6% 0.222 41.116)', dark: 'oklch(75% 0.183 55.934)' }, // orange 600 / 400
  { light: 'oklch(58.8% 0.158 241.966)', dark: 'oklch(74.6% 0.16 232.661)' }, // sky 600 / 400
  { light: 'oklch(59.2% 0.249 0.584)', dark: 'oklch(71.8% 0.202 349.761)' }, // pink 600 / 400
  { light: 'oklch(54.1% 0.281 293.009)', dark: 'oklch(70.2% 0.183 293.541)' }, // violet 600 / 400
  { light: 'oklch(66.6% 0.179 58.318)', dark: 'oklch(76.9% 0.188 70.08)' }, // amber 600 / 500
  { light: 'oklch(60% 0.118 184.704)', dark: 'oklch(77.7% 0.152 181.912)' }, // teal 600 / 400
  { light: 'oklch(59.1% 0.293 322.896)', dark: 'oklch(74% 0.238 322.16)' }, // fuchsia 600 / 400
  { light: 'oklch(64.8% 0.2 131.684)', dark: 'oklch(76.8% 0.233 130.85)' }, // lime 600 / 500
  { light: 'oklch(51.1% 0.262 276.966)', dark: 'oklch(67.3% 0.182 276.935)' }, // indigo 600 / 400
  { light: 'oklch(60.9% 0.126 221.723)', dark: 'oklch(71.5% 0.143 215.221)' }, // cyan 600 / 500
  { light: 'oklch(59.6% 0.145 163.225)', dark: 'oklch(76.5% 0.177 163.223)' }, // emerald 600 / 400
];

/** How many series the chart tokens carry (`--chart-1` … `--chart-8`); after that the series repeats. */
export const DIAGRAMM_REIHEN = 8;

/** Companion colors whose hue lies closer to the accent than this many degrees are dropped. */
const DIAGRAMM_MINDESTABSTAND_GRAD = 35;

/**
 * The gray of the second series (ADR 0495): the first step of the neutral series that is distinguishable from the accent for
 * everyone (`unterscheidbar`: normal ΔE ≥ 15, red/green weak ≥ 8) and stands out from the
 * card by ≥ 3:1 — light in the order 500, 600, 700, dark 400, 500, 300. Until ADR 0495 it was always 500
 * or 400; next to a green accent (fresh-green) it lay at ΔE 4.3 for green-weak people — “Plan” (plan) and “Ist” (actual)
 * could not be told apart. If no step fits, the first stays.
 */
export function diagrammGrau(
  akzent: string,
  neutral: NeutralRamp,
  scheme: 'light' | 'dark'
): string {
  const c = NEUTRAL_RAMPS[neutral];
  const karte = scheme === 'dark' ? toComparableHex(c[800]!)! : '#ffffff';
  const stufen = scheme === 'dark' ? [400, 500, 300] : [500, 600, 700];
  const kandidaten = stufen.map((s) => toComparableHex(c[s]!)!);
  const basis = toComparableHex(akzent);
  const passt = (g: string) =>
    basis !== null &&
    unterscheidbar(basis, g) &&
    (contrastRatio(g, karte) ?? 0) >= DIAGRAMM_GRAU_MINDESTKONTRAST;
  return kandidaten.find(passt) ?? kandidaten[0]!;
}

/** Graphical objects demand 3:1 against their surface (WCAG 2.1 AA, 1.4.11). */
const DIAGRAMM_GRAU_MINDESTKONTRAST = 3;

/**
 * The colors of the chart series from the accent (ADR 0475, ADR 0495).
 *
 * **First color = accent**, as in the report (`reportPalette`, ADR 0096 point 4). **Second = a
 * neutral tone of the app series** ({@link diagrammGrau}) — the most common form of a second value is “this
 * against the rest” (actual against plan), and accent next to gray reads that way. **After that companion colors**
 * that do not come too close to the accent in hue: a tone-on-tone series derived from the accent
 * would lose the only purpose of a chart palette, to separate series (ADR 0096) — hence other tones,
 * but none that is confused with the accent.
 */
export function diagrammReihe(
  akzent: string,
  neutral: NeutralRamp,
  scheme: 'light' | 'dark'
): string[] {
  const basis = toComparableHex(akzent) ?? akzent;
  const ton = hexToOklch(basis)?.h;
  const grau = diagrammGrau(basis, neutral, scheme);
  const begleiter = DIAGRAMM_BEGLEITER.map((b) => toComparableHex(b[scheme])!).filter((farbe) => {
    const h = hexToOklch(farbe)?.h;
    return (
      ton === undefined || h === undefined || farbtonAbstand(h, ton) >= DIAGRAMM_MINDESTABSTAND_GRAD
    );
  });
  return [basis, grau, ...begleiter].slice(0, DIAGRAMM_REIHEN);
}

/**
 * The surfaces on which accent text stands: card (`--surface`) and page background
 * (`--surface-sunken`). Links stand on both, and which is the harder one flips with
 * the scheme — so the check runs against both.
 */
function schriftFlaechen(reihe: NeutralRamp, scheme: 'light' | 'dark'): string[] {
  const c = NEUTRAL_RAMPS[reihe];
  const stufen = scheme === 'dark' ? [c[800]!, c[900]!] : ['#ffffff', c[50]!];
  return stufen.map((s) => toComparableHex(s)!).filter(Boolean);
}

// ── Stil (ADR 0488) ─────────────────────────────────────────────────────────────────────────────

/** The styles of the control (E3: two assignments, “kontrastreich” (high contrast) is dropped). */
export const STILE = ['sachlich', 'weich'] as const;
export type Stil = (typeof STILE)[number];
/** The style without a value — and the fallback values of every consumer. */
export const STIL_VORGABE: Stil = 'sachlich';

/**
 * The style that applies — the **one** way to read it from a theme. Everything except `'weich'` is
 * “sachlich”: a bundle of a newer version with an unknown style falls back to the default.
 * Whether it **takes effect** is decided by the generation ({@link stilWirkt}).
 */
export function appStil(theme: { stil?: unknown } | null | undefined): Stil {
  return theme?.stil === 'weich' ? 'weich' : STIL_VORGABE;
}

/** The style takes effect only from appearance generation 2 — in generation 1 every pixel stays (E2). */
export function stilWirkt(theme: { generation?: unknown } | null | undefined): boolean {
  return optikGeneration(theme) >= 2;
}

/** One value per scheme — only where light and dark must differ (shadow, background). */
export interface StilWertJeSchema {
  hell: string;
  dunkel: string;
}

/**
 * A style token: name, value in “sachlich” (= **the fallback at the consumer**, verbatim as it
 * stands there, with spaces instead of the underscores of the Tailwind class) and value in “weich”.
 *
 * `weich: 'aus-der-reihe'` means: calculated from the neutral series of the app ({@link stilWert}).
 */
export interface StilToken {
  name: string;
  sachlich: string;
  weich: string | StilWertJeSchema | 'aus-der-reihe';
  bedeutung: string;
}

/** Shadow “weich” — verbatim from `app-optik-mockup.html` (`--shadow`, `--shadow-hover`). */
const WEICH_SCHATTEN: StilWertJeSchema = {
  hell: '0 1px 2px rgb(28 25 23/0.05), 0 4px 14px -2px rgb(28 25 23/0.08)',
  dunkel: 'inset 0 1px 0 rgb(255 255 255/0.04), 0 6px 18px rgb(0 0 0/0.35)',
};
const WEICH_SCHATTEN_HOVER: StilWertJeSchema = {
  hell: '0 2px 4px rgb(28 25 23/0.06), 0 10px 24px -4px rgb(28 25 23/0.14)',
  dunkel: 'inset 0 1px 0 rgb(255 255 255/0.06), 0 10px 26px rgb(0 0 0/0.5)',
};

/**
 * **All style tokens that consumers read** — the one table from which `appearanceToCssVars` sets “weich”
 * and against which the guard checks the consumers (`stil-tokens.test.ts`: every token here has a
 * consumer with exactly the `sachlich` fallback; every read style token is here).
 *
 * **“sachlich” sets nothing.** Its values are the consumers' fallbacks (ADR 0478–0485) — so
 * an app without a style stays pixel-identical, and the dark value of a token that points via `var()`
 * at a surface is calculated on the element itself (trap from ADR 0475/0479). “weich” sets only what differs.
 * Where “weich” carries the value of “sachlich”, that is the shared fallback.
 */
export const STIL_TOKENS: ReadonlyArray<StilToken> = [
  // Section card and page background (ADR 0479)
  {
    name: '--abschnitt-flaeche',
    sachlich: 'var(--surface)',
    weich: 'var(--surface)',
    bedeutung: 'Grund der Karte',
  },
  {
    name: '--abschnitt-rahmen',
    sachlich: '1px solid var(--edge)',
    weich: 'none',
    bedeutung: 'Rahmen der Karte',
  },
  { name: '--abschnitt-rundung', sachlich: '6px', weich: '14px', bedeutung: 'Rundung der Karte' },
  {
    name: '--abschnitt-schatten',
    sachlich: 'none',
    weich: WEICH_SCHATTEN,
    bedeutung: 'Schatten der Karte',
  },
  {
    name: '--abschnitt-innenabstand',
    sachlich: '16px',
    weich: '20px',
    bedeutung: 'Innenabstand der Karte',
  },
  {
    name: '--abschnitt-titel-groesse',
    sachlich: '15px',
    weich: '16px',
    bedeutung: 'Titel der Karte: Größe',
  },
  {
    name: '--abschnitt-titel-gewicht',
    sachlich: '600',
    weich: '600',
    bedeutung: 'Titel der Karte: Gewicht',
  },
  {
    name: '--abschnitt-titel-farbe',
    sachlich: 'var(--content)',
    weich: 'var(--content)',
    bedeutung: 'Titel der Karte: Farbe',
  },
  {
    name: '--seitengrund',
    sachlich: 'var(--surface-sunken)',
    weich: 'aus-der-reihe',
    bedeutung: 'Grund der Seite',
  },
  // Seitentitel, Seitenkopf (ADR 0478, 0482)
  {
    name: '--seitentitel-groesse',
    sachlich: '22px',
    weich: '26px',
    bedeutung: 'Seitentitel: Größe',
  },
  {
    name: '--seitentitel-gewicht',
    sachlich: '600',
    weich: '600',
    bedeutung: 'Seitentitel: Gewicht',
  },
  {
    name: '--seitentitel-zeilenhoehe',
    sachlich: '28px',
    weich: '32px',
    bedeutung: 'Seitentitel: Zeilenhöhe',
  },
  {
    name: '--seitentitel-farbe',
    sachlich: 'var(--content)',
    weich: 'var(--content)',
    bedeutung: 'Seitentitel: Farbe',
  },
  {
    name: '--seitentitel-abstand',
    sachlich: '16px',
    weich: '20px',
    bedeutung: 'Abstand des Kopfs zum Inhalt',
  },
  {
    name: '--seitenzweck-groesse',
    sachlich: '14px',
    weich: '14px',
    bedeutung: 'Zweck-Satz: Größe',
  },
  {
    name: '--seitenzweck-zeilenhoehe',
    sachlich: '20px',
    weich: '20px',
    bedeutung: 'Zweck-Satz: Zeilenhöhe',
  },
  {
    name: '--seitenzweck-farbe',
    sachlich: 'var(--content-muted)',
    weich: 'var(--content-muted)',
    bedeutung: 'Zweck-Satz: Farbe',
  },
  { name: '--seitenzweck-abstand', sachlich: '4px', weich: '4px', bedeutung: 'Titel → Zweck-Satz' },
  {
    name: '--bedienelement-rundung',
    sachlich: '4px',
    weich: '10px',
    bedeutung: 'Rundung von Knöpfen und Eingabefeldern',
  },
  // Badge, tones, tile (ADR 0483, 0484)
  {
    name: '--plakette-rundung',
    sachlich: '4px',
    weich: '999px',
    bedeutung: 'Rundung von Plakette und Reiter-Zähler',
  },
  {
    name: '--ton-toenung',
    sachlich: `${TON_STIL.sachlich.toenung}%`,
    weich: `${TON_STIL.weich.toenung}%`,
    bedeutung: 'Anteil der Tonfarbe an der Kachel',
  },
  {
    name: '--ton-kante',
    sachlich: `${TON_STIL.sachlich.kante}px`,
    weich: `${TON_STIL.weich.kante}px`,
    bedeutung: 'Tonkante links an der Kachel',
  },
  {
    name: '--kachel-zahl-groesse',
    sachlich: '26px',
    weich: '30px',
    bedeutung: 'Kachelzahl: Größe',
  },
  {
    name: '--kachel-zahl-gewicht',
    sachlich: '600',
    weich: '600',
    bedeutung: 'Kachelzahl: Gewicht',
  },
  {
    name: '--kachel-schatten-hover',
    sachlich: '0 1px 3px rgb(28 25 23/0.10)',
    weich: WEICH_SCHATTEN_HOVER,
    bedeutung: 'Kachel mit Ziel unter dem Zeiger',
  },
  {
    // Until ADR 0495 the tile stood in a grid cell of fixed height, and “weich” gave way with 16 px top/
    // bottom, because 20 px all around cut off the subline. Since the tile grows with its content
    // (`MINDESTENS_H_ELEMENT_TYPES`), in both styles it takes the card's padding — in “weich”
    // 20 px all around as in the mockup. “weich” therefore no longer sets the token.
    name: '--kachel-innenabstand',
    sachlich: 'var(--abschnitt-innenabstand,16px)',
    weich: 'var(--abschnitt-innenabstand,16px)',
    bedeutung: 'Innenabstand der Kachel (= Innenabstand der Karte)',
  },
  {
    name: '--kachel-zeichen-rundung',
    sachlich: 'var(--bedienelement-rundung,4px)',
    weich: '50%',
    bedeutung: 'Rundung des Icon-Quadrats der Kachel („weich“: Kreis)',
  },
  // Formular (ADR 0485)
  {
    name: '--formular-gruppe-groesse',
    sachlich: '12px',
    weich: '13.5px',
    bedeutung: 'Zwischenüberschrift: Größe',
  },
  {
    name: '--formular-gruppe-gewicht',
    sachlich: '600',
    weich: '600',
    bedeutung: 'Zwischenüberschrift: Gewicht',
  },
  {
    name: '--formular-gruppe-versalien',
    sachlich: 'uppercase',
    weich: 'none',
    bedeutung: 'Zwischenüberschrift: Versalien',
  },
  {
    name: '--formular-gruppe-sperrung',
    sachlich: '0.06em',
    weich: '0',
    bedeutung: 'Zwischenüberschrift: Sperrsatz',
  },
  {
    name: '--formular-gruppe-farbe',
    sachlich: 'var(--content-subtle)',
    weich: 'var(--content-strong)',
    bedeutung: 'Zwischenüberschrift: Farbe',
  },
];

/**
 * The tinted page background of “weich” — **calculated from the app's series**, not fixed. The mockup
 * shows only the series “Stein” (stone) (#efeeec light, #171412 dark); there that is the midpoint between
 * steps 100 and 200 or step 900 darkened by a fifth. The same rule hits the
 * mockup for stone to ±1 per channel and gives a slate app a cool instead of a warm background.
 */
export function seitengrundWeich(reihe: NeutralRamp, scheme: 'light' | 'dark'): string {
  const c = NEUTRAL_RAMPS[reihe];
  const hex = (stufe: number) => toComparableHex(c[stufe])!;
  return scheme === 'dark' ? mixHex(hex(900), '#000000', 0.81)! : mixHex(hex(100), hex(200), 0.55)!;
}

/** The value of a style token in a style, a series and a scheme. */
export function stilWert(
  token: StilToken,
  stil: Stil,
  reihe: NeutralRamp,
  scheme: 'light' | 'dark'
): string {
  const w = stil === 'weich' ? token.weich : token.sachlich;
  if (w === 'aus-der-reihe') return seitengrundWeich(reihe, scheme);
  if (typeof w === 'string') return w;
  return scheme === 'dark' ? w.dunkel : w.hell;
}

/** The neutral series that applies to surfaces — without a choice the one from `index.css` (`gray`). */
function geltendeReihe(appearance: Appearance): NeutralRamp {
  return appearance.neutral && NEUTRAL_RAMPS[appearance.neutral] ? appearance.neutral : 'gray';
}

/**
 * The style tokens that the wrapper sets: **only “weich”, only from generation 2, only what differs from
 * “sachlich”.** A `var()` appears below only where “weich” points at another token
 * (form subheading) — it is calculated on the wrapper, whose color scheme the caller knows.
 */
export function stilToCssVars(
  appearance: Appearance | undefined,
  scheme: 'light' | 'dark'
): Record<string, string> {
  const vars: Record<string, string> = {};
  if (!appearance || !stilWirkt(appearance) || appStil(appearance) === STIL_VORGABE) return vars;
  const reihe = geltendeReihe(appearance);
  for (const token of STIL_TOKENS) {
    const weich = stilWert(token, 'weich', reihe, scheme);
    if (weich !== stilWert(token, 'sachlich', reihe, scheme)) vars[token.name] = weich;
  }
  return vars;
}

/**
 * The style tokens for a **separate area** within a foreign app shell (preview panel of the form,
 * editor workspace): like {@link stilToCssVars}, plus every token that the style does not assign,
 * set to `initial`. A custom property with `initial` is “not set” — the consumer's fallback
 * applies, instead of the area inheriting “weich” from a shell while it is supposed to show “sachlich”.
 */
export function stilToCssVarsAbgeschlossen(
  appearance: Appearance | undefined,
  scheme: 'light' | 'dark'
): Record<string, string> {
  const vars = stilToCssVars(appearance, scheme);
  for (const token of STIL_TOKENS) if (!(token.name in vars)) vars[token.name] = 'initial';
  return vars;
}

/**
 * The table style that applies from generation 2 (ADR 0488, conclusion (e) from ADR 0479).
 *
 * `index.css` gives the table tokens the series `gray`; an app with its own series (all five
 * demo apps: stone) thus got a bluish header on a brown card — visible in the dark. From
 * generation 2, line, hover and header therefore come from the **app's series**, with the same steps
 * that `index.css` sets for `gray` (horizontal lines, quiet hover, filled header). “weich” takes
 * the surface from the header (mockup: “table header without surface”). Values the app has set explicitly
 * (`table.*`) always win. Without a series and in “sachlich” everything stays with `index.css`.
 */
function tabellenStil(appearance: Appearance): TableAppearance | undefined {
  if (!stilWirkt(appearance)) return appearance.table;
  const vorgaben: TableAppearance = {};
  if (appearance.neutral && NEUTRAL_RAMPS[appearance.neutral]) {
    vorgaben.grid = 'horizontal';
    vorgaben.rowHover = 'subtle';
    vorgaben.header = 'filled';
  }
  if (appStil(appearance) === 'weich') vorgaben.header = 'plain';
  return Object.keys(vorgaben).length > 0 ? { ...vorgaben, ...appearance.table } : appearance.table;
}

/**
 * The surfaces on which text stands in the style that applies — card, sunken background and, in “weich”,
 * the tinted page background. The accent as text is calculated and checked against these surfaces.
 */
export function stilFlaechen(appearance: Appearance, scheme: 'light' | 'dark'): string[] {
  const reihe = geltendeReihe(appearance);
  const flaechen = schriftFlaechen(reihe, scheme);
  if (stilWirkt(appearance) && appStil(appearance) === 'weich') {
    flaechen.push(seitengrundWeich(reihe, scheme));
  }
  return flaechen;
}

/**
 * The border of a restrained control (second action in the page header, ADR 0488): step 500 of the
 * series, light as dark — the first step that reaches 3:1 against the page background in all four series and both styles
 * (WCAG 1.4.11). In the frontend `--content-subtle` (light) or `--content-faint`
 * (dark); here as a number for the guard.
 */
export function bedienelementRand(reihe: NeutralRamp): string {
  return toComparableHex(NEUTRAL_RAMPS[reihe][500])!;
}

/** Control boundaries (border of a button) demand 3:1 (WCAG 2.1 AA, 1.4.11). */
export const BEDIENELEMENT_MINDESTKONTRAST = 3;

/**
 * Does the card stand out from the background in “weich” without a border? The shadow does **not** count — in
 * dark mode it is hardly visible on a dark background. The surface alone must separate: in light mode at least
 * 1.12:1, in dark mode 1.15:1 — a good three times the distance that “sachlich” leaves between card and background
 * in light mode (1.04), because there the border carries the edge.
 */
export const WEICH_KARTE_GEGEN_GRUND = { light: 1.12, dark: 1.15 } as const;

/**
 * The resolved appearance as CSS custom properties.
 *
 * **Empty result for empty input** — that is the promise from ADR 0007: an app without an
 * appearance renders exactly as before, because `index.css` keeps its defaults. Only what
 * somebody explicitly chose is set.
 *
 * `scheme` is the **currently active** color scheme, not the wish from the configuration: the
 * tokens are an inline value on the wrapper and cannot carry a `.dark` variant; the user's choice
 * still wins (`theme-store`), and the caller passes it in here.
 */
export function appearanceToCssVars(
  appearance: Appearance | undefined,
  scheme: 'light' | 'dark'
): Record<string, string> {
  const vars: Record<string, string> = {};
  if (!appearance) return vars;

  if (appearance.neutral && NEUTRAL_RAMPS[appearance.neutral]) {
    Object.assign(vars, rampVars(appearance.neutral, scheme));
  }

  const akzent =
    scheme === 'dark' && appearance.accentDark && HEX_RE.test(appearance.accentDark)
      ? appearance.accentDark
      : appearance.accent;
  if (akzent && HEX_RE.test(akzent)) {
    vars['--app-accent'] = akzent;
    // The readable counter color is calculated **here** and not mixed via `color-mix` in the stylesheet:
    // the contrast guard needs the number in JavaScript anyway (spike V4), and a
    // value that can be measured is worth more than one that the browser forms somewhere.
    vars['--accent-contrast'] = schriftAufAkzent(
      akzent,
      appearance.preset ? findAppearancePreset(appearance.preset)?.schriftAufAkzent : undefined
    );
    // Accent as text and the chart series (ADR 0475). Both calculate against the surfaces of the
    // **applicable** series — without a chosen series the one that `index.css` gives (`gray`). They are read
    // only by elements in appearance generation 2; in generation 1 they sit unused on the
    // wrapper and change no pixel.
    // In “weich” text also stands on the tinted page background (ADR 0488).
    const reihe = geltendeReihe(appearance);
    const flaechen = stilFlaechen(appearance, scheme);
    vars['--accent-text'] = akzentAlsSchrift(akzent, flaechen, scheme);
    // Accent as line and edge (ADR 0543) — read from generation 2 and by the administration. The first
    // chart color is a line or surface without text and needs the same 3:1.
    const linie = akzentAlsLinie(akzent, flaechen, scheme);
    vars['--accent-linie'] = linie;
    // The edge of an accent surface: only where the surface itself does not hold. Otherwise transparent — a border
    // in the color of the surface would be invisible, but would change the smoothed pixels of the rounded corners.
    vars['--accent-kante'] = linie === toComparableHex(akzent) ? 'transparent' : linie;
    // Underline links when their color is below 3:1 against the running text (ADR 0544, WCAG 1.4.1):
    // in light mode with ink, in dark mode with practically every accent. The curated presets hold 3.0–3.7:1 in light mode.
    vars['--verweis-unterstrich'] = verweisUnterstrichen(vars['--accent-text']!, reihe, scheme)
      ? 'underline'
      : 'none';
    diagrammReihe(linie, reihe, scheme).forEach((farbe, i) => {
      vars[`--chart-${i + 1}`] = farbe;
    });
  }

  const font = appearance.fontFamily?.trim();
  if (font && FONT_RE.test(font)) vars['--app-font'] = font;

  // The table colors come from the same series as the surfaces. If none is chosen, `gray`
  // applies — that is the series that `index.css` gives, and only that way do set and
  // unset values fit together on the same page. From generation 2 the app's series also applies to
  // the defaults that the app does not set itself (ADR 0488).
  const tabelle = tabellenStil(appearance);
  Object.assign(vars, tableVars(tabelle, appearance.density, appearance.neutral ?? 'gray', scheme));
  // The zebra color is one of the series' defaults — it is still switched per element.
  if (tabelle !== appearance.table && tabelle?.grid && appearance.table?.zebra === undefined) {
    const c = NEUTRAL_RAMPS[geltendeReihe(appearance)];
    vars['--table-zebra-on'] = withAlpha(
      scheme === 'dark' ? c[900]! : c[50]!,
      scheme === 'dark' ? 40 : 60
    );
  }

  // The style (ADR 0488) — only “weich”, only from generation 2.
  Object.assign(vars, stilToCssVars(appearance, scheme));

  return vars;
}

/** The desired initial color scheme — `system` and “nothing set” both mean “no wish”. */
export function appearanceColorScheme(appearance: Appearance | undefined): 'light' | 'dark' | null {
  const s = appearance?.colorScheme;
  return s === 'light' || s === 'dark' ? s : null;
}

/**
 * A contrast finding: which pair, how strong, how strong needed.
 *
 * `key` names the pair independently of the language — the UI and (from phase 4) the
 * design linter translate it. The finding is **advisory**: it describes effect
 * (“hard to read on this surface”), it forbids nothing.
 */
export interface ContrastFinding {
  key:
    | 'accentOnSurface'
    | 'accentLabel'
    | 'accentText'
    // The shell of the instance (ADR 0540) — only from `checkShellContrast`, never from an app's cascade.
    | 'shellMenue'
    | 'shellAktiv'
    | 'shellRubrik'
    | 'shellTitel'
    | 'shellMarke';
  scheme: 'light' | 'dark';
  /** Measured ratio (1…21), rounded to one decimal place. */
  ratio: number;
  /** What WCAG 2.1 AA demands here: 4.5 for running text, 3 for large text and UI boundaries. */
  required: number;
  ok: boolean;
}

/** The color that actually applies for a token — set, or as a default from `index.css`. */
function geltendeFarbe(
  vars: Record<string, string>,
  token: string,
  vorgabe: string
): string | null {
  return toComparableHex(vars[token] ?? vorgabe);
}

/**
 * Checks an appearance against WCAG 2.1 AA — for **both** color schemes, because a value that
 * holds in light mode can fail in dark mode and vice versa.
 *
 * **Deliberately only the accent color.** The neutral series are curated and consistent with each other
 * — there is nothing to break, and a check that reports four indisputable pairs as “fine”
 * is noise. Worse still with the border: `--edge-strong` on white reaches
 * 1.5:1 and would thus run against the 3:1 for UI boundaries — the shipped default would then
 * be permanently “red”. A guard that nags about its own shipped state gets ignored after two
 * days; the same lesson is already in the dark-mode guard.
 *
 * The thresholds follow the **use**, not the feeling: the accent color carries active
 * states, borders and large labels — for that WCAG 1.4.11 demands **3:1**. The text
 * **on** the accent surface is running text and needs **4.5:1**.
 */
export function checkAppearanceContrast(appearance: Appearance | undefined): ContrastFinding[] {
  const befunde: ContrastFinding[] = [];
  if (!appearance) return befunde;

  for (const scheme of ['light', 'dark'] as const) {
    const vars = appearanceToCssVars(appearance, scheme);
    const ramp = NEUTRAL_RAMPS[appearance.neutral ?? 'gray'];
    const surface = geltendeFarbe(vars, '--surface', scheme === 'dark' ? ramp[800]! : '#ffffff');
    if (!surface) continue;

    const pruefe = (key: ContrastFinding['key'], farbe: string | null, required: number) => {
      if (!farbe) return;
      const ratio = contrastRatio(farbe, surface);
      if (ratio === null) return;
      befunde.push({
        key,
        scheme,
        ratio: Math.round(ratio * 10) / 10,
        required,
        ok: ratio >= required,
      });
    };

    // The accent color as text/border on the surface — the classic case “pale house color”.
    const geltenderAkzent = vars['--app-accent'];
    if (geltenderAkzent) {
      // From generation 2, borders, rings and graphics carry the line (ADR 0543), in generation 1 the raw
      // accent (focus ring of the button) — what is checked is what the app actually draws.
      pruefe(
        'accentOnSurface',
        toComparableHex(
          optikGeneration(appearance) >= 2
            ? (vars['--accent-linie'] ?? geltenderAkzent)
            : geltenderAkzent
        ),
        3
      );
      // The accent as text (ADR 0475) — links and tabs in appearance generation 2. It is
      // calculated so that it holds; the check ensures that the calculation does too, on
      // the harder of the two surfaces (card and page background).
      const schrift = toComparableHex(vars['--accent-text']);
      if (schrift) {
        const ratios = stilFlaechen(appearance, scheme)
          .map((f) => contrastRatio(schrift, f))
          .filter((r): r is number => r !== null);
        if (ratios.length > 0) {
          const ratio = Math.min(...ratios);
          befunde.push({
            key: 'accentText',
            scheme,
            ratio: Math.round(ratio * 10) / 10,
            required: AKZENT_SCHRIFT_MINDESTKONTRAST,
            ok: ratio >= AKZENT_SCHRIFT_MINDESTKONTRAST,
          });
        }
      }
      // And the label **on** the accent surface (buttons, active row).
      const gegen = toComparableHex(vars['--accent-contrast']);
      const akzent = toComparableHex(geltenderAkzent);
      if (gegen && akzent) {
        const ratio = contrastRatio(gegen, akzent);
        if (ratio !== null) {
          befunde.push({
            key: 'accentLabel',
            scheme,
            ratio: Math.round(ratio * 10) / 10,
            required: 4.5,
            ok: ratio >= 4.5,
          });
        }
      }
    }
  }
  return befunde;
}

/**
 * Allowed color keywords from config values. Deliberately **small**: the CSS name list has
 * 148 entries, element configurations need a few basic colors and the three
 * special values. Whoever wants more writes a hex value.
 */
const FARB_WOERTER = new Set([
  'transparent',
  'currentcolor',
  'inherit',
  'black',
  'white',
  'gray',
  'grey',
  'silver',
  'red',
  'green',
  'blue',
  'yellow',
  'orange',
  'purple',
  'violet',
  'pink',
  'brown',
  'cyan',
  'teal',
  'magenta',
  'lime',
  'navy',
  'olive',
  'maroon',
  'gold',
  'indigo',
  'salmon',
  'coral',
  'crimson',
  'khaki',
  'tan',
  'beige',
]);

/** Color functions with purely numeric arguments — no `url()`, no `var()`, no `image-set()`. */
const FARB_FUNKTION = /^(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\(\s*[0-9a-z%.,\s/+-]+\)$/i;

/**
 * A color value from an element configuration, checked (ADR 0094).
 *
 * **Why at all:** ADR 0007 drew a strict line for the theme — only validated values travel into the
 * style. At nine places in the page elements (KPI value, status dot,
 * progress bar, kanban edge, timeline, metric group, sparkline, two table formatters)
 * it never applied: there the config value went unchecked into the `style` object. React does set styles via
 * the CSSOM and lets no foreign rules through — but a boundary that does not hold at nine places
 * is no boundary but a story. `null` means “take the default”.
 */
export function safeCssColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!v || v.length > 64) return null;
  if (HEX_COLOR_RE.test(v)) return v;
  if (FARB_WOERTER.has(v.toLowerCase())) return v;
  if (FARB_FUNKTION.test(v)) return v;
  return null;
}

/**
 * A length value from an element configuration (`8px`, `0.5rem`, `50%`, `4px 8px`), checked.
 * Needed for the corner radius of the container — the only field that so far let **free text**
 * into the style.
 */
export function safeCssLength(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!v || v.length > 64) return null;
  const teile = v.split(/\s+/);
  if (teile.length > 4) return null;
  const einzeln = /^-?(?:\d+(?:\.\d+)?|\.\d+)(px|rem|em|%|vh|vw|ch|pt)?$/;
  return teile.every((t) => t === '0' || einzeln.test(t)) ? v : null;
}
