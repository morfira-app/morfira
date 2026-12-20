import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api-client.js';

export function CreatePageModal({
  appId,
  onCreated,
  onClose,
}: {
  appId: number;
  onCreated: (id: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [error, setError] = useState('');

  const mutation = useMutation({
    mutationFn: () =>
      api.post<{ data: { id: number } }>(`/api/admin/apps/${appId}/pages`, {
        slug,
        meta: { title, pageType: 'standard' },
      }),
    onSuccess: (res) => onCreated(res.data.id),
    onError: (err) => setError(String(err)),
  });

  const handleTitleChange = (val: string) => {
    setTitle(val);
    if (!slug || slug === slugify(title)) {
      setSlug(slugify(val));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="bg-surface rounded-xl shadow-2xl p-6 max-w-sm w-full mx-4">
        <h3 className="text-base font-semibold text-content mb-4">{t('createPage.title')}</h3>

        <div className="space-y-3">
          <div>
            <label
              htmlFor="page-title"
              className="block text-sm font-medium text-content-strong mb-1"
            >
              {t('createPage.titleLabel')}
            </label>
            <input
              id="page-title"
              data-testid="page-title"
              type="text"
              value={title}
              onChange={(e) => handleTitleChange(e.target.value)}
              autoFocus
              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label
              htmlFor="page-slug"
              className="block text-sm font-medium text-content-strong mb-1"
            >
              {t('createPage.slugLabel')}
            </label>
            <input
              id="page-slug"
              data-testid="page-slug"
              type="text"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono"
            />
          </div>
        </div>

        {error && <p className="mt-2 text-xs text-red-500 dark:text-red-400">{error}</p>}

        <div className="flex justify-end gap-3 mt-5">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm text-content-muted hover:bg-surface-muted rounded-lg"
          >
            {t('common.cancel')}
          </button>
          <button
            data-testid="page-create"
            onClick={() => mutation.mutate()}
            disabled={!title || !slug || mutation.isPending}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
          >
            {mutation.isPending ? t('common.creating') : t('common.create')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function slugify(str: string): string {
  return str
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}
