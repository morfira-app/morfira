/**
 * Share of estimated tokens in percent (integer; 0 if nothing was used) — the part
 * of the usage that no provider vouched for (ADR 0180).
 */
export function anteil(b: {
  inputTokens: number;
  outputTokens: number;
  estimatedTokens: number;
}): number {
  const summe = b.inputTokens + b.outputTokens;
  return summe === 0 ? 0 : Math.round((b.estimatedTokens / summe) * 100);
}

/**
 * Share of tokens per origin of the costs in whole percent (ADR 0182) — “provider / price list /
 * no price”. Rounded; without usage everything is 0.
 */
export function herkunftsAnteile(t: { provider: number; price_list: number; none: number }): {
  provider: number;
  price_list: number;
  none: number;
} {
  const summe = t.provider + t.price_list + t.none;
  if (summe === 0) return { provider: 0, price_list: 0, none: 0 };
  const p = (n: number) => Math.round((n / summe) * 100);
  return { provider: p(t.provider), price_list: p(t.price_list), none: p(t.none) };
}

/** An amount in its currency — for small amounts with four decimal places. */
export function betrag(amount: number, currency: string, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      maximumFractionDigits: Math.abs(amount) < 1 ? 4 : 2,
    }).format(amount);
  } catch {
    // A code the browser does not know should not topple the page.
    return `${amount.toFixed(4)} ${currency}`;
  }
}
