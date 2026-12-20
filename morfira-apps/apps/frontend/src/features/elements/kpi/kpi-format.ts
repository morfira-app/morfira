/**
 * The value in the language of the interface (ADR 0278). Before, hard-coded English abbreviations: `31.9 K €`
 * on a German page. Up to the million, tile and metric group write the number out (from a thousand without
 * decimal places), above that the short form of the language — “1,2 Mio.”, “2,5 Mrd.” or “1.2M”.
 */
export function formatKpiValue(n: number, locale: string): string {
  if (Math.abs(n) >= 1_000_000) {
    return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(
      n
    );
  }
  return n.toLocaleString(locale, { maximumFractionDigits: Math.abs(n) >= 1_000 ? 0 : 2 });
}
