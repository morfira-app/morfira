import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import AdminPageShell from '../AdminPageShell.js';
import { useFormatLocale } from '../../../lib/format-locale.js';

interface InstanceHealth {
  available: boolean;
  activity: Array<{
    pid: number;
    rolle: string;
    zustand: string | null;
    seit: string | null;
    wartet_auf: string | null;
    abfrage: string | null;
    abbrechbar: boolean;
  }>;
  locks: Array<{
    pid: number;
    rolle: string;
    abfrage: string | null;
    seit: string | null;
    tabelle: string | null;
    blockiert_von: number;
    blockiert_rolle: string;
    blockiert_abfrage: string | null;
  }>;
  connections: Array<{ rolle: string; anzahl: number; aktiv: number }>;
  maxConnections: number;
  roleConnectionLimit: number | null;
}

/**
 * Health of the database (Operations, ADR 0239): connections per role against the limit, running
 * queries (text without values) and who waits for whom. Canceling only for platform queries —
 * never for the superuser, the backup or a migration (the database itself checks).
 */
export default function DbHealthPanel() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [live, setLive] = useState(true);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: ['db-health'],
    queryFn: () => api.get<{ data: InstanceHealth }>('/api/admin/db-health'),
    select: (r) => r.data,
    refetchInterval: live ? 5000 : false,
  });
  const cancel = useMutation({
    mutationFn: (pid: number) =>
      api.post<{ data: { cancelled: boolean } }>(`/api/admin/db-health/cancel/${pid}`, {}),
    onSuccess: (res) => {
      setMsg({
        text: res.data.cancelled ? t('dbHealth.cancelled') : t('dbHealth.notCancelled'),
        ok: res.data.cancelled,
      });
      void qc.invalidateQueries({ queryKey: ['db-health'] });
    },
    onError: (err: unknown) => setMsg({ text: apiErrorLine(err, t), ok: false }),
  });
  const since = (v: string | null) => {
    if (!v) return '';
    const s = Math.max(0, Math.round((Date.now() - new Date(v).getTime()) / 1000));
    return s < 120 ? `${s} s` : `${Math.round(s / 60)} min`;
  };

  const total = (data?.connections ?? []).reduce((sum, c) => sum + c.anzahl, 0);
  return (
    <AdminPageShell scope="instance" intro={t('dbHealth.intro')} width="wide">
      {isLoading || !data ? (
        <p className="text-sm text-content-subtle">{t('common.loading')}</p>
      ) : (
        <div className="space-y-4 text-sm" data-testid="db-health">
          <div className="flex items-center gap-3">
            <label className="ml-auto flex items-center gap-1 text-xs text-content-muted">
              <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} />
              {t('dbHealth.live')}
            </label>
          </div>
          {!data.available && (
            <p className="rounded border border-amber-300 bg-amber-50 p-3 text-amber-800 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-300">
              {t('dbHealth.notAvailable')}
            </p>
          )}
          {msg && (
            <p
              className={
                msg.ok ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'
              }
            >
              {msg.text}
            </p>
          )}
          {data.available && (
            <>
              <section>
                <h3 className="mb-1 font-semibold text-content">
                  {t('dbHealth.connections', { count: total, max: data.maxConnections })}
                </h3>
                <ul className="flex flex-wrap gap-2">
                  {data.connections.map((c) => (
                    <li
                      key={c.rolle}
                      className="rounded border border-edge px-2 py-1 text-xs text-content"
                    >
                      <span className="font-mono">{c.rolle}</span>{' '}
                      <span className="text-content-muted">
                        {t('dbHealth.connectionCount', { count: c.anzahl, active: c.aktiv })}
                        {data.roleConnectionLimit && c.rolle.includes('__')
                          ? ` / ${data.roleConnectionLimit}`
                          : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
              <section>
                <h3 className="mb-1 font-semibold text-content">{t('dbHealth.locks')}</h3>
                {data.locks.length === 0 ? (
                  <p className="text-content-faint">{t('dbHealth.noLocks')}</p>
                ) : (
                  <ul className="space-y-1">
                    {data.locks.map((l) => (
                      <li
                        key={`${l.pid}-${l.blockiert_von}`}
                        className="rounded border border-amber-300 p-2 dark:border-amber-700"
                      >
                        <p className="text-content">
                          {t('dbHealth.lockLine', {
                            pid: l.pid,
                            role: l.rolle,
                            table: l.tabelle ?? '?',
                            blocker: l.blockiert_von,
                            blockerRole: l.blockiert_rolle,
                            since: since(l.seit),
                          })}
                        </p>
                        <p className="font-mono text-xs text-content-muted">{l.abfrage}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section>
                <h3 className="mb-1 font-semibold text-content">{t('dbHealth.activity')}</h3>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-content-faint">
                      <th className="py-1 font-normal">{t('dbHealth.role')}</th>
                      <th className="py-1 font-normal">{t('dbHealth.state')}</th>
                      <th className="py-1 font-normal">{t('dbHealth.since')}</th>
                      <th className="py-1 font-normal">{t('dbHealth.query')}</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {data.activity.map((a) => (
                      <tr key={a.pid} className="border-t border-edge align-top">
                        <td className="py-1 font-mono text-content">{a.rolle}</td>
                        <td className="py-1 text-content-muted">
                          {a.zustand ?? ''}
                          {a.wartet_auf ? ` · ${a.wartet_auf}` : ''}
                        </td>
                        <td className="py-1 text-content-muted">
                          {a.zustand === 'active' ? since(a.seit) : ''}
                        </td>
                        <td
                          className="max-w-md truncate py-1 font-mono text-content-muted"
                          title={a.abfrage ?? ''}
                        >
                          {a.abfrage}
                        </td>
                        <td className="py-1 text-right">
                          {a.abbrechbar && a.zustand === 'active' && (
                            <button
                              type="button"
                              data-testid={`db-health-cancel-${a.pid}`}
                              onClick={async () => {
                                const ok = await confirm({
                                  text: t('dbHealth.cancelConfirm', { role: a.rolle }),
                                  confirmLabel: t('dbHealth.cancel'),
                                });
                                if (ok) cancel.mutate(a.pid);
                              }}
                              className="rounded border border-edge px-2 py-0.5 text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20"
                            >
                              {t('dbHealth.cancel')}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
              <p className="text-[11px] text-content-faint">
                {t('dbHealth.privacy')} · {new Date().toLocaleTimeString(locale)}
              </p>
            </>
          )}
        </div>
      )}
    </AdminPageShell>
  );
}
