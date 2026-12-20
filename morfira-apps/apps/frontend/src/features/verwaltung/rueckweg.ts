import { create } from 'zustand';
import type { Application } from '@morfira/types';

import { pickStartApp } from '../shell/start-app.js';

/**
 * The return path from the instance level (ADR 0434, decision E3).
 *
 * Since the instance level no longer carries an app in the address (`/admin-global/…`), the address
 * no longer knows which app someone came from. “Zurück zu ⟨App⟩” (back to ⟨app⟩) and “Diese App” in
 * the switch need it nonetheless — so the shell remembers the **last opened app**. That is the one
 * state of the mode; which mode applies still follows from the address alone (`modus.ts`).
 *
 * **Remembered per tab (`sessionStorage`), not per browser.** Two tabs with different apps are
 * different places of work: if tab A (Elektro) goes to the instance level, “Zurück” should lead to
 * Elektro even if tab B has meanwhile opened the roofer — with `localStorage` the tab that wrote
 * last would win. A reload keeps the app (the same session of the tab), logout empties the storage
 * (`auth-store`), and a fresh tab with a deep link came from no app: then the return path leads to
 * the start app like the start page itself (ADR 0352). Model: “Ansehen als” (view as;
 * `ansicht-store.ts`) also remembers per tab.
 *
 * What is remembered is the **ID**, not the slug: a renamed app (ADR 0269) remains the same.
 */
const SCHLUESSEL = 'morfira-verwaltung-app';

function lese(): number | null {
  try {
    const roh = sessionStorage.getItem(SCHLUESSEL);
    const id = roh === null ? NaN : Number(roh);
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

function schreibe(appId: number): void {
  try {
    sessionStorage.setItem(SCHLUESSEL, String(appId));
  } catch {
    // Without storage (blocked, private window) the remembered value holds until reload — in state.
  }
}

interface GemerkteAppState {
  /** The last opened app of this tab — `null` if the tab has not been in any yet. */
  appId: number | null;
  merke: (appId: number) => void;
}

export const useGemerkteApp = create<GemerkteAppState>((set, get) => ({
  appId: lese(),
  merke: (appId) => {
    if (get().appId === appId) return;
    schreibe(appId);
    set({ appId });
  },
}));

/** The app the return path leads to — with name, because the address of the instance level does not name it. */
export interface RueckApp {
  slug: string;
  name: string;
  /** Flag of a built-in part — the UI names it with its product name (ADR 0454). */
  systemKey?: string;
  /** Where it comes from — the address, the memory of this tab, or the start app. */
  quelle: 'adresse' | 'gemerkt' | 'start';
}

/**
 * Where “Zurück” (back) and “Diese App” lead — pure, so that every fallback step can be tested:
 *
 * 1. the app of the address (app pages and the “Diese App” level);
 * 2. the remembered app — only if it is in `apps`: the list comes from the server and contains only
 *    what the person may open, so a deleted or revoked app drops out;
 * 3. the start app (`pickStartApp`, ADR 0352);
 * 4. none — then “Zurück” leads to the start page, and “Diese App” is not selectable.
 *
 * Remembered app and start app come from `anwender` (users) — the users' apps without the Core
 * administration (ADR 0452): whoever last had its app administration open should not go “back to”
 * an app that does not exist in the bar when leaving the instance level. Knowledge belongs to it
 * (ADR 0453): whoever went from Knowledge to the instance level comes back there. Without a setting
 * the start app falls back to the customer's first app, never to Knowledge (`pickStartApp`). If the
 * argument is missing, `apps` applies.
 */
export function rueckwegApp(
  ort: { adresse: string | null; gemerkt: number | null; startApp: number | null | undefined },
  apps: readonly Application[],
  anwender: readonly Application[] = apps
): RueckApp | null {
  if (ort.adresse) {
    const app = apps.find((a) => a.slug === ort.adresse);
    return {
      slug: ort.adresse,
      name: app?.name ?? ort.adresse,
      ...(app?.systemKey ? { systemKey: app.systemKey } : {}),
      quelle: 'adresse',
    };
  }
  const gemerkt = ort.gemerkt === null ? undefined : anwender.find((a) => a.id === ort.gemerkt);
  if (gemerkt)
    return {
      slug: gemerkt.slug,
      name: gemerkt.name,
      ...(gemerkt.systemKey ? { systemKey: gemerkt.systemKey } : {}),
      quelle: 'gemerkt',
    };
  const start = pickStartApp(ort.startApp, anwender);
  return start
    ? {
        slug: start.slug,
        name: start.name,
        ...(start.systemKey ? { systemKey: start.systemKey } : {}),
        quelle: 'start',
      }
    : null;
}
