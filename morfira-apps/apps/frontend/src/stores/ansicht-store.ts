import { create } from 'zustand';
import { useAuthStore } from './auth-store.js';

/**
 * “Ansehen als Rolle” (view as role; ADR 0334): an app manager or admin sees the app as a role
 * sees it. For this the browser sends only a header (`X-Ansicht-Als`) — menu, pages, visibility and
 * level are computed by the server, which blocks everything that writes. Here only **which** preview is running.
 *
 * Remembered per tab (`sessionStorage`): a reload stays in the preview, a new tab does not.
 */
export interface Ansicht {
  appId: number;
  /** Name of the role (the key, not the label). */
  rolle: string;
  /** Label for the banner. */
  label: string;
  /** “Ansehen als Person” (ADR 0629): a member of the role whose own rows the preview shows. */
  person?: string;
}

interface AnsichtState {
  ansicht: Ansicht | null;
  starte: (ansicht: Ansicht) => void;
  beende: () => void;
}

const SCHLUESSEL = 'morfira-ansicht-als';

function lese(): Ansicht | null {
  try {
    const roh = sessionStorage.getItem(SCHLUESSEL);
    const a = roh ? (JSON.parse(roh) as Partial<Ansicht>) : null;
    return a && typeof a.appId === 'number' && typeof a.rolle === 'string'
      ? {
          appId: a.appId,
          rolle: a.rolle,
          label: a.label ?? a.rolle,
          ...(typeof a.person === 'string' && a.person ? { person: a.person } : {}),
        }
      : null;
  } catch {
    return null;
  }
}

function schreibe(a: Ansicht | null): void {
  try {
    if (a) sessionStorage.setItem(SCHLUESSEL, JSON.stringify(a));
    else sessionStorage.removeItem(SCHLUESSEL);
  } catch {
    // Without storage the preview simply ends with the reload.
  }
}

export const useAnsichtStore = create<AnsichtState>((set) => ({
  ansicht: lese(),
  starte: (ansicht) => {
    schreibe(ansicht);
    set({ ansicht });
  },
  beende: () => {
    schreibe(null);
    set({ ansicht: null });
  },
}));

/** The header for every request while a preview is running — the server applies it only to its app. */
export function ansichtKopf(): Record<string, string> {
  const a = useAnsichtStore.getState().ansicht;
  if (!a) return {};
  const person = a.person ? `@${encodeURIComponent(a.person)}` : '';
  return { 'X-Ansicht-Als': `${a.appId}:${encodeURIComponent(a.rolle)}${person}` };
}

/**
 * Admin as the UI should show it: in the preview even the admin is only the role —
 * no cogwheel, no Administration, no admin branches in the page. The server draws the boundary; this
 * here keeps the UI honest.
 */
export function useIstAdmin(): boolean {
  const isAdmin = useAuthStore((s) => s.user?.isAdmin ?? false);
  const inVorschau = useAnsichtStore((s) => s.ansicht !== null);
  return isAdmin && !inVorschau;
}

/** The same outside of React (query functions). */
export function istAdminJetzt(): boolean {
  return (
    (useAuthStore.getState().user?.isAdmin ?? false) && useAnsichtStore.getState().ansicht === null
  );
}
