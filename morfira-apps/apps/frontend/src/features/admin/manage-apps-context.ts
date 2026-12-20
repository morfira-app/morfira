import { createContext, useContext } from 'react';
import type { Application } from '@morfira/types';

/**
 * The shared state of the “Apps verwalten” (manage apps) page.
 *
 * The three tabs (Apps · Versions · Factory state) have been their own components behind
 * `AdminTabs` since ADR 0098 — before, they were branches of **one** component with a shared `useState`. Two
 * things they still have to share: the app list (otherwise the same query three times) and the
 * selection of which app is currently being viewed (otherwise you lose it when switching from “Versionen”
 * to “Werkszustand”). `AdminTabs` passes no props through — hence via the context.
 */
export interface ManageAppsScope {
  apps: Application[];
  isLoading: boolean;
  /** The app viewed in “Versionen” (versions)/“Werkszustand” (factory state); `null` = the first in the list. */
  selectedAppId: number | null;
  setSelectedAppId: (id: number | null) => void;
  /** Reload the app list and runtime view (nav/switcher). */
  invalidate: () => void;
}

export const ManageAppsContext = createContext<ManageAppsScope | null>(null);

export function useManageApps(): ManageAppsScope {
  const scope = useContext(ManageAppsContext);
  // Without a provider every display would be a lie (empty list instead of “not loaded yet”) — better to be loud.
  if (!scope) throw new Error('useManageApps must be used inside AdminApps');
  return scope;
}
