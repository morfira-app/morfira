import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { api } from '../../../lib/api-client.js';
import { usePageContext } from '../../page-context/use-page-context.js';
import type { ElementProps } from '../registry.js';
import { useAkzent } from '../akzent.js';

interface SavedViewsConfig {
  viewKey?: string;
  title?: string;
  allowShared?: boolean;
}

interface SavedView {
  id: number;
  name: string;
  params: Record<string, unknown>;
  /** Snapshot of the element layouts (ADR 0080) — empty for views from before that. */
  layouts?: Record<string, unknown>;
  owner: string;
  isShared: boolean;
  createdAt: string;
}

/** Build a query string from a stored param snapshot (values stringified). */
function toQuery(params: Record<string, unknown>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  }
  return sp.toString();
}

/**
 * saved-views (B2): save the current page param state under a name and reload it later — a named,
 * shareable filter view. Loading a view navigates to the current path with the stored params as the
 * query string, so the page re-resolves with that filter state. Views are private or shared.
 */
export default function SavedViewsElement({ element }: ElementProps) {
  const akzent = useAkzent();
  const cfg = element.config as unknown as SavedViewsConfig;
  const { t } = useTranslation();
  const ctx = usePageContext();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const viewKey = cfg.viewKey ?? '';
  const appId = ctx.getTree().app.APP_ID;
  const me = ctx.getTree().user?.USERNAME;

  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);

  const listKey = ['saved-views', appId, viewKey];
  const { data: views } = useQuery({
    queryKey: listKey,
    queryFn: () =>
      api.get<{ data: SavedView[] }>(
        `/api/apps/${appId}/saved-views?viewKey=${encodeURIComponent(viewKey)}`
      ),
    select: (r) => r.data,
    enabled: viewKey.length > 0,
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      const params = ctx.getTree().params as Record<string, unknown>;
      const pageId = Number(ctx.getTree().page?.PAGE_ID);
      return api.post(`/api/apps/${appId}/saved-views`, {
        viewKey,
        name: name.trim(),
        params,
        isShared: cfg.allowShared ? shared : false,
        // Along with the page the server also takes the column layout of every table (ADR 0080): sort order,
        // hidden columns, widths, order and set filters. Before, “Autofilter setzen und als Sicht behalten”
        // (set an autofilter and keep it as a view) ended at the element boundary.
        ...(Number.isFinite(pageId) ? { pageId } : {}),
      });
    },
    onSuccess: () => {
      setName('');
      setShared(false);
      setOpen(false);
      void qc.invalidateQueries({ queryKey: listKey });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/api/apps/${appId}/saved-views/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: listKey }),
  });

  /**
   * Set the layout first, then navigate — in this order.
   *
   * The table reads its layout **with the page load** (ADR 0075), so that it is correct on the first
   * render. The other way around it would first show the old view and then jump.
   *
   * A failure while applying costs the layout, not the navigation: the parameters are the
   * core of the view, the layout is the cherry on top.
   */
  const loadView = async (view: SavedView) => {
    const pageId = Number(ctx.getTree().page?.PAGE_ID);
    if (Number.isFinite(pageId) && Object.keys(view.layouts ?? {}).length > 0) {
      try {
        await api.post(`/api/apps/${appId}/saved-views/${view.id}/apply`, { pageId });
      } catch (err) {
        console.warn('saved view: layout could not be applied', err);
      }
    }
    const qs = toQuery(view.params);
    void navigate({ to: `${window.location.pathname}${qs ? `?${qs}` : ''}` });
  };

  if (!viewKey) {
    return (
      <div className="p-3 text-xs text-gray-400 dark:text-gray-500 border-2 border-dashed border-gray-200 dark:border-gray-700 rounded-lg">
        {t('savedViews.noKey')}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2 p-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-gray-800 dark:text-gray-100">
          {cfg.title ?? t('savedViews.title')}
        </h3>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="text-xs px-2 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/40"
        >
          {t('savedViews.saveCurrent')}
        </button>
      </div>

      {open && (
        <div className="flex flex-col gap-2 p-2 rounded-lg bg-gray-50 dark:bg-gray-900">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('savedViews.namePlaceholder')}
            className="w-full px-2 py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
          />
          {cfg.allowShared && (
            <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
              <input
                type="checkbox"
                checked={shared}
                onChange={(e) => setShared(e.target.checked)}
              />
              {t('savedViews.shareLabel')}
            </label>
          )}
          <button
            type="button"
            disabled={!name.trim() || saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
            className={`self-start text-xs px-3 py-1.5 rounded-lg disabled:opacity-50 ${akzent('knopf')}`}
          >
            {t('savedViews.save')}
          </button>
        </div>
      )}

      <ul className="flex flex-col gap-1">
        {(views ?? []).length === 0 && (
          <li className="text-xs text-gray-400 dark:text-gray-500">{t('savedViews.empty')}</li>
        )}
        {(views ?? []).map((view) => (
          <li key={view.id} className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void loadView(view)}
              className="flex-1 flex items-center gap-2 text-left text-sm px-2 py-1 rounded-lg text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700"
            >
              <span className="truncate">{view.name}</span>
              {view.isShared && (
                <span className="text-[10px] px-1 rounded bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400">
                  {t('savedViews.sharedBadge')}
                </span>
              )}
            </button>
            {view.owner === me && (
              <button
                type="button"
                title={t('savedViews.delete')}
                onClick={() => deleteMutation.mutate(view.id)}
                className="text-xs text-gray-300 dark:text-gray-600 hover:text-red-500 dark:hover:text-red-400 px-1"
              >
                ✕
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
