import { useEffect, useState, type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { apiErrorLine } from '../../lib/api-error-text.js';
import { api } from '../../lib/api-client.js';
import AdminPageShell from './AdminPageShell.js';
import GegenstueckVerweis from '../verwaltung/GegenstueckVerweis.js';
import { verwaltungsEintrag, eintragsZiel } from '../verwaltung/register.js';
import { BENACHRICHTIGUNGS_REITER_TITEL } from './benachrichtigungen-gliederung.js';

/**
 * Operations panel (ADR 0047): the values that actually kill an
 * unattended on-prem installation — disk, backup age, migration state, error rate, intake backlog —
 * plus the diagnostic threshold; recipients and thresholds of the alarms are under “Benachrichtigungen”
 * since ADR 0465. The operator must not HAVE to look here (the software reports itself); the panel is
 * the visual check.
 */
interface DiskUsage {
  key: string;
  path: string;
  totalBytes: number;
  freeBytes: number;
  usedPercent: number;
}

interface UpdateCheck {
  current: string;
  latest: string | null;
  updateAvailable: boolean;
  notes: string | null;
  publishedAt: string | null;
  url: string | null;
  feedError: string | null;
  /** UPDATE_FEED_URL=off — the server does not query an update source. */
  disabled?: boolean;
}

interface OpsData {
  status: {
    disks: DiskUsage[];
    dbSizeBytes: number;
    backup: { configured: boolean; lastSuccessAt: string | null };
    migrations: { appliedCount: number; latestApplied: string | null; pendingCount: number | null };
    runs24h: {
      actions: { total: number; errors: number };
      workflows: { total: number; errors: number };
    };
    intake: {
      activeCount: number;
      stalled: Array<{
        id: number;
        appId: number;
        name: string;
        lastError: string | null;
        lastPolledAt: string | null;
      }>;
    };
  };
  alerts: {
    alertEmail: string | null;
    /** Who answers for schedule jobs and webhooks without a responsible person of their own (ADR 0420). */
    betreiber: string | null;
    diskAlertPercent: number;
    backupAlertHours: number;
    /** From when a data source is logged as “slow” (ADR 0144). */
    slowSourceMs: number;
    /** Whether a mail can leave the house at all (`SMTP_HOST`, ADR 0377). */
    smtpConfigured: boolean;
    /** Last successful test mail — applies only to exactly this address. */
    alertTest: { email: string; at: string } | null;
  };
}

function formatBytes(n: number): string {
  if (!n) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log2(n) / 10), units.length - 1);
  return `${(n / 2 ** (10 * i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

const GREEN = 'text-green-600 dark:text-green-400';
const AMBER = 'text-amber-600 dark:text-amber-400';
const RED = 'text-red-600 dark:text-red-400';

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-edge bg-surface p-4 space-y-2">
      <h2 className="text-sm font-semibold text-content-muted">{title}</h2>
      {children}
    </div>
  );
}

export function AdminOperations() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [slowSourceMs, setSlowSourceMs] = useState(2000);
  const [error, setError] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['admin-operations'],
    queryFn: () => api.get<{ data: OpsData }>('/api/admin/operations'),
    select: (r) => r.data,
    refetchInterval: 60_000,
  });

  // Update check (ADR 0048): external I/O — once on opening, afterwards manually via button.
  const updateQuery = useQuery({
    queryKey: ['admin-update-check'],
    queryFn: () => api.get<{ data: UpdateCheck }>('/api/admin/operations/update-check'),
    select: (r) => r.data,
    staleTime: 3_600_000,
    retry: false,
  });

  // Fill the form with the stored alert settings as soon as they are loaded.
  useEffect(() => {
    if (!data) return;
    setSlowSourceMs(data.alerts.slowSourceMs);
  }, [data]);

  const saveMutation = useMutation({
    mutationFn: () => api.put('/api/admin/operations/alert-settings', { slowSourceMs }),
    onSuccess: () => {
      setError(null);
      void qc.invalidateQueries({ queryKey: ['admin-operations'] });
    },
    onError: (e) => setError(apiErrorLine(e, t)),
  });

  if (isLoading || !data) {
    return <p className="text-sm text-content-faint">{t('common.loading')}</p>;
  }

  const eintrag = verwaltungsEintrag('notifications');
  const benachrichtigungen = eintrag ? eintragsZiel(eintrag, null) : null;
  const s = data.status;
  const backupAge = s.backup.lastSuccessAt
    ? (Date.now() - new Date(s.backup.lastSuccessAt).getTime()) / 3_600_000
    : null;
  const backupTone = !s.backup.configured
    ? AMBER
    : backupAge !== null && backupAge < 26
      ? GREEN
      : backupAge !== null && backupAge < 50
        ? AMBER
        : RED;
  const errorTone = (stats: { total: number; errors: number }) =>
    stats.errors === 0 ? GREEN : stats.errors / Math.max(stats.total, 1) > 0.1 ? RED : AMBER;

  return (
    <AdminPageShell
      scope="instance"
      intro={t('ops.hint')}
      verweis={<GegenstueckVerweis paar="zustand" von="instanz" />}
      width="wide"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Card title={t('ops.backupAge')}>
          <div className={`text-2xl font-semibold ${backupTone}`}>
            {!s.backup.configured
              ? t('ops.backupNotConfigured')
              : backupAge === null
                ? t('ops.backupNever')
                : t('ops.hoursAgo', { hours: Math.round(backupAge) })}
          </div>
          <p className="text-xs text-content-faint">{t('ops.backupAgeHint')}</p>
        </Card>

        <Card title={t('ops.disk')}>
          {s.disks.length === 0 && <div className="text-sm text-content-faint">—</div>}
          {s.disks.map((d) => (
            <div key={d.key} className="space-y-1">
              <div className="flex justify-between text-sm">
                <span className="text-content-muted">{t(`ops.disk_${d.key}`)}</span>
                <span className={d.usedPercent >= 85 ? RED : d.usedPercent >= 70 ? AMBER : GREEN}>
                  {d.usedPercent} %
                </span>
              </div>
              <div className="h-2 rounded bg-surface-muted overflow-hidden">
                <div
                  className={`h-full rounded ${
                    d.usedPercent >= 85
                      ? 'bg-red-500'
                      : d.usedPercent >= 70
                        ? 'bg-amber-500'
                        : 'bg-green-500'
                  }`}
                  style={{ width: `${Math.min(d.usedPercent, 100)}%` }}
                />
              </div>
              <div className="text-xs text-content-faint">
                {t('ops.diskFree', {
                  free: formatBytes(d.freeBytes),
                  total: formatBytes(d.totalBytes),
                })}
              </div>
            </div>
          ))}
          <div className="text-xs text-content-faint pt-1">
            {t('ops.dbSize', { size: formatBytes(s.dbSizeBytes) })}
          </div>
        </Card>

        <Card title={t('ops.migrations')}>
          <div className="text-2xl font-semibold text-content">
            {s.migrations.appliedCount}
            {s.migrations.pendingCount !== null && s.migrations.pendingCount > 0 && (
              <span className={`text-sm ml-2 ${RED}`}>
                {t('ops.migrationsPending', { count: s.migrations.pendingCount })}
              </span>
            )}
          </div>
          <p className="text-xs text-content-faint">{s.migrations.latestApplied ?? '—'}</p>
        </Card>

        <Card title={t('ops.errorRate')}>
          <div className="flex gap-6">
            <div>
              <div className={`text-2xl font-semibold ${errorTone(s.runs24h.actions)}`}>
                {s.runs24h.actions.errors}/{s.runs24h.actions.total}
              </div>
              <p className="text-xs text-content-faint">{t('ops.actions24h')}</p>
            </div>
            <div>
              <div className={`text-2xl font-semibold ${errorTone(s.runs24h.workflows)}`}>
                {s.runs24h.workflows.errors}/{s.runs24h.workflows.total}
              </div>
              <p className="text-xs text-content-faint">{t('ops.workflows24h')}</p>
            </div>
          </div>
        </Card>

        <Card title={t('ops.intake')}>
          <div className={`text-2xl font-semibold ${s.intake.stalled.length > 0 ? RED : GREEN}`}>
            {s.intake.stalled.length > 0
              ? t('ops.intakeStalled', { count: s.intake.stalled.length })
              : t('ops.intakeOk', { count: s.intake.activeCount })}
          </div>
          {s.intake.stalled.map((c) => (
            <div key={c.id} className="text-xs text-red-600 dark:text-red-400">
              {c.name}: {c.lastError ?? t('ops.intakeNeverPolled')}
            </div>
          ))}
        </Card>

        <Card title={t('ops.update')}>
          {(() => {
            const u = updateQuery.data;
            if (!u) return <div className="text-sm text-content-faint">{t('common.loading')}</div>;
            return (
              <>
                <div
                  className={`text-2xl font-semibold ${u.updateAvailable ? AMBER : 'text-content'}`}
                >
                  {u.updateAvailable ? t('ops.updateAvailable', { latest: u.latest }) : u.current}
                </div>
                <p className="text-xs text-content-faint">
                  {u.disabled
                    ? t('ops.updateDisabled')
                    : u.feedError
                      ? t('ops.updateFeedError')
                      : u.updateAvailable
                        ? t('ops.updateHint')
                        : t('ops.updateCurrent', { latest: u.latest ?? '—' })}
                </p>
                {u.updateAvailable && u.notes && (
                  <details className="text-xs text-content-muted">
                    <summary className="cursor-pointer">{t('ops.updateNotes')}</summary>
                    <pre className="whitespace-pre-wrap mt-1 max-h-40 overflow-auto">{u.notes}</pre>
                  </details>
                )}
                {!u.disabled && (
                  <button
                    onClick={() => void updateQuery.refetch()}
                    disabled={updateQuery.isFetching}
                    className="px-2 py-0.5 text-xs border border-edge text-content-muted rounded hover:bg-surface-muted disabled:opacity-50"
                  >
                    {t('ops.updateCheckNow')}
                  </button>
                )}
              </>
            );
          })()}
        </Card>
      </div>

      <div className="rounded-lg border border-edge bg-surface p-4 space-y-3 max-w-2xl">
        <h2 className="text-sm font-semibold text-content-muted">{t('ops.alertsTitle')}</h2>
        {/* Recipients, test mail, operator and thresholds are under “Benachrichtigungen” since ADR 0465. */}
        <p className="text-xs text-content-muted" data-testid="ops-alarm-verweis">
          {t('ops.alarmeUmgezogen')}{' '}
          {benachrichtigungen ? (
            <Link
              to={benachrichtigungen}
              search={{ tab: 'empfaenger' }}
              className="inline-flex items-center gap-1 font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              {t('verwaltung.benachrichtigungen.titel')} ›{' '}
              {t(BENACHRICHTIGUNGS_REITER_TITEL.empfaenger)}
            </Link>
          ) : null}
        </p>
        <div className="flex flex-wrap gap-2 items-end">
          <label className="text-xs text-content-muted">
            {t('ops.slowSourceMs')}
            <input
              type="number"
              min={100}
              max={120000}
              step={100}
              value={slowSourceMs}
              onChange={(e) => setSlowSourceMs(Number(e.target.value))}
              className="block mt-1 px-2 py-1.5 border border-edge rounded text-sm w-24 bg-surface"
            />
          </label>
          <button
            onClick={() => saveMutation.mutate()}
            disabled={saveMutation.isPending}
            className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50"
          >
            {t('common.save')}
          </button>
        </div>
        {error && <div className="text-sm text-red-600 dark:text-red-400">{error}</div>}
      </div>
    </AdminPageShell>
  );
}
