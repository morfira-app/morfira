import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { Application } from '@morfira/types';

import { apiErrorLine } from '../../lib/api-error-text.js';
import { api } from '../../lib/api-client.js';
import TemplateGallery from './template-gallery/TemplateGallery.js';

/**
 * Template library (R9, migration 022) as a modal from the app administration.
 *
 * The content is the shared `TemplateGallery` — the same view as on the `/templates` page
 * and on the start screen. Before, this file rendered its own, thinner list (name +
 * description); two views of the same thing drift apart as soon as one of them
 * is developed further.
 */
export function TemplateLibraryModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="flex max-h-[85vh] w-full max-w-5xl flex-col overflow-hidden rounded-lg bg-surface shadow-xl">
        <div className="flex items-center justify-between border-b border-edge px-5 py-3">
          <div>
            <h2 className="text-base font-semibold text-content">{t('templates.title')}</h2>
            <p className="text-xs text-content-subtle">{t('templates.intro')}</p>
          </div>
          <button
            onClick={onClose}
            aria-label={t('help.close')}
            className="text-content-faint hover:text-content-muted"
          >
            ✕
          </button>
        </div>

        <div className="overflow-auto p-5">
          <TemplateGallery onInstantiated={onClose} />
        </div>
      </div>
    </div>
  );
}

/** Saves an existing app as a reusable template (export bundle + metadata). */
export function SaveTemplateModal({
  app,
  onClose,
  onSaved,
}: {
  app: Application;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(app.name);
  const [category, setCategory] = useState('general');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () =>
      api.post('/api/admin/app-templates', {
        appId: app.id,
        name,
        category: category.trim() || 'general',
        ...(description.trim() ? { description } : {}),
      }),
    onSuccess: onSaved,
    onError: (err: unknown) => setError(apiErrorLine(err, t)),
  });

  const input =
    'w-full px-2 py-1.5 border border-edge-strong rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-surface rounded-lg shadow-xl w-full max-w-md">
        <div className="flex items-center justify-between px-5 py-3 border-b border-edge">
          <h2 className="text-base font-semibold text-content">{t('templates.saveTitle')}</h2>
          <button onClick={onClose} className="text-content-faint hover:text-content-muted">
            ✕
          </button>
        </div>
        <div className="p-5 space-y-3">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-content-subtle">{t('templates.name')}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} className={input} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-content-subtle">{t('templates.category')}</span>
            <input
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-content-subtle">{t('templates.description')}</span>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              className={`${input} resize-y`}
            />
          </label>
          {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <div className="flex gap-2 justify-end">
            <button
              onClick={onClose}
              className="px-3 py-1.5 text-sm border border-edge-strong rounded hover:bg-surface-muted"
            >
              {t('common.cancel')}
            </button>
            <button
              onClick={() => {
                setError(null);
                save.mutate();
              }}
              disabled={!name.trim() || save.isPending}
              className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50"
            >
              {t('common.save')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
