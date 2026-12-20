import { useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import type { Application } from '@morfira/types';

import { api } from '../../lib/api-client.js';
import { useAuthStore } from '../../stores/auth-store.js';
import DataTable, { type DataTableColumn } from '../elements/table/DataTable.js';
import AdminPageShell from './AdminPageShell.js';

interface ResourceRow {
  id: number;
  filename: string;
  /** Unguessable storage name — the deliverable address (audit S-03). */
  stored_name: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AdminResources() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const params = useParams({ strict: false }) as { appSlug?: string };
  const fileInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
    select: (r) => r.data,
  });
  const appId = apps?.find((a) => a.slug === params.appSlug)?.id;

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ['admin-resources', appId],
    queryFn: () => api.get<{ data: ResourceRow[] }>(`/api/admin/apps/${appId}/resources`),
    select: (r) => r.data,
    enabled: appId !== undefined,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/api/admin/apps/${appId}/resources/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin-resources', appId] }),
  });

  // Raw binary upload — the file body is sent as-is with its MIME, bypassing the JSON client.
  const upload = async (file: File): Promise<void> => {
    if (appId === undefined) return;
    setError(null);
    setUploading(true);
    try {
      const token = useAuthStore.getState().token;
      const res = await fetch(
        `/api/admin/apps/${appId}/resources?filename=${encodeURIComponent(file.name)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': file.type,
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: file,
        }
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message ?? `HTTP ${res.status}`);
      }
      await qc.invalidateQueries({ queryKey: ['admin-resources', appId] });
    } catch (e) {
      setError(apiErrorLine(e, t));
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const columns: DataTableColumn<ResourceRow>[] = [
    {
      id: 'preview',
      header: '',
      width: 48,
      cell: (r) => (
        <img
          // Via the unguessable storage name: the id address now requires an
          // Authorization header, which an <img> cannot send (audit S-03).
          src={`/api/resources/${appId}/by-name/${r.stored_name}`}
          alt={r.filename}
          className="h-8 w-8 rounded object-cover border border-edge"
        />
      ),
    },
    {
      id: 'filename',
      header: t('resources.colName'),
      cell: (r) => r.filename,
      accessor: (r) => r.filename,
      sortable: true,
      filterable: true,
    },
    {
      id: 'mime',
      header: t('resources.colType'),
      cell: (r) => r.mime_type,
      accessor: (r) => r.mime_type,
      sortable: true,
    },
    {
      id: 'size',
      header: t('resources.colSize'),
      cell: (r) => formatSize(r.size_bytes),
      accessor: (r) => r.size_bytes,
      sortable: true,
    },
    {
      id: 'url',
      header: 'URL',
      cell: (r) => (
        <code className="text-xs text-content-subtle">
          {`/api/resources/${appId}/by-name/${r.stored_name}`}
        </code>
      ),
    },
    {
      id: 'actions',
      header: '',
      width: 64,
      cell: (r) => (
        <button
          onClick={() => deleteMutation.mutate(r.id)}
          className="text-red-400 hover:text-red-600 dark:hover:text-red-400 text-sm"
          title={t('common.delete')}
        >
          ✕
        </button>
      ),
    },
  ];

  if (!appId) return <p className="text-sm text-content-faint">{t('resources.noApp')}</p>;

  return (
    <AdminPageShell
      scope="app"
      intro={t('resources.intro')}
      width="wide"
      actions={
        <>
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/svg+xml,image/webp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
            }}
          />
          <button
            onClick={() => fileInput.current?.click()}
            disabled={uploading}
            className="rounded bg-blue-600 px-3 py-1.5 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {uploading ? t('resources.uploading') : t('resources.upload')}
          </button>
        </>
      }
    >
      <p className="text-xs text-content-faint">{t('resources.hint')}</p>
      {error && (
        <div className="rounded bg-red-50 p-2 text-sm text-red-600 dark:bg-red-950/40 dark:text-red-400">
          {error}
        </div>
      )}
      {isLoading ? (
        <p className="text-sm text-content-faint">{t('common.loading')}</p>
      ) : (
        <DataTable data={rows} columns={columns} emptyText={t('resources.empty')} />
      )}
    </AdminPageShell>
  );
}
