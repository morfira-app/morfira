/**
 * Grid of the metric group (pure): as many columns as configured, as long as every tile
 * stays at least `minRem` wide — below that the row wraps.
 *
 * Before, `repeat(n, …)` applied rigidly: on the phone four tiles stood in 342 px, and the
 * labels read as “Nicht …” and “Verw…” (visual check of the Knowledge app, 2026-10-02).
 * The gap (`gap-3` = 0.75 rem) is accounted for, otherwise only n−1 fit on the desktop.
 */
export function metricGridTemplate(cols: number, minRem = 8): string {
  const n = Math.max(1, Math.floor(cols));
  return `repeat(auto-fit, minmax(max(${minRem}rem, calc((100% - ${n - 1} * 0.75rem) / ${n})), 1fr))`;
}
