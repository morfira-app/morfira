import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Database, FileText, Layers, Search, Zap } from 'lucide-react';

import { api } from '../../../lib/api-client.js';
import { elementLabel } from '../../elements/element-label.js';
import { useAuthStore } from '../../../stores/auth-store.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import {
  formatImportResult,
  type ImportDeactivation,
  type ImportSchemaRewrite,
} from '../import-preview.js';
import { localizeTemplate, templateCategory } from './vorlagen-text.js';
import TemplateSketch, { type SketchItem } from './TemplateSketch.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';

/** Preview derived from the bundle (backend: `services/template-preview.ts`, ADR 0067). */
export interface TemplatePreview {
  pageCount: number;
  pages: { slug: string; title: string; elementTypes: string[] }[];
  elementTypes: string[];
  actionCount: number;
  workflowStepHint: boolean;
  collections: string[];
  sampleRecordCount: number;
  layoutSketch: { gridCols: number; items: SketchItem[] };
}

export interface TemplateEntry {
  id: number;
  name: string;
  description: string | null;
  category: string;
  created_by: string | null;
  preview: TemplatePreview | null;
}

/**
 * Template gallery — what a template brings, **before** you create it.
 *
 * Before, this was a list of name and description. That made it impossible to tell how the app
 * is built, or whether it has any substance at all — and some of the shipped templates were
 * empty shells (ADR 0067). Each card now shows the layout sketch of the first page, the
 * building blocks used, the data model and **whether sample data comes along**. The latter is the
 * most honest signal: “starts empty” is a legitimate property, it just must not be a surprise
 * after creating.
 *
 * Used in two places: as a page (`/templates`) and in the app administration modal.
 */
export default function TemplateGallery({ onInstantiated }: { onInstantiated?: () => void }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const isAdmin = useAuthStore((s) => s.user?.isAdmin ?? false);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  /** The new app exists, but something arrived disabled or was left out — said before opening it. */
  const [created, setCreated] = useState<{ slug: string; text: string } | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  // The card that was clicked can be far down the list: bring the notice into view and to the reader.
  useEffect(() => {
    if (created) noticeRef.current?.focus();
  }, [created]);
  const bausteinName = useCallback((typ: string) => elementLabel(t, typ), [t]);

  const { data: storedTemplates = [], isLoading } = useQuery({
    // The preview's page titles come in the reader's language — a switch loads them again.
    queryKey: ['app-templates', i18n.language],
    queryFn: () => api.get<{ data: TemplateEntry[] }>('/api/admin/app-templates'),
    select: (r) => r.data,
  });
  // Shipped templates in the UI language; cards, search and the delete question read these texts.
  const templates = useMemo(
    () => storedTemplates.map((tpl) => localizeTemplate(t, tpl)),
    [storedTemplates, t]
  );

  const openApp = (slug: string) => {
    onInstantiated?.();
    void navigate({ to: '/$appSlug', params: { appSlug: slug } });
  };

  const instantiate = useMutation({
    mutationFn: ({ id }: { id: number }) =>
      api.post<{
        data: {
          appId: number;
          slug: string;
          deactivated?: ImportDeactivation[];
          schemaRewrite?: ImportSchemaRewrite;
        };
      }>(`/api/admin/app-templates/${id}/instantiate`, {}),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['admin-apps'] });
      void qc.invalidateQueries({ queryKey: ['apps'] });
      // As after an app import (`AdminAppsList`): what arrived disabled or was left out stays on
      // screen. The page change used to swallow it, and the gap showed up at the first use.
      const text = formatImportResult(res.data.deactivated ?? [], t, res.data.schemaRewrite);
      if (text) {
        setCreated({ slug: res.data.slug, text });
        return;
      }
      openApp(res.data.slug);
    },
    onError: (err: unknown) => setError(apiErrorLine(err, t)),
    onSettled: () => setBusyId(null),
  });

  const del = useMutation({
    mutationFn: (id: number) => api.delete(`/api/admin/app-templates/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['app-templates'] }),
    onError: (err: unknown) => setError(apiErrorLine(err, t)),
  });

  // Ask first, then delete: a shipped template comes from a migration and does not come back
  // by itself afterwards.
  const loeschen = async (tpl: TemplateEntry) => {
    const ok = await confirm({
      title: t('templates.confirmDeleteTitle'),
      text: t('templates.confirmDeleteText', { name: tpl.name }),
      confirmLabel: t('common.delete'),
    });
    if (!ok) return;
    setError(null);
    del.mutate(tpl.id);
  };

  const categories = useMemo(
    () => [...new Set(templates.map((tpl) => tpl.category))].sort(),
    [templates]
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return templates.filter((tpl) => {
      if (category && tpl.category !== category) return false;
      if (!q) return true;
      // Also search across the building blocks: “wo ist ein Kanban” (where is a Kanban) is a legitimate question to the gallery.
      const haystack = [
        tpl.name,
        tpl.description ?? '',
        ...(tpl.preview?.elementTypes ?? []),
        ...(tpl.preview?.elementTypes ?? []).map(bausteinName),
        ...(tpl.preview?.collections ?? []),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [templates, query, category, bausteinName]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[14rem] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('templates.searchPlaceholder')}
            aria-label={t('templates.searchPlaceholder')}
            className="w-full rounded-lg border border-gray-200 py-2 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100"
          />
        </div>
        {categories.length > 1 && (
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            aria-label={t('templates.category')}
            className="rounded-lg border border-gray-200 bg-white px-2 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100"
          >
            <option value="">{t('templates.allCategories')}</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {templateCategory(t, c)}
              </option>
            ))}
          </select>
        )}
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      {created && (
        <div
          ref={noticeRef}
          tabIndex={-1}
          role="status"
          className="rounded border border-amber-400 bg-amber-50 p-3 text-sm text-content dark:border-amber-600 dark:bg-amber-950"
        >
          <p className="whitespace-pre-line">{created.text}</p>
          <button
            type="button"
            onClick={() => openApp(created.slug)}
            className="mt-3 rounded bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700"
          >
            {t('templates.openApp')}
          </button>
        </div>
      )}

      {isLoading ? (
        <p className="text-sm text-gray-400 dark:text-gray-500">{t('common.loading')}</p>
      ) : visible.length === 0 ? (
        <p className="text-sm text-gray-400 dark:text-gray-500">{t('templates.empty')}</p>
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {visible.map((tpl) => {
            const p = tpl.preview;
            return (
              <li
                key={tpl.id}
                className="flex flex-col rounded-lg border border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-800"
              >
                {p && (
                  <TemplateSketch gridCols={p.layoutSketch.gridCols} items={p.layoutSketch.items} />
                )}

                <div className="mt-3 min-w-0 flex-1">
                  <h3 className="truncate text-sm font-semibold text-gray-800 dark:text-gray-100">
                    {tpl.name}
                  </h3>
                  {tpl.description && (
                    <p className="mt-1 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
                      {tpl.description}
                    </p>
                  )}

                  {p && (
                    <dl className="mt-3 space-y-1.5 text-[11px] text-gray-500 dark:text-gray-400">
                      <div className="flex items-start gap-1.5">
                        <FileText className="mt-px h-3.5 w-3.5 shrink-0 text-gray-400" />
                        <dd className="min-w-0">
                          {t('templates.pagesCount', { count: p.pageCount })}
                          {p.pages.length > 0 && (
                            <span className="text-gray-400 dark:text-gray-500">
                              {' — '}
                              {p.pages.map((pg) => pg.title).join(', ')}
                            </span>
                          )}
                        </dd>
                      </div>

                      {p.elementTypes.length > 0 && (
                        <div className="flex items-start gap-1.5">
                          <Layers className="mt-px h-3.5 w-3.5 shrink-0 text-gray-400" />
                          <dd className="min-w-0 break-words">
                            {p.elementTypes.map(bausteinName).join(', ')}
                          </dd>
                        </div>
                      )}

                      {p.collections.length > 0 && (
                        <div className="flex items-start gap-1.5">
                          <Database className="mt-px h-3.5 w-3.5 shrink-0 text-gray-400" />
                          {/* The identifiers of the tables (`maengel`, `plaene`) are technical — the card names the count. */}
                          <dd className="min-w-0" title={p.collections.join(', ')}>
                            {t('templates.tablesCount', { count: p.collections.length })}
                          </dd>
                        </div>
                      )}

                      {p.actionCount > 0 && (
                        <div className="flex items-start gap-1.5">
                          <Zap className="mt-px h-3.5 w-3.5 shrink-0 text-gray-400" />
                          <dd>{t('templates.actionsCount', { count: p.actionCount })}</dd>
                        </div>
                      )}
                    </dl>
                  )}

                  {p && (
                    <p
                      className={[
                        'mt-3 inline-block rounded px-1.5 py-0.5 text-[11px] font-medium',
                        p.sampleRecordCount > 0
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                          : 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400',
                      ].join(' ')}
                    >
                      {p.sampleRecordCount > 0
                        ? t('templates.withSampleData', { count: p.sampleRecordCount })
                        : t('templates.startsEmpty')}
                    </p>
                  )}
                </div>

                <div className="mt-3 flex items-center gap-2 border-t border-gray-100 pt-3 dark:border-gray-700">
                  <button
                    onClick={() => {
                      // Do not ask for a short name: the server takes the first free one (`freiesAppKuerzel`).
                      setError(null);
                      setCreated(null);
                      setBusyId(tpl.id);
                      instantiate.mutate({ id: tpl.id });
                    }}
                    disabled={instantiate.isPending}
                    className="rounded bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {busyId === tpl.id && instantiate.isPending
                      ? t('templates.creating')
                      : t('templates.use')}
                  </button>
                  {isAdmin && (
                    <button
                      onClick={() => void loeschen(tpl)}
                      className="text-xs text-red-600 hover:underline dark:text-red-400"
                    >
                      {t('common.delete')}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
