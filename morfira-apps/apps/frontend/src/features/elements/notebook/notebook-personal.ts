import { api } from '../../../lib/api-client.js';

/**
 * Favorites and “Zuletzt geöffnet” (recently opened) of the notebook (ADR 0520) — per person and element.
 *
 * Stored through the personal element layout (ADR 0075): server-side, so the same on every
 * device, and already there on the first render with the page load. The whole state is written,
 * debounced.
 */
export interface NotebookPersonal {
  favorites: string[];
  recent: string[];
  /**
   * Which quick accesses stand above the sections and whether they are expanded.
   * By default: favorites as **one collapsed row** — a set star
   * should have a visible consequence (E2) —, “Zuletzt geöffnet” off and collapsed (E1). Per person on the
   * server, so the same on every device (E6).
   */
  view: NotebookQuickView;
  /**
   * The last chosen section (`null` = top level, `undefined` = never chosen) — the
   * next time it is opened, you stand there again (L8), on every device.
   */
  section?: string | null;
  /** Sections and pages hidden so that the page has the width (L9). */
  navHidden: boolean;
}

export type QuickList = 'favorites' | 'recent';
export type NotebookQuickView = Record<QuickList, { show: boolean; open: boolean }>;

export const DEFAULT_VIEW: NotebookQuickView = {
  favorites: { show: true, open: false },
  recent: { show: false, open: false },
};

export const MAX_RECENT = 8;
export const MAX_FAVORITES = 50;

const istKennung = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);

/** Read the stored state — foreign or broken entries are dropped (pure). */
export function readPersonal(layout: Record<string, unknown> | undefined): NotebookPersonal {
  const liste = (v: unknown, max: number) =>
    Array.isArray(v) ? [...new Set(v.filter(istKennung))].slice(0, max) : [];
  const ansicht = (layout?.['view'] ?? {}) as Record<string, unknown>;
  const schalter = (art: QuickList) => {
    const v = (ansicht[art] ?? {}) as Record<string, unknown>;
    const vorgabe = DEFAULT_VIEW[art];
    return {
      show: typeof v['show'] === 'boolean' ? v['show'] : vorgabe.show,
      open: typeof v['open'] === 'boolean' ? v['open'] : vorgabe.open,
    };
  };
  const abschnitt = layout?.['section'];
  return {
    favorites: liste(layout?.['favorites'], MAX_FAVORITES),
    recent: liste(layout?.['recent'], MAX_RECENT),
    view: { favorites: schalter('favorites'), recent: schalter('recent') },
    ...(abschnitt === null || (typeof abschnitt === 'string' && abschnitt.length <= 500)
      ? { section: abschnitt }
      : {}),
    navHidden: layout?.['navHidden'] === true,
  };
}

/** Remember the chosen section (pure). Unchanged ⇒ the same object. */
export function rememberSection(state: NotebookPersonal, section: string | null): NotebookPersonal {
  return state.section === section ? state : { ...state, section };
}

/** Hide or show the navigation (pure). */
export function setNavHidden(state: NotebookPersonal, hidden: boolean): NotebookPersonal {
  return state.navHidden === hidden ? state : { ...state, navHidden: hidden };
}

/** Show or hide a quick access, or expand or collapse it (pure). */
export function setQuickView(
  state: NotebookPersonal,
  art: QuickList,
  change: Partial<{ show: boolean; open: boolean }>
): NotebookPersonal {
  const alt = state.view[art];
  const neu = { ...alt, ...change };
  if (neu.show === alt.show && neu.open === alt.open) return state;
  return { ...state, view: { ...state.view, [art]: neu } };
}

/** Put a page at the start of “Zuletzt geöffnet” (pure). Unchanged ⇒ the same object. */
export function pushRecent(state: NotebookPersonal, id: string): NotebookPersonal {
  if (state.recent[0] === id) return state;
  return { ...state, recent: [id, ...state.recent.filter((x) => x !== id)].slice(0, MAX_RECENT) };
}

export function toggleFavorite(state: NotebookPersonal, id: string): NotebookPersonal {
  const favorites = state.favorites.includes(id)
    ? state.favorites.filter((x) => x !== id)
    : [...state.favorites, id].slice(-MAX_FAVORITES);
  return { ...state, favorites };
}

export interface PersonalTarget {
  appId: number;
  pageId: number;
  elementId: number;
}

const adresse = (t: PersonalTarget) =>
  `/api/apps/${t.appId}/pages/${t.pageId}/elements/${t.elementId}/layout`;

/**
 * Which keys changed between two states (pure) — only they go to the server.
 * The JSON form is compared: a newly built but equal array is not a change.
 */
export function changedKeys(
  alt: NotebookPersonal,
  neu: NotebookPersonal
): Partial<NotebookPersonal> {
  const out: Record<string, unknown> = {};
  const schluessel = new Set([...Object.keys(alt), ...Object.keys(neu)]);
  for (const k of schluessel) {
    const a = (alt as unknown as Record<string, unknown>)[k];
    const n = (neu as unknown as Record<string, unknown>)[k];
    if (n !== undefined && JSON.stringify(a) !== JSON.stringify(n)) out[k] = n;
  }
  return out as Partial<NotebookPersonal>;
}

interface Ausstehend {
  target: PersonalTarget;
  patch: Record<string, unknown>;
  timer: ReturnType<typeof setTimeout>;
}
const ausstehend = new Map<number, Ausstehend>();

function senden(elementId: number): void {
  const a = ausstehend.get(elementId);
  if (!a) return;
  clearTimeout(a.timer);
  ausstehend.delete(elementId);
  // `merge`: only the changed keys, the server introduces them (Apps ADR 0535). A second tab
  // with an older state thus no longer resets what it did not change at all.
  void api
    .put(adresse(a.target), { state: a.patch, merge: true })
    .catch(() =>
      console.warn('[notebook] Persönliche Einstellungen konnten nicht gespeichert werden')
    );
}

/**
 * Save a change debounced — collected per element, only the changed keys. A
 * failure does not disturb the page; it only does not survive reloading.
 */
export function savePersonal(
  target: PersonalTarget,
  alt: NotebookPersonal,
  neu: NotebookPersonal,
  delayMs = 800
): void {
  const aenderung = changedKeys(alt, neu);
  if (Object.keys(aenderung).length === 0) return;
  const vorher = ausstehend.get(target.elementId);
  if (vorher) clearTimeout(vorher.timer);
  ausstehend.set(target.elementId, {
    target,
    patch: { ...(vorher?.patch ?? {}), ...aenderung },
    timer: setTimeout(() => senden(target.elementId), delayMs),
  });
}

/** Send what is pending immediately — when the tab goes to the background, so that the other one sees it. */
export function flushPersonal(elementId: number): void {
  senden(elementId);
}

/** Is something still unsent ready for the element? Then the server state would be older than the own. */
export function hasPendingPersonal(elementId: number): boolean {
  return ausstehend.has(elementId);
}

/** Fetch the state from the server — on returning to the tab (ADR 0535). */
export async function loadPersonal(target: PersonalTarget): Promise<NotebookPersonal> {
  const res = await api.get<{ data: { state: Record<string, unknown> | null } }>(adresse(target));
  return readPersonal(res.data.state ?? undefined);
}
