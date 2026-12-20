import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEditorStore } from './editor-store.js';
import { ConfigForm } from './ConfigForm.js';
import { DataSourceEditor } from './DataSourceEditor.js';
import { UiRuleEditor } from './UiRuleEditor.js';
import PlacementFacet from './PlacementFacet.js';
import { ElternHinweis } from './ElternHinweis.js';
import { LayoutSettingsFields } from './LayoutSettingsFields.js';
import { useSaveTemplate } from './hooks/use-element-templates.js';
import { renameRefInElements, renameRefInRules, isValidRef } from '@morfira/builder-shared';
import { elementLabel } from '../elements/element-label.js';
import HelpButton from '../help/HelpButton.js';
import UsagesDialog from '../admin/UsagesDialog.js';
import type { AdminPage } from './PageManagerBar.js';
import { api } from '../../lib/api-client.js';
import { PageRolesField } from './PageRolesField.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import IconPicker from '../icons/IconPicker.js';
import LocalizableTextInput from './LocalizableTextInput.js';
import type { DataSource, UiRule } from '@morfira/types';

type SidebarTab = 'properties' | 'data' | 'rules';

interface Props {
  selectedPage?: AdminPage | null;
  onPageSaved?: (updated: AdminPage) => void;
  appId?: number | null;
  /**
   * Look generation of the app (ADR 0474) — the bar itself stays administration (generation 1), but the
   * "Platzierung" (placement) group shows the height default the page has in its app (ADR 0476).
   */
  optikGeneration?: number;
}

export function EditorSidebar({
  selectedPage,
  onPageSaved,
  appId: appIdProp,
  optikGeneration = 1,
}: Props) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState<SidebarTab>('properties');
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [showUsages, setShowUsages] = useState(false);
  // ref_name value when the input gained focus — the rename refactoring compares against it on blur.
  const [refNameOnFocus, setRefNameOnFocus] = useState<string | null>(null);

  const {
    selectedElementId,
    elements,
    updateConfig,
    updateDataSource,
    updateRefName,
    updateMeta,
    meta,
    appId: storeAppId,
    pageId: currentPageId,
  } = useEditorStore();

  const appId = appIdProp ?? storeAppId;
  const confirm = useConfirm();
  const saveTemplateMutation = useSaveTemplate(storeAppId);
  const selected = elements.find((e) => e.id === selectedElementId);
  /**
   * Key of the forms: the **position**, not the ID. Saving assigns every element a
   * new ID (`carrySelection`); with the ID as key the form rebuilt itself afterwards —
   * the open column folded shut, the scroll position was gone. A change of selection always changes the
   * position and still resets the form.
   */
  const formKey = selected ? `el-${elements.indexOf(selected)}` : '';
  // Before both branches, so that the hook order stays the same across all render paths
  // (rule 17) — the result only needs branch 2.
  const hasChildren = useHasChildren(appId, currentPageId);

  // ── Branch 1: element selected ───────────────────────────────────────────────
  if (selectedElementId && selected) {
    // Rename refactoring (ADR 0059): after the ref_name field is left with a changed value,
    // offer to rewrite all references on this page — element configs/data sources (store,
    // normal save path incl. version snapshot) and the page's UI rules (own PUT). Opt-in via
    // confirm; app-wide hits stay advisory in the usages dialog.
    const handleRefRename = async (oldRef: string) => {
      const newRef = selected.ref_name ?? '';
      if (oldRef === newRef || !isValidRef(oldRef) || !isValidRef(newRef)) return;

      const others = elements.filter((e) => e.id !== selected.id);
      const elementResult = renameRefInElements(others, oldRef, newRef);

      interface DbUiRule {
        id: number;
        rule: UiRule;
        sort_order: number;
      }
      let ruleResult: { rules: UiRule[]; count: number } = { rules: [], count: 0 };
      if (currentPageId !== null) {
        try {
          const res = await api.get<{ data: DbUiRule[] }>(
            `/api/admin/pages/${currentPageId}/ui-rules`
          );
          ruleResult = renameRefInRules(
            res.data.map((r) => r.rule),
            oldRef,
            newRef
          );
        } catch (err) {
          console.warn('ref rename: loading ui-rules failed — offering element refs only', err);
        }
      }

      const total = elementResult.count + ruleResult.count;
      if (total === 0) return;
      const ok = await confirm({
        text: t('editor.sidebar.renameRefsConfirm', { count: total, old: oldRef, new: newRef }),
        tone: 'neutral', // an offer, not a loss action: the save path creates a snapshot
      });
      if (!ok) return;

      for (const patch of elementResult.patches) {
        if (patch.config) updateConfig(patch.id, patch.config);
        if (patch.dataSource !== undefined)
          updateDataSource(patch.id, patch.dataSource as DataSource | null);
      }
      if (ruleResult.count > 0 && currentPageId !== null) {
        try {
          await api.put(`/api/admin/pages/${currentPageId}/ui-rules`, {
            rules: ruleResult.rules.map((r, i) => ({ rule: r, sort_order: i })),
          });
          void qc.invalidateQueries({ queryKey: ['ui-rules', currentPageId] });
        } catch (err) {
          console.warn('ref rename: updating ui-rules failed — element refs were rewritten', err);
        }
      }
    };

    const handleSaveTemplate = () => {
      const name = prompt(
        t('editor.sidebar.templateNamePrompt', { name: elementLabel(t, selected.element_type) })
      );
      if (!name) return;
      setSavingTemplate(true);
      saveTemplateMutation.mutate(
        {
          name,
          element_type: selected.element_type,
          config: selected.config,
          data_source: selected.data_source as Record<string, unknown> | null,
        },
        { onSettled: () => setSavingTemplate(false) }
      );
    };

    return (
      <div className="flex flex-col h-full">
        <TabBar
          tabs={[
            { id: 'properties', label: t('editor.sidebar.tabProperties') },
            { id: 'data', label: t('editor.sidebar.tabData') },
            { id: 'rules', label: t('editor.sidebar.tabRules') },
          ]}
          active={activeTab}
          onChange={(v) => setActiveTab(v as SidebarTab)}
        />

        <div className="px-3 py-2 border-b border-gray-100 dark:border-gray-700 flex items-center justify-between">
          <div>
            <div className="flex items-center gap-1.5">
              <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">
                {elementLabel(t, selected.element_type)}
              </p>
              <HelpButton
                category="element"
                typeKey={selected.element_type}
                title={elementLabel(t, selected.element_type)}
              />
            </div>
            <p className="text-xs text-gray-400 dark:text-gray-500">ID: {selected.id}</p>
            <ElternHinweis elementId={selected.id} />
          </div>
          <button
            onClick={handleSaveTemplate}
            disabled={savingTemplate}
            title={t('editor.sidebar.asTemplateTitle')}
            className="text-xs text-amber-600 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-300 disabled:opacity-50 px-2 py-1 hover:bg-amber-50 dark:hover:bg-amber-950/40 rounded"
          >
            {t('editor.sidebar.asTemplate')}
          </button>
        </div>

        {activeTab !== 'rules' && (
          <div className="px-3 py-2 border-b border-gray-100 dark:border-gray-700">
            <div className="flex items-center justify-between mb-0.5">
              <label className="block text-xs font-medium text-gray-600 dark:text-gray-300">
                {t('editor.sidebar.refName')}
              </label>
              {selected.ref_name && appId != null && (
                <button
                  onClick={() => setShowUsages(true)}
                  className="text-[11px] text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
                >
                  {t('usages.button')}
                </button>
              )}
            </div>
            <input
              type="text"
              value={selected.ref_name ?? ''}
              onChange={(e) => updateRefName(selected.id, e.target.value)}
              onFocus={(e) => setRefNameOnFocus(e.target.value)}
              onBlur={() => {
                const oldRef = refNameOnFocus;
                setRefNameOnFocus(null);
                if (oldRef !== null) void handleRefRename(oldRef);
              }}
              placeholder={t('editor.sidebar.refNamePlaceholder')}
              className="w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 font-mono"
            />
            <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">
              {'${page.elements.<name>.value}'}
            </p>
          </div>
        )}
        {showUsages && appId != null && selected.ref_name && (
          <UsagesDialog
            appId={appId}
            target={{ kind: 'element', key: selected.ref_name }}
            onClose={() => setShowUsages(false)}
          />
        )}

        <div className="flex-1 overflow-y-auto">
          {activeTab === 'properties' && (
            <>
              <ConfigForm
                key={formKey}
                elementType={selected.element_type}
                config={selected.config}
                onChange={(patch) => updateConfig(selected.id, patch)}
              />
              {/* Group 7 is at the end — geometry is dragged on the canvas, not here (ADR 0082). */}
              <PlacementFacet
                key={`placement-${formKey}`}
                elementId={selected.id}
                config={selected.config}
                onChange={(patch) => updateConfig(selected.id, patch)}
                appId={appId}
                optikGeneration={optikGeneration}
              />
            </>
          )}
          {activeTab === 'data' && storeAppId !== null && currentPageId !== null && (
            <DataSourceEditor elementId={selected.id} appId={storeAppId} pageId={currentPageId} />
          )}
          {activeTab === 'rules' && (
            // Key per element: the "alle Regeln" (all rules) toggle applies to the selected element.
            <UiRuleEditor key={formKey} elementRef={selected.ref_name ?? null} />
          )}
        </div>
      </div>
    );
  }

  // ── Branch 2: no element selected ────────────────────────────────────────────
  const isCurrentPage = selectedPage?.id === currentPageId;

  return (
    <div className="flex flex-col h-full">
      <TabBar
        tabs={[
          { id: 'properties', label: t('editor.sidebar.tabPage') },
          { id: 'rules', label: t('editor.sidebar.tabRules') },
        ]}
        active={activeTab === 'data' ? 'properties' : activeTab}
        onChange={(v) => setActiveTab(v as SidebarTab)}
      />
      <div className="flex-1 overflow-y-auto p-4">
        {activeTab === 'rules' ? (
          <UiRuleEditor />
        ) : selectedPage ? (
          isCurrentPage ? (
            <CurrentPageForm
              appId={appId}
              meta={meta}
              onMetaChange={updateMeta}
              hasChildren={hasChildren}
              countRefs={elements
                .filter((e) => e.data_source && e.ref_name)
                .map((e) => e.ref_name as string)}
            />
          ) : (
            <OtherPageForm
              page={selectedPage}
              appId={appId}
              {...(onPageSaved ? { onPageSaved } : {})}
            />
          )
        ) : (
          <div className="p-3 bg-gray-50 dark:bg-gray-900 rounded-lg text-xs text-gray-400 dark:text-gray-500 text-center mt-4">
            {t('editor.sidebar.clickElementHint')}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Does this page have subpages? Decides whether the collapse behavior is offered at all —
 * a collapse mode on a leaf would be a setting without effect. Reads the same
 * `admin-pages` cache that the PageManagerBar fills anyway (no additional round trip).
 */
function useHasChildren(appId: number | null, pageId: number | null | undefined): boolean {
  const { data } = useQuery({
    queryKey: ['admin-pages', appId],
    queryFn: () => api.get<{ data: AdminPage[] }>(`/api/admin/apps/${appId}/pages`),
    select: (r) => r.data,
    enabled: appId !== null && pageId != null,
  });
  return (data ?? []).some((p) => p.parent_id === pageId);
}

// ── Show heading ──────────────────────────────────────────────────────────────

/**
 * `meta.headingVisible` (ADR 0478): the field already existed in the schema for the explicit heading,
 * but without any control. From look generation 2 on it also switches off the page title that the shell sets above
 * a page without a header — which is why it now sits in the group (rule 30c: what the renderer reads, the
 * editor offers).
 */
function UeberschriftZeigenFeld({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <div>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          data-testid="heading-visible"
          className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400 focus:ring-blue-400"
        />
        <span className="text-xs font-medium text-gray-600 dark:text-gray-300">
          {t('editor.sidebar.headingVisible')}
        </span>
      </label>
      <p className="mt-0.5 text-[11px] text-gray-400 dark:text-gray-500">
        {t('editor.sidebar.headingVisibleHint')}
      </p>
    </div>
  );
}

// ── CurrentPageForm ───────────────────────────────────────────────────────────
// Shows the currently-editing page's meta from the editor store (saved with full page save).

interface CurrentPageFormProps {
  appId: number | null;
  meta: import('@morfira/types').PageMeta;
  onMetaChange: (patch: Partial<import('@morfira/types').PageMeta>) => void;
  /** The collapse behavior only makes sense with subpages. */
  hasChildren: boolean;
  /** Elements with a data source — only they can supply a menu counter (ADR 0192). */
  countRefs: string[];
}

function CurrentPageForm({
  appId,
  meta,
  onMetaChange,
  hasChildren,
  countRefs,
}: CurrentPageFormProps) {
  const { t } = useTranslation();
  return (
    <div className="space-y-3">
      <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">
        {t('editor.sidebar.pageSettings')}
      </p>

      <div>
        <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-0.5">
          {t('editor.sidebar.title')}
        </label>
        <LocalizableTextInput
          value={meta.title}
          onChange={(title) => onMetaChange({ title })}
          testId="page-meta-title"
        />
      </div>

      <div>
        <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-0.5">
          {t('editor.sidebar.pageIcon')}
        </label>
        <IconPicker
          value={meta.icon ?? ''}
          // Clearing means `''`, not "no key": the patch is laid over the old values,
          // so a missing key simply left the old icon in place.
          onChange={(v) => onMetaChange({ icon: v })}
        />
      </div>

      <div>
        <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-0.5">
          {t('editor.sidebar.heading')}
        </label>
        <LocalizableTextInput
          value={meta.heading}
          onChange={(heading) => onMetaChange({ heading })}
          placeholder={t('editor.sidebar.headingPlaceholder')}
        />
      </div>

      <UeberschriftZeigenFeld
        checked={meta.headingVisible !== false}
        onChange={(headingVisible) => onMetaChange({ headingVisible })}
      />

      <div>
        <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-0.5">
          {t('editor.sidebar.pageType')}
        </label>
        <select
          value={meta.pageType}
          onChange={(e) =>
            onMetaChange({
              pageType: e.target.value as 'standard' | 'dashboard' | 'form' | 'report',
            })
          }
          className="w-full px-2 py-1.5 border border-gray-200 dark:border-gray-700 rounded text-sm focus:outline-none focus:ring-1 focus:ring-blue-400 bg-white dark:bg-gray-800"
        >
          <option value="standard">{t('editor.sidebar.pageTypeStandard')}</option>
          <option value="dashboard">{t('editor.sidebar.pageTypeDashboard')}</option>
          <option value="form">{t('editor.sidebar.pageTypeForm')}</option>
          <option value="report">{t('editor.sidebar.pageTypeReport')}</option>
        </select>
      </div>

      <div>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={meta.showInMenu !== false}
            onChange={(e) => onMetaChange({ showInMenu: e.target.checked })}
            className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400 focus:ring-blue-400"
          />
          <span className="text-xs font-medium text-gray-600 dark:text-gray-300">
            {t('editor.sidebar.showInMenu')}
          </span>
        </label>
        <p className="mt-0.5 text-[11px] text-gray-400 dark:text-gray-500">
          {t('editor.sidebar.showInMenuHint')}
        </p>
      </div>

      <PageRolesField
        appId={appId}
        value={meta.roles}
        onChange={(roles) => onMetaChange({ roles })}
      />
      <PageRolesField
        appId={appId}
        art="schreiben"
        value={meta.writeRoles}
        onChange={(writeRoles) => onMetaChange({ writeRoles })}
      />

      <div>
        <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-0.5">
          {t('editor.sidebar.navCount')}
        </label>
        <select
          value={meta.navCount?.element ?? ''}
          onChange={(e) =>
            onMetaChange({ navCount: e.target.value ? { element: e.target.value } : null })
          }
          className="w-full px-2 py-1.5 border border-gray-200 dark:border-gray-700 rounded text-sm focus:outline-none focus:ring-1 focus:ring-blue-400 bg-white dark:bg-gray-800"
        >
          <option value="">{t('editor.sidebar.navCountNone')}</option>
          {countRefs.map((ref) => (
            <option key={ref} value={ref}>
              {ref}
            </option>
          ))}
        </select>
        <p className="mt-0.5 text-[11px] text-gray-400 dark:text-gray-500">
          {t('editor.sidebar.navCountHint')}
        </p>
      </div>

      <div>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={meta.shareTarget === true}
            onChange={(e) => onMetaChange({ shareTarget: e.target.checked })}
            className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400 focus:ring-blue-400"
          />
          <span className="text-xs font-medium text-gray-600 dark:text-gray-300">
            {t('editor.sidebar.shareTarget')}
          </span>
        </label>
        <p className="mt-0.5 text-[11px] text-gray-400 dark:text-gray-500">
          {t('editor.sidebar.shareTargetHint')}
        </p>
      </div>

      {hasChildren && (
        <div>
          <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-0.5">
            {t('editor.sidebar.collapseMode')}
          </label>
          <select
            value={meta.collapseMode ?? 'none'}
            onChange={(e) =>
              onMetaChange({
                collapseMode: e.target.value as 'none' | 'collapsed' | 'expanded',
              })
            }
            className="w-full px-2 py-1.5 border border-gray-200 dark:border-gray-700 rounded text-sm focus:outline-none focus:ring-1 focus:ring-blue-400 bg-white dark:bg-gray-800"
          >
            <option value="none">{t('editor.sidebar.collapseNone')}</option>
            <option value="collapsed">{t('editor.sidebar.collapseCollapsed')}</option>
            <option value="expanded">{t('editor.sidebar.collapseExpanded')}</option>
          </select>
          <p className="mt-0.5 text-[11px] text-gray-400 dark:text-gray-500">
            {t('editor.sidebar.collapseModeHint')}
          </p>
        </div>
      )}

      <div>
        <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-0.5">
          {t('editor.sidebar.pageHelp')}
        </label>
        <LocalizableTextInput
          rows={4}
          value={meta.help}
          onChange={(help) => onMetaChange({ help })}
          placeholder={t('editor.sidebar.pageHelpPlaceholder')}
        />
        <p className="mt-0.5 text-[11px] text-gray-400 dark:text-gray-500">
          {t('editor.sidebar.pageHelpHint')}
        </p>
      </div>

      <LayoutSettingsFields />

      <div className="pt-1 p-3 bg-blue-50 dark:bg-blue-950/40 rounded-lg text-xs text-blue-500 text-center">
        {t('editor.sidebar.currentPageHint')}
      </div>
    </div>
  );
}

// ── OtherPageForm ─────────────────────────────────────────────────────────────
// Shows meta for a page that is NOT the currently-editing page — saves immediately via PATCH.

interface OtherPageFormProps {
  page: AdminPage;
  appId: number | null;
  onPageSaved?: (updated: AdminPage) => void;
}

function OtherPageForm({ page, appId, onPageSaved }: OtherPageFormProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const rawParams = useParams({ strict: false }) as { appSlug?: string };
  const appSlug = rawParams.appSlug ?? '';

  const [localMeta, setLocalMeta] = useState(page.meta);
  const [localActive, setLocalActive] = useState(page.is_active);

  // Sync local state when the selected page changes
  useEffect(() => {
    setLocalMeta(page.meta);
    setLocalActive(page.is_active);
  }, [page.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveMutation = useMutation({
    mutationFn: () =>
      api.patch<{ data: AdminPage }>(`/api/admin/pages/${page.id}/meta`, {
        meta: localMeta,
        isActive: localActive,
      }),
    onSuccess: (res: { data: AdminPage }) => {
      void qc.invalidateQueries({ queryKey: ['admin-pages', appId] });
      void qc.invalidateQueries({ queryKey: ['app-nav', appId] });
      onPageSaved?.(res.data);
    },
  });

  const patch = (p: Partial<typeof localMeta>) => setLocalMeta((prev) => ({ ...prev, ...p }));

  return (
    <div className="space-y-3">
      {/* Header with page slug + open button */}
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">
          {t('editor.sidebar.pageSettings')}
        </p>
        <button
          onClick={() =>
            void navigate({
              to: '/$appSlug/page-builder/$pageId',
              params: { appSlug, pageId: String(page.id) },
            })
          }
          className="text-xs text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 px-2 py-0.5 rounded hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors"
          title={t('editor.pageOpenForEditing')}
        >
          {t('editor.pageOpenBtn')} →
        </button>
      </div>

      <p className="text-xs text-gray-400 dark:text-gray-500 font-mono">/{page.slug}</p>

      <div>
        <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-0.5">
          {t('editor.sidebar.title')}
        </label>
        <LocalizableTextInput value={localMeta.title} onChange={(title) => patch({ title })} />
      </div>

      <div>
        <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-0.5">
          {t('editor.sidebar.pageIcon')}
        </label>
        <IconPicker value={localMeta.icon ?? ''} onChange={(v) => patch({ icon: v })} />
      </div>

      <div>
        <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-0.5">
          {t('editor.sidebar.heading')}
        </label>
        <LocalizableTextInput
          value={localMeta.heading}
          onChange={(heading) => patch({ heading })}
          placeholder={t('editor.sidebar.headingPlaceholder')}
        />
      </div>

      <UeberschriftZeigenFeld
        checked={localMeta.headingVisible !== false}
        onChange={(headingVisible) => patch({ headingVisible })}
      />

      <div>
        <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-0.5">
          {t('editor.sidebar.pageType')}
        </label>
        <select
          value={localMeta.pageType ?? 'standard'}
          onChange={(e) =>
            patch({ pageType: e.target.value as 'standard' | 'dashboard' | 'form' | 'report' })
          }
          className="w-full px-2 py-1.5 border border-gray-200 dark:border-gray-700 rounded text-sm focus:outline-none focus:ring-1 focus:ring-blue-400 bg-white dark:bg-gray-800"
        >
          <option value="standard">{t('editor.sidebar.pageTypeStandard')}</option>
          <option value="dashboard">{t('editor.sidebar.pageTypeDashboard')}</option>
          <option value="form">{t('editor.sidebar.pageTypeForm')}</option>
          <option value="report">{t('editor.sidebar.pageTypeReport')}</option>
        </select>
      </div>

      <div>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={localMeta.showInMenu !== false}
            onChange={(e) => patch({ showInMenu: e.target.checked })}
            className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400 focus:ring-blue-400"
          />
          <span className="text-xs font-medium text-gray-600 dark:text-gray-300">
            {t('editor.sidebar.showInMenu')}
          </span>
        </label>
        <p className="mt-0.5 text-[11px] text-gray-400 dark:text-gray-500">
          {t('editor.sidebar.showInMenuHint')}
        </p>
      </div>

      <PageRolesField
        appId={appId}
        value={localMeta.roles}
        onChange={(roles) => patch({ roles })}
      />

      <div>
        <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-0.5">
          {t('editor.sidebar.pageHelp')}
        </label>
        <LocalizableTextInput
          rows={4}
          value={localMeta.help}
          onChange={(help) => patch({ help })}
          placeholder={t('editor.sidebar.pageHelpPlaceholder')}
        />
        <p className="mt-0.5 text-[11px] text-gray-400 dark:text-gray-500">
          {t('editor.sidebar.pageHelpHint')}
        </p>
      </div>

      <div className="flex items-center gap-2">
        <input
          id="page-is-active"
          type="checkbox"
          checked={localActive}
          onChange={(e) => setLocalActive(e.target.checked)}
          className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400 focus:ring-blue-400"
        />
        <label
          htmlFor="page-is-active"
          className="text-xs font-medium text-gray-600 dark:text-gray-300"
        >
          {t('editor.sidebar.pageActive')}
        </label>
      </div>

      <button
        onClick={() => saveMutation.mutate()}
        disabled={saveMutation.isPending}
        className="w-full px-3 py-1.5 bg-blue-600 text-white text-xs font-medium rounded hover:bg-blue-700 disabled:opacity-50 transition-colors"
      >
        {saveMutation.isPending ? t('common.saving') : t('common.save')}
      </button>

      {saveMutation.isSuccess && (
        <p className="text-xs text-green-600 dark:text-green-400 text-center">
          {t('editor.sidebar.pageSaved')}
        </p>
      )}
    </div>
  );
}

// ── TabBar ────────────────────────────────────────────────────────────────────

interface TabBarProps {
  tabs: Array<{ id: string; label: string }>;
  active: string;
  onChange: (id: string) => void;
}

function TabBar({ tabs, active, onChange }: TabBarProps) {
  return (
    <div className="flex border-b border-gray-200 dark:border-gray-700 shrink-0">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          data-testid={`sidebar-tab-${tab.id}`}
          onClick={() => onChange(tab.id)}
          className={[
            'flex-1 px-2 py-2 text-xs font-medium transition-colors',
            active === tab.id
              ? 'border-b-2 border-blue-600 text-blue-600 dark:text-blue-400'
              : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200',
          ].join(' ')}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}
