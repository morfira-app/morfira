import { useState, type ChangeEvent } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { Application } from '@morfira/types';

import { apiErrorLine } from '../../lib/api-error-text.js';
import { api } from '../../lib/api-client.js';
import { kundenApps } from '../shared/anwender-apps.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import DataTable, { type DataTableColumn } from '../elements/table/DataTable.js';
import AdminPageShell from './AdminPageShell.js';
import { slugify } from './CreatePageModal.js';
import {
  formatImportResult,
  formatTemplateImportPreview,
  type ImportDeactivation,
  type TemplateImportPreview,
} from './import-preview.js';

interface TemplateRow {
  id: number;
  name: string;
  description: string | null;
  category: string;
  created_by: string | null;
  created_at: string;
}

export function AdminTemplates() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [appId, setAppId] = useState('');
  /** What an instantiation created deactivated (ADR 0174) — a note, not an error. */
  const [notice, setNotice] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('general');
  const [error, setError] = useState<string | null>(null);

  // “Als Vorlage speichern” (save as template): no built-in part of Morfira — they come with the software (ADR 0452, 0453).
  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
    select: (r) => kundenApps(r.data),
  });

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ['admin-templates'],
    queryFn: () => api.get<{ data: TemplateRow[] }>('/api/admin/app-templates'),
    select: (r) => r.data,
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      api.post('/api/admin/app-templates', { appId: Number(appId), name, category }),
    onSuccess: () => {
      setName('');
      void qc.invalidateQueries({ queryKey: ['admin-templates'] });
    },
    onError: (e) => setError(apiErrorLine(e, t)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/api/admin/app-templates/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin-templates'] }),
    onError: (e) => setError(apiErrorLine(e, t)),
  });

  const loeschen = async (r: TemplateRow) => {
    const ok = await confirm({
      title: t('templates.confirmDeleteTitle'),
      text: t('templates.confirmDeleteText', { name: r.name }),
      confirmLabel: t('common.delete'),
    });
    if (ok) deleteMutation.mutate(r.id);
  };

  const instantiateMutation = useMutation({
    mutationFn: ({ id, slug }: { id: number; slug: string }) =>
      api.post<{ data: { deactivated?: ImportDeactivation[] } }>(
        `/api/admin/app-templates/${id}/instantiate?slug=${encodeURIComponent(slug)}`,
        {}
      ),
    onSuccess: (res) => {
      setNotice(formatImportResult(res.data.deactivated ?? [], t));
      void qc.invalidateQueries({ queryKey: ['apps'] });
    },
    onError: (e) => setError(apiErrorLine(e, t)),
  });

  const instantiate = (id: number) => {
    const slug = window.prompt(t('templates.slugPrompt') ?? 'New app slug');
    if (slug) instantiateMutation.mutate({ id, slug });
  };

  // N6: download a template as a portable, integrity-checked share file.
  const share = async (r: TemplateRow) => {
    setError(null);
    try {
      const res = await api.get<{ data: unknown }>(`/api/admin/app-templates/${r.id}/share`);
      const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `morfira-template-${slugify(r.name)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(apiErrorLine(e, t));
    }
  };

  const importMutation = useMutation({
    mutationFn: (envelope: unknown) => api.post('/api/admin/app-templates/import', envelope),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin-templates'] }),
    onError: (e) => setError(apiErrorLine(e, t)),
  });

  const onImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    let envelope: unknown;
    try {
      envelope = JSON.parse(await file.text());
    } catch {
      setError(t('templates.importInvalid'));
      return;
    }
    // Before a file goes into the library, show what it brings along (ADR 0174). Instantiation
    // creates trust-relevant things deactivated anyway; the preview says so already here. The whole
    // file goes to a preview of its own (ADR 0638): it checks the checksum, names the version that
    // wrote the file, and reads bilingual templates — the app preview rejected every one of them.
    try {
      const preview = await api.post<{ data: TemplateImportPreview }>(
        '/api/admin/app-templates/import/preview',
        envelope
      );
      const ok = await confirm({
        title: t('templates.importConfirmTitle', { name: preview.data.template.name }),
        text: formatTemplateImportPreview(preview.data, t),
        confirmLabel: t('importPreview.confirm'),
        tone: 'neutral',
        // What a bundle brings along must have been read (second round N1/N3).
        fokus: 'lesen',
      });
      if (ok) importMutation.mutate(envelope);
    } catch (err) {
      setError(apiErrorLine(err, t));
    }
  };

  const columns: DataTableColumn<TemplateRow>[] = [
    {
      id: 'name',
      header: t('templates.colName'),
      cell: (r) => r.name,
      accessor: (r) => r.name,
      sortable: true,
      filterable: true,
    },
    {
      id: 'category',
      header: t('templates.colCategory'),
      cell: (r) => r.category,
      accessor: (r) => r.category,
      sortable: true,
    },
    {
      id: 'desc',
      header: t('templates.colDesc'),
      cell: (r) => <span className="text-content-subtle">{r.description ?? ''}</span>,
    },
    {
      id: 'actions',
      header: '',
      width: 240,
      cell: (r) => (
        <div className="flex gap-2">
          <button
            onClick={() => instantiate(r.id)}
            className="px-2 py-0.5 text-xs bg-blue-600 text-white rounded hover:bg-blue-700"
          >
            {t('templates.instantiate')}
          </button>
          <button
            onClick={() => void share(r)}
            className="px-2 py-0.5 text-xs border border-edge-strong text-content-muted rounded hover:bg-surface-muted"
          >
            {t('templates.share')}
          </button>
          <button
            onClick={() => void loeschen(r)}
            aria-label={t('common.delete')}
            title={t('common.delete')}
            className="text-red-400 hover:text-red-600 dark:hover:text-red-400 text-sm"
          >
            ✕
          </button>
        </div>
      ),
    },
  ];

  return (
    <AdminPageShell scope="instance" intro={t('templates.hint')} width="wide">
      <div className="space-y-2 rounded-lg border border-edge bg-surface p-4">
        <h2 className="text-sm font-semibold text-content-muted">{t('templates.saveTitle')}</h2>
        <div className="flex flex-wrap gap-2 items-end">
          <select
            value={appId}
            onChange={(e) => setAppId(e.target.value)}
            className="px-2 py-1.5 border border-edge rounded text-sm bg-surface"
          >
            <option value="">{t('templates.selectApp')}</option>
            {apps?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('templates.colName')}
            className="px-2 py-1.5 border border-edge rounded text-sm"
          />
          <input
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            placeholder={t('templates.colCategory')}
            className="px-2 py-1.5 border border-edge rounded text-sm w-32"
          />
          <button
            onClick={() => {
              setError(null);
              saveMutation.mutate();
            }}
            disabled={!appId || !name || saveMutation.isPending}
            className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50"
          >
            {t('templates.save')}
          </button>
        </div>
      </div>

      <div className="rounded-lg border border-edge bg-surface p-4 space-y-2">
        <h2 className="text-sm font-semibold text-content-muted">{t('templates.importTitle')}</h2>
        <p className="text-xs text-content-faint">{t('templates.importHint')}</p>
        <label className="inline-block px-3 py-1.5 text-sm border border-edge-strong rounded cursor-pointer hover:bg-surface-muted">
          {importMutation.isPending ? t('common.loading') : t('templates.import')}
          <input
            type="file"
            accept="application/json,.json"
            onChange={onImportFile}
            className="hidden"
          />
        </label>
      </div>

      {error && (
        <div className="text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 rounded p-2">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded border border-amber-400 bg-amber-50 p-3 text-xs text-content dark:border-amber-600 dark:bg-amber-950">
          <p className="whitespace-pre-line">{notice}</p>
          <button
            type="button"
            className="mt-2 text-content-muted hover:underline"
            onClick={() => setNotice('')}
          >
            {t('importPreview.dismiss')}
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="text-sm text-content-faint">{t('common.loading')}</div>
      ) : (
        <DataTable data={rows} columns={columns} emptyText={t('templates.empty')} />
      )}
    </AdminPageShell>
  );
}
