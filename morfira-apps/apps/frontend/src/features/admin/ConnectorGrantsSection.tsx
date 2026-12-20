import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { apiErrorLine } from '../../lib/api-error-text.js';
import { api } from '../../lib/api-client.js';
import { useFormatLocale } from '../../lib/format-locale.js';

interface ConnectorGrantRow {
  art: 'db' | 'http';
  connectorId: number;
  name: string;
  typ: string;
  isActive: boolean;
  grantId: number | null;
  erteiltVon: string | null;
  erteiltAm: string | null;
}

/**
 * Section “Globale Connectoren” (global connectors) in the “Datenzugriff” tab (ADR 0222): an instance-wide maintained
 * database or HTTP connector is usable for an app only after this grant — otherwise the
 * runtime rejects with 403. Granting and revoking take effect immediately and end up in the audit log.
 */
export function ConnectorGrantsSection({ appId }: { appId: number }) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const [error, setError] = useState('');
  const { data } = useQuery({
    queryKey: ['connector-grants', appId],
    queryFn: () =>
      api.get<{ data: ConnectorGrantRow[] }>(`/api/admin/apps/${appId}/connector-grants`),
    select: (r) => r.data,
  });
  const invalidate = () => {
    setError('');
    void qc.invalidateQueries({ queryKey: ['connector-grants', appId] });
  };
  const onError = (e: unknown) => setError(apiErrorLine(e, t));

  const erteilen = useMutation({
    mutationFn: (c: ConnectorGrantRow) =>
      api.post(`/api/admin/apps/${appId}/connector-grants`, {
        art: c.art,
        connectorId: c.connectorId,
      }),
    onSuccess: invalidate,
    onError,
  });
  const entziehen = useMutation({
    mutationFn: (grantId: number) =>
      api.delete(`/api/admin/apps/${appId}/connector-grants/${grantId}`),
    onSuccess: invalidate,
    onError,
  });

  const rows = data ?? [];
  return (
    <section className="mt-8">
      <h2 className="text-base font-semibold text-content mb-1">
        {t('schemaGrants.connectorsTitle')}
      </h2>
      <p className="text-xs text-content-faint mb-3">{t('schemaGrants.connectorsIntro')}</p>
      {error && <p className="text-sm text-red-600 dark:text-red-400 mb-3">{error}</p>}
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-content-muted border-b border-edge">
            <th className="py-1.5">{t('schemaGrants.connector')}</th>
            <th className="py-1.5">{t('schemaGrants.kind')}</th>
            <th className="py-1.5">{t('schemaGrants.grantedBy')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={4} className="py-3 text-content-faint">
                {t('schemaGrants.noGlobalConnectors')}
              </td>
            </tr>
          )}
          {rows.map((c) => (
            <tr key={`${c.art}-${c.connectorId}`} className="border-b border-edge">
              <td className="py-1.5">
                {c.name}
                {!c.isActive && (
                  <span className="ml-2 text-xs text-content-faint">{t('common.inactive')}</span>
                )}
              </td>
              <td className="py-1.5 text-content-muted">
                {c.art === 'http'
                  ? t('schemaGrants.kindHttp')
                  : `${t('schemaGrants.kindDb')} (${c.typ})`}
              </td>
              <td className="py-1.5 text-content-muted">
                {c.grantId !== null
                  ? `${c.erteiltVon ?? '—'} · ${c.erteiltAm ? new Date(c.erteiltAm).toLocaleString(locale) : ''}`
                  : t('schemaGrants.notGranted')}
              </td>
              <td className="py-1.5 text-right">
                {c.grantId !== null ? (
                  <button
                    type="button"
                    onClick={() => entziehen.mutate(c.grantId!)}
                    className="text-sm text-red-600 dark:text-red-400 hover:underline"
                  >
                    {t('schemaGrants.revoke')}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={erteilen.isPending}
                    onClick={() => erteilen.mutate(c)}
                    className="text-sm text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50"
                  >
                    {t('schemaGrants.grant')}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
