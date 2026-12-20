import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../../lib/api-client.js';
import ConfirmDialog from '../../shared/ConfirmDialog.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';

/**
 * Demo records of the app (ADR 0394, button: ADR 0395): sample data that the assistant created with
 * `demo: true`. Locking and retention do not apply to them — here you see
 * how many there are per table, and clear them away with a confirmation. Without demo data nothing
 * appears: a box with “0” would only be noise.
 */
export default function DemoDatenBox({
  appId,
  onMessage,
}: {
  appId: number;
  onMessage: (text: string, ok: boolean) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [fragen, setFragen] = useState(false);
  const { data } = useQuery({
    queryKey: ['demo-daten', appId],
    queryFn: () =>
      api.get<{ data: { tabellen: Record<string, number> } }>(
        `/api/admin/apps/${appId}/records/demo`
      ),
    select: (r) => r.data.tabellen,
  });
  const entfernen = useMutation({
    mutationFn: () =>
      api.delete<{ data: { tabellen: Record<string, number> } }>(
        `/api/admin/apps/${appId}/records/demo`
      ),
    onSuccess: (r) => {
      const anzahl = Object.values(r.data.tabellen).reduce((a, b) => a + b, 0);
      onMessage(t('database.demo.removed', { count: anzahl }), true);
      void qc.invalidateQueries({ queryKey: ['demo-daten', appId] });
      void qc.invalidateQueries({ queryKey: ['database-health', appId] });
    },
    onError: (err) => onMessage(apiErrorLine(err, t), false),
  });

  const tabellen = Object.entries(data ?? {});
  const anzahl = tabellen.reduce((a, [, n]) => a + n, 0);
  if (anzahl === 0) return null;

  return (
    <section
      data-testid="database-demo-data"
      className="mt-4 rounded border border-edge bg-surface-sunken p-3 text-left text-sm"
    >
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-content-muted">
        {t('database.demo.title')}
      </h3>
      <p className="mb-2 text-content-muted">{t('database.demo.help')}</p>
      <ul className="mb-3 space-y-0.5">
        {tabellen.map(([tabelle, n]) => (
          <li key={tabelle} className="flex justify-between gap-4">
            <span className="font-mono text-content">{tabelle}</span>
            <span className="text-content-muted">{n}</span>
          </li>
        ))}
      </ul>
      <button
        type="button"
        disabled={entfernen.isPending}
        onClick={() => setFragen(true)}
        className="rounded border border-red-300 px-3 py-1.5 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950/40"
      >
        {t('database.demo.remove', { count: anzahl })}
      </button>
      {fragen && (
        <ConfirmDialog
          title={t('database.demo.confirmTitle')}
          text={t('database.demo.confirmText', { count: anzahl })}
          confirmLabel={t('database.demo.remove', { count: anzahl })}
          tone="danger"
          onConfirm={() => {
            setFragen(false);
            entfernen.mutate();
          }}
          onCancel={() => setFragen(false)}
        />
      )}
    </section>
  );
}
