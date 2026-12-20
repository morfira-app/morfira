import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { api } from '../../lib/api-client.js';
import AdminPageShell from './AdminPageShell.js';

interface StepTypeManifest {
  id: number;
  typeKey: string;
  label: string;
  description?: string;
  params: { key: string; label: string; default?: string }[];
  body: unknown[];
  isActive: boolean;
}

interface EditState {
  id: number | null;
  typeKey: string;
  label: string;
  description: string;
  params: string; // JSON text
  body: string; // JSON text
}

const empty: EditState = {
  id: null,
  typeKey: '',
  label: '',
  description: '',
  params: '[\n  { "key": "id", "label": "ID" }\n]',
  body: '[\n  { "type": "set_variable", "key": "x", "value": "${vars.id}" }\n]',
};

/**
 * Admin page for runtime action step types (G7 v2): codeless macro steps as data. A macro
 * declares `params` (input fields) and a `body` of core steps that reference `${vars.<param>}`
 * — expanded at runtime via the generic `macro` step, without redeploy.
 */
export function AdminStepTypes() {
  const { t } = useTranslation();
  const qc = useQueryClient();

  const { data: manifests = [], isLoading } = useQuery({
    queryKey: ['admin-action-step-types'],
    queryFn: () => api.get<{ data: StepTypeManifest[] }>('/api/admin/action-step-types'),
    select: (r) => r.data,
  });

  const [edit, setEdit] = useState<EditState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setEdit(null);
    setError(null);
    void qc.invalidateQueries({ queryKey: ['admin-action-step-types'] });
  };

  const saveMutation = useMutation({
    mutationFn: () => {
      const e = edit!;
      const params = JSON.parse(e.params || '[]') as unknown;
      const body = JSON.parse(e.body || '[]') as unknown;
      const payload = {
        label: e.label,
        ...(e.description.trim() ? { description: e.description } : {}),
        params,
        body,
      };
      return e.id === null
        ? api.post('/api/admin/action-step-types', { typeKey: e.typeKey, ...payload })
        : api.put(`/api/admin/action-step-types/${e.id}`, payload);
    },
    onSuccess: reset,
    onError: (err: unknown) => setError(apiErrorLine(err, t)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/api/admin/action-step-types/${id}`),
    onSuccess: reset,
  });

  const startEdit = (m: StepTypeManifest) =>
    setEdit({
      id: m.id,
      typeKey: m.typeKey,
      label: m.label,
      description: m.description ?? '',
      params: JSON.stringify(m.params, null, 2),
      body: JSON.stringify(m.body, null, 2),
    });

  const input =
    'w-full px-2 py-1.5 border border-edge-strong rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
  const mono = `${input} font-mono`;

  return (
    <AdminPageShell
      scope="instance"
      intro={t('stepTypes.subtitle')}
      width="wide"
      actions={
        !edit && (
          <button
            onClick={() => {
              setError(null);
              setEdit({ ...empty });
            }}
            className="rounded bg-blue-600 px-3 py-1.5 text-sm text-white transition-colors hover:bg-blue-700"
          >
            {t('stepTypes.new')}
          </button>
        )
      }
    >
      {!edit && (
        <section className="space-y-2">
          {isLoading ? (
            <p className="text-sm text-content-faint">{t('common.loading')}</p>
          ) : manifests.length === 0 ? (
            <p className="text-sm text-content-faint">{t('stepTypes.empty')}</p>
          ) : (
            <ul className="divide-y divide-gray-100 dark:divide-gray-700 border border-edge rounded">
              {manifests.map((m) => (
                <li key={m.id} className="flex items-center justify-between px-3 py-2">
                  <div>
                    <span className="font-mono text-sm text-content">{m.typeKey}</span>
                    <span className="text-sm text-content-subtle"> — {m.label}</span>
                    {!m.isActive && (
                      <span className="ml-2 text-xs text-amber-600 dark:text-amber-400">
                        {t('stepTypes.inactive')}
                      </span>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => startEdit(m)}
                      className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {t('common.edit')}
                    </button>
                    <button
                      onClick={() => deleteMutation.mutate(m.id)}
                      className="text-xs text-red-600 dark:text-red-400 hover:underline"
                    >
                      {t('common.delete')}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {edit && (
        <section className="space-y-3 border border-edge rounded p-4">
          <div className="flex gap-2">
            <label className="flex flex-col gap-1 flex-1">
              <span className="text-xs text-content-subtle">{t('stepTypes.typeKey')}</span>
              <input
                type="text"
                value={edit.typeKey}
                disabled={edit.id !== null}
                onChange={(e) => setEdit({ ...edit, typeKey: e.target.value })}
                placeholder="archive_contact"
                className={`${mono} disabled:bg-surface-muted`}
              />
            </label>
            <label className="flex flex-col gap-1 flex-1">
              <span className="text-xs text-content-subtle">{t('stepTypes.label')}</span>
              <input
                type="text"
                value={edit.label}
                onChange={(e) => setEdit({ ...edit, label: e.target.value })}
                className={input}
              />
            </label>
          </div>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-content-subtle">{t('stepTypes.description')}</span>
            <input
              type="text"
              value={edit.description}
              onChange={(e) => setEdit({ ...edit, description: e.target.value })}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-content-subtle">{t('stepTypes.params')}</span>
            <textarea
              value={edit.params}
              onChange={(e) => setEdit({ ...edit, params: e.target.value })}
              rows={4}
              className={`${mono} resize-y`}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-content-subtle">{t('stepTypes.body')}</span>
            <textarea
              value={edit.body}
              onChange={(e) => setEdit({ ...edit, body: e.target.value })}
              rows={8}
              className={`${mono} resize-y`}
            />
            <span className="text-[11px] text-content-faint">{t('stepTypes.bodyHint')}</span>
          </label>

          {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

          <div className="flex gap-2">
            <button
              onClick={() => {
                setError(null);
                try {
                  JSON.parse(edit.params || '[]');
                  JSON.parse(edit.body || '[]');
                } catch {
                  setError(t('stepTypes.invalidJson'));
                  return;
                }
                saveMutation.mutate();
              }}
              disabled={!edit.typeKey.trim() || !edit.label.trim() || saveMutation.isPending}
              className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 transition-colors"
            >
              {t('common.save')}
            </button>
            <button
              onClick={() => {
                setEdit(null);
                setError(null);
              }}
              className="px-3 py-1.5 text-sm border border-edge-strong rounded hover:bg-surface-muted transition-colors"
            >
              {t('common.cancel')}
            </button>
          </div>
        </section>
      )}
    </AdminPageShell>
  );
}
