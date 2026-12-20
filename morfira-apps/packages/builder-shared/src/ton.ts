/**
 * Tones (ADR 0484).
 *
 * A **tone** says how a number or a state is to be read: `kritisch` (act), `warnung`
 * (act soon), `gut` (fine), `info` (for your information), `neutral` (just a value). Until now
 * the meaning stood in three places as fixed color classes — the conditional row formatting
 * (`row-format.ts`), the badge (`formatters.tsx`) and the tile (digit color from thresholds) —,
 * each with its own step and without any relation to the app's dark mode. From look generation 2 on, tile,
 * metrics group, badge, row format and the counter on the tab read the same tokens.
 *
 * **What is here** (pure, without DOM): the tones, their colors light and dark (Tailwind 4 steps —
 * `index.css` declares the same as `--ton-<ton>` and `--ton-<ton>-schrift`, a guard compares
 * both), the style values of the tint, the derivation of a tone from thresholds and the calculations
 * with which the guards check contrast and distinguishability from the accent.
 *
 * **Why the surface is not a token of its own:** the surface of a tone is the base color, mixed
 * at a few percent into the card surface (`color-mix(in oklab, …)`). The card surface belongs to the app (its
 * neutral series sits inline on the wrapper, ADR 0091) and to the color scheme — a token that declared the mix
 * on `:root` would compute with the surface of `:root` instead of the app's. Mixing is therefore done at the
 * consumer (`features/elements/ton.ts` in the frontend); only the fixed colors are declared.
 */

import { hexToOklch, oklchToHex, toComparableHex, contrastRatio } from './appearance.js';

export const TOENE = ['neutral', 'info', 'gut', 'warnung', 'kritisch'] as const;
export type Ton = (typeof TOENE)[number];

/** The tones with a color of their own — `neutral` reads the app's neutral series. */
export const BUNTE_TOENE = ['info', 'gut', 'warnung', 'kritisch'] as const;
export type BunterTon = (typeof BUNTE_TOENE)[number];

export function istTon(wert: unknown): wert is Ton {
  return typeof wert === 'string' && (TOENE as readonly string[]).includes(wert);
}

/**
 * Base color (edge, tint, surface of the symbol) and text color per tone and scheme — the step from
 * Tailwind 4 (`tailwindcss/theme.css`, 4.3.0) and its oklch value, so that the guard can calculate.
 *
 * **Warning is yellow, not amber** (light `yellow-500`, dark `orange-500`): the mockup took
 * `amber-600` and collided with the accent `warm-amber` (`#b45309` light, `#ffb900` dark) —
 * "warning" and "selected" were the same color. Light, yellow separates the tone from the accent by 37° of hue and 24 %
 * of lightness, dark, orange separates it by 36° of hue; yellow would be too close again in dark (`yellow-400`, 92°)
 * to the amber accent (84°). The text color stays in the family and dark enough for
 * 4.5:1 on the tinted surface. Measured in `ton.test.ts` across all six presets.
 */
export const TON_FARBEN: Readonly<
  Record<
    BunterTon,
    Record<'hell' | 'dunkel', { grund: string; schrift: string; stufen: [string, string] }>
  >
> = {
  kritisch: {
    hell: {
      grund: 'oklch(57.7% 0.245 27.325)',
      schrift: 'oklch(50.5% 0.213 27.518)',
      stufen: ['red-600', 'red-700'],
    },
    dunkel: {
      grund: 'oklch(63.7% 0.237 25.331)',
      schrift: 'oklch(80.8% 0.114 19.571)',
      stufen: ['red-500', 'red-300'],
    },
  },
  warnung: {
    hell: {
      grund: 'oklch(79.5% 0.184 86.047)',
      schrift: 'oklch(47.6% 0.114 61.907)',
      stufen: ['yellow-500', 'yellow-800'],
    },
    dunkel: {
      grund: 'oklch(70.5% 0.213 47.604)',
      schrift: 'oklch(83.7% 0.128 66.29)',
      stufen: ['orange-500', 'orange-300'],
    },
  },
  gut: {
    hell: {
      grund: 'oklch(62.7% 0.194 149.214)',
      schrift: 'oklch(44.8% 0.119 151.328)',
      stufen: ['green-600', 'green-800'],
    },
    dunkel: {
      grund: 'oklch(72.3% 0.219 149.579)',
      schrift: 'oklch(87.1% 0.15 154.449)',
      stufen: ['green-500', 'green-300'],
    },
  },
  info: {
    hell: {
      grund: 'oklch(54.6% 0.245 262.881)',
      schrift: 'oklch(48.8% 0.243 264.376)',
      stufen: ['blue-600', 'blue-700'],
    },
    dunkel: {
      grund: 'oklch(62.3% 0.214 259.815)',
      schrift: 'oklch(80.9% 0.105 251.813)',
      stufen: ['blue-500', 'blue-300'],
    },
  },
};

/**
 * The style values of the tint — the fallback values at the consumer
 * are those of "sachlich"; the style control (AP 2.4) sets the tokens
 * `--ton-toenung`/`--ton-kante` differently for "weich". `plakette` applies to badge and tab counter and is the
 * same in both styles (mockup: 12–16 %).
 */
export const TON_STIL = {
  sachlich: { toenung: 7, kante: 3, zeichen: 15, plakette: 14 },
  weich: { toenung: 10, kante: 0, zeichen: 18, plakette: 14 },
} as const;

/** A threshold of the tile: from `value` on `tone` applies (and/or the earlier free color `color`). */
export interface TonSchwelle {
  value: number;
  color?: string;
  tone?: string;
}

/**
 * The tone from thresholds — the same rule as the color (`thresholdColor`): the highest
 * threshold that the value reaches wins. Only thresholds **with** `tone` count; a threshold with only `color`
 * keeps coloring the digit (existing data) and sets no tone. `null` if no tone threshold applies.
 */
export function tonAusSchwellen(
  wert: number,
  schwellen: readonly TonSchwelle[] | undefined
): Ton | null {
  if (!Array.isArray(schwellen) || !Number.isFinite(wert)) return null;
  const mitTon = schwellen.filter(
    (s): s is TonSchwelle & { tone: Ton } =>
      !!s && typeof s.value === 'number' && Number.isFinite(s.value) && istTon(s.tone)
  );
  const sortiert = [...mitTon].sort((a, b) => b.value - a.value);
  for (const s of sortiert) {
    if (wert >= s.value) return s.tone;
  }
  return null;
}

/**
 * The tone that applies: the one from the thresholds, otherwise the fixed one (`tone`), otherwise none. An unknown
 * fixed value does not count.
 */
export function geltenderTon(
  wert: number,
  fest: unknown,
  schwellen: readonly TonSchwelle[] | undefined
): Ton | null {
  return tonAusSchwellen(wert, schwellen) ?? (istTon(fest) ? fest : null);
}

/**
 * The tone of the counter on the tab (`tabs[].countTone`): it applies only as long as the counter counts something.
 * "0 Mängel" in red would mean "it's burning here" — the zero stays neutral. A counter from an expression
 * that is not a number carries the tone as set.
 */
export function zaehlerTon(text: string, ton: unknown): Ton | null {
  if (!istTon(ton) || ton === 'neutral') return null;
  const zahl = Number(text.replace(/[^\d,.-]/g, '').replace(',', '.'));
  if (text.trim() !== '' && /\d/.test(text) && Number.isFinite(zahl) && zahl === 0) return null;
  return ton;
}

// ── Calculations for the guards ────────────────────────────────────────────────────────────────

function oklab(hex: string): [number, number, number] | null {
  const o = hexToOklch(hex);
  if (!o) return null;
  const h = (o.h * Math.PI) / 180;
  return [o.l, o.c * Math.cos(h), o.c * Math.sin(h)];
}

/**
 * `color-mix(in oklab, a <percent>%, b)` recomputed — that is how the browser mixes the tone surface. Result
 * as hex (for `contrastRatio`), `null` on unreadable input.
 */
export function mischeOklab(a: string, b: string, prozentA: number): string | null {
  const ha = toComparableHex(a);
  const hb = toComparableHex(b);
  if (!ha || !hb) return null;
  const la = oklab(ha);
  const lb = oklab(hb);
  if (!la || !lb) return null;
  const t = prozentA / 100;
  const L = la[0] * t + lb[0] * (1 - t);
  const A = la[1] * t + lb[1] * (1 - t);
  const B = la[2] * t + lb[2] * (1 - t);
  const C = Math.sqrt(A * A + B * B);
  let H = (Math.atan2(B, A) * 180) / Math.PI;
  if (H < 0) H += 360;
  return oklchToHex(`oklch(${(L * 100).toFixed(4)}% ${C.toFixed(5)} ${H.toFixed(3)})`);
}

/** Contrast of the tone text on the tone surface (base color mixed at `prozent` into `flaeche`). */
export function tonKontrast(
  ton: BunterTon,
  schema: 'hell' | 'dunkel',
  flaeche: string,
  prozent: number
): number | null {
  const f = TON_FARBEN[ton][schema];
  const gemischt = mischeOklab(f.grund, flaeche, prozent);
  const schrift = toComparableHex(f.schrift);
  if (!gemischt || !schrift) return null;
  return contrastRatio(schrift, gemischt);
}

/** From this hue distance (degrees, OKLCH) or lightness distance a tone counts as separated from the accent. */
export const TON_AKZENT_MIN_FARBTON = 25;
export const TON_AKZENT_MIN_HELLIGKEIT = 0.15;

/**
 * Is the base color of a tone distinguishable from the app's accent? Criterion (ADR 0484): hue distance
 * in OKLCH ≥ 25° **or** lightness distance ≥ 0.15. Independently of that, every colored tone carries a symbol
 * (icon) and a read-aloud text — color is never the only carrier of the meaning.
 */
export function tonVomAkzentGetrennt(
  ton: BunterTon,
  schema: 'hell' | 'dunkel',
  akzent: string
): { farbton: number; helligkeit: number; getrennt: boolean } | null {
  const a = toComparableHex(akzent);
  const t = toComparableHex(TON_FARBEN[ton][schema].grund);
  if (!a || !t) return null;
  const oa = hexToOklch(a);
  const ot = hexToOklch(t);
  if (!oa || !ot) return null;
  const d = Math.abs(oa.h - ot.h) % 360;
  const farbton = d > 180 ? 360 - d : d;
  const helligkeit = Math.abs(oa.l - ot.l);
  return {
    farbton,
    helligkeit,
    getrennt: farbton >= TON_AKZENT_MIN_FARBTON || helligkeit >= TON_AKZENT_MIN_HELLIGKEIT,
  };
}
