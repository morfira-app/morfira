export interface Threshold {
  value: number;
  color: string;
}

/**
 * Picks the colour of the highest threshold whose `value` the input reaches (descending match).
 * Shared by KPI, gauge and progress elements. Returns `fallback` when no threshold applies.
 */
export function thresholdColor(
  value: number,
  thresholds: Threshold[] | undefined,
  fallback = '#111827'
): string {
  if (!thresholds?.length) return fallback;
  const sorted = [...thresholds].sort((a, b) => b.value - a.value);
  for (const t of sorted) {
    if (value >= t.value) return t.color;
  }
  return fallback;
}
