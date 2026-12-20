import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { useFormatLocale } from '../../lib/format-locale.js';
import { bestandteilDefinition } from '@morfira/zod-schemas';

import { api } from '../../lib/api-client.js';
import UsagesDialog, { type UsagesTarget } from './UsagesDialog.js';
import DataTable, { type DataTableColumn } from '../elements/table/DataTable.js';
import { actionsColumnWidth } from '../elements/table/column-layout.js';
import { useConnectionScope } from './connections/scope.js';
import AdminPageShell from './AdminPageShell.js';
import { useBestandteil } from '../shared/use-bestandteil.js';
import { KiSeitenVerweis } from '../verwaltung/GegenstueckVerweis.js';
import { GEHEIMNIS_GEGENSTUECKE } from '../verwaltung/gegenstuecke.js';

interface SecretMeta {
  key: string;
  updatedAt: string;
}

const KEY_RE = /^[A-Za-z0-9_.-]+$/;

export function AdminSecrets() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const scope = useConnectionScope();
  const appId = scope.appId;
  // A built-in part (ADR 0450) gets its Core keys from the environment (ADR 0451); where to see them in
  // Core is stated by the row (ADR 0459). On the instance level there is no app, hence no link.
  const bestandteil = useBestandteil();
  const systemKey = scope.isGlobal ? undefined : bestandteil?.systemKey;
  const coreGeheimnisse = useMemo<readonly string[]>(
    () => bestandteilDefinition(systemKey)?.geheimnisse ?? [],
    [systemKey]
  );

  const { data: secrets, isLoading } = useQuery({
    queryKey: ['admin-secrets', scope.queryKey],
    queryFn: () => api.get<{ data: SecretMeta[] }>(`${scope.basePath}/secrets`),
    select: (r) => r.data,
    enabled: scope.ready,
  });

  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  const invalidate = () =>
    void qc.invalidateQueries({ queryKey: ['admin-secrets', scope.queryKey] });
  const [usagesTarget, setUsagesTarget] = useState<UsagesTarget | null>(null);

  const addMutation = useMutation({
    mutationFn: () => api.post(`${scope.basePath}/secrets`, { key: key.trim(), value }),
    onSuccess: () => {
      setKey('');
      setValue('');
      setError(null);
      invalidate();
    },
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  const deleteMutation = useMutation({
    mutationFn: (k: string) => api.delete(`${scope.basePath}/secrets/${encodeURIComponent(k)}`),
    onSuccess: invalidate,
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  const onAdd = () => {
    const k = key.trim();
    if (!k) return setError(t('secrets.errEmptyKey'));
    if (!KEY_RE.test(k)) return setError(t('secrets.errBadKey', { key: k }));
    if (!value) return setError(t('secrets.errEmptyValue'));
    setError(null);
    addMutation.mutate();
  };

  const columns = useMemo<DataTableColumn<SecretMeta>[]>(
    () => [
      {
        id: 'key',
        header: t('secrets.colKey'),
        accessor: (r) => r.key,
        sortable: true,
        cell: (r) => (
          <div className="min-w-0">
            <span className="font-mono text-sm text-content">db:{r.key}</span>
            {coreGeheimnisse.includes(r.key) &&
              (GEHEIMNIS_GEGENSTUECKE[r.key] ?? []).map((seite) => (
                <KiSeitenVerweis
                  key={seite}
                  seite={seite}
                  satz={t(`verwaltung.gegenstueck.geheimnis.${seite}`)}
                  className="mt-0.5 text-xs text-content-muted"
                />
              ))}
          </div>
        ),
      },
      {
        id: 'updatedAt',
        header: t('secrets.colUpdatedAt'),
        accessor: (r) => r.updatedAt,
        sortable: true,
        cell: (r) => (
          <span className="text-xs text-content-subtle">
            {new Date(r.updatedAt).toLocaleString(locale)}
          </span>
        ),
      },
      {
        id: 'actions',
        header: '',
        align: 'right',
        // The width follows the buttons that are there (`actionsColumnWidth`). A fixed 56 px fit only
        // for “✕” — once “Verwendungen” (usages) was added, the button sat above the neighboring column (phase 5).
        width: actionsColumnWidth([
          [...(appId !== null ? [{ label: t('usages.button') }] : []), { label: '✕' }],
        ]),
        cell: (r) => (
          <div className="flex justify-end gap-1">
            {appId !== null && (
              <button
                onClick={() => setUsagesTarget({ kind: 'secret', key: r.key })}
                className="px-2 py-1 text-xs rounded text-content-muted hover:bg-surface-muted"
                title={t('usages.button')}
              >
                {t('usages.button')}
              </button>
            )}
            <button
              onClick={() => deleteMutation.mutate(r.key)}
              className="px-2 py-1 text-xs rounded text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
              title={t('common.delete')}
            >
              ✕
            </button>
          </div>
        ),
      },
    ],
    [t, locale, deleteMutation, appId, coreGeheimnisse]
  );

  const input =
    'px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';

  if (!scope.ready) return <p className="text-sm text-content-faint">{t('common.loading')}</p>;

  return (
    <AdminPageShell scope={scope.isGlobal ? 'instance' : 'app'} intro={t('secrets.hint')}>
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label className="block text-xs font-medium text-content-muted mb-1">
            {t('secrets.colKey')}
          </label>
          <input
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder="my_db_password"
            className={`${input} font-mono`}
            spellCheck={false}
          />
        </div>
        <div className="flex-1 min-w-[200px]">
          <label className="block text-xs font-medium text-content-muted mb-1">
            {t('secrets.valueLabel')}
          </label>
          <input
            type="password"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className={`${input} w-full`}
            autoComplete="new-password"
          />
        </div>
        <button
          onClick={onAdd}
          disabled={addMutation.isPending}
          className="px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
        >
          {addMutation.isPending ? t('common.saving') : t('secrets.addButton')}
        </button>
      </div>

      {error && (
        <div className="mb-4 px-3 py-2 text-xs rounded-lg bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 border border-red-100">
          {error}
        </div>
      )}

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-10 animate-pulse rounded-lg bg-surface-muted" />
          ))}
        </div>
      ) : (
        <DataTable
          data={secrets ?? []}
          columns={columns}
          getRowId={(r) => r.key}
          emptyText={t('secrets.empty')}
          className="h-auto"
        />
      )}
      {usagesTarget !== null && appId !== null && (
        <UsagesDialog appId={appId} target={usagesTarget} onClose={() => setUsagesTarget(null)} />
      )}
    </AdminPageShell>
  );
}
