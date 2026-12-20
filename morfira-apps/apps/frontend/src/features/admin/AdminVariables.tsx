import { useEffect, useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { Application } from '@morfira/types';

import { api } from '../../lib/api-client.js';
import UsagesDialog, { type UsagesTarget } from './UsagesDialog.js';
import DataTable, { type DataTableColumn } from '../elements/table/DataTable.js';
import { actionsColumnWidth } from '../elements/table/column-layout.js';
import { ConfigVersionsPanel } from './ConfigVersionsPanel.js';
import AdminPageShell from './AdminPageShell.js';
import { apiErrorLine } from '../../lib/api-error-text.js';

interface VariableRow {
  key: string;
  value: string;
  description: string | null;
  sort_order?: number;
}

interface EditableRow {
  _cid: string;
  key: string;
  value: string;
  description: string;
}

const KEY_RE = /^[A-Z][A-Z0-9_]*$/;
const RESERVED = new Set(['APP_ID', 'APP_NAME', 'APP_SLUG']);
let cidSeq = 0;
const nextCid = () => `v${++cidSeq}`;

export function AdminVariables() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const params = useParams({ strict: false }) as { appSlug?: string };

  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
    select: (r) => r.data,
  });
  const app = apps?.find((a) => a.slug === params.appSlug);
  const appId = app?.id;
  // Built-in part of Morfira (ADR 0450): the bundle brings the variables — here the
  // operator only sets values (e.g. WISSENS_SETUP). Keys, descriptions, creating, removing and
  // restoring old sets are blocked by the server; the form therefore does not offer them.
  const bestandteil = app?.systemKey !== undefined;

  const { data: serverRows, isLoading } = useQuery({
    queryKey: ['admin-variables', appId],
    queryFn: () => api.get<{ data: VariableRow[] }>(`/api/admin/apps/${appId}/variables`),
    select: (r) => r.data,
    enabled: appId !== undefined,
  });

  const [rows, setRows] = useState<EditableRow[]>([]);
  const [usagesTarget, setUsagesTarget] = useState<UsagesTarget | null>(null);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showVersions, setShowVersions] = useState(false);

  useEffect(() => {
    if (serverRows) {
      setRows(
        serverRows.map((r) => ({
          _cid: nextCid(),
          key: r.key,
          value: r.value,
          description: r.description ?? '',
        }))
      );
      setDirty(false);
    }
  }, [serverRows]);

  const update = (cid: string, patch: Partial<EditableRow>) => {
    setRows((rs) => rs.map((r) => (r._cid === cid ? { ...r, ...patch } : r)));
    setDirty(true);
  };
  const addRow = () => {
    setRows((rs) => [...rs, { _cid: nextCid(), key: '', value: '', description: '' }]);
    setDirty(true);
  };
  const removeRow = (cid: string) => {
    setRows((rs) => rs.filter((r) => r._cid !== cid));
    setDirty(true);
  };

  const validate = (): string | null => {
    const seen = new Set<string>();
    for (const r of rows) {
      const key = r.key.trim();
      if (!key) return t('variables.errEmptyKey');
      if (!KEY_RE.test(key)) return t('variables.errBadKey', { key });
      if (RESERVED.has(key)) return t('variables.errReservedKey', { key });
      if (seen.has(key)) return t('variables.errDuplicateKey', { key });
      seen.add(key);
    }
    return null;
  };

  const saveMutation = useMutation({
    mutationFn: () =>
      api.put(`/api/admin/apps/${appId}/variables`, {
        variables: rows.map((r) => ({
          key: r.key.trim(),
          value: r.value,
          ...(r.description.trim() ? { description: r.description.trim() } : {}),
        })),
      }),
    onSuccess: () => {
      setDirty(false);
      setError(null);
      void qc.invalidateQueries({ queryKey: ['admin-variables', appId] });
    },
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  const onSave = () => {
    const v = validate();
    if (v) {
      setError(v);
      return;
    }
    setError(null);
    saveMutation.mutate();
  };

  const input =
    'w-full px-2 py-1 text-sm rounded border border-edge bg-surface focus:border-blue-400 focus:outline-none';
  const columns = useMemo<DataTableColumn<EditableRow>[]>(
    () => [
      {
        id: 'key',
        header: t('variables.colKey'),
        width: 220,
        cell: (r) => (
          <input
            value={r.key}
            readOnly={bestandteil}
            onChange={(e) => update(r._cid, { key: e.target.value.toUpperCase() })}
            placeholder="REPORT_TITLE"
            className={`${input} font-mono`}
            spellCheck={false}
          />
        ),
      },
      {
        id: 'value',
        header: t('variables.colValue'),
        width: 300,
        cell: (r) => (
          <input
            value={r.value}
            onChange={(e) => update(r._cid, { value: e.target.value })}
            className={input}
          />
        ),
      },
      {
        id: 'description',
        header: t('variables.colDescription'),
        cell: (r) => (
          <input
            value={r.description}
            readOnly={bestandteil}
            onChange={(e) => update(r._cid, { description: e.target.value })}
            className={input}
          />
        ),
      },
      {
        id: 'actions',
        header: '',
        align: 'right',
        // The width follows the buttons that are there (`actionsColumnWidth`). A fixed 56 px fit only
        // for “✕” — once “Verwendungen” (usages) was added, the button sat above the neighboring column (phase 5).
        width: actionsColumnWidth([
          [{ label: t('usages.button') }, ...(bestandteil ? [] : [{ label: '✕' }])],
        ]),
        cell: (r) => (
          <div className="flex justify-end gap-1">
            <button
              onClick={() => setUsagesTarget({ kind: 'variable', key: r.key.trim() })}
              disabled={!r.key.trim()}
              className="px-2 py-1 text-xs rounded text-content-muted hover:bg-surface-muted disabled:opacity-40"
              title={t('usages.button')}
            >
              {t('usages.button')}
            </button>
            {!bestandteil && (
              <button
                onClick={() => removeRow(r._cid)}
                className="px-2 py-1 text-xs rounded text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                title={t('common.delete')}
              >
                ✕
              </button>
            )}
          </div>
        ),
      },
    ],
    [t, bestandteil]
  );

  if (!app) return <p className="text-sm text-content-faint">{t('common.loading')}</p>;

  return (
    <AdminPageShell
      scope="app"
      intro={t('variables.intro')}
      width="wide"
      actions={
        <>
          <button
            hidden={bestandteil}
            onClick={() => setShowVersions((s) => !s)}
            className={[
              'rounded-lg border px-4 py-2 text-sm transition-colors',
              showVersions
                ? 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300'
                : 'border-edge bg-surface text-content-strong hover:bg-surface-muted',
            ].join(' ')}
          >
            {t('variables.history')}
          </button>
          <button
            hidden={bestandteil}
            onClick={addRow}
            disabled={showVersions}
            className="rounded-lg border border-edge bg-surface px-4 py-2 text-sm text-content-strong transition-colors hover:bg-surface-muted disabled:opacity-50"
          >
            {t('variables.addRow')}
          </button>
          <button
            onClick={onSave}
            disabled={!dirty || saveMutation.isPending || showVersions}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
          >
            {saveMutation.isPending ? t('common.saving') : t('common.save')}
          </button>
        </>
      }
    >
      <p className="font-mono text-xs text-content-faint">
        {'${app.<KEY>}'} — {t('variables.builtinHint')}
      </p>
      {bestandteil && (
        <p className="text-xs text-content-muted" data-testid="variablen-bestandteil">
          {t('bestandteil.variablen')}
        </p>
      )}

      {error && (
        <div className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-xs text-red-600 dark:bg-red-950/40 dark:text-red-400">
          {error}
        </div>
      )}

      {showVersions && appId !== undefined ? (
        <div className="h-[28rem] overflow-hidden rounded-lg border border-edge bg-surface">
          <ConfigVersionsPanel
            resource={`apps/${appId}/variables`}
            onRestored={() => {
              setShowVersions(false);
              void qc.invalidateQueries({ queryKey: ['admin-variables', appId] });
            }}
          />
        </div>
      ) : isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-10 animate-pulse rounded-lg bg-surface-muted" />
          ))}
        </div>
      ) : (
        <DataTable
          data={rows}
          columns={columns}
          getRowId={(r) => r._cid}
          emptyText={t('variables.empty')}
          className="h-auto"
        />
      )}
      {usagesTarget !== null && appId !== undefined && (
        <UsagesDialog appId={appId} target={usagesTarget} onClose={() => setUsagesTarget(null)} />
      )}
    </AdminPageShell>
  );
}
