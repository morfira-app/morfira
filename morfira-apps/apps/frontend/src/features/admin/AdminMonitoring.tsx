import { lazy, Suspense, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../lib/format-locale.js';
import type { Application } from '@morfira/types';

import { api } from '../../lib/api-client.js';
import DataTable, { type DataTableColumn } from '../elements/table/DataTable.js';
import AdminPageShell from './AdminPageShell.js';
import RunDetailModal from './monitoring/RunDetailModal.js';
import type {
  FailureRow,
  LaufMitKennung,
  MonitoringOverview,
  MonitoringRange,
  RunSummary,
} from './monitoring/types.js';
import { formatDuration, statusTone, successRate, toCsv } from './monitoring/format.js';

const MonitoringCharts = lazy(() => import('./monitoring/MonitoringCharts.js'));

const RANGES: MonitoringRange[] = ['1h', '24h', '7d', '30d'];

/**
 * `action:42` / `workflow:7` from the address into a drilldown reference — or `null`. Kept
 * pure, so that the tolerance against nonsense (foreign kind, no number, missing colon)
 * is tested rather than believed.
 */
export function parseRunRef(raw: unknown): { kind: 'action' | 'workflow'; id: number } | null {
  if (typeof raw !== 'string') return null;
  const [kind, idRaw] = raw.split(':');
  if (kind !== 'action' && kind !== 'workflow') return null;
  const id = Number(idRaw);
  return Number.isInteger(id) && id > 0 ? { kind, id } : null;
}

/** An identifier from the address — only in the form that middleware and Core accept (ADR 0466). */
export function parseKennung(raw: unknown): string | null {
  return typeof raw === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(raw) ? raw : null;
}

/** The runs for an identifier from Core — a sentence if Morfira knows none (ADR 0466). */
function KennungsLaeufe({
  kennung,
  laeufe,
  onOpen,
}: {
  kennung: string;
  laeufe: LaufMitKennung[];
  onOpen: (l: LaufMitKennung) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  return (
    <div data-testid="kennungs-laeufe" className="rounded-lg border border-edge bg-surface p-4">
      <h2 className="mb-1 text-sm font-semibold text-content-muted">
        {t('monitoring.faden.kennungTitel')}
      </h2>
      <p className="mb-2 break-all font-mono text-xs text-content-subtle">{kennung}</p>
      {laeufe.length === 0 ? (
        <p data-testid="kennungs-laeufe-leer" className="text-sm text-content-faint">
          {t('monitoring.faden.keinLauf')}
        </p>
      ) : (
        <ul className="space-y-1">
          {laeufe.map((l) => (
            <li key={`${l.kind}:${l.id}`}>
              <button
                type="button"
                onClick={() => onOpen(l)}
                className="text-left text-sm text-blue-600 hover:underline dark:text-blue-400"
              >
                {t(`monitoring.kind_${l.kind}`, l.kind)} #{l.id} · {l.objectName ?? '—'}
              </button>{' '}
              <span className={`text-xs ${statusTone(l.status)}`}>{l.status}</span>
              {l.startedAt && (
                <span className="text-xs text-content-faint">
                  {' '}
                  · {new Date(l.startedAt).toLocaleString(locale)}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function StatCard({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: number | string;
  sub?: string;
  tone?: string;
}) {
  return (
    <div className="rounded-lg border border-edge bg-surface p-4">
      <p className="text-xs text-content-subtle">{label}</p>
      <p className={`text-2xl font-semibold ${tone ?? 'text-content'}`}>{value}</p>
      {sub && <p className="text-xs text-content-faint">{sub}</p>}
    </div>
  );
}

/** Small two-column ranking list (label → count). */
function RankList({
  title,
  rows,
  empty,
}: {
  title: string;
  rows: { label: string; value: string | number; tone?: string }[];
  empty: string;
}) {
  return (
    <div className="rounded-lg border border-edge bg-surface p-4">
      <h3 className="mb-3 text-sm font-semibold text-content-muted">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-content-faint">{empty}</p>
      ) : (
        <ul className="space-y-1.5">
          {rows.map((r, i) => (
            <li key={i} className="flex items-center justify-between gap-3 text-sm">
              <span className="truncate text-content-strong">{r.label}</span>
              <span className={`shrink-0 font-medium ${r.tone ?? 'text-content-muted'}`}>
                {r.value}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function AdminMonitoring() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const [range, setRange] = useState<MonitoringRange>('24h');
  const [appId, setAppId] = useState<number | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [selectedRun, setSelectedRun] = useState<{
    kind: 'action' | 'workflow';
    id: number;
  } | null>(null);

  /**
   * The drilldown is **linkable** (`?run=action:42`, ADR 0140). Until then it was only reachable from
   * this table: whoever came from a toast, from the page trail or from a
   * support message with a run number had to search for it in a list. An unknown
   * or broken value silently opens nothing — a bookmark should show the page, not fail.
   */
  const search = useSearch({ strict: false }) as { run?: unknown; rid?: unknown };
  const verlinkterLauf = parseRunRef(search.run);
  useEffect(() => {
    if (verlinkterLauf) setSelectedRun(verlinkterLauf);
  }, [verlinkterLauf?.kind, verlinkterLauf?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * The jump **back from Core** (`?rid=<identifier>`, ADR 0466): traces and agent runs of the
   * Core administration point here without knowing whether the identifier belongs to a run in Morfira —
   * Morfira resolves that itself. Exactly one run: it opens; several: a list; none: a sentence.
   */
  const kennung = parseKennung(search.rid);
  const { data: kennungsLaeufe } = useQuery({
    queryKey: ['monitoring-runs-rid', kennung],
    queryFn: () =>
      api.get<{ data: LaufMitKennung[] }>(
        `/api/admin/monitoring/runs?rid=${encodeURIComponent(kennung ?? '')}`
      ),
    select: (r) => r.data,
    enabled: kennung !== null,
  });
  const einziger = kennungsLaeufe?.length === 1 ? kennungsLaeufe[0] : undefined;
  useEffect(() => {
    if (einziger) setSelectedRun({ kind: einziger.kind, id: einziger.id });
  }, [einziger?.kind, einziger?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const { data: apps } = useQuery({
    queryKey: ['admin-apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/admin/apps'),
    select: (r) => r.data,
  });

  const params = new URLSearchParams({ range });
  if (appId != null) params.set('appId', String(appId));

  const { data, isLoading, dataUpdatedAt } = useQuery({
    queryKey: ['admin-monitoring', range, appId],
    queryFn: () => api.get<{ data: MonitoringOverview }>(`/api/admin/monitoring?${params}`),
    select: (r) => r.data,
    refetchInterval: autoRefresh ? 15_000 : false,
  });

  const failureColumns: DataTableColumn<FailureRow>[] = [
    {
      id: 'kind',
      header: t('monitoring.colKind'),
      cell: (r) => t(`monitoring.kind_${r.kind}`, r.kind),
      accessor: (r) => r.kind,
      sortable: true,
    },
    {
      id: 'object',
      header: t('monitoring.colObject'),
      cell: (r) => <span className="font-medium text-content">{r.objectName ?? `#${r.id}`}</span>,
      accessor: (r) => r.objectName ?? '',
      sortable: true,
    },
    {
      id: 'app',
      header: t('monitoring.colApp'),
      cell: (r) => r.appName ?? '—',
      accessor: (r) => r.appName ?? '',
      sortable: true,
    },
    {
      id: 'status',
      header: t('monitoring.colStatus'),
      cell: (r) => <span className={statusTone(r.status)}>{r.status}</span>,
      accessor: (r) => r.status,
      sortable: true,
    },
    {
      id: 'duration',
      header: t('monitoring.colDuration'),
      cell: (r) => formatDuration(r.durationMs),
      accessor: (r) => r.durationMs ?? 0,
      sortable: true,
    },
    {
      id: 'error',
      header: t('monitoring.colError'),
      cell: (r) => (
        <span className="line-clamp-2 text-red-600 dark:text-red-400">{r.error ?? ''}</span>
      ),
    },
    {
      id: 'started',
      header: t('monitoring.colStarted'),
      cell: (r) => (r.startedAt ? new Date(r.startedAt).toLocaleString(locale) : ''),
      accessor: (r) => r.startedAt ?? '',
      sortable: true,
    },
  ];

  function exportFailures() {
    if (!data) return;
    const csv = toCsv(
      ['kind', 'id', 'object', 'app', 'status', 'durationMs', 'error', 'startedAt'],
      data.recentFailures.map((r) => [
        r.kind,
        r.id,
        r.objectName ?? '',
        r.appName ?? '',
        r.status,
        r.durationMs ?? '',
        r.error ?? '',
        r.startedAt ?? '',
      ])
    );
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `monitoring-failures-${range}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const rangeBtn = (r: MonitoringRange) =>
    `px-2.5 py-1 text-sm rounded-md transition-colors ${
      range === r
        ? 'bg-[var(--app-accent,#4f46e5)] text-[var(--accent-contrast,#fff)]'
        : 'text-content-muted hover:bg-surface-muted'
    }`;

  return (
    <AdminPageShell
      scope="instance"
      intro={t('monitoring.intro')}
      width="wide"
      actions={
        <>
          <div className="flex rounded-lg border border-edge p-0.5">
            {RANGES.map((r) => (
              <button key={r} onClick={() => setRange(r)} className={rangeBtn(r)}>
                {t(`monitoring.range_${r}`)}
              </button>
            ))}
          </div>
          <select
            value={appId ?? ''}
            onChange={(e) => setAppId(e.target.value ? Number(e.target.value) : null)}
            className="rounded-lg border border-edge bg-surface px-2 py-1.5 text-sm text-content-strong"
          >
            <option value="">{t('monitoring.allApps')}</option>
            {apps?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-1.5 text-sm text-content-muted">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
            />
            {t('monitoring.autoRefresh')}
          </label>
        </>
      }
    >
      {isLoading || !data ? (
        <p className="text-sm text-content-faint">{t('common.loading')}</p>
      ) : (
        <>
          {kennung !== null && kennungsLaeufe && (
            <KennungsLaeufe
              kennung={kennung}
              laeufe={kennungsLaeufe}
              onOpen={(l) => setSelectedRun({ kind: l.kind, id: l.id })}
            />
          )}

          <KpiRow data={data} />

          <Suspense
            fallback={<div className="text-sm text-content-faint">{t('common.loading')}</div>}
          >
            <MonitoringCharts data={data} range={range} />
          </Suspense>

          {/* Rankings */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
            <RankList
              title={t('monitoring.topFailingActions')}
              empty={t('monitoring.noData')}
              rows={data.topFailingActions.map((a) => ({
                label: `${a.name} · ${a.appName}`,
                value: `${a.errors}/${a.total}`,
                tone: 'text-red-600 dark:text-red-400',
              }))}
            />
            <RankList
              title={t('monitoring.slowestActions')}
              empty={t('monitoring.noData')}
              rows={data.slowestActions.map((a) => ({
                label: a.name,
                value: formatDuration(a.avgMs),
              }))}
            />
            <RankList
              title={t('monitoring.stepFailures')}
              empty={t('monitoring.noData')}
              rows={data.stepFailures.map((s) => ({
                label: `${s.stepType} (${t(`monitoring.kind_${s.kind}`, s.kind)})`,
                value: s.count,
                tone: 'text-red-600 dark:text-red-400',
              }))}
            />
            <RankList
              title={t('monitoring.auditByUser')}
              empty={t('monitoring.noData')}
              rows={data.auditByUser.map((u) => ({ label: u.username, value: u.count }))}
            />
          </div>

          {/* Recent failures */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-content-muted">
                {t('monitoring.recentFailures')}
              </h2>
              <button
                onClick={exportFailures}
                disabled={data.recentFailures.length === 0}
                className="rounded-md border border-edge px-2.5 py-1 text-xs text-content-muted hover:bg-surface-muted disabled:opacity-40"
              >
                {t('monitoring.exportCsv')}
              </button>
            </div>
            <DataTable
              data={data.recentFailures}
              columns={failureColumns}
              emptyText={t('monitoring.noFailures')}
              onRowClick={(r) =>
                setSelectedRun({ kind: r.kind === 'workflow' ? 'workflow' : 'action', id: r.id })
              }
            />
          </div>

          <p className="text-xs text-content-faint">
            {t('monitoring.updatedAt', {
              time: new Date(dataUpdatedAt).toLocaleTimeString(locale),
            })}
          </p>
        </>
      )}

      {selectedRun && (
        <RunDetailModal
          kind={selectedRun.kind}
          id={selectedRun.id}
          onClose={() => setSelectedRun(null)}
        />
      )}
    </AdminPageShell>
  );
}

function KpiRow({ data }: { data: MonitoringOverview }) {
  const { t } = useTranslation();
  const rate = (s: RunSummary) => {
    const r = successRate(s);
    return r == null ? '—' : `${r} %`;
  };
  const running = data.actions.running + data.workflows.running;
  const pending = (data.actions.pending ?? 0) + (data.workflows.pending ?? 0);
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
      <StatCard label={t('monitoring.actionRuns')} value={data.actions.total} />
      <StatCard
        label={t('monitoring.actionErrors')}
        value={data.actions.error}
        sub={t('monitoring.successRate', { rate: rate(data.actions) })}
        tone="text-red-600 dark:text-red-400"
      />
      <StatCard
        label={t('monitoring.actionAvgDuration')}
        value={formatDuration(data.actions.avgMs)}
      />
      <StatCard
        label={t('monitoring.running')}
        value={running}
        {...(pending > 0 ? { sub: t('monitoring.pending', { count: pending }) } : {})}
        {...(running > 0 ? { tone: 'text-blue-600 dark:text-blue-400' } : {})}
      />
      <StatCard label={t('monitoring.workflowRuns')} value={data.workflows.total} />
      <StatCard
        label={t('monitoring.workflowErrors')}
        value={data.workflows.error}
        sub={t('monitoring.successRate', { rate: rate(data.workflows) })}
        tone="text-red-600 dark:text-red-400"
      />
      <StatCard label={t('monitoring.audit')} value={data.auditCount} />
      <StatCard
        label={t('monitoring.sse')}
        value={`${data.sse.connections} / ${data.sse.users}`}
        tone="text-blue-600 dark:text-blue-400"
      />
    </div>
  );
}
