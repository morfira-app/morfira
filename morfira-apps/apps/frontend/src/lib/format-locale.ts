import { create } from 'zustand';
import { useTranslation } from 'react-i18next';
import i18n from 'i18next';

/**
 * How dates, numbers and amounts look (ADR 0590): the interface language plus the region of the
 * instance. `en` + `DE` → `en-DE`: English words, German date order and decimal comma. The language
 * alone (`en`) would mean US formats for a German company; a fixed `de-DE` would show German formats
 * to everyone. Every formatting call in the frontend takes its locale from here.
 */

/** Region and currency of the instance, as the server reports them with the branding. */
interface RegionalState {
  /** ISO 3166-1 alpha-2, e.g. `DE`. */
  region: string;
  /** ISO 4217, e.g. `EUR`. */
  currency: string;
  setRegional: (next: {
    region?: string | null | undefined;
    currency?: string | null | undefined;
  }) => void;
}

/**
 * Until the server answers: the region of the browser if it names one, else `DE`; `EUR`. The shell
 * replaces both as soon as the branding arrives — a first render in the browser's region is closer
 * to the truth than a fixed guess.
 */
function browserRegion(): string {
  if (typeof navigator === 'undefined') return 'DE';
  const tag = navigator.language ?? '';
  const region = tag.split('-')[1]?.toUpperCase();
  return region && /^[A-Z]{2}$/.test(region) ? region : 'DE';
}

export const useRegionalStore = create<RegionalState>((set) => ({
  region: browserRegion(),
  currency: 'EUR',
  setRegional: ({ region, currency }) =>
    set((s) => ({
      region: region && /^[A-Z]{2}$/.test(region) ? region : s.region,
      currency: currency && /^[A-Z]{3}$/.test(currency) ? currency : s.currency,
    })),
}));

/** Pure: interface language plus region → the locale for `Intl` (`en` + `DE` → `en-DE`). */
export function toFormatLocale(language: string, region: string): string {
  const lang = (language || 'de').slice(0, 2).toLowerCase();
  return `${lang}-${region}`;
}

/** For code outside React components (helpers, stores): the current formatting locale. */
export function currentFormatLocale(): string {
  return toFormatLocale(i18n.language, useRegionalStore.getState().region);
}

/** For code outside React components: the currency of amounts without one of their own. */
export function currentCurrency(): string {
  return useRegionalStore.getState().currency;
}

/**
 * For components: the formatting locale and the currency. Re-renders when the language or the
 * region changes.
 */
export function useFormatLocale(): { locale: string; currency: string } {
  const { i18n: inst } = useTranslation();
  const region = useRegionalStore((s) => s.region);
  const currency = useRegionalStore((s) => s.currency);
  return { locale: toFormatLocale(inst.language, region), currency };
}
