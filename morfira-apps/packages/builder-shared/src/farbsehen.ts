/**
 * Color distance as people see it — also with red or green weakness (ADR 0495).
 * Pure, without DOM; used by the chart series (`appearance.ts`) and its guard.
 *
 * Distance = Euclidean distance in OKLab × 100 (“ΔE”). The color vision deficiency is simulated by the matrices of
 * Machado, Oliveira & Fernandes (2009, “A Physiologically-based Model for Simulation of Color Vision
 * Deficiency”), severity 1.0, applied to linear sRGB. Thresholds against which the series is measured:
 * deficient vision ≥ 8 (below that confusable), normal ≥ 15.
 */

/** Machado 2009, severity 1.0 — protanopia (red-blind) and deuteranopia (green-blind). */
const MACHADO = {
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
} as const;

export type Fehlsichtigkeit = keyof typeof MACHADO;

/** From this distance two colors count as distinguishable under red/green weakness. */
export const FEHLSICHTIG_MINDESTABSTAND = 8;
/** From this distance two colors count as easily distinguishable under normal vision. */
export const NORMAL_MINDESTABSTAND = 15;

/** `#rrggbb` (as `toComparableHex` returns it) → linear sRGB; anything else is `null`. */
function linear(hex: string): [number, number, number] | null {
  const h = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : null;
  if (!h) return null;
  return [1, 3, 5].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
}

function oklab([r, g, b]: readonly [number, number, number]): [number, number, number] {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function gesehen(hex: string, art?: Fehlsichtigkeit): [number, number, number] | null {
  const rgb = linear(hex);
  if (!rgb) return null;
  if (!art) return oklab(rgb);
  const M = MACHADO[art];
  const zeile = (z: readonly number[]) =>
    Math.max(0, Math.min(1, z[0]! * rgb[0] + z[1]! * rgb[1] + z[2]! * rgb[2]));
  return oklab([zeile(M[0]), zeile(M[1]), zeile(M[2])]);
}

/**
 * ΔE (OKLab × 100) between two colors `#rrggbb` — under normal vision or simulated. `null` for a
 * different notation (before `toComparableHex`).
 */
export function farbabstand(a: string, b: string, art?: Fehlsichtigkeit): number | null {
  const x = gesehen(a, art);
  const y = gesehen(b, art);
  if (!x || !y) return null;
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

/** The smaller distance under red and green weakness. */
export function fehlsichtigerAbstand(a: string, b: string): number | null {
  const p = farbabstand(a, b, 'protan');
  const d = farbabstand(a, b, 'deutan');
  return p === null || d === null ? null : Math.min(p, d);
}

/** Are two colors distinguishable for everyone (normal ≥ 15, red/green weak ≥ 8)? */
export function unterscheidbar(a: string, b: string): boolean {
  return (
    (farbabstand(a, b) ?? 0) >= NORMAL_MINDESTABSTAND &&
    (fehlsichtigerAbstand(a, b) ?? 0) >= FEHLSICHTIG_MINDESTABSTAND
  );
}
