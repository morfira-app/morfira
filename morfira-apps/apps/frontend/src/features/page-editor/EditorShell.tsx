import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useSitzungsLeerlauf } from '../shell/geraet-leerlauf.js';
import { useParams, useNavigate } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useStore } from 'zustand';
import { useTranslation } from 'react-i18next';
import { befundOderMeldung } from '../../lib/api-error-text.js';
import BuilderShellLayout, {
  BuilderFullBleedPanel,
  BuilderToolbarDivider,
  BuilderToolbarToggle,
} from '../builder-shell/BuilderShellLayout.js';
import { api } from '../../lib/api-client.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { useEditorStore, isLoadedPageState, applySavedToCache } from './editor-store.js';
import { elementRefGroup } from '../builder-shell/token-catalog.js';
import { useTokenCatalog } from '../builder-shell/use-token-catalog.js';
import {
  collectionModels,
  collectPageProblems,
  collectDesignProblems,
  collectOberflaechenHinweise,
  collectOperationSourceProblems,
  findApiSources,
  optikGeneration,
  resolveAppearance,
  stilToCssVarsAbgeschlossen,
  type Appearance,
  type BuilderProblem,
} from '@morfira/builder-shared';
import { useThemeStore } from '../../stores/theme-store.js';
import type { Application } from '@morfira/types';
import { useConfigSchemas } from './hooks/use-config-schema.js';
import { useHttpConnectors } from '../admin/use-http-connectors.js';
import PresenceBar from '../collab/PresenceBar.js';
import { useInspectStore } from '../../stores/inspect-store.js';
import { useEditorPage } from './hooks/use-editor-page.js';
import { EditorToolbox } from './EditorToolbox.js';
import { PALETTE_STRIP_CLASS } from '../builder-shell/palette.js';
import { EditorCanvas } from './EditorCanvas.js';
import { EditorDndContext } from './EditorDndContext.js';
import { EditorSidebar } from './EditorSidebar.js';
import { EditorPreview } from './EditorPreview.js';
import { OptikGenerationBereich, optikGenerationAttribut } from '../shell/optik-generation.js';
import { VersionsPanel } from './VersionsPanel.js';
import { DebugPanel } from './DebugPanel.js';
import { PageManagerBar, type AdminPage } from './PageManagerBar.js';
import type { AdminPageResponse } from '@morfira/types';
import { resolveLayoutChange } from './layout-geometry.js';
import { useRecordSchemas } from './table-config/use-table-config.js';
import { oberflaechenKontext } from './oberflaechen-kontext.js';
import { plainPageMeta } from '../../lib/page-text.js';
import { useWarnBeforeUnload } from '../../lib/use-warn-before-unload.js';
import { currentFormatLocale } from '../../lib/format-locale.js';
import {
  clearDraft,
  draftDiffers,
  readDraft,
  writeDraft,
  type EditorDraft,
} from './editor-draft.js';
import { speichernMitRueckfrage } from './speichern-mit-rueckfrage.js';

// Move (arrow) or resize (Shift+arrow) the selected element by one grid cell.
function nudgeSelectedElement(key: string, resize: boolean): void {
  const store = useEditorStore.getState();
  const id = store.selectedElementId;
  if (id === null) return;
  const layout = store.getLayout();
  const item = layout.items.find((i) => i.elementId === id);
  if (!item) return;

  const dx = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0;
  const dy = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0;

  const next = resolveLayoutChange(
    layout.items,
    item,
    resize
      ? { x: item.x, y: item.y, w: item.w + dx, h: item.h + dy }
      : { x: item.x + dx, y: item.y + dy, w: item.w, h: item.h },
    layout.gridCols
  );
  if (next) store.updateLayoutItem(id, next);
}

interface EditorShellProps {
  /** Embedded inside AppShell content (Page-Builder) — shows the page manager bar and hides the standalone back button. */
  embedded?: boolean;
  appId?: number;
  pageId?: number;
  appSlug?: string;
}

export function EditorShell({
  embedded = false,
  appId: appIdProp,
  pageId: pageIdProp,
  appSlug,
}: EditorShellProps = {}) {
  const { t, i18n } = useTranslation();
  const rawParams = useParams({ strict: false }) as { appId?: string; pageId?: string };
  const appId = appIdProp ?? (rawParams.appId ? parseInt(rawParams.appId, 10) : null);
  const pageId = pageIdProp ?? (rawParams.pageId ? parseInt(rawParams.pageId, 10) : null);

  const { data, isLoading, error } = useEditorPage(pageId);

  const {
    load,
    isDirty,
    isSaving,
    previewMode,
    togglePreview,
    save,
    activeBreakpoint,
    setBreakpoint,
  } = useEditorStore();
  const [showVersions, setShowVersions] = useState(false);
  const [showDebug, setShowDebug] = useState(false);
  const [selectedPage, setSelectedPage] = useState<AdminPage | null>(null);
  const qc = useQueryClient();
  // The editor lies outside the app shell — the sign-out after silence must be mounted here too.
  useSitzungsLeerlauf();

  /**
   * The effective appearance of this app (ADR 0094) — instance default plus app override.
   * Both queries run for the shell anyway and are cached; here this costs nothing.
   */
  const { data: branding } = useQuery({
    queryKey: ['branding'],
    queryFn: () => api.get<{ data: { appearance: Appearance | null } }>('/api/branding'),
    select: (r) => r.data,
    staleTime: 60_000,
  });
  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    select: (r) => r.data,
    staleTime: 60_000,
  });
  const wirksamesBild = useMemo(
    () =>
      resolveAppearance(
        branding?.appearance ?? undefined,
        apps?.find((a) => a.id === appId)?.meta.theme
      ),
    [branding, apps, appId]
  );
  // The administration around the editor stays at generation 1 (shell, ADR 0474); the workspace and the
  // preview, however, show the page in the look of **its app** — otherwise the editor would show a different
  // page than the one the app will render.
  const optikGen = optikGeneration(wirksamesBild);
  // The app's style (ADR 0488) on workspace and preview — as a closed-off area: the shell
  // already carries it in the administration of an app, but not at other entry points; and "sachlich"
  // (matter-of-fact) must never inherit "weich" (soft) from a shell.
  const farbschema = useThemeStore((s) => s.theme);
  const stilVars = useMemo(
    () =>
      (optikGen >= 2 ? stilToCssVarsAbgeschlossen(wirksamesBild, farbschema) : undefined) as
        | CSSProperties
        | undefined,
    [optikGen, wirksamesBild, farbschema]
  );

  // After a full save the app menu must reflect title/icon/visibility/order changes immediately.
  // A 409 (someone else saved in the meantime, Collaboration Option 1) asks whether to save anyway;
  // declined, it surfaces in the error bar. The other state stays as a version either way.
  const [saveError, setSaveError] = useState<string | null>(null);
  const confirm = useConfirm();
  const handleSave = useCallback(async (): Promise<void> => {
    setSaveError(null);
    const fehler = await speichernMitRueckfrage(speichern, () =>
      confirm({
        text: t('editor.conflictOverwrite'),
        confirmLabel: t('editor.conflictOverwriteConfirm'),
        tone: 'neutral',
      })
    );
    if (fehler !== null) setSaveError(befundOderMeldung(fehler, t));

    async function speichern(ueberschreiben: boolean) {
      const saved = await save(ueberschreiben ? { overwrite: true } : undefined);
      // Saved: the local draft has done its job.
      if (saved && pageId !== null) clearDraft(pageId);
      // Raise the editor cache to the saved state. `useEditorPage` runs with
      // `staleTime: Infinity` and fetches nothing on its own — without this line
      // `['admin-page', pageId]` would keep the state BEFORE the save. Whoever then switches page and
      // comes back loads this old state into the editor: the element just saved has
      // vanished and `baseUpdatedAt` falls back, so the next save aborts with 409
      // although nobody else changed anything.
      if (saved && pageId !== null) {
        qc.setQueryData(['admin-page', pageId], (old: { data: AdminPageResponse } | undefined) =>
          applySavedToCache(old, saved)
        );
      }
      if (appId !== null) {
        void qc.invalidateQueries({ queryKey: ['app-nav', appId] });
        void qc.invalidateQueries({ queryKey: ['admin-pages', appId] });
      }
    }
  }, [save, qc, appId, pageId, t, confirm]);

  // Unsaved changes are written to a local draft (debounced, and once more when the page goes
  // away): an expired login signs out and reloads, and the work would be gone (README limitation,
  // fixed 2026-12). `editor-draft.ts` explains where it lives.
  useEffect(() => {
    const schreiben = () => {
      const s = useEditorStore.getState();
      if (!s.isDirty || s.pageId === null) return;
      writeDraft({
        pageId: s.pageId,
        baseUpdatedAt: s.baseUpdatedAt,
        meta: s.meta,
        elements: s.elements,
        layouts: s.layouts,
        savedAt: Date.now(),
      });
    };
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = useEditorStore.subscribe((s) => {
      if (!s.isDirty) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(schreiben, 500);
    });
    window.addEventListener('pagehide', schreiben);
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
      window.removeEventListener('pagehide', schreiben);
      schreiben();
    };
  }, []);

  /** After loading a page: a local draft that differs from it is offered for restoring. */
  const entwurfAnbieten = useCallback(
    async (draft: EditorDraft) => {
      const s = useEditorStore.getState();
      if (s.pageId !== draft.pageId) return;
      if (!draftDiffers(draft, s)) {
        clearDraft(draft.pageId);
        return;
      }
      const ok = await confirm({
        text: t('editor.draftRestore', {
          time: new Date(draft.savedAt).toLocaleString(currentFormatLocale()),
        }),
        confirmLabel: t('editor.draftRestoreConfirm'),
        tone: 'neutral',
      });
      if (ok) useEditorStore.getState().restoreDraft(draft);
      else clearDraft(draft.pageId);
    },
    [confirm, t]
  );

  // Load page into editor once data arrives. If the superadmin jumped here via the runtime
  // inspect gear, consume the pending element id and pre-select it after the page is loaded.
  //
  // Only a state the editor does not have yet is adopted: reloading the same page with the same
  // `updated_at` would reset the selection and — if it came from a refetch —
  // discard unsaved work. A genuinely foreign state (different `updated_at`) is
  // adopted, on the other hand; ignoring it would mean continuing to work against a stale state.
  useEffect(() => {
    if (!data || !appId) return;
    if (isLoadedPageState(useEditorStore.getState(), data)) return;
    load(appId, data);
    const draft = readDraft(data.page.id);
    if (draft) void entwurfAnbieten(draft);
    const pending = useInspectStore.getState().pendingSelectElementId;
    if (pending !== null && data.elements.some((el) => el.id === pending)) {
      useEditorStore.getState().selectElement(pending);
      useInspectStore.getState().clearSelect();
    }
  }, [data, appId, load, entwurfAnbieten]);

  // Unsaved changes: closing or reloading the tab asks first (README limitation, fixed 2026-12).
  useWarnBeforeUnload(isDirty);

  // Undo/Redo keyboard shortcuts (CP-4.9)
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      if (e.key === 'z' && !e.shiftKey) {
        e.preventDefault();
        useEditorStore.temporal.getState().undo();
        useEditorStore.setState({ isDirty: true });
      }
      if (e.key === 'y' || (e.key === 'z' && e.shiftKey)) {
        e.preventDefault();
        useEditorStore.temporal.getState().redo();
        useEditorStore.setState({ isDirty: true });
      }
      if (e.key === 's') {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [handleSave]);

  // Arrow-key nudging: move the selected element (arrow) or resize it
  // (Shift+arrow) by one grid cell. Inactive while typing in a form field.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!e.key.startsWith('Arrow')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable)
        return;

      nudgeSelectedElement(e.key, e.shiftKey);
      e.preventDefault();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // Context inspector (ADR 0054): app context + the element refs of the open page as an extra group.
  const storeElements = useEditorStore((s) => s.elements);
  const inspectorConfig = useMemo(
    () => ({
      appId,
      extraGroups: [
        elementRefGroup(storeElements.map((e) => e.ref_name).filter((r): r is string => !!r)),
      ],
    }),
    [appId, storeElements]
  );

  // Live linter (addendum to ADR 0041): dead/duplicate element refs of the open page — plus the
  // schema check of writing elements as soon as the token catalog is there (same query key as
  // the context inspector ⇒ one fetch per app, no second request for the linter).
  const { data: tokenCatalog } = useTokenCatalog(appId);
  // The schemas of the types used on the page — input of the interaction check
  // (ADR 0072). One call for all types, same cache as the single query of the ConfigForm.
  const elementTypes = useMemo(
    () => [...new Set(storeElements.map((e) => e.element_type))],
    [storeElements]
  );
  const { data: schemaByType } = useConfigSchemas(elementTypes);
  const storeLayouts = useEditorStore((s) => s.layouts);
  // The UI rules of the page — they can receive events that a calendar click targets
  // (ADR 0308). Same key as in the rule editor, hence the same cache.
  const { data: uiRules } = useQuery({
    queryKey: ['ui-rules', pageId],
    queryFn: () =>
      api.get<{ data: Array<{ rule: unknown }> }>(`/api/admin/pages/${pageId!}/ui-rules`),
    enabled: pageId !== null,
  });
  // Data sources on operations (ADR 0443): connectors including operations of the app — while the
  // list loads, a connector is unknown and nothing is reported.
  const { data: httpConnectors } = useHttpConnectors(appId ?? undefined);
  // UI linter (ADR 0486): data model, pages of the menu and page meta — all three queries
  // run in the editor anyway (column editor, sidebar), same key, same cache.
  const recordSchemas = useRecordSchemas(appId !== null);
  const { data: appSeiten } = useQuery({
    queryKey: ['admin-pages', appId],
    queryFn: () => api.get<{ data: AdminPage[] }>(`/api/admin/apps/${appId}/pages`),
    select: (r) => r.data,
    enabled: appId !== null,
  });
  // The lints read the page texts as the reader sees them — a translated title is a title (ADR 0026).
  const rohMeta = useEditorStore((s) => s.meta);
  const seitenMeta = useMemo(() => plainPageMeta(rohMeta, i18n.language), [rohMeta, i18n.language]);
  const seitenSlug = data?.page.slug;
  const dbSchema = apps?.find((a) => a.id === appId)?.dbSchema;
  const problems = useMemo<BuilderProblem[]>(
    () => [
      ...collectOperationSourceProblems(
        storeElements.flatMap((e) =>
          findApiSources([e.data_source, e.config]).map((dataSource, index) => ({
            name: e.ref_name || e.element_type,
            targetId: e.id,
            index,
            dataSource,
          }))
        ),
        (id) => {
          if (!httpConnectors) return undefined;
          const c = httpConnectors.find((x) => x.id === id);
          return c ? { name: c.name, operations: c.operations, isActive: c.isActive } : null;
        }
      ),
      ...collectPageProblems(
        storeElements.map((e) => ({
          id: e.id,
          type: e.element_type,
          ref_name: e.ref_name ?? null,
          config: e.config,
          dataSource: e.data_source,
        })),
        tokenCatalog?.collections,
        schemaByType,
        uiRules?.data.map((r) => r.rule),
        // Windows and forms whose save can never succeed (ADR 0641).
        collectionModels(recordSchemas ?? [])
      ),
      // Design linter (level A, ADR 0089): the same rules that self-repair and
      // check_app of the builder agent run — advisory, like the other panel warnings.
      ...collectDesignProblems(
        storeElements.map((e) => ({
          id: e.id,
          type: e.element_type,
          ref: e.ref_name ?? null,
          config: e.config,
        })),
        storeLayouts,
        // The appearance of the cascade (ADR 0094): the legibility warning belongs in the same
        // place as the layout warnings — whoever builds here should not have to switch to the
        // appearance editor first to learn that the accent does not carry.
        wirksamesBild,
        // Generation and page title (ADR 0486) — the same calculation as check_app and self-repair.
        { generation: optikGeneration(wirksamesBild), seitenMeta }
      ),
      // UI linter (ADR 0486): hints without a number — raw values, empty texts, tiles, anchors.
      ...collectOberflaechenHinweise(
        storeElements.map((e) => ({
          id: e.id,
          type: e.element_type,
          ref: e.ref_name ?? null,
          config: e.config,
          dataSource: e.data_source,
        })),
        storeLayouts,
        oberflaechenKontext({
          generation: optikGeneration(wirksamesBild),
          recordSchemas,
          dbSchema,
          uiRules: uiRules?.data.map((r) => r.rule),
          seiten: appSeiten,
          seite: seitenSlug,
          seitenMeta,
        })
      ),
    ],
    [
      storeElements,
      storeLayouts,
      tokenCatalog,
      schemaByType,
      wirksamesBild,
      uiRules,
      httpConnectors,
      recordSchemas,
      appSeiten,
      seitenMeta,
      seitenSlug,
      dbSchema,
    ]
  );
  const selectProblemTarget = useCallback((p: BuilderProblem) => {
    if (typeof p.targetId === 'number') useEditorStore.getState().selectElement(p.targetId);
  }, []);

  // Page builder without a selected page (app has no pages yet): show the builder directly —
  // the PageManagerBar on the left offers the "Neue Seite" (new page) button —, instead of a separate empty page.
  // The loading/error guards only take effect when a page is actually being loaded.
  const noPageSelected = embedded && pageId === null;

  if (!noPageSelected && isLoading) {
    return (
      <div className="h-full flex items-center justify-center text-gray-400 dark:text-gray-500 text-sm">
        {t('editor.loading')}
      </div>
    );
  }

  if (!noPageSelected && (error || !data)) {
    return (
      <div className="h-full flex items-center justify-center text-red-500 dark:text-red-400 text-sm">
        {t('editor.loadError')}
      </div>
    );
  }

  if (noPageSelected) {
    return (
      <BuilderShellLayout isDirty={false} isSaving={false} onSave={() => {}}>
        <div className="flex flex-1 min-h-0 overflow-hidden">
          <div className="w-52 shrink-0 border-r border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 flex flex-col overflow-hidden">
            {appId !== null && (
              <PageManagerBar
                appId={appId}
                appSlug={appSlug ?? ''}
                currentPageId={null}
                isDirty={false}
                selectedPageId={null}
              />
            )}
          </div>
          <div className="flex-1 min-w-0 flex items-center justify-center p-8 text-center">
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('editor.noPageSelected')}</p>
          </div>
        </div>
      </BuilderShellLayout>
    );
  }

  return (
    <BuilderShellLayout
      toolbarStart={
        <div className="flex items-center gap-3">
          <Toolbar
            previewMode={previewMode}
            onPreview={togglePreview}
            onVersions={() => {
              setShowVersions((v) => !v);
              setShowDebug(false);
            }}
            showVersions={showVersions}
            onDebug={() => {
              setShowDebug((v) => !v);
              setShowVersions(false);
            }}
            showDebug={showDebug}
            activeBreakpoint={activeBreakpoint}
            onBreakpoint={setBreakpoint}
            embedded={embedded}
          />
          <PresenceBar type="page" id={pageId} />
        </div>
      }
      isDirty={isDirty}
      isSaving={isSaving}
      onSave={() => void handleSave()}
      error={saveError}
      inspector={inspectorConfig}
      problems={problems}
      onSelectProblem={selectProblemTarget}
    >
      {showDebug ? (
        <BuilderFullBleedPanel>
          <DebugPanel />
        </BuilderFullBleedPanel>
      ) : showVersions ? (
        <BuilderFullBleedPanel>
          <VersionsPanel />
        </BuilderFullBleedPanel>
      ) : previewMode ? (
        <OptikGenerationBereich generation={optikGen}>
          <EditorPreview stilVars={stilVars} />
        </OptikGenerationBereich>
      ) : (
        /* Editor: (Seiten | Toolbox) | (Canvas + Toolbox | Seiten-Leiste) | Sidebar */
        <EditorDndContext>
          <div className="flex flex-1 min-h-0 overflow-hidden">
            <div className="w-52 shrink-0 border-r border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 flex flex-col overflow-hidden">
              {embedded && appId !== null ? (
                <PageManagerBar
                  appId={appId}
                  appSlug={appSlug ?? ''}
                  currentPageId={pageId}
                  isDirty={isDirty}
                  selectedPageId={selectedPage?.id ?? null}
                  onSelectPage={setSelectedPage}
                />
              ) : (
                <EditorToolbox />
              )}
            </div>
            <div className="flex-1 min-w-0 flex flex-col min-h-0">
              <div
                className="flex-1 overflow-auto p-4"
                style={stilVars}
                {...optikGenerationAttribut(optikGen)}
              >
                <OptikGenerationBereich generation={optikGen}>
                  <EditorCanvas />
                </OptikGenerationBereich>
              </div>
              {embedded && (
                <div className={PALETTE_STRIP_CLASS}>
                  <EditorToolbox />
                </div>
              )}
            </div>
            <div className="w-72 shrink-0 border-l border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 overflow-y-auto">
              <EditorSidebar
                selectedPage={selectedPage}
                onPageSaved={(updated) => setSelectedPage(updated)}
                appId={appId}
                optikGeneration={optikGen}
              />
            </div>
          </div>
        </EditorDndContext>
      )}
    </BuilderShellLayout>
  );
}

// ── Toolbar ───────────────────────────────────────────────────────────────────

interface ToolbarProps {
  previewMode: boolean;
  onPreview: () => void;
  onVersions: () => void;
  showVersions: boolean;
  onDebug: () => void;
  showDebug: boolean;
  activeBreakpoint: import('./editor-store.js').Breakpoint;
  onBreakpoint: (bp: import('./editor-store.js').Breakpoint) => void;
  embedded: boolean;
}

const BREAKPOINTS: Array<{
  id: import('./editor-store.js').Breakpoint;
  label: string;
  titleKey: string;
}> = [
  { id: 'default', label: '🖥', titleKey: 'editor.device.desktop' },
  { id: 'tablet', label: '📱', titleKey: 'editor.device.tablet' },
  { id: 'mobile', label: '📲', titleKey: 'editor.device.mobile' },
];

function Toolbar({
  previewMode,
  onPreview,
  onVersions,
  showVersions,
  onDebug,
  showDebug,
  activeBreakpoint,
  onBreakpoint,
  embedded,
}: ToolbarProps) {
  const { t } = useTranslation();
  const temporal = useStore(useEditorStore.temporal);
  const navigate = useNavigate();
  const confirm = useConfirm();
  const appId = useEditorStore((s) => s.appId);
  const isDirty = useEditorStore((s) => s.isDirty);
  const canUndo = temporal.pastStates.length > 0;
  const canRedo = temporal.futureStates.length > 0;

  const goBack = async () => {
    if (isDirty && !(await confirm({ text: t('editor.discardConfirm'), tone: 'neutral' }))) return;
    // Discarded on purpose: no draft to offer next time.
    const pageId = useEditorStore.getState().pageId;
    if (isDirty && pageId !== null) clearDraft(pageId);
    if (appId) void navigate({ to: '/admin/apps/$appId/pages', params: { appId: String(appId) } });
  };

  return (
    <>
      {/* Back to page list — only in the standalone (non-embedded) editor */}
      {!embedded && (
        <>
          <button
            onClick={() => void goBack()}
            title={t('editor.backToPagesTitle')}
            className="px-2 py-1.5 rounded text-sm text-content-muted hover:bg-surface-muted transition-colors"
          >
            {t('editor.backToPages')}
          </button>

          <BuilderToolbarDivider />
        </>
      )}

      {/* Undo / Redo */}
      <button
        onClick={() => {
          useEditorStore.temporal.getState().undo();
          useEditorStore.setState({ isDirty: true });
        }}
        disabled={!canUndo}
        title={t('editor.undoTitle')}
        className="p-1.5 rounded text-content-muted hover:bg-surface-muted disabled:opacity-30 disabled:cursor-not-allowed"
      >
        ↩
      </button>
      <button
        onClick={() => {
          useEditorStore.temporal.getState().redo();
          useEditorStore.setState({ isDirty: true });
        }}
        disabled={!canRedo}
        title={t('editor.redoTitle')}
        className="p-1.5 rounded text-content-muted hover:bg-surface-muted disabled:opacity-30 disabled:cursor-not-allowed"
      >
        ↪
      </button>

      <BuilderToolbarDivider />

      {/* Breakpoint switcher */}
      <div className="flex gap-0.5 bg-surface-muted rounded-lg p-0.5">
        {BREAKPOINTS.map((bp) => (
          <button
            key={bp.id}
            onClick={() => onBreakpoint(bp.id)}
            title={t(bp.titleKey)}
            className={[
              'px-2 py-1 rounded text-sm transition-colors',
              activeBreakpoint === bp.id
                ? 'bg-white dark:bg-gray-800 shadow-sm'
                : 'hover:bg-gray-200 dark:hover:bg-gray-700',
            ].join(' ')}
          >
            {bp.label}
          </button>
        ))}
      </div>

      <BuilderToolbarDivider />

      {/* Preview toggle */}
      <BuilderToolbarToggle active={previewMode} variant="primary" onClick={onPreview}>
        {previewMode ? t('editor.toEditor') : t('editor.preview')}
      </BuilderToolbarToggle>

      {/* Versions button */}
      <BuilderToolbarToggle
        active={showVersions}
        onClick={onVersions}
        title={t('editor.historyTitle')}
      >
        {t('editor.history')}
      </BuilderToolbarToggle>

      {/* Debug toggle (resolve transparency) */}
      <BuilderToolbarToggle active={showDebug} onClick={onDebug} title={t('debug.title')}>
        {t('debug.button')}
      </BuilderToolbarToggle>
    </>
  );
}
