import {
  ENTFALLENE_SEITEN,
  bestandteilOrteDesEintrags,
  bestandteilSeitenOrt,
} from '@morfira/zod-schemas';

import { eintragsZiel, verwaltungsEintrag } from './register.js';

/**
 * **Tab aliases** (ADR 0461):
 * where a `?tab=` leads that its entry does not (or no longer) have.
 *
 * Until here an unknown tab silently fell back to the first (ADR 0098). That stayed right for
 * typos, but was wrong for tabs that have **moved**: a bookmark on “KI-Betrieb › Zustand” landed,
 * after a move, under “Betrieb” on the Core overview, without a hint. An alias instead redirects to
 * the new location, with `replace` (`AdminTabs`): browser back goes behind the old address, not back
 * to it and thus not into a loop.
 *
 * Two sources, both without copying:
 *
 * 1. **Pages of a built-in part** are derived from the outline (`BESTANDTEIL_SEITEN_ORTE`):
 *    if an entry shows pages of a built-in part, it knows the slugs of all pages of that
 *    built-in part; one that stands elsewhere leads there. A move is thus **one** line in the
 *    outline — the old address follows by itself.
 * 2. **Fixed aliases** for everything else: renamed tabs, tabs that exist only temporarily.
 *
 * An alias applies only if the entry **currently does not have** the tab — so a tab that exists
 * temporarily (the open setup) can carry an alias for the time afterwards. Guard:
 * `reiter-aliasse.test.tsx` (every address that existed in ADR 0461 leads to a tab that exists;
 * no target is itself an alias; redirect with `replace`).
 */

/** A tab of an Administration entry: registry key and `?tab=`. */
export interface ReiterAdresse {
  eintrag: string;
  tab: string;
}

export interface ReiterAlias {
  von: ReiterAdresse;
  nach: ReiterAdresse;
}

export const REITER_ALIASSE: readonly ReiterAlias[] = [
  // The completed setup is no longer a tab but a row in the operations check. As long as it is
  // open, it stands under “Zustand” (health) and the alias rests.
  { von: { eintrag: 'operations', tab: 'setup' }, nach: { eintrag: 'operations', tab: 'check' } },
  // The cross-app LLM connections stand under “KI & Wissen › KI-Modelle” (ADR 0462). On the
  // “Diese App” level (`integrations`) the tab `llm` stays — the alias applies only to the instance.
  {
    von: { eintrag: 'connections', tab: 'llm' },
    nach: { eintrag: 'ai-models', tab: 'connections' },
  },
];

/**
 * The target of a tab that `eintrag` does not have — `null` if there is no alias (then the first
 * tab applies).
 */
export function reiterAlias(eintrag: string, tab: string): ReiterAdresse | null {
  const fest = REITER_ALIASSE.find((a) => a.von.eintrag === eintrag && a.von.tab === tab);
  if (fest) return fest.nach;
  const bestandteile = new Set(bestandteilOrteDesEintrags(eintrag).map((o) => o.bestandteil));
  for (const bestandteil of bestandteile) {
    const ort = bestandteilSeitenOrt(bestandteil, tab);
    if (ort && !(ort.eintrag === eintrag && ort.reiter === tab)) {
      return { eintrag: ort.eintrag, tab: ort.reiter };
    }
    // A dropped page (ADR 0465: “Kontakte” (contacts)) leads to where its question is answered today.
    const weg = ENTFALLENE_SEITEN[`${bestandteil}:${tab}`];
    if (weg) return { eintrag: weg.eintrag, tab: weg.reiter };
  }
  return null;
}

/**
 * The address (without search part) for the target of an alias, seen from `vonEintrag`: `.` in the
 * same entry, otherwise the address of the target entry from the registry. `null` if the entry does
 * not exist or needs an app that the address does not name.
 */
export function reiterZiel(
  ziel: ReiterAdresse,
  vonEintrag: string,
  appSlug: string | null
): string | null {
  if (ziel.eintrag === vonEintrag) return '.';
  const eintrag = verwaltungsEintrag(ziel.eintrag);
  return eintrag ? eintragsZiel(eintrag, appSlug) : null;
}
