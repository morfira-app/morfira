import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { Application } from '@morfira/types';

import { apiErrorLine } from '../../lib/api-error-text.js';
import { api } from '../../lib/api-client.js';
import AdminPageShell from './AdminPageShell.js';
import { ConnectorGrantsSection } from './ConnectorGrantsSection.js';
import { useFormatLocale } from '../../lib/format-locale.js';

interface Grant {
  id: number;
  zielSchema: string;
  zielName: string | null;
  recht: 'lesen' | 'schreiben';
  erteiltVon: string | null;
  erteiltAm: string;
}

interface GrantsData {
  dbSchema: string;
  rollenAktiv: boolean;
  grants: Grant[];
  ziele: { dbSchema: string; name: string }[];
}

interface AuditData {
  dbSchema: string | null;
  geprueft: number;
  befunde: { ort: string; tabelle: string; grund: 'fremdes_schema' | 'unbekannte_tabelle' }[];
}

/**
 * “Datenzugriff” (data access; ADR 0217): authored SQL of an app reads only its own database schema (roles
 * per app, ADR 0216). Here the admin explicitly grants it the schema of **another** app — read or
 * write — and takes the grant back. Plus the existing-data check: stored SQL that reaches outside its own
 * schema. Below it the grants of global connectors (ADR 0222) — the same idea at a second entrance —
 * and of global AI connections beyond the default AI (ADR 0223).
 */
export function AdminSchemaGrants() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const params = useParams({ strict: false }) as { appSlug?: string };
  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
    select: (r) => r.data,
  });
  const appId = apps?.find((a) => a.slug === params.appSlug)?.id;

  const { data } = useQuery({
    queryKey: ['schema-grants', appId],
    queryFn: () => api.get<{ data: GrantsData }>(`/api/admin/apps/${appId}/schema-grants`),
    select: (r) => r.data,
    enabled: appId !== undefined,
  });
  const audit = useQuery({
    queryKey: ['sql-audit', appId],
    queryFn: () => api.get<{ data: AuditData }>(`/api/admin/apps/${appId}/sql-audit`),
    select: (r) => r.data,
    enabled: false,
  });

  const [ziel, setZiel] = useState('');
  const [recht, setRecht] = useState<'lesen' | 'schreiben'>('lesen');
  const [error, setError] = useState('');
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['schema-grants', appId] });

  const erteilen = useMutation({
    mutationFn: () =>
      api.post(`/api/admin/apps/${appId}/schema-grants`, { zielSchema: ziel, recht }),
    onSuccess: () => {
      setZiel('');
      setError('');
      invalidate();
    },
    onError: (e) => setError(apiErrorLine(e, t)),
  });
  const entziehen = useMutation({
    mutationFn: (id: number) => api.delete(`/api/admin/apps/${appId}/schema-grants/${id}`),
    onSuccess: invalidate,
    onError: (e) => setError(apiErrorLine(e, t)),
  });

  const frei = (data?.ziele ?? []).filter(
    (z) => !(data?.grants ?? []).some((g) => g.zielSchema === z.dbSchema)
  );

  return (
    <AdminPageShell scope="app" intro={t('schemaGrants.intro')}>
      {data && (
        <p className="text-sm text-content-muted mb-3">
          {t('schemaGrants.ownSchema')}: <code className="font-mono">{data.dbSchema}</code>
          {!data.rollenAktiv && (
            <span className="ml-2 text-amber-700 dark:text-amber-300">
              {t('schemaGrants.rolesInactive')}
            </span>
          )}
        </p>
      )}

      <div className="flex flex-wrap items-end gap-2 mb-4">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-content-strong">{t('schemaGrants.target')}</span>
          <select
            value={ziel}
            onChange={(e) => setZiel(e.target.value)}
            className="px-2 py-1.5 border border-edge-strong rounded bg-surface text-sm"
          >
            <option value="">—</option>
            {frei.map((z) => (
              <option key={z.dbSchema} value={z.dbSchema}>
                {z.name} ({z.dbSchema})
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-content-strong">{t('schemaGrants.right')}</span>
          <select
            value={recht}
            onChange={(e) => setRecht(e.target.value as 'lesen' | 'schreiben')}
            className="px-2 py-1.5 border border-edge-strong rounded bg-surface text-sm"
          >
            <option value="lesen">{t('schemaGrants.read')}</option>
            <option value="schreiben">{t('schemaGrants.write')}</option>
          </select>
        </label>
        <button
          type="button"
          disabled={!ziel || erteilen.isPending}
          onClick={() => erteilen.mutate()}
          className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50"
        >
          {t('schemaGrants.grant')}
        </button>
      </div>
      {error && <p className="text-sm text-red-600 dark:text-red-400 mb-3">{error}</p>}

      <table className="w-full text-sm mb-6">
        <thead>
          <tr className="text-left text-content-muted border-b border-edge">
            <th className="py-1.5">{t('schemaGrants.target')}</th>
            <th className="py-1.5">{t('schemaGrants.right')}</th>
            <th className="py-1.5">{t('schemaGrants.grantedBy')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {(data?.grants ?? []).length === 0 && (
            <tr>
              <td colSpan={4} className="py-3 text-content-faint">
                {t('schemaGrants.none')}
              </td>
            </tr>
          )}
          {(data?.grants ?? []).map((g) => (
            <tr key={g.id} className="border-b border-edge">
              <td className="py-1.5">
                {g.zielName ?? g.zielSchema}{' '}
                <code className="font-mono text-xs">{g.zielSchema}</code>
              </td>
              <td className="py-1.5">
                {g.recht === 'schreiben' ? t('schemaGrants.write') : t('schemaGrants.read')}
              </td>
              <td className="py-1.5 text-content-muted">
                {g.erteiltVon ?? '—'} · {new Date(g.erteiltAm).toLocaleString(locale)}
              </td>
              <td className="py-1.5 text-right">
                <button
                  type="button"
                  onClick={() => entziehen.mutate(g.id)}
                  className="text-sm text-red-600 dark:text-red-400 hover:underline"
                >
                  {t('schemaGrants.revoke')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="space-y-2">
        <button
          type="button"
          onClick={() => void audit.refetch()}
          className="px-3 py-1.5 text-sm border border-edge-strong rounded hover:bg-surface-muted"
        >
          {t('schemaGrants.audit')}
        </button>
        {audit.data && (
          <div className="text-sm">
            <p className="text-content-muted">
              {t('schemaGrants.auditChecked', { count: audit.data.geprueft })}
            </p>
            {audit.data.befunde.length === 0 ? (
              <p className="text-green-700 dark:text-green-400">{t('schemaGrants.auditClean')}</p>
            ) : (
              <ul className="list-disc pl-5">
                {audit.data.befunde.map((b, i) => (
                  <li key={i}>
                    <code className="font-mono">{b.tabelle}</code> —{' '}
                    {b.grund === 'fremdes_schema'
                      ? t('schemaGrants.foreignSchema')
                      : t('schemaGrants.unknownTable')}{' '}
                    <span className="text-content-faint">({b.ort})</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {appId !== undefined && <ConnectorGrantsSection appId={appId} />}
      {/* The AI grants have been on “Diese App › KI” since ADR 0471 — with model defaults and usage. */}
      {params.appSlug && (
        <p className="mt-8 text-xs text-content-muted" data-testid="zum-ki-reiter">
          <Link
            to="/$appSlug/admin/integrations"
            params={{ appSlug: params.appSlug }}
            search={{ tab: 'llm' }}
            className="text-blue-600 hover:underline dark:text-blue-400"
          >
            {t('appKi.zumKiReiter')}
          </Link>
        </p>
      )}
    </AdminPageShell>
  );
}
