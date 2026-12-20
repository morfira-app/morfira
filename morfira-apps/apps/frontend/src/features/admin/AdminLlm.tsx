import { lazy, Suspense, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { istCoreVerbindung } from '@morfira/zod-schemas';

import { api } from '../../lib/api-client.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import DataTable, { type DataTableColumn } from '../elements/table/DataTable.js';
import { ModelOptionGroups, type AiModelOption } from './ModelSelect.js';
import { useConnectionScope } from './connections/scope.js';
import AdminPageShell from './AdminPageShell.js';
import { KiSeitenVerweis } from '../verwaltung/GegenstueckVerweis.js';
import {
  EditGloballyLink,
  GrantedApps,
  InheritedBadge,
  SectionHeader,
} from './connections/section-parts.js';
import { verbindungsName } from './connections/verbindungs-name.js';

const LlmConnectionFormModal = lazy(() => import('./LlmConnectionFormModal.js'));

export interface LlmConnectionItem {
  id: number;
  name: string;
  slug: string;
  provider: string;
  config: Record<string, unknown>;
  secret_ref: string | null;
  is_active: boolean;
  is_global: boolean;
  /** Derived from the process environment — visible, but not changeable in the interface. */
  is_env: boolean;
  /** Does the connection leave the house? The effective classification, computed by the server (ADR 0186). */
  data_location: 'local' | 'external';
  /** `admin`: set on the connection · `address`: default from the address. */
  data_location_source: 'admin' | 'address';
  /** Effective PII action (ADR 0255); always `off` for local. Missing on older servers. */
  pii_action?: 'pseudonymize' | 'redact' | 'block' | 'measure' | 'off';
  file_action?: 'block' | 'allow';
  /** Instance level only: apps with a grant for this global connection (ADR 0223). */
  granted_apps?: string[];
}

export interface LlmProviderMeta {
  type: string;
  needsBaseUrl: boolean;
  canListModels: boolean;
}

/** A model default that overrides the default connection that applies here (ADR 0467). */
export interface StandardUeberdeckung {
  /** `null` = the general default model, otherwise the function (`agent`, `chat` …). */
  fn: string | null;
  model: string;
  slug: string;
}

interface ConnectionsResponse {
  connections: LlmConnectionItem[];
  providers: LlmProviderMeta[];
  defaultSlug: string | null;
  /** Missing on older servers. */
  defaultOverriddenBy?: StandardUeberdeckung[];
}

type TestState = { ok: boolean; message: string } | undefined;

/**
 * Which language model backends this app or the instance uses (migration 108, ADR 0065) — plus the
 * model defaults and, in the app scope, the build assistant. Instance: “Verbindungen” tab under
 * “KI & Wissen › KI-Modelle” (ADR 0462); app: “Diese App › Verbindungen › KI-Modelle”.
 *
 * Before, one could only choose a *model* here; the *backend* was in the `.env` and could only be
 * switched with a restart. Now a connection is a record like any other connection.
 */
export default function AdminLlm() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const scope = useConnectionScope();

  const [showCreate, setShowCreate] = useState(false);
  const [editItem, setEditItem] = useState<LlmConnectionItem | null>(null);
  const [tests, setTests] = useState<Record<string, TestState>>({});
  const [error, setError] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['admin-llm-connections', scope.queryKey],
    queryFn: () => api.get<{ data: ConnectionsResponse }>(`${scope.basePath}/llm-connections`),
    select: (r) => r.data,
    enabled: scope.ready,
  });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['admin-llm-connections', scope.queryKey] });
    // The model lists are fed by the connections — fetch them again after every change.
    void qc.invalidateQueries({ queryKey: ['ai-models'] });
    void qc.invalidateQueries({ queryKey: ['ai-default-model'] });
    void qc.invalidateQueries({ queryKey: ['ai-function-models'] });
  };

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/api/admin/llm-connections/${id}`),
    onSuccess: invalidate,
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  const askDelete = async (id: number, name: string) => {
    const ok = await confirm({
      text: t('llm.deleteConfirm', { name }),
      confirmLabel: t('common.delete'),
    });
    if (ok) deleteMutation.mutate(id);
  };

  const testMutation = useMutation({
    mutationFn: (slug: string) =>
      api.post<{ data: { ok: boolean; models?: number; reply?: string } }>(
        `/api/admin/llm-connections/${encodeURIComponent(slug)}/test`,
        {}
      ),
    onSuccess: (res, slug) =>
      setTests((s) => ({
        ...s,
        [slug]: {
          ok: true,
          message:
            res.data.models !== undefined
              ? t('llm.testOkModels', { count: res.data.models })
              : t('llm.testOkReply', { reply: res.data.reply ?? '' }),
        },
      })),
    onError: (err, slug) =>
      setTests((s) => ({
        ...s,
        [slug]: { ok: false, message: apiErrorLine(err, t) },
      })),
  });

  const setDefaultConnection = useMutation({
    mutationFn: (slug: string) => api.put(`${scope.basePath}/llm-default`, { slug }),
    onSuccess: invalidate,
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  // ── Model defaults (instance-wide, independent of the connection scope) ─────────
  const { data: modelCfg } = useQuery({
    queryKey: ['ai-default-model'],
    queryFn: () =>
      api.get<{ data: { model: string | null; models: AiModelOption[] } }>(
        '/api/admin/ai/default-model'
      ),
    select: (r) => r.data,
  });
  const setDefaultModel = useMutation({
    mutationFn: (model: string) => api.put('/api/admin/ai/default-model', { model }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['ai-default-model'] }),
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  const { data: fnCfg } = useQuery({
    queryKey: ['ai-function-models'],
    queryFn: () =>
      api.get<{
        data: {
          functions: Record<string, string>;
          keys: string[];
          /** Function → function whose model it inherits without a setting of its own (ADR 0247). */
          inherits?: Record<string, string>;
          models: AiModelOption[];
        };
      }>('/api/admin/ai/function-models'),
    select: (r) => r.data,
  });
  const setFunctionModel = useMutation({
    mutationFn: (v: { fnKey: string; model: string }) =>
      api.put('/api/admin/ai/function-models', v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['ai-function-models'] }),
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  /**
   * Which connection applies without a prefix — the instance's. Since ADR 0470 there is no default
   * connection **per app** any more: an app chooses default **models** that name their connection
   * themselves (`AppKiStandards`). In an app the instance's default is therefore shown as information only.
   */
  const activeDefault = data?.defaultSlug ?? null;
  /**
   * Model defaults that name another connection (ADR 0467): the chain first chooses the model, then
   * the connection — an `@slug` in the default model beats the default connection. Without this
   * hint, “Standard” would be shown on a connection that never receives calls without a model of their own.
   */
  const ueberdeckungen = data?.defaultOverriddenBy ?? [];

  const btn = 'px-3 py-1 text-xs rounded-lg transition-colors';
  const columns = useMemo<DataTableColumn<LlmConnectionItem>[]>(
    () => [
      {
        id: 'connection',
        header: t('llm.colConnection'),
        accessor: (c) => verbindungsName(t, c.name),
        sortable: true,
        filterable: true,
        cell: (c) => (
          <div className="min-w-0">
            <p className="font-medium text-content text-sm">
              {verbindungsName(t, c.name)}{' '}
              <span className="ml-1 text-xs font-normal text-content-faint">{c.provider}</span>
              {c.is_global && !scope.isGlobal && <InheritedBadge />}
              <DataLocationBadge
                location={c.data_location}
                source={c.data_location_source}
                piiAction={c.pii_action}
                fileAction={c.file_action}
              />
            </p>
            <p className="text-xs text-content-faint font-mono truncate">
              @{c.slug}
              {c.config['baseUrl'] ? ` · ${String(c.config['baseUrl'])}` : ''}
            </p>
            <GrantedApps apps={c.granted_apps} hintKey="llm.grantedHint" />
            {/* The connection to Core: Core maintains models and assistants itself — in the
                neighboring tab of the same page or, from the app, under “KI-Modelle” (ADR 0462). */}
            {istCoreVerbindung(c) && (
              <KiSeitenVerweis
                seite="models"
                satz={t('llm.coreVerbindung')}
                className="mt-1 text-xs text-content-muted"
              />
            )}
          </div>
        ),
      },
      {
        id: 'default',
        header: t('llm.colDefault'),
        cell: (c) =>
          scope.isGlobal ? (
            <label className="flex items-center gap-1.5 text-xs text-content-muted">
              <input
                type="radio"
                name="llm-default-connection"
                checked={activeDefault === c.slug}
                onChange={() => setDefaultConnection.mutate(c.slug)}
                disabled={!c.is_active || setDefaultConnection.isPending}
              />
              {activeDefault === c.slug ? t('llm.isDefault') : t('llm.makeDefault')}
            </label>
          ) : activeDefault === c.slug ? (
            <span className="text-xs text-content-muted" data-testid="llm-standard-instanz">
              {t('llm.isDefaultInherited')}
            </span>
          ) : null,
      },
      {
        id: 'actions',
        header: '',
        align: 'right',
        cell: (c) => (
          <div className="flex gap-1 justify-end">
            <button
              onClick={() => testMutation.mutate(c.slug)}
              disabled={testMutation.isPending}
              className={`${btn} text-content-muted hover:bg-surface-muted disabled:opacity-50`}
            >
              {t('llm.test')}
            </button>
            {/* The env connection lives in the `.env`, not in the database — showing it here as
                editable would promise something the Save button cannot keep. An inherited
                entry is changed where it is maintained. */}
            {!c.is_env && !(c.is_global && !scope.isGlobal) && (
              <>
                <button
                  onClick={() => setEditItem(c)}
                  className={`${btn} text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40`}
                >
                  {t('common.edit')}
                </button>
                <button
                  onClick={() => void askDelete(c.id, c.name)}
                  className={`${btn} text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40`}
                >
                  {t('common.delete')}
                </button>
              </>
            )}
            {!c.is_env && c.is_global && !scope.isGlobal && <EditGloballyLink tab="llm" />}
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, testMutation.isPending, activeDefault, scope.isGlobal, setDefaultConnection.isPending]
  );

  if (!scope.ready) return <p className="text-sm text-content-faint">{t('common.loading')}</p>;

  return (
    <AdminPageShell scope={scope.isGlobal ? 'instance' : 'app'} intro={t('llm.intro')}>
      <div className="space-y-10">
        <section>
          {/* Only the instance creates connections (ADR 0469) — in an app there is no creating. */}
          {scope.isGlobal ? (
            <SectionHeader
              title={t('llm.connectionsTitle')}
              subtitle={t('llm.connectionsSubtitle')}
              actionLabel={t('llm.newConnection')}
              onAction={() => setShowCreate(true)}
            />
          ) : (
            <SectionHeader
              title={t('llm.connectionsTitle')}
              subtitle={t('llm.connectionsSubtitleApp')}
            />
          )}
          {isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 2 }).map((_, i) => (
                <div key={i} className="h-16 bg-surface-muted rounded-lg animate-pulse" />
              ))}
            </div>
          ) : (
            <DataTable
              data={data?.connections ?? []}
              columns={columns}
              getRowId={(c) => c.slug}
              emptyText={t('llm.empty')}
              className="h-auto"
              renderExpanded={(c) => {
                const test = tests[c.slug];
                return test ? (
                  <p
                    className={`px-4 pb-2 text-xs ${test.ok ? 'text-green-600 dark:text-green-400' : 'text-red-500 dark:text-red-400'}`}
                  >
                    {test.message}
                  </p>
                ) : null;
              }}
            />
          )}
          {activeDefault && ueberdeckungen.length > 0 && (
            <div
              role="status"
              data-testid="llm-standard-ueberdeckt"
              className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
            >
              <p className="font-medium">{t('llm.overriddenTitle', { slug: activeDefault })}</p>
              <p className="mt-1">{t('llm.overriddenText')}</p>
              <ul className="mt-1 list-disc pl-5">
                {ueberdeckungen.map((u) => (
                  <li key={u.fn ?? ''}>
                    {u.fn === null ? t('ai.defaultModel') : t(`ai.fn.${u.fn}`)}:{' '}
                    <span className="font-mono">{u.model}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* The instance's model defaults exist only in the instance (ADR 0467); an app's are
            on “Diese App › KI” (ADR 0470/0471). */}
        {scope.isGlobal && (
          <section>
            <SectionHeader title={t('llm.modelsTitle')} subtitle={t('llm.modelsSubtitle')} />

            {modelCfg && (
              <div className="mb-4 flex items-center gap-2 text-xs">
                <label htmlFor="ai-default-model" className="text-content-subtle">
                  {t('ai.defaultModel')}:
                </label>
                <select
                  id="ai-default-model"
                  data-testid="ai-default-model"
                  value={modelCfg.model ?? ''}
                  onChange={(e) => setDefaultModel.mutate(e.target.value)}
                  disabled={setDefaultModel.isPending}
                  className="px-2 py-1 border border-edge-strong rounded text-xs bg-surface text-content"
                >
                  <option value="">{t('ai.defaultModelUnset')}</option>
                  <ModelOptionGroups models={modelCfg.models} />
                </select>
              </div>
            )}

            {fnCfg && fnCfg.models.length > 0 && (
              <details className="text-xs" data-testid="ai-function-models">
                <summary className="text-content-subtle cursor-pointer select-none">
                  {t('ai.functionModels')}
                </summary>
                <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1">
                  {fnCfg.keys.map((k) => (
                    <label key={k} className="flex items-center gap-1">
                      <span className="w-20 text-content-subtle shrink-0">{t(`ai.fn.${k}`)}</span>
                      <select
                        data-testid={`ai-fn-model-${k}`}
                        value={fnCfg.functions[k] ?? ''}
                        onChange={(e) =>
                          setFunctionModel.mutate({ fnKey: k, model: e.target.value })
                        }
                        disabled={setFunctionModel.isPending}
                        className="flex-1 min-w-0 px-1.5 py-1 border border-edge-strong rounded bg-surface text-content"
                      >
                        <option value="">
                          {fnCfg.inherits?.[k]
                            ? t('ai.fnInheritFrom', { fn: t(`ai.fn.${fnCfg.inherits[k]}`) })
                            : t('ai.fnInherit')}
                        </option>
                        <ModelOptionGroups models={fnCfg.models} />
                      </select>
                    </label>
                  ))}
                </div>
              </details>
            )}
          </section>
        )}

        {error && <p className="text-xs text-red-500 dark:text-red-400">{error}</p>}

        {(showCreate || editItem) && data && (
          <Suspense fallback={null}>
            <LlmConnectionFormModal
              {...(editItem ? { connection: editItem } : {})}
              providers={data.providers}
              onSaved={() => {
                setShowCreate(false);
                setEditItem(null);
                invalidate();
              }}
              onClose={() => {
                setShowCreate(false);
                setEditItem(null);
              }}
            />
          </Suspense>
        )}
      </div>
    </AdminPageShell>
  );
}

/**
 * The classification of a connection (ADR 0186): does it stay in the house or leave it? Visible on
 * every row, because PII protection hangs on “external” — and, for external, also what it does (ADR 0255).
 * Plus whether the classification follows from the address or was set.
 */
function DataLocationBadge({
  location,
  source,
  piiAction,
  fileAction,
}: {
  location: LlmConnectionItem['data_location'];
  source: LlmConnectionItem['data_location_source'];
  piiAction: LlmConnectionItem['pii_action'];
  fileAction: LlmConnectionItem['file_action'];
}) {
  const { t } = useTranslation();
  const lokal = location === 'local';
  return (
    <span
      data-testid="llm-data-location"
      className={`ml-2 text-[10px] px-1.5 py-0.5 rounded-full align-middle ${
        lokal
          ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300'
          : 'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300'
      }`}
      title={t(lokal ? 'llm.dataLocationLocalHint' : 'llm.dataLocationExternalHint')}
    >
      {t(lokal ? 'llm.dataLocationLocal' : 'llm.dataLocationExternal')} ·{' '}
      {t(source === 'admin' ? 'llm.dataLocationFixed' : 'llm.dataLocationAuto')}
      {!lokal && piiAction ? ` · ${t(`llm.piiActionShort_${piiAction}`)}` : ''}
      {!lokal && fileAction ? ` · ${t(`llm.fileActionShort_${fileAction}`)}` : ''}
    </span>
  );
}
