import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { CRUD_FORMS, CRUD_SLUG_PATTERN, type CrudForm } from '@morfira/zod-schemas';

import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';

interface Props {
  appId: number;
  appSlug?: string | undefined;
  collection: string;
  onClose: () => void;
  /** Without `appSlug` the dialog cannot jump there — then it only reports what was created. */
  onCreated?: (slug: string) => void;
}

interface Proposal {
  title: string;
  slug: string;
  existing: Array<{ id: number; slug: string; title: string }>;
}

/** Where to go after creating. */
type After = 'view' | 'edit';

/**
 * “Seite erzeugen” (create page) (ADR 0261): asks about shape, title, URL and menu before creating and
 * names pages that already show this table as a list. Before, a click immediately created a
 * page with a timestamp URL — and every further click another one.
 */
export default function CrudPageDialog({ appId, appSlug, collection, onClose, onCreated }: Props) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [form, setForm] = useState<CrudForm>('list');
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [showInMenu, setShowInMenu] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const url = `/api/admin/apps/${appId}/collections/${encodeURIComponent(collection)}/crud-page`;
  const proposal = useQuery({
    queryKey: ['crud-page-proposal', appId, collection],
    queryFn: () => api.get<{ data: Proposal }>(url),
    select: (r) => r.data,
  });
  // The suggestion fills the fields once; after that they belong to the admin.
  useEffect(() => {
    if (!proposal.data) return;
    setTitle((v) => v || proposal.data.title);
    setSlug((v) => v || proposal.data.slug);
  }, [proposal.data]);

  const create = useMutation({
    mutationFn: (_after: After) =>
      api.post<{ data: { id: number; slug: string } }>(url, {
        form,
        title: title.trim(),
        slug: slug.trim(),
        showInMenu,
      }),
    onSuccess: (res, after) => {
      void qc.invalidateQueries({ queryKey: ['app-nav'] });
      void qc.invalidateQueries({ queryKey: ['crud-page-proposal', appId, collection] });
      if (!appSlug) {
        onCreated?.(res.data.slug);
        onClose();
        return;
      }
      if (after === 'edit') {
        void navigate({
          to: '/$appSlug/page-builder/$pageId',
          params: { appSlug, pageId: String(res.data.id) },
        });
      } else {
        void navigate({
          to: '/$appSlug/$pageSlug',
          params: { appSlug, pageSlug: res.data.slug },
        });
      }
    },
    onError: (err: unknown) => setError(apiErrorLine(err, t)),
  });

  const slugValid = CRUD_SLUG_PATTERN.test(slug.trim());
  const ready = !proposal.isLoading && title.trim().length > 0 && slugValid && !create.isPending;
  const existing = proposal.data?.existing ?? [];
  const input = 'w-full rounded border border-edge bg-surface px-2 py-1 text-sm text-content';
  const submit = (after: After) => {
    setError(null);
    create.mutate(after);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <form
        className="max-h-full w-full max-w-lg space-y-4 overflow-y-auto rounded-lg border border-edge bg-surface p-5 shadow-xl"
        data-testid="crud-page-dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) submit('view');
        }}
      >
        <div>
          <h2 className="text-sm font-semibold text-content">
            {t('crudPage.title', { collection })}
          </h2>
          <p className="mt-1 text-xs text-content-muted">{t('crudPage.intro')}</p>
        </div>

        {proposal.error && (
          <p className="text-sm text-red-600 dark:text-red-400">
            {apiErrorLine(proposal.error, t)}
          </p>
        )}

        {existing.length > 0 && (
          <div
            data-testid="crud-page-existing"
            className="rounded border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-700 dark:bg-amber-950/40"
          >
            <p className="mb-1 text-amber-900 dark:text-amber-200">
              {t('crudPage.existing', { count: existing.length })}
            </p>
            <ul className="space-y-0.5">
              {existing.map((p) => (
                <li key={p.id}>
                  {appSlug ? (
                    <button
                      type="button"
                      onClick={() =>
                        void navigate({
                          to: '/$appSlug/$pageSlug',
                          params: { appSlug, pageSlug: p.slug },
                        })
                      }
                      className="text-left text-amber-900 underline hover:no-underline dark:text-amber-200"
                    >
                      {p.title}
                    </button>
                  ) : (
                    <span className="text-amber-900 dark:text-amber-200">{p.title}</span>
                  )}{' '}
                  <span className="font-mono text-xs text-amber-700 dark:text-amber-400">
                    /{p.slug}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <fieldset className="space-y-2">
          <legend className="mb-1 text-xs text-content-muted">{t('crudPage.form')}</legend>
          {CRUD_FORMS.map((f) => (
            <label
              key={f}
              className={`flex cursor-pointer items-start gap-2 rounded border p-2 text-sm ${
                form === f ? 'border-blue-500 bg-surface-muted' : 'border-edge'
              }`}
            >
              <input
                type="radio"
                name="crud-form"
                value={f}
                checked={form === f}
                onChange={() => setForm(f)}
                data-testid={`crud-page-form-${f}`}
                className="mt-0.5"
              />
              <span>
                <span className="block font-medium text-content">
                  {t(`crudPage.forms.${f}.label`)}
                </span>
                <span className="block text-xs text-content-muted">
                  {t(`crudPage.forms.${f}.hint`)}
                </span>
              </span>
            </label>
          ))}
        </fieldset>

        <label className="block space-y-1 text-sm">
          <span className="text-xs text-content-muted">{t('crudPage.pageTitle')}</span>
          <input
            data-testid="crud-page-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className={input}
          />
        </label>
        <label className="block space-y-1 text-sm">
          <span className="text-xs text-content-muted">{t('crudPage.slug')}</span>
          <input
            data-testid="crud-page-slug"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            className={`${input} font-mono`}
          />
          {slug.trim().length > 0 && !slugValid && (
            <span className="block text-xs text-red-600 dark:text-red-400">
              {t('crudPage.slugInvalid')}
            </span>
          )}
        </label>
        <label className="flex items-center gap-2 text-sm text-content">
          <input
            type="checkbox"
            checked={showInMenu}
            onChange={(e) => setShowInMenu(e.target.checked)}
          />
          {t('crudPage.showInMenu')}
        </label>

        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded px-3 py-1.5 text-sm text-content-muted hover:bg-surface-muted"
          >
            {t('common.cancel')}
          </button>
          {appSlug && (
            <button
              type="button"
              disabled={!ready}
              onClick={() => submit('edit')}
              data-testid="crud-page-create-edit"
              className="rounded border border-edge px-3 py-1.5 text-sm text-content hover:bg-surface-muted disabled:opacity-50"
            >
              {t('crudPage.createAndEdit')}
            </button>
          )}
          <button
            type="submit"
            disabled={!ready}
            data-testid="crud-page-create"
            className="rounded bg-blue-600 px-3 py-1.5 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {t('crudPage.create')}
          </button>
        </div>
      </form>
    </div>
  );
}
