import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { useFormatLocale } from '../../lib/format-locale.js';
import type { Application } from '@morfira/types';
import type { McpClientMeta, McpScope } from '@morfira/zod-schemas';

import { api } from '../../lib/api-client.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { useDataRollback, type DataChanges } from '../shared/use-data-rollback.js';
import DataTable, { type DataTableColumn } from '../elements/table/DataTable.js';
import AdminPageShell from './AdminPageShell.js';
import GegenstueckVerweis from '../verwaltung/GegenstueckVerweis.js';
import { useConnectionScope } from './connections/scope.js';

/**
 * MCP accesses (migration 106): one access per consuming project.
 *
 * The interface makes three things visible that a shared env token never could:
 * **who** has access, **to what**, and **when it was last used** — the latter is the one number
 * that shows whether an access is still needed or just stands open.
 */

const SCOPES: McpScope[] = ['sources:read', 'records:read', 'connectors:read', 'actions:invoke'];

/** One action call of an access (ADR 0254), as `GET /api/admin/mcp-clients/runs` returns it. */
interface McpLauf {
  runId: number;
  appId: number | null;
  traeger: string;
  action: string | null;
  ok: boolean | null;
  error: string | null;
  startedAt: string;
  dataChanges: DataChanges | null;
}

/**
 * Form values → request body (ADR 0174). The backend reads `appIds: []` as “all
 * MCP-enabled apps” — the form used to send the empty list **always**, so every new
 * access saw every app that releases tools today or in the future. Now the empty
 * list exists only when “all” is explicitly chosen; without a selection no access is created at all (`null`).
 * The expiry date applies until the end of the chosen day (local time).
 */
export function mcpClientRequest(input: {
  name: string;
  scopes: McpScope[];
  appIds: number[];
  allApps: boolean;
  expiresOn: string;
  /** Optional: bound to this app role (ADR 0331) — then only `actions:invoke`. */
  fachrolle?: string;
  /** Who vouches for the access (ADR 0420); empty: whoever creates it — the server sets that. */
  verantwortlich?: string;
  /** Reads every row of tables with a row rule (ADR 0627, E9) — sent only when chosen. */
  alleZeilen?: boolean;
}): {
  name: string;
  scopes: McpScope[];
  appIds: number[];
  expiresAt?: string;
  fachrolle?: string;
  verantwortlich?: string;
  alleZeilen?: true;
} | null {
  if (!input.allApps && input.appIds.length === 0) return null;
  // Actions only with explicitly chosen apps (ADR 0254) — the server rejects it otherwise.
  if (input.allApps && input.scopes.includes('actions:invoke')) return null;
  const fachrolle = input.fachrolle?.trim().toLowerCase() ?? '';
  // Bound only with `actions:invoke` (ADR 0331): tables and connectors hang on no page.
  if (fachrolle && input.scopes.some((s) => s !== 'actions:invoke')) return null;
  const body: {
    name: string;
    scopes: McpScope[];
    appIds: number[];
    expiresAt?: string;
    fachrolle?: string;
    verantwortlich?: string;
    alleZeilen?: true;
  } = {
    name: input.name.trim(),
    scopes: input.scopes,
    appIds: input.allApps ? [] : input.appIds,
    ...(fachrolle ? { fachrolle } : {}),
    ...(input.verantwortlich?.trim() ? { verantwortlich: input.verantwortlich.trim() } : {}),
    ...(input.alleZeilen === true ? { alleZeilen: true as const } : {}),
  };
  if (input.expiresOn) {
    const ende = new Date(`${input.expiresOn}T23:59:59`);
    if (!Number.isNaN(ende.getTime())) body.expiresAt = ende.toISOString();
  }
  return body;
}

export function AdminMcpClients() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const confirm = useConfirm();
  const qc = useQueryClient();

  const { data: clients, isLoading } = useQuery({
    queryKey: ['admin-mcp-clients'],
    queryFn: () => api.get<{ data: McpClientMeta[] }>('/api/admin/mcp-clients'),
    select: (r) => r.data,
  });

  const scope = useConnectionScope();
  const { data: apps = [] } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
    select: (r) => r.data,
  });

  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<McpScope[]>(['sources:read', 'records:read']);
  // Default: the app in whose administration one is standing — “all” only deliberately (ADR 0174).
  const [appIds, setAppIds] = useState<number[]>([]);
  const [allApps, setAllApps] = useState(false);
  const [expiresOn, setExpiresOn] = useState('');
  const [fachrolle, setFachrolle] = useState('');
  const [verantwortlich, setVerantwortlich] = useState('');
  const [alleZeilen, setAlleZeilen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (scope.appId !== null) setAppIds((prev) => (prev.length === 0 ? [scope.appId!] : prev));
  }, [scope.appId]);

  const requestBody = mcpClientRequest({
    name,
    scopes,
    appIds,
    allApps,
    expiresOn,
    fachrolle,
    verantwortlich,
    alleZeilen,
  });
  const appName = (id: number) => apps.find((a) => a.id === id)?.name ?? `#${id}`;
  /** The plaintext token — only until the next page change, never again afterward. */
  const [freshToken, setFreshToken] = useState<{ name: string; token: string } | null>(null);

  const invalidate = () => void qc.invalidateQueries({ queryKey: ['admin-mcp-clients'] });

  const createMutation = useMutation({
    mutationFn: () =>
      api.post<{ data: McpClientMeta & { token: string } }>('/api/admin/mcp-clients', requestBody),
    onSuccess: (res) => {
      setFreshToken({ name: res.data.name, token: res.data.token });
      setName('');
      setExpiresOn('');
      setAlleZeilen(false);
      setError(null);
      invalidate();
    },
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  // “All rows” for an access without a person (ADR 0627, E9) — given and taken back here.
  const alleZeilenMutation = useMutation({
    mutationFn: (v: { id: number; alleZeilen: boolean }) =>
      api.put(`/api/admin/mcp-clients/${v.id}`, { alleZeilen: v.alleZeilen }),
    onSuccess: invalidate,
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  const revokeMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/api/admin/mcp-clients/${id}`),
    onSuccess: invalidate,
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  const { data: laeufe = [] } = useQuery({
    queryKey: ['admin-mcp-runs'],
    queryFn: () => api.get<{ data: McpLauf[] }>('/api/admin/mcp-clients/runs'),
    select: (r) => r.data,
  });
  const ruecknahme = useDataRollback(
    (runId) => `/api/admin/ai-runs/${runId}/data-rollback`,
    (m) => setError(m || null)
  );

  const askRevoke = async (client: McpClientMeta) => {
    const ok = await confirm({
      text: t('mcpClients.confirmRevoke', { name: client.name }),
      confirmLabel: t('mcpClients.revoke'),
    });
    if (ok) revokeMutation.mutate(client.id);
  };

  // The instance switch for personal accesses (ADR 0423, E17) — off by default.
  const { data: settings } = useQuery({
    queryKey: ['admin-mcp-settings'],
    queryFn: () =>
      api.get<{ data: { persoenlicheZugaenge: boolean; dcr: boolean; bauen: boolean } }>(
        '/api/admin/mcp-settings'
      ),
    select: (r) => r.data,
  });
  const settingsMutation = useMutation({
    mutationFn: (wert: { erlaubt?: boolean; dcr?: boolean; bauen?: boolean }) =>
      api.put('/api/admin/mcp-settings', wert),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-mcp-settings'] }),
  });

  const columns: DataTableColumn<McpClientMeta>[] = [
    {
      id: 'name',
      header: t('mcpClients.name'),
      cell: (row) => row.name,
      accessor: (row) => row.name,
      sortable: true,
    },
    {
      id: 'scopes',
      header: t('mcpClients.scopes'),
      // A personal access has no rights of its own (ADR 0423): it carries those of its person.
      cell: (row: McpClientMeta) =>
        row.besitzer
          ? t('mcpClients.persoenlich', { person: row.besitzer })
          : (row.scopes.length > 0 ? row.scopes.join(', ') : '—') +
            (row.alleZeilen ? ` · ${t('mcpClients.alleZeilenShort')}` : ''),
    },
    {
      id: 'appIds',
      header: t('mcpClients.apps'),
      cell: (row: McpClientMeta) =>
        (row.appIds.length > 0
          ? row.appIds.map(appName).join(', ')
          : row.besitzer
            ? t('mcpClients.appsDerPerson')
            : t('mcpClients.allApps')) +
        (row.fachrolle ? ` · ${t('mcpClients.fachrolleShort', { name: row.fachrolle })}` : ''),
    },
    {
      // Who vouches for the access (ADR 0420) — they appear in the record of every change to the access.
      id: 'verantwortlich',
      header: t('mcpClients.verantwortlich'),
      cell: (row: McpClientMeta) => row.verantwortlich ?? t('mcpClients.keinVerantwortlicher'),
    },
    {
      id: 'expiresAt',
      header: t('mcpClients.expires'),
      cell: (row: McpClientMeta) =>
        row.expiresAt
          ? new Date(row.expiresAt).toLocaleDateString(locale)
          : t('mcpClients.noExpiry'),
    },
    {
      id: 'lastUsedAt',
      header: t('mcpClients.lastUsed'),
      cell: (row: McpClientMeta) =>
        row.lastUsedAt ? new Date(row.lastUsedAt).toLocaleString(locale) : t('mcpClients.never'),
    },
    {
      id: 'status',
      header: t('mcpClients.status'),
      cell: (row: McpClientMeta) =>
        row.revokedAt
          ? t('mcpClients.revoked')
          : row.isActive
            ? t('mcpClients.active')
            : t('mcpClients.inactive'),
    },
    {
      id: 'actions',
      header: '',
      cell: (row: McpClientMeta) =>
        row.revokedAt ? null : (
          <span className="flex flex-wrap gap-3">
            {!row.besitzer && (
              <button
                type="button"
                className="text-sm text-content-muted hover:underline"
                disabled={alleZeilenMutation.isPending}
                onClick={() =>
                  alleZeilenMutation.mutate({ id: row.id, alleZeilen: !row.alleZeilen })
                }
                data-testid={`mcp-alle-zeilen-${row.id}`}
              >
                {row.alleZeilen
                  ? t('mcpClients.alleZeilenEntziehen')
                  : t('mcpClients.alleZeilenGeben')}
              </button>
            )}
            <button
              type="button"
              className="text-sm text-red-600 hover:underline dark:text-red-400"
              onClick={() => void askRevoke(row)}
            >
              {t('mcpClients.revoke')}
            </button>
          </span>
        ),
    },
  ];

  return (
    <AdminPageShell
      scope="instance"
      intro={t('mcpClients.intro')}
      verweis={<GegenstueckVerweis paar="mcp" von="instanz" />}
    >
      {freshToken && (
        <div className="rounded border border-amber-400 bg-amber-50 p-4 dark:border-amber-600 dark:bg-amber-950">
          <p className="mb-2 text-sm font-medium text-content">
            {t('mcpClients.tokenOnce', { name: freshToken.name })}
          </p>
          <code className="block break-all rounded bg-surface-raised p-2 font-mono text-sm text-content">
            {freshToken.token}
          </code>
          <button
            type="button"
            className="mt-2 text-sm text-content-muted hover:underline"
            onClick={() => setFreshToken(null)}
          >
            {t('mcpClients.tokenDismiss')}
          </button>
        </div>
      )}

      <label className="flex items-start gap-2 rounded border border-edge p-3 text-sm text-content">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={settings?.persoenlicheZugaenge ?? false}
          disabled={!settings || settingsMutation.isPending}
          onChange={(e) => settingsMutation.mutate({ erlaubt: e.target.checked })}
          data-testid="mcp-persoenliche-zugaenge"
        />
        <span>
          <span className="font-medium">{t('mcpClients.persoenlicheErlauben')}</span>
          <span className="block text-content-muted">{t('mcpClients.persoenlicheHint')}</span>
        </span>
      </label>
      {settings?.persoenlicheZugaenge && (
        <label className="-mt-2 flex items-start gap-2 rounded border border-edge p-3 text-sm text-content">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={settings.dcr}
            disabled={settingsMutation.isPending}
            onChange={(e) => settingsMutation.mutate({ dcr: e.target.checked })}
            data-testid="mcp-oauth-dcr"
          />
          <span>
            <span className="font-medium">{t('mcpClients.dcrErlauben')}</span>
            <span className="block text-content-muted">{t('mcpClients.dcrHint')}</span>
          </span>
        </label>
      )}
      {settings?.persoenlicheZugaenge && (
        <label className="-mt-2 flex items-start gap-2 rounded border border-edge p-3 text-sm text-content">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={settings.bauen}
            disabled={settingsMutation.isPending}
            onChange={(e) => settingsMutation.mutate({ bauen: e.target.checked })}
            data-testid="mcp-bauen"
          />
          <span>
            <span className="font-medium">{t('mcpClients.bauenErlauben')}</span>
            <span className="block text-content-muted">{t('mcpClients.bauenHint')}</span>
          </span>
        </label>
      )}

      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (requestBody) createMutation.mutate();
        }}
      >
        <label className="flex flex-col gap-1">
          <span className="text-sm text-content-muted">{t('mcpClients.name')}</span>
          <input
            className="rounded border border-edge bg-surface px-2 py-1 text-content"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('mcpClients.namePlaceholder')}
            required
          />
        </label>
        <fieldset className="flex flex-col gap-1">
          <legend className="text-sm text-content-muted">{t('mcpClients.scopes')}</legend>
          <div className="flex gap-3">
            {SCOPES.map((s) => (
              <label key={s} className="flex items-center gap-1 text-sm text-content">
                <input
                  type="checkbox"
                  checked={scopes.includes(s)}
                  onChange={(e) =>
                    setScopes((prev) =>
                      e.target.checked ? [...prev, s] : prev.filter((x) => x !== s)
                    )
                  }
                />
                {s === 'actions:invoke' ? t('mcpClients.scopeActionsInvoke') : s}
              </label>
            ))}
          </div>
          {scopes.includes('actions:invoke') && (
            <span className="max-w-xl text-xs text-content-muted">
              {t('mcpClients.actionsHint')}
            </span>
          )}
        </fieldset>
        <label className="flex flex-col gap-1">
          <span className="text-sm text-content-muted">{t('mcpClients.verantwortlich')}</span>
          <input
            className="max-w-xs rounded border border-edge bg-surface px-2 py-1 text-content"
            value={verantwortlich}
            onChange={(e) => setVerantwortlich(e.target.value)}
            placeholder={t('mcpClients.verantwortlichPlaceholder')}
            data-testid="mcp-verantwortlich"
          />
          <span className="max-w-xl text-xs text-content-muted">
            {t('mcpClients.verantwortlichHint')}
          </span>
        </label>
        {scopes.includes('actions:invoke') && (
          <label className="flex flex-col gap-1">
            <span className="text-sm text-content-muted">{t('mcpClients.fachrolle')}</span>
            <input
              className="max-w-xs rounded border border-edge bg-surface px-2 py-1 text-content"
              value={fachrolle}
              onChange={(e) => setFachrolle(e.target.value)}
              placeholder="geselle"
              data-testid="mcp-fachrolle"
            />
            <span className="max-w-xl text-xs text-content-muted">
              {t('mcpClients.fachrolleHint')}
            </span>
          </label>
        )}
        {scopes.includes('records:read') && (
          <div className="flex flex-col gap-0.5">
            <label className="flex items-center gap-2 text-sm font-medium text-content">
              <input
                type="checkbox"
                checked={alleZeilen}
                onChange={(e) => setAlleZeilen(e.target.checked)}
                aria-describedby="mcp-alle-zeilen-hinweis"
                data-testid="mcp-alle-zeilen"
              />
              {t('mcpClients.alleZeilen')}
            </label>
            <span id="mcp-alle-zeilen-hinweis" className="max-w-xl text-xs text-content-muted">
              {t('mcpClients.alleZeilenHint')}
            </span>
          </div>
        )}
        <fieldset className="flex flex-col gap-1">
          <legend className="text-sm text-content-muted">{t('mcpClients.apps')}</legend>
          <div className="flex max-w-xl flex-wrap gap-3">
            {apps.map((a) => (
              <label key={a.id} className="flex items-center gap-1 text-sm text-content">
                <input
                  type="checkbox"
                  disabled={allApps}
                  checked={!allApps && appIds.includes(a.id)}
                  onChange={(e) =>
                    setAppIds((prev) =>
                      e.target.checked ? [...prev, a.id] : prev.filter((x) => x !== a.id)
                    )
                  }
                />
                {a.name}
              </label>
            ))}
            <label className="flex items-center gap-1 text-sm font-medium text-content">
              <input
                type="checkbox"
                checked={allApps}
                onChange={(e) => setAllApps(e.target.checked)}
              />
              {t('mcpClients.allAppsExplicit')}
            </label>
          </div>
          {allApps && (
            <span className="text-xs text-amber-700 dark:text-amber-400">
              {t('mcpClients.allAppsWarning')}
            </span>
          )}
        </fieldset>
        <label className="flex flex-col gap-1">
          <span className="text-sm text-content-muted">{t('mcpClients.expires')}</span>
          <input
            type="date"
            className="rounded border border-edge bg-surface px-2 py-1 text-content"
            value={expiresOn}
            onChange={(e) => setExpiresOn(e.target.value)}
          />
        </label>
        <button
          type="submit"
          className="rounded bg-blue-600 px-3 py-1 text-sm text-white disabled:opacity-50"
          disabled={createMutation.isPending || name.trim() === '' || requestBody === null}
          title={
            requestBody === null
              ? allApps && scopes.includes('actions:invoke')
                ? t('mcpClients.actionsHint')
                : fachrolle.trim() && scopes.some((s) => s !== 'actions:invoke')
                  ? t('mcpClients.fachrolleOnlyActions')
                  : t('mcpClients.appsRequired')
              : undefined
          }
        >
          {t('mcpClients.create')}
        </button>
      </form>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      {isLoading ? (
        <p className="text-sm text-content-muted">{t('common.loading')}</p>
      ) : (
        <DataTable
          data={clients ?? []}
          columns={columns}
          getRowId={(row) => String(row.id)}
          layoutMode="fitColumns"
        />
      )}

      <section className="flex flex-col gap-2" data-testid="mcp-runs">
        <h3 className="text-sm font-medium text-content">{t('mcpClients.runsTitle')}</h3>
        {laeufe.length === 0 ? (
          <p className="text-sm text-content-muted">{t('mcpClients.runsEmpty')}</p>
        ) : (
          <table className="text-sm text-content">
            <thead className="text-left text-content-muted">
              <tr>
                <th className="pr-4 font-normal">{t('mcpClients.runsWhen')}</th>
                <th className="pr-4 font-normal">{t('mcpClients.runsAccess')}</th>
                <th className="pr-4 font-normal">{t('mcpClients.apps')}</th>
                <th className="pr-4 font-normal">{t('mcpClients.runsAction')}</th>
                <th className="pr-4 font-normal">{t('mcpClients.runsOutcome')}</th>
                <th className="font-normal">{t('mcpClients.runsData')}</th>
              </tr>
            </thead>
            <tbody>
              {laeufe.map((l) => (
                <tr key={l.runId} data-testid="mcp-run">
                  <td className="pr-4">{new Date(l.startedAt).toLocaleString(locale)}</td>
                  <td className="pr-4">{l.traeger.replace(/^mcp:/, '').replace(/#\d+$/, '')}</td>
                  <td className="pr-4">{l.appId !== null ? appName(l.appId) : '—'}</td>
                  <td className="pr-4">{l.action ?? '—'}</td>
                  <td className="pr-4" title={l.error ?? undefined}>
                    {l.ok === false ? t('mcpClients.runsFailed') : t('mcpClients.runsOk')}
                  </td>
                  <td>
                    {!l.dataChanges ? (
                      t('mcpClients.runsNoData')
                    ) : ruecknahme.rolledBack.has(l.runId) ? (
                      ruecknahme.rolledBack.get(l.runId)
                    ) : (
                      <span className="flex items-center gap-2">
                        {t('ai.build.dataRecords', {
                          count: l.dataChanges.datensaetze,
                          tables: l.dataChanges.tabellen.map((x) => x.collection).join(', '),
                        })}
                        <button
                          type="button"
                          className="text-red-600 hover:underline disabled:opacity-50 dark:text-red-400"
                          disabled={ruecknahme.rollingBack !== null}
                          onClick={() => void ruecknahme.rollback(l.runId)}
                        >
                          {t('ai.build.dataRollback')}
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </AdminPageShell>
  );
}

export default AdminMcpClients;
