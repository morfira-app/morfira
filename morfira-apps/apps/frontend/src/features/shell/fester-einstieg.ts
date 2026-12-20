import { Brain, type LucideIcon } from 'lucide-react';
import type { BestandteilDefinition } from '@morfira/zod-schemas';

import type { AppSwitcherMode } from './AppSwitcherModes.js';
import { BESTANDTEIL_NAME_KEY } from '../shared/app-name.js';

/**
 * **The fixed entry of a built-in part in the shell** (ADR 0453)
 * — today Knowledge. Knowledge is a tool of the users, not an app of the
 * customer: it no longer stands alphabetically between the customer's apps but has its own place in
 * every mode of the app selection, set apart from them. It is visible if the app is in the person's
 * list — the same rule as for every app (`zugaenglicheAppIds`, ADR 0299).
 */

/** The built-in parts that have a fixed entry (`ort: 'einstieg'`). */
export type EinstiegsSchluessel = Extract<BestandteilDefinition, { ort: 'einstieg' }>['schluessel'];

/** Icon and label per entry — complete, otherwise the type fails. */
export const EINSTIEG_DARSTELLUNG: Record<
  EinstiegsSchluessel,
  { icon: LucideIcon; titelKey: string; beschreibungKey: string }
> = {
  wissen: {
    icon: Brain,
    titelKey: BESTANDTEIL_NAME_KEY.wissen,
    beschreibungKey: 'einstieg.wissen.beschreibung',
  },
};

/** The presentation for a key — `undefined` if the built-in part has no fixed entry. */
export function einstiegsDarstellung(
  systemKey: string | null | undefined
): (typeof EINSTIEG_DARSTELLUNG)[EinstiegsSchluessel] | undefined {
  return systemKey && systemKey in EINSTIEG_DARSTELLUNG
    ? EINSTIEG_DARSTELLUNG[systemKey as EinstiegsSchluessel]
    : undefined;
}

/**
 * Where the entry sits per mode of the app selection — **every mode has a place**, and where there
 * is a bar or menu column, it is **at the bottom above “Instanz verwalten”** (Manage instance)
 * (ADR 0472; top left stands the instance's system logo there):
 *
 * - `sidebar` / `sidebar-wide`: at the bottom of the app bar, below the apps and separated from
 *   them by a line, above the instance icon (as a tile or as a row with a name). On the phone the
 *   bar lies in the overlay of the menu button (`mobile-nav.ts`) — the entry with it.
 * - `tabs`: first tab of the header bar, separated from the apps by a line; in the phone overlay
 *   additionally as a row at the bottom of the menu column (the header bar is too narrow there).
 * - `dropdown`: row at the bottom of the menu column above “Instanz verwalten” — **not** in the
 *   list of the selection field, otherwise Knowledge would stand between the apps again.
 * - `none`: row at the bottom of the menu column; without a menu column (no app open) the start
 *   screen carries the entry.
 */
export interface EinstiegsOrt {
  leiste: 'kachel' | 'breit' | null;
  kopf: boolean;
  spalte: 'immer' | 'telefon' | null;
}

export function einstiegsOrt(modus: AppSwitcherMode): EinstiegsOrt {
  switch (modus) {
    case 'sidebar':
      return { leiste: 'kachel', kopf: false, spalte: null };
    case 'sidebar-wide':
      return { leiste: 'breit', kopf: false, spalte: null };
    case 'tabs':
      return { leiste: null, kopf: true, spalte: 'telefon' };
    case 'dropdown':
    case 'none':
      return { leiste: null, kopf: false, spalte: 'immer' };
  }
}
