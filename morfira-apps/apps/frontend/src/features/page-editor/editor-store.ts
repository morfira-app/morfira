import { create } from 'zustand';
import { temporal } from 'zundo';
import type { PageMeta, PageLayout, PageElement, DataSource, LayoutItem } from '@morfira/types';
import { api } from '../../lib/api-client.js';
import type { AdminPageResponse } from '@morfira/types';
import { widthToEdge } from './layout-geometry.js';
import {
  ausLayouts,
  elternVon,
  faecher,
  faecherPatch,
  freieZeile,
  istContainer,
  kindEinfuegen,
  kinderAustragen,
  nachkommen,
  type KindOrt,
} from './container-bearbeiten.js';

import type { EditorDraft } from './editor-draft.js';

// Elements in the editor may have negative IDs (unsaved new elements)
export type EditorElement = Omit<PageElement, 'initialData'>;

export type Breakpoint = 'default' | 'tablet' | 'mobile';

/** Live geometry of an in-progress drag/resize — drives the alignment guides. */
export interface ActiveGesture {
  x: number;
  y: number;
  w: number;
  h: number;
  elementId: number;
}

/**
 * Layout-item patch that may explicitly set a field to `undefined` to clear an
 * optional size limit (minW/maxW/…). JSON.stringify drops those keys on save.
 */
export type LayoutItemPatch = { [K in keyof LayoutItem]?: LayoutItem[K] | undefined };

/** The fill switches of an element; `false` switches off. */
export interface FillPatch {
  fillX?: boolean;
  fillY?: boolean | number;
  /** Height by content (EL7) — excludes `fillY`, and vice versa. */
  fitContent?: boolean;
  /**
   * Explicitly fixed height (ADR 0476): writes `fitContent: false`. Needed where "no setting"
   * means by content — from look generation 2 on for tables. `fitContent: false` alone removes
   * the key, as before.
   */
  festeHoehe?: boolean;
}

/**
 * Apply a fill switch to a layout. `fillX` only takes effect if nothing is in the way on the right
 * — the width then becomes the rest up to the edge, so that collision and display mean the same.
 * When switched off, the key is removed instead of storing `false`.
 */
export function applyFill(layout: PageLayout, id: number, patch: FillPatch): PageLayout {
  const items = layout.items.map((item) => {
    if (item.elementId !== id) return item;
    const next: LayoutItem = { ...item };
    if (patch.fillX !== undefined) {
      if (patch.fillX) {
        const w = widthToEdge(layout.items, item, layout.gridCols);
        if (w === null) return item;
        next.fillX = true;
        next.w = w;
      } else {
        delete next.fillX;
      }
    }
    if (patch.fillY !== undefined) {
      if (patch.fillY === false || patch.fillY === 0) delete next.fillY;
      else {
        next.fillY = patch.fillY;
        delete next.fitContent;
      }
    }
    if (patch.fitContent !== undefined) {
      if (patch.fitContent) {
        next.fitContent = true;
        delete next.fillY;
      } else delete next.fitContent;
    }
    if (patch.festeHoehe) {
      next.fitContent = false;
      delete next.fillY;
    }
    return next;
  });
  return { ...layout, items };
}

/** After a change of the column count, "bis zum Rand" (to the edge) elements again reach exactly to the edge. */
function refitToEdge(layout: PageLayout): PageLayout {
  return {
    ...layout,
    items: layout.items.map((item) =>
      item.fillX ? { ...item, w: Math.max(1, layout.gridCols - item.x) } : item
    ),
  };
}

const EMPTY_LAYOUT: PageLayout = { version: 3, gridCols: 12, rowHeight: 60, gap: 8, items: [] };

function emptyLayouts(): Record<Breakpoint, PageLayout> {
  return { default: EMPTY_LAYOUT, tablet: EMPTY_LAYOUT, mobile: EMPTY_LAYOUT };
}

interface TemporalSlice {
  meta: PageMeta;
  elements: EditorElement[];
  layouts: Record<Breakpoint, PageLayout>;
}

interface EditorStore extends TemporalSlice {
  // Context
  appId: number | null;
  pageId: number | null;
  pageSlug: string | null;
  /** Concurrency token (option 1): the updated_at on load/last save — sent along on save. */
  baseUpdatedAt: string | null;

  // UI state (not in undo history)
  selectedElementId: number | null;
  activeBreakpoint: Breakpoint;
  isDirty: boolean;
  isSaving: boolean;
  previewMode: boolean;
  activeGesture: ActiveGesture | null;
  /** The tab/step shown in the editor per container (not stored, ADR 0363). */
  aktivesFach: Record<number, number>;

  // Computed helper — returns layout for current breakpoint
  getLayout: () => PageLayout;

  // ── Load ──────────────────────────────────────────────────────────────────
  load: (appId: number, data: AdminPageResponse) => void;

  // ── Mutations (tracked) ───────────────────────────────────────────────────
  addElement: (type: string, pos: { x: number; y: number; w?: number; h?: number }) => void;
  removeElement: (id: number) => void;
  updateConfig: (id: number, patch: Record<string, unknown>) => void;
  updateDataSource: (id: number, ds: DataSource | null) => void;
  updateRefName: (id: number, refName: string) => void;
  updateLayoutItem: (id: number, patch: LayoutItemPatch) => void;
  /**
   * Toggle "Bis zum Rand" (to the edge) / "Rest füllen" (fill the rest) (ADR 0187). On the desktop view the switch applies
   * to tablet and mobile as well (decision E4); on a device view only to that one.
   */
  setLayoutFill: (id: number, patch: FillPatch) => void;
  updateLayoutMeta: (
    patch: Partial<Pick<PageLayout, 'gridCols' | 'rowHeight' | 'gap' | 'fit'>>
  ) => void;
  updateMeta: (patch: Partial<PageMeta>) => void;
  duplicateElement: (id: number) => void;

  // ── Container children (ADR 0362) ──────────────────────────────────────────
  /** Create a new element directly as a child (without a layout entry); returns the new ID. */
  addElementToContainer: (
    type: string,
    ziel: KindOrt,
    vorlage?: { config?: Record<string, unknown>; dataSource?: DataSource | null }
  ) => number | null;
  /** Put an existing element into a container — it leaves the page grid for that. */
  placeInContainer: (id: number, ziel: KindOrt) => boolean;
  /** Take a child out of its container and put it into the grid (without position: below everything). */
  takeOutOfContainer: (id: number, pos?: { x: number; y: number }) => void;
  /** Remove a tab/step — its children are deleted along with it or placed on the page. */
  removeFach: (containerId: number, fach: number, mode: 'loeschen' | 'seite') => void;

  // ── UI ────────────────────────────────────────────────────────────────────
  selectElement: (id: number | null) => void;
  setBreakpoint: (bp: Breakpoint) => void;
  togglePreview: () => void;
  setActiveGesture: (gesture: ActiveGesture | null) => void;
  setAktivesFach: (containerId: number, fach: number) => void;

  // ── Persist ───────────────────────────────────────────────────────────────
  /** Returns the saved state (for the query cache) — `null` if no page is open. */
  /**
   * Saves the page. `overwrite` sends no concurrency token: the server then does not check whether
   * someone else saved in the meantime. Only after the person chose it in the conflict dialog — the
   * other state stays as a version and can be restored.
   */
  save: (opts?: { overwrite?: boolean }) => Promise<SavedPageState | null>;
  /** Puts a local draft (`editor-draft.ts`) back into the editor — unsaved, with its own token. */
  restoreDraft: (draft: EditorDraft) => void;
}

/** The state the server confirmed after a save. */
export interface SavedPageState {
  page: { meta: PageMeta; updated_at: string | null };
  elements: EditorElement[];
  layouts: Record<Breakpoint, PageLayout>;
}

/**
 * Does the editor already hold this server state? Then it must not be loaded again.
 *
 * `useEditorPage` runs with `staleTime: Infinity`, but data arrives several times anyway: after
 * a save (the cache is refreshed), when switching back to a page, after an
 * `invalidateQueries`. Sending each of these events through `load()` would mean losing the selection
 * and — if work continued since the last reconciliation — unsaved work.
 *
 * The comparison runs via `updated_at`: same page **and** same timestamp = the same
 * state. A differing timestamp is a genuine foreign change and is adopted.
 */
export function isLoadedPageState(
  store: Pick<EditorStore, 'pageId' | 'baseUpdatedAt'>,
  data: AdminPageResponse
): boolean {
  return store.pageId === data.page.id && store.baseUpdatedAt === (data.page.updated_at ?? null);
}

/**
 * Raise the cache entry `['admin-page', pageId]` to the saved state.
 *
 * `useEditorPage` runs with `staleTime: Infinity` — the entry therefore stays at the state of the
 * first load until someone actively refreshes it. Without this step, the editor got the state BEFORE the save when
 * switching back to the page: the element just saved was missing and
 * `baseUpdatedAt` fell back, so the next save aborted with `409 CONFLICT` although nobody
 * else had changed anything.
 *
 * The **raw** response shape (`{ data }`) is written — `select` only takes effect on reading.
 * Without an existing entry nothing happens: what is not in the cache is fetched fresh on the next mount
 * anyway.
 */
export function applySavedToCache(
  old: { data: AdminPageResponse } | undefined,
  saved: SavedPageState
): { data: AdminPageResponse } | undefined {
  if (!old) return old;
  return {
    data: {
      ...old.data,
      page: {
        ...old.data.page,
        meta: saved.page.meta,
        ...(saved.page.updated_at ? { updated_at: saved.page.updated_at } : {}),
      },
      elements: saved.elements,
      layout: saved.layouts.default,
      breakpointLayouts: { tablet: saved.layouts.tablet, mobile: saved.layouts.mobile },
    },
  };
}

/**
 * Carry the selection across a save.
 *
 * On saving, the server re-creates **every** element (full replacement, ADR 0133) — afterwards
 * each has a new ID, even those saved long ago. The selection kept the old one, the sidebar
 * then found no element for it and showed the properties of the page: whoever was setting up a table
 * ended up back at the start after every save. The bridge is the position — the
 * server assigns `sort_order` in the order sent and replies in it.
 */
export function carrySelection(
  selected: number | null,
  idToIndex: ReadonlyMap<number, number>,
  saved: readonly EditorElement[]
): number | null {
  if (selected === null) return null;
  const index = idToIndex.get(selected);
  if (index === undefined) return null;
  return (saved.find((e) => e.sort_order === index) ?? saved[index])?.id ?? null;
}

const EMPTY_META: PageMeta = { title: 'Neue Seite', pageType: 'standard' };

let _nextTempId = -1;
function nextTempId(): number {
  return _nextTempId--;
}

/**
 * Copy of an element including all container children, with new (negative) IDs; the children
 * references of the copies point to the copied children. The first element is the copy of `el`.
 */
function kopiereMitKindern(
  elements: readonly EditorElement[],
  el: EditorElement,
  sortStart: number
): EditorElement[] {
  const nachId = new Map(elements.map((e) => [e.id, e]));
  const ids = [el.id, ...nachkommen(elements, el.id)];
  const neueId = new Map(ids.map((alt) => [alt, nextTempId()]));
  return ids.flatMap((alt, i) => {
    const quelle = nachId.get(alt);
    if (!quelle) return [];
    const liste = faecher(quelle).map((f) => ({
      ...f,
      children: f.children.map((k) => neueId.get(k) ?? k),
    }));
    return [
      {
        ...quelle,
        id: neueId.get(alt)!,
        ref_name: quelle.ref_name ? `${quelle.ref_name}_copy` : null,
        sort_order: sortStart + i,
        config: istContainer(quelle.element_type)
          ? { ...quelle.config, ...faecherPatch(quelle.element_type, liste) }
          : quelle.config,
      },
    ];
  });
}

export const useEditorStore = create<EditorStore>()(
  temporal(
    (set, get) => ({
      // ── State ────────────────────────────────────────────────────────────
      appId: null,
      pageId: null,
      pageSlug: null,
      baseUpdatedAt: null,
      meta: EMPTY_META,
      elements: [],
      layouts: emptyLayouts(),
      selectedElementId: null,
      activeBreakpoint: 'default' as Breakpoint,
      isDirty: false,
      isSaving: false,
      previewMode: false,
      activeGesture: null,
      aktivesFach: {},

      getLayout: () => {
        const { layouts, activeBreakpoint } = get();
        return layouts[activeBreakpoint] ?? layouts['default'] ?? EMPTY_LAYOUT;
      },

      // ── Load ─────────────────────────────────────────────────────────────
      load: (appId, data) => {
        // Breakpoint layouts are independent; fall back to the default layout
        // when a device-specific layout has not been authored yet.
        set({
          appId,
          pageId: data.page.id,
          pageSlug: data.page.slug,
          baseUpdatedAt: data.page.updated_at ?? null,
          meta: data.page.meta,
          elements: data.elements,
          layouts: {
            default: data.layout,
            tablet: data.breakpointLayouts?.tablet ?? data.layout,
            mobile: data.breakpointLayouts?.mobile ?? data.layout,
          },
          selectedElementId: null,
          activeBreakpoint: 'default',
          isDirty: false,
          aktivesFach: {},
        });
        // A freshly loaded page starts without history: otherwise Ctrl+Z right after opening
        // brought back the page that was open before.
        useEditorStore.temporal.getState().clear();
      },

      // ── Mutations ────────────────────────────────────────────────────────
      addElement: (type, { x, y, w = 3, h = 4 }) => {
        const id = nextTempId();
        const appId = get().appId;
        const pageId = get().pageId;
        const bp = get().activeBreakpoint;
        if (!appId || !pageId) return;

        const newElement: EditorElement = {
          id,
          app_id: appId,
          page_id: pageId,
          element_type: type,
          ref_name: `${type}_${Math.abs(id)}`,
          config: {},
          data_source: null,
          sort_order: get().elements.length,
          is_active: true,
        };

        set((s) => ({
          elements: [...s.elements, newElement],
          layouts: {
            ...s.layouts,
            [bp]: {
              ...s.layouts[bp],
              items: [...s.layouts[bp].items, { elementId: id, x, y, w, h }],
            },
          },
          selectedElementId: id,
          isDirty: true,
        }));
      },

      removeElement: (id) => {
        // A container goes with its children (E5): children without a layout entry and without a container
        // would be invisible in the editor. References of other containers to the deleted one fall away too,
        // otherwise a dead ID would remain in the tab. Layout entries vanish in all breakpoints.
        set((s) => {
          const weg = new Set([id, ...nachkommen(s.elements, id)]);
          return {
            elements: kinderAustragen(
              s.elements.filter((e) => !weg.has(e.id)),
              weg
            ),
            layouts: ausLayouts(s.layouts, weg),
            selectedElementId:
              s.selectedElementId !== null && weg.has(s.selectedElementId)
                ? null
                : s.selectedElementId,
            isDirty: true,
          };
        });
      },

      updateConfig: (id, patch) => {
        set((s) => ({
          elements: s.elements.map((e) =>
            e.id === id ? { ...e, config: { ...e.config, ...patch } } : e
          ),
          isDirty: true,
        }));
      },

      updateDataSource: (id, ds) => {
        set((s) => ({
          elements: s.elements.map((e) => (e.id === id ? { ...e, data_source: ds } : e)),
          isDirty: true,
        }));
      },

      updateRefName: (id, refName) => {
        set((s) => ({
          elements: s.elements.map((e) => (e.id === id ? { ...e, ref_name: refName } : e)),
          isDirty: true,
        }));
      },

      updateLayoutItem: (id, patch) => {
        const bp = get().activeBreakpoint;
        set((s) => ({
          layouts: {
            ...s.layouts,
            [bp]: {
              ...s.layouts[bp],
              items: s.layouts[bp].items.map((i) => (i.elementId === id ? { ...i, ...patch } : i)),
            },
          },
          isDirty: true,
        }));
      },

      setLayoutFill: (id, patch) => {
        const bp = get().activeBreakpoint;
        const targets: Breakpoint[] = bp === 'default' ? ['default', 'tablet', 'mobile'] : [bp];
        set((s) => ({
          layouts: Object.fromEntries(
            (Object.keys(s.layouts) as Breakpoint[]).map((k) => [
              k,
              targets.includes(k) ? applyFill(s.layouts[k], id, patch) : s.layouts[k],
            ])
          ) as Record<Breakpoint, PageLayout>,
          isDirty: true,
        }));
      },

      updateLayoutMeta: (patch) => {
        const bp = get().activeBreakpoint;
        set((s) => {
          const next = { ...s.layouts[bp], ...patch };
          if (patch.fit === 'scroll') delete next.fit;
          return {
            layouts: {
              ...s.layouts,
              [bp]: patch.gridCols !== undefined ? refitToEdge(next) : next,
            },
            isDirty: true,
          };
        });
      },

      updateMeta: (patch) => {
        set((s) => ({ meta: { ...s.meta, ...patch }, isDirty: true }));
      },

      duplicateElement: (id) => {
        const bp = get().activeBreakpoint;
        const el = get().elements.find((e) => e.id === id);
        const item = get().layouts[bp].items.find((i) => i.elementId === id);
        if (!el || !item) return;

        // A container is copied with its children (E7) — otherwise original and
        // copy would share the same children, and a change in one tab would appear in the other.
        const kopien = kopiereMitKindern(get().elements, el, get().elements.length);
        const newEl = kopien[0]!;
        const newId = newEl.id;
        const newItem: LayoutItem = { ...item, elementId: newId, y: item.y + item.h };

        set((s) => ({
          elements: [...s.elements, ...kopien],
          layouts: {
            ...s.layouts,
            [bp]: {
              ...s.layouts[bp],
              items: [...s.layouts[bp].items, newItem],
            },
          },
          selectedElementId: newId,
          isDirty: true,
        }));
      },

      // ── Container-Kinder ─────────────────────────────────────────────────
      addElementToContainer: (type, ziel, vorlage) => {
        const { appId, pageId } = get();
        if (!appId || !pageId) return null;
        const id = nextTempId();
        const neu: EditorElement = {
          id,
          app_id: appId,
          page_id: pageId,
          element_type: type,
          ref_name: `${type}_${Math.abs(id)}`,
          config: vorlage?.config ?? {},
          data_source: vorlage?.dataSource ?? null,
          sort_order: get().elements.length,
          is_active: true,
        };
        const elements = kindEinfuegen([...get().elements, neu], id, ziel);
        if (!elements) return null;
        set({ elements, selectedElementId: id, isDirty: true });
        return id;
      },

      placeInContainer: (id, ziel) => {
        const elements = kindEinfuegen(get().elements, id, ziel);
        if (!elements) return false;
        set((s) => ({ elements, layouts: ausLayouts(s.layouts, new Set([id])), isDirty: true }));
        return true;
      },

      takeOutOfContainer: (id, pos) => {
        if (!elternVon(get().elements, id)) return;
        const bp = get().activeBreakpoint;
        set((s) => {
          const layout = s.layouts[bp];
          const ort = pos ?? { x: 0, y: freieZeile(layout) };
          const w = Math.min(6, Math.max(1, layout.gridCols - ort.x));
          return {
            elements: kinderAustragen(s.elements, new Set([id])),
            layouts: {
              ...s.layouts,
              [bp]: {
                ...layout,
                items: [
                  ...layout.items.filter((i) => i.elementId !== id),
                  { elementId: id, x: ort.x, y: ort.y, w, h: 2 },
                ],
              },
            },
            isDirty: true,
          };
        });
      },

      removeFach: (containerId, fach, mode) => {
        const container = get().elements.find((e) => e.id === containerId);
        if (!container || !istContainer(container.element_type)) return;
        const kinder = faecher(container)[fach]?.children ?? [];
        const bp = get().activeBreakpoint;
        // One step, one undo: children and slot go in the same change.
        set((s) => {
          let elements = s.elements;
          let layouts = s.layouts;
          if (mode === 'loeschen') {
            const weg = new Set(kinder.flatMap((k) => [k, ...nachkommen(elements, k)]));
            elements = kinderAustragen(
              elements.filter((e) => !weg.has(e.id)),
              weg
            );
            layouts = ausLayouts(layouts, weg);
          } else {
            elements = kinderAustragen(elements, new Set(kinder));
            const layout = layouts[bp];
            let y = freieZeile(layout);
            const items = kinder.map((k) => {
              const item = { elementId: k, x: 0, y, w: Math.min(6, layout.gridCols), h: 2 };
              y += 2;
              return item;
            });
            layouts = { ...layouts, [bp]: { ...layout, items: [...layout.items, ...items] } };
          }
          return {
            elements: elements.map((e) =>
              e.id === containerId
                ? {
                    ...e,
                    config: {
                      ...e.config,
                      ...faecherPatch(
                        e.element_type,
                        faecher(e).filter((_, i) => i !== fach)
                      ),
                    },
                  }
                : e
            ),
            layouts,
            aktivesFach: { ...s.aktivesFach, [containerId]: 0 },
            isDirty: true,
          };
        });
      },

      // ── UI ───────────────────────────────────────────────────────────────
      selectElement: (id) => set({ selectedElementId: id }),
      setBreakpoint: (bp) => set({ activeBreakpoint: bp }),
      togglePreview: () => set((s) => ({ previewMode: !s.previewMode })),
      setActiveGesture: (gesture) => set({ activeGesture: gesture }),
      setAktivesFach: (containerId, fach) =>
        set((s) => ({ aktivesFach: { ...s.aktivesFach, [containerId]: fach } })),

      // ── Save ─────────────────────────────────────────────────────────────
      restoreDraft: (draft) => {
        set({
          meta: draft.meta,
          elements: draft.elements,
          layouts: draft.layouts,
          baseUpdatedAt: draft.baseUpdatedAt,
          selectedElementId: null,
          isDirty: true,
        });
        useEditorStore.temporal.getState().clear();
      },

      save: async (opts) => {
        const { pageId, meta, elements, layouts, baseUpdatedAt } = get();
        if (!pageId) return null;

        set({ isSaving: true });
        try {
          const elementsSorted = elements.map((e, i) => ({ ...e, sort_order: i }));
          const idToIndex = new Map(elementsSorted.map((e, i) => [e.id, i]));

          const remapLayout = (layout: PageLayout): PageLayout => ({
            ...layout,
            items: layout.items.map((item) => ({
              ...item,
              elementId: idToIndex.get(item.elementId) ?? item.elementId,
            })),
          });

          const result = await api.put<{
            data: {
              elements: EditorElement[];
              layout: PageLayout;
              breakpointLayouts?: { tablet?: PageLayout; mobile?: PageLayout };
              version: number;
              updated_at?: string;
            };
          }>(`/api/admin/pages/${pageId}`, {
            meta,
            elements: elementsSorted,
            layout: remapLayout(layouts['default']),
            breakpointLayouts: {
              tablet: remapLayout(layouts['tablet']),
              mobile: remapLayout(layouts['mobile']),
            },
            // Concurrency token (option 1): aborts with 409 if someone else saved in between.
            ...(baseUpdatedAt && !opts?.overwrite ? { baseUpdatedAt } : {}),
          });

          // Raise all three breakpoints to the reported IDs. Before, tablet and
          // mobile kept the virtual IDs from before the save; from the second save on, the server found
          // no element for them and wrote dead references into the device layouts.
          const savedLayouts = {
            default: result.data.layout,
            tablet: result.data.breakpointLayouts?.tablet ?? layouts['tablet'],
            mobile: result.data.breakpointLayouts?.mobile ?? layouts['mobile'],
          };
          const savedUpdatedAt = result.data.updated_at ?? baseUpdatedAt;

          set({
            elements: result.data.elements,
            layouts: savedLayouts,
            // Raise the token to the fresh state so that the immediately following save does not wrongly 409.
            baseUpdatedAt: savedUpdatedAt,
            isDirty: false,
            selectedElementId: carrySelection(
              get().selectedElementId,
              idToIndex,
              result.data.elements
            ),
          });

          // The caller thereby refreshes the query cache (see EditorShell) — without it
          // `['admin-page', pageId]` keeps the state BEFORE the save because of `staleTime: Infinity`.
          return {
            page: { meta, updated_at: savedUpdatedAt },
            elements: result.data.elements,
            layouts: savedLayouts,
          };
        } finally {
          set({ isSaving: false });
        }
      },
    }),
    {
      limit: 50,
      partialize: (state): TemporalSlice => ({
        meta: state.meta,
        elements: state.elements,
        layouts: state.layouts,
      }),
      // Record only real changes of the page. Without this, every set() — selecting an element,
      // `isDirty` after an undo — became a history entry and emptied the redo list, so “Redo”
      // was never available. The slices are replaced immutably, so reference equality suffices.
      equality: (past, current) =>
        past.meta === current.meta &&
        past.elements === current.elements &&
        past.layouts === current.layouts,
    }
  )
);
