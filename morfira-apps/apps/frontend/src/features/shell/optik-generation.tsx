import { createContext, useContext, type ReactNode } from 'react';
import { OPTIK_GENERATION_GRUND, optikGeneration, type Appearance } from '@morfira/builder-shared';

/**
 * The appearance generation on the app wrapper (ADR 0474) — the **one** access for everything that
 * later hangs on it.
 *
 * It lies in two places because two kinds of consumers need it:
 *
 * - **Attribute** `data-optik-generation` on the wrapper — for tokens and CSS. What is meant: set
 *   values as custom properties **on the element with the attribute**
 *   (`[data-optik-generation='2'] { --x: … }`), which then inherit from the nearest ancestor like any
 *   variable. A descendant selector (`[data-optik-generation='2'] .x`) would also hit under an inner
 *   area with generation 1 — the editor frame in the Administration and the screen preview are
 *   nested exactly like that. Use token names of your own: the appearance tokens (`--surface` …)
 *   stand inline on the wrapper and beat every rule on the attribute (ADR 0474).
 * - **React context** via {@link useOptikGeneration} — for behavior (defaults of a table, a
 *   heading that the wrapper renders). Without a provider {@link OPTIK_GENERATION_GRUND} applies:
 *   a component outside an app (administration screen, test) takes the old path.
 *
 * It is never read raw from `meta.theme.generation` but via this context — otherwise every place
 * would decide for itself what a missing or unknown value means.
 */

const OptikGenerationKontext = createContext<number>(OPTIK_GENERATION_GRUND);
// Named so that developer tools (and the measurement of the zero deviation) find the provider.
OptikGenerationKontext.displayName = 'OptikGeneration';

/** The generation that applies at this place (without a provider: 1). */
export function useOptikGeneration(): number {
  return useContext(OptikGenerationKontext);
}

/**
 * `true` if at least generation `ab` applies — the form in which a default hangs on a generation:
 * `const fuellen = useOptikAb(2) && opts.layoutMode === undefined`.
 */
export function useOptikAb(ab: number): boolean {
  return useOptikGeneration() >= ab;
}

/** The attribute for the wrapper — always written out, also for 1 (nested areas). */
export function optikGenerationAttribut(generation: number): { 'data-optik-generation': string } {
  return { 'data-optik-generation': String(generation) };
}

/**
 * Provides the generation for everything below. Renders **no** element of its own — the attribute
 * is set by the caller on its already existing root element ({@link optikGenerationAttribut}),
 * so that no additional box shifts the layout.
 */
export function OptikGenerationBereich({
  generation,
  children,
}: {
  generation: number;
  children: ReactNode;
}) {
  return (
    <OptikGenerationKontext.Provider value={generation}>{children}</OptikGenerationKontext.Provider>
  );
}

/**
 * The generation on the shell wrapper: the app's — **except in administration mode**
 * (`/<app>/admin/…`, `/admin-global/…`, page editor), there 1. The administration screens are
 * tools of the platform, not pages of the app; they should not change with an app's look (the same
 * boundary as the released stylesheet, ADR 0095). The page editor sets the app's generation again
 * on its work surface, so that one sees there what the page will show.
 *
 * Built-in parts (Core administration, Knowledge) need no special case here: their bundle carries
 * no generation, and every write path to their theme is locked (ADR 0450) — they stay at 1
 * until their bundle says otherwise (guard: `optik-generation-bestandteile.test.ts`).
 */
export function shellOptikGeneration(
  verwaltung: boolean,
  appTheme: Pick<Appearance, 'generation'> | undefined
): number {
  if (verwaltung) return OPTIK_GENERATION_GRUND;
  return optikGeneration(appTheme);
}

/**
 * The page ground from appearance generation 2 on (ADR 0479): the token `--seitengrund`, fallback
 * `--surface-sunken` — the same value that generation 1 paints via `bg-surface-sunken`. The
 * section card stands out from it; the style control (AP 2.4) sets the token for “weich” (soft).
 * Read by shell, public view, editor preview and appearance preview.
 */
export const SEITENGRUND = 'bg-[var(--seitengrund,var(--surface-sunken))]';
