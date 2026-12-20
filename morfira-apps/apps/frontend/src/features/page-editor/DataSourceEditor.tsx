import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import type { ConnectorType } from '@morfira/zod-schemas';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { useEditorStore } from './editor-store.js';
import { tokenCompletion } from './token-completion.js';
import SqlPopupField from '../sql/SqlPopupField.js';
import { connectionDialect } from '../sql/dialect.js';
import AssistantReleaseFields from './AssistantReleaseFields.js';
import { api } from '../../lib/api-client.js';
import { useTokenCatalog } from '../builder-shell/use-token-catalog.js';
import { catalogCompletionTokens } from '../builder-shell/token-catalog.js';
import type { DataSource } from '@morfira/types';
import { RecordEditor } from './table-config/action-fields.js';
import { useCollectionChoices } from './table-config/use-table-config.js';
import { useHttpConnectors } from '../admin/use-http-connectors.js';
import AgentSourceFields from './AgentSourceFields.js';
import OperationSourceFields from './OperationSourceFields.js';

interface ConnectorOption {
  id: number;
  name: string;
  type: ConnectorType;
  /** `remote` names its SQL dialect here (ADR 0205). */
  config?: { dialect?: 'postgres' | 'mysql' | 'mssql' } | null;
}

interface Props {
  elementId: number;
  appId: number;
  pageId: number;
}

interface TestResult {
  columns: string[];
  rows: Record<string, unknown>[];
  error?: string;
}

export function DataSourceEditor({ elementId, appId, pageId }: Props) {
  const { t } = useTranslation();
  const { elements, updateDataSource } = useEditorStore();
  const element = elements.find((e) => e.id === elementId);
  const ds = element?.data_source as DataSource | null | undefined;

  const [query, setQuery] = useState(ds?.query ?? '');
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [filtersText, setFiltersText] = useState(
    ds?.filters ? JSON.stringify(ds.filters, null, 2) : ''
  );
  const [filtersError, setFiltersError] = useState(false);

  const hasSql = ds?.type === 'sql';
  const hasRecord = ds?.type === 'record';
  const collectionChoices = useCollectionChoices(hasRecord, 'read');
  const hasApi = ds?.type === 'api';
  const hasTask = ds?.type === 'workflow-task';
  const hasAgent = ds?.type === 'agent-runs' || ds?.type === 'agent-metrics';

  // Connectors of this app — lets a data source target an external DB (Phase 9).
  const { data: connectors = [] } = useQuery({
    queryKey: ['connectors', appId],
    queryFn: () => api.get<{ data: ConnectorOption[] }>(`/api/admin/apps/${appId}/connectors`),
    select: (r) => r.data,
    enabled: hasSql,
    staleTime: 60_000,
  });

  // HTTP connectors of this app — reusable REST descriptors for the `api` data source (N1), with
  // their operations (ADR 0443). Offered are the active ones — and the chosen one, even if off.
  const { data: alleHttpConnectors = [] } = useHttpConnectors(appId);
  const httpConnectors = alleHttpConnectors.filter(
    (c) => c.isActive || c.id === ds?.httpConnectorId
  );
  const gewaehlterConnector = alleHttpConnectors.find((c) => c.id === ds?.httpConnectorId);
  const mitOperation = hasApi && typeof ds?.operation === 'string' && ds.operation !== '';

  // Token autocomplete reads the current page's element refs lazily (live, no stale closure).
  // Injected into the shared SqlField so it stays editor-agnostic (Editor/Viewer-Isolation).
  // Dynamic suggestions (app variables, secret refs) come from the token catalog (ADR 0054) —
  // read through a ref so that the once-created CodeMirror extension stays fresh.
  const { data: tokenCatalog } = useTokenCatalog(appId);
  const catalogTokensRef = useRef<string[]>([]);
  catalogTokensRef.current = useMemo(() => catalogCompletionTokens(tokenCatalog), [tokenCatalog]);
  const tokenExtensions = useMemo(
    () => [
      tokenCompletion(
        () =>
          useEditorStore
            .getState()
            .elements.map((e) => e.ref_name)
            .filter((r): r is string => !!r),
        () => catalogTokensRef.current
      ),
    ],
    []
  );

  // The dialect of the selected connection — for `remote` from its configuration (ADR 0205).
  const connectorType = useMemo(
    () => connectionDialect(connectors.find((c) => c.id === ds?.connectionId)),
    [connectors, ds?.connectionId]
  );

  const onTypeChange = (val: string) => {
    if (val === 'sql') {
      updateDataSource(elementId, { type: 'sql', query: '' });
      setQuery('');
    } else if (val === 'record') {
      updateDataSource(elementId, { type: 'record', collection: '' });
      setFiltersText('');
      setFiltersError(false);
    } else if (val === 'api') {
      updateDataSource(elementId, { type: 'api', endpoint: '' });
    } else if (val === 'workflow-task') {
      updateDataSource(elementId, { type: 'workflow-task' });
    } else if (val === 'agent-runs' || val === 'agent-metrics') {
      updateDataSource(elementId, { type: val });
    } else {
      updateDataSource(elementId, null);
    }
    setTestResult(null);
  };

  // Patch arbitrary fields of the data source while keeping its type — for settings that
  // belong to every source (release for the assistant), not only to `api`/`record`.
  const patchSource = (patch: Record<string, unknown>) => {
    if (!ds) return;
    const next: Record<string, unknown> = { ...ds };
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) delete next[k];
      else next[k] = v;
    }
    updateDataSource(elementId, next as unknown as DataSource);
  };

  // Patch fields of the (api) data source, preserving the rest (same delete-on-undefined semantics).
  const patchApi = (patch: Record<string, unknown>) => {
    const next: Record<string, unknown> = { ...(ds ?? {}), type: 'api' };
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) delete next[k];
      else next[k] = v;
    }
    updateDataSource(elementId, next as unknown as DataSource);
  };

  /**
   * Set one field of the paging settings. A field that is cleared disappears, and if none is
   * left, `apiPaging` disappears too — otherwise an empty object would remain in the configuration
   * and send the source into the server-paging path without saying anything.
   */
  const patchApiPaging = (feld: 'limitParam' | 'offsetParam' | 'totalPath', wert: string) => {
    const paging: Record<string, string> = { ...(ds?.apiPaging ?? {}) };
    if (wert.trim() === '') delete paging[feld];
    else paging[feld] = wert;
    patchApi({ apiPaging: Object.keys(paging).length > 0 ? paging : undefined });
  };

  // Patch fields of the (record) data source, preserving the rest. An explicit `undefined` value
  // deletes the key (exactOptionalPropertyTypes: never store `undefined`).
  const patchRecord = (patch: Record<string, unknown>) => {
    const next: Record<string, unknown> = { ...(ds ?? {}), type: 'record' };
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) delete next[k];
      else next[k] = v;
    }
    updateDataSource(elementId, next as unknown as DataSource);
  };

  const handleFiltersChange = (val: string) => {
    setFiltersText(val);
    if (!val.trim()) {
      setFiltersError(false);
      patchRecord({ filters: {} });
      return;
    }
    try {
      const parsed = JSON.parse(val) as Record<string, string>;
      setFiltersError(false);
      patchRecord({ filters: parsed });
    } catch {
      setFiltersError(true); // keep last valid filters on the data source
    }
  };

  const handleQueryChange = (val: string) => {
    setQuery(val);
    // Preserve any other data-source fields (e.g. connectionId) instead of replacing the object.
    updateDataSource(elementId, { ...(ds ?? {}), type: 'sql', query: val });
  };

  /** "Übernehmen" (apply) in the SQL popup: text and source in **one** step (two updates overwrote each other). */
  const handleSourceApply = (val: string, connectionId: number | undefined) => {
    setQuery(val);
    const next: DataSource = { ...(ds ?? {}), type: 'sql', query: val };
    if (connectionId !== undefined) {
      next.connectionId = connectionId;
    } else {
      delete next.connectionId;
    }
    updateDataSource(elementId, next);
    setTestResult(null);
  };

  const handleConnectionChange = (val: string) => {
    const connectionId = val ? Number(val) : undefined;
    const next: DataSource = { ...(ds ?? {}), type: 'sql', query };
    if (connectionId !== undefined) {
      next.connectionId = connectionId;
    } else {
      delete next.connectionId;
    }
    updateDataSource(elementId, next);
    setTestResult(null);
  };

  /**
   * Test run of the data source **as it currently stands in the editor** (ADR 0115). For an `api` source
   * it was the difference between "I see the address, status and the first rows" and "I
   * save, open the page and guess". The SQL branch runs through here as well: its own path
   * (`test-query`) did not know the connection and queried the local database for a connector.
   */
  const runSourceTest = async () => {
    if (!ds) return;
    setIsTesting(true);
    setTestResult(null);
    try {
      const result = await api.post<{
        data: {
          columns: string[];
          rows: Record<string, unknown>[];
          pending: boolean;
          debug?: { text: string; durationMs: number; error?: string };
        };
      }>('/api/admin/test-data-source', {
        appId,
        pageId,
        dataSource: ds,
        params: {},
        elements: {},
      });
      const { columns, rows, pending, debug } = result.data;
      // Three outcomes that must be told apart: rejected, "no input yet" and rows.
      const fehler = debug?.error
        ? `${debug.error}${debug.text ? ` — ${debug.text}` : ''}`
        : pending
          ? t('editor.dataSource.testPending')
          : undefined;
      setTestResult({ columns, rows, ...(fehler ? { error: fehler } : {}) });
    } catch (err) {
      setTestResult({
        columns: [],
        rows: [],
        error: apiErrorLine(err, t),
      });
    } finally {
      setIsTesting(false);
    }
  };

  return (
    <div className="border-t border-gray-100 dark:border-gray-700 pt-3">
      <div className="flex items-center justify-between px-3 mb-2">
        <span className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">
          {t('editor.dataSource.title')}
        </span>
        <label className="flex items-center gap-1.5">
          <span className="sr-only">{t('editor.dataSource.sourceType')}</span>
          <select
            data-testid="ds-type"
            value={
              ds?.type === 'record'
                ? 'record'
                : ds?.type === 'sql'
                  ? 'sql'
                  : ds?.type === 'api'
                    ? 'api'
                    : ds?.type === 'workflow-task'
                      ? 'workflow-task'
                      : hasAgent
                        ? ds.type
                        : ''
            }
            onChange={(e) => onTypeChange(e.target.value)}
            className="px-2 py-1 text-xs border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
          >
            <option value="">{t('editor.dataSource.typeNone')}</option>
            <option value="sql">{t('editor.dataSource.typeSql')}</option>
            <option value="record">{t('editor.dataSource.typeRecord')}</option>
            <option value="api">{t('editor.dataSource.typeApi')}</option>
            <option value="workflow-task">{t('editor.dataSource.typeTask')}</option>
            <option value="agent-runs">{t('editor.dataSource.typeAgentRuns')}</option>
            <option value="agent-metrics">{t('editor.dataSource.typeAgentMetrics')}</option>
          </select>
        </label>
      </div>

      {hasAgent && ds && <AgentSourceFields ds={ds} onPatch={patchSource} />}

      {hasTask && (
        <div className="px-3 space-y-2" data-testid="ds-task">
          <p className="text-[11px] text-gray-400 dark:text-gray-500">
            {t('editor.dataSource.taskHint')}
          </p>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {t('editor.dataSource.taskField')}
            </span>
            <input
              data-testid="ds-task-field"
              type="text"
              value={ds?.field ?? ''}
              onChange={(e) =>
                updateDataSource(elementId, {
                  ...(ds ?? { type: 'workflow-task' }),
                  field: e.target.value || undefined,
                } as DataSource)
              }
              placeholder={t('editor.dataSource.taskFieldPlaceholder')}
              className="px-2 py-1.5 text-xs font-mono border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {t('editor.dataSource.taskRunParam')}
            </span>
            <input
              data-testid="ds-task-run-param"
              type="text"
              value={ds?.runParam ?? ''}
              onChange={(e) =>
                updateDataSource(elementId, {
                  ...(ds ?? { type: 'workflow-task' }),
                  runParam: e.target.value || undefined,
                } as DataSource)
              }
              placeholder="runId"
              className="px-2 py-1.5 text-xs font-mono border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
            />
          </label>
        </div>
      )}

      {hasRecord && (
        <div className="px-3 space-y-2">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {t('editor.dataSource.collection')}
            </span>
            <input
              data-testid="ds-collection"
              type="text"
              list="ds-collection-choices"
              value={ds?.collection ?? ''}
              onChange={(e) => patchRecord({ collection: e.target.value })}
              placeholder="contacts"
              className="px-2 py-1.5 text-xs font-mono border border-gray-200 dark:border-gray-700 rounded focus:outline-none focus:ring-1 focus:ring-blue-400"
            />
            {/* Suggestions: own tables, then those of other apps with read release (ADR 0236). */}
            <datalist id="ds-collection-choices">
              {(collectionChoices?.own ?? []).map((c) => (
                <option key={c} value={c} />
              ))}
              {(collectionChoices?.foreign ?? []).flatMap((g) =>
                g.collections.map((c) => <option key={c} value={c} label={g.app} />)
              )}
            </datalist>
            <span className="text-[11px] text-gray-400 dark:text-gray-500">
              {t('editor.dataSource.collectionHint')}
            </span>
          </label>

          {/* Also resolve relations of the collection schema (reference field type, ADR 0030). Opt-in,
              because every lookup is an additional query. */}
          <label className="flex items-start gap-2">
            <input
              data-testid="ds-resolve-references"
              type="checkbox"
              checked={ds?.resolveReferences === true}
              onChange={(e) => patchRecord({ resolveReferences: e.target.checked || undefined })}
              className="mt-0.5"
            />
            <span className="flex flex-col">
              <span className="text-xs text-gray-500 dark:text-gray-400">
                {t('editor.dataSource.resolveReferences')}
              </span>
              <span className="text-[11px] text-gray-400 dark:text-gray-500">
                {t('editor.dataSource.resolveReferencesHint')}
              </span>
            </span>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {t('editor.dataSource.filters')}
            </span>
            <textarea
              value={filtersText}
              onChange={(e) => handleFiltersChange(e.target.value)}
              rows={3}
              placeholder={'{ "city": "${params.city}" }'}
              className="px-2 py-1.5 text-xs font-mono border border-gray-200 dark:border-gray-700 rounded resize-y focus:outline-none focus:ring-1 focus:ring-blue-400"
            />
            {filtersError && (
              <span className="text-[11px] text-amber-600 dark:text-amber-400">
                {t('editor.dataSource.invalidJson')}
              </span>
            )}
          </label>

          <div className="flex gap-2">
            <label className="flex flex-col gap-1 flex-1">
              <span className="text-xs text-gray-500 dark:text-gray-400">
                {t('editor.dataSource.orderBy')}
              </span>
              <input
                type="text"
                value={ds?.orderBy ?? ''}
                onChange={(e) => patchRecord({ orderBy: e.target.value || undefined })}
                className="px-2 py-1.5 text-xs font-mono border border-gray-200 dark:border-gray-700 rounded focus:outline-none focus:ring-1 focus:ring-blue-400"
              />
            </label>
            <label className="flex flex-col gap-1 w-24">
              <span className="text-xs text-gray-500 dark:text-gray-400">
                {t('editor.dataSource.orderDir')}
              </span>
              <select
                value={ds?.orderDir ?? 'asc'}
                onChange={(e) => patchRecord({ orderDir: e.target.value as 'asc' | 'desc' })}
                className="px-2 py-1.5 text-xs border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
              >
                <option value="asc">ASC</option>
                <option value="desc">DESC</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 w-20">
              <span className="text-xs text-gray-500 dark:text-gray-400">
                {t('editor.dataSource.limit')}
              </span>
              <input
                type="number"
                value={ds?.limit ?? ''}
                onChange={(e) =>
                  patchRecord({ limit: e.target.value ? Number(e.target.value) : undefined })
                }
                className="px-2 py-1.5 text-xs border border-gray-200 dark:border-gray-700 rounded focus:outline-none focus:ring-1 focus:ring-blue-400"
              />
            </label>
          </div>
        </div>
      )}

      {hasSql && (
        <div className="px-3 space-y-2">
          {connectors.length > 0 && (
            <label className="flex flex-col gap-1">
              <span className="text-xs text-gray-500 dark:text-gray-400">
                {t('editor.dataSource.connection')}
              </span>
              <select
                value={ds?.connectionId ?? ''}
                onChange={(e) => handleConnectionChange(e.target.value)}
                className="px-2 py-1.5 text-xs border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
              >
                <option value="">{t('editor.dataSource.localSource')}</option>
                {connectors.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          <SqlPopupField
            appId={appId}
            value={query}
            onChange={handleQueryChange}
            onSourceApply={handleSourceApply}
            connections={connectors}
            builder
            extraExtensions={tokenExtensions}
            {...(pageId ? { pageId } : {})}
            {...(connectorType ? { connectorType } : {})}
            {...(ds?.connectionId ? { connectorId: ds.connectionId } : {})}
          />

          <div className="flex items-center gap-2">
            <button
              onClick={() => void runSourceTest()}
              disabled={isTesting || !query.trim()}
              className="px-3 py-1 text-xs bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 transition-colors"
            >
              {isTesting ? t('editor.dataSource.running') : t('editor.dataSource.run')}
            </button>
            <span className="text-xs text-gray-400 dark:text-gray-500">
              {t('editor.dataSource.testHint')}
            </span>
          </div>
        </div>
      )}

      {hasApi && (
        <div className="px-3 space-y-2">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {t('editor.dataSource.httpConnector')}
            </span>
            <select
              value={ds?.httpConnectorId ?? ''}
              onChange={(e) =>
                // A different connector: the operation belongs to the old one — it and its values go.
                patchApi({
                  httpConnectorId: e.target.value ? Number(e.target.value) : undefined,
                  operation: undefined,
                  params: undefined,
                })
              }
              className="px-2 py-1.5 text-xs border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
            >
              <option value="">{t('editor.dataSource.httpConnectorNone')}</option>
              {httpConnectors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>

          {ds?.httpConnectorId ? (
            <OperationSourceFields ds={ds} connector={gewaehlterConnector} onPatch={patchApi} />
          ) : null}

          {!mitOperation && (
            <>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-gray-500 dark:text-gray-400">
                  {ds?.httpConnectorId
                    ? t('editor.dataSource.apiPath')
                    : t('editor.dataSource.apiEndpoint')}
                </span>
                <input
                  type="text"
                  value={ds?.endpoint ?? ''}
                  onChange={(e) => patchApi({ endpoint: e.target.value })}
                  placeholder={ds?.httpConnectorId ? '/v1/items' : 'https://api.example.com/items'}
                  className="px-2 py-1.5 text-xs font-mono border border-gray-200 dark:border-gray-700 rounded focus:outline-none focus:ring-1 focus:ring-blue-400"
                />
              </label>

              {/* L4: `${secret:…}` is **not** resolved in the address — only in headers and in the
              connector. The token would remain, and the `${` brake would stop the fetch: the
              source then simply returns nothing without saying why (ADR 0115). */}
              {(ds?.endpoint ?? '').includes('${secret:') && (
                <p className="text-[11px] text-amber-600 dark:text-amber-400">
                  {t('editor.dataSource.apiSecretInPathWarning')}
                </p>
              )}

              {/* A token in the address text is **not** encoded: `Fast & Furious` breaks the query
              and invents a second parameter (ADR 0113). The hint sits where the
              error arises — not on a help page. */}
              {/\$\{/.test((ds?.endpoint ?? '').split('?')[1] ?? '') && (
                <p className="text-[11px] text-amber-600 dark:text-amber-400">
                  {t('editor.dataSource.apiQueryInPathWarning')}
                </p>
              )}

              <RecordEditor
                label={t('editor.dataSource.apiQueryParams')}
                keyPlaceholder="query"
                valuePlaceholder="${page.elements.suchfeld.value}"
                addLabel={t('editor.dataSource.apiAddQueryParam')}
                record={ds?.queryParams ?? {}}
                onChange={(q) =>
                  patchApi({ queryParams: Object.keys(q).length > 0 ? q : undefined })
                }
              />

              <div className="flex gap-2">
                <label className="flex flex-col gap-1 w-24">
                  <span className="text-xs text-gray-500 dark:text-gray-400">
                    {t('editor.dataSource.apiMethod')}
                  </span>
                  <select
                    value={ds?.method ?? 'GET'}
                    onChange={(e) => patchApi({ method: e.target.value })}
                    className="px-2 py-1.5 text-xs border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
                  >
                    <option value="GET">GET</option>
                    <option value="POST">POST</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1 flex-1">
                  <span className="text-xs text-gray-500 dark:text-gray-400">
                    {t('editor.dataSource.apiRootPath')}
                  </span>
                  <input
                    type="text"
                    value={ds?.rootPath ?? ''}
                    onChange={(e) => patchApi({ rootPath: e.target.value || undefined })}
                    placeholder="data.items"
                    className="px-2 py-1.5 text-xs font-mono border border-gray-200 dark:border-gray-700 rounded focus:outline-none focus:ring-1 focus:ring-blue-400"
                  />
                </label>
              </div>
              {ds?.method === 'POST' ? (
                // Second round N4: a free source with POST sends on every page view without a
                // human having confirmed that it only reads — only an operation can do that.
                <p
                  className="text-[11px] text-amber-700 dark:text-amber-400"
                  data-testid="freie-quelle-post-hinweis"
                >
                  {t('editor.dataSource.apiPostHint')}
                </p>
              ) : null}
              <label className="flex flex-col gap-1">
                <span className="text-xs text-gray-500 dark:text-gray-400">
                  {t('editor.dataSource.apiErrorPath')}
                </span>
                <input
                  type="text"
                  value={ds?.errorPath ?? ''}
                  onChange={(e) => patchApi({ errorPath: e.target.value || undefined })}
                  placeholder="Error"
                  className="px-2 py-1.5 text-xs font-mono border border-gray-200 dark:border-gray-700 rounded focus:outline-none focus:ring-1 focus:ring-blue-400"
                />
                <span className="text-[11px] text-gray-400 dark:text-gray-500">
                  {t('editor.dataSource.apiErrorPathHint')}
                </span>
              </label>

              <RecordEditor
                label={t('editor.dataSource.apiHeaders')}
                keyPlaceholder="Accept-Language"
                valuePlaceholder="de-DE" // format-locale: ok (example value of an Accept-Language header, not display formatting)
                addLabel={t('editor.dataSource.apiAddHeader')}
                record={ds?.headers ?? {}}
                onChange={(h) => patchApi({ headers: Object.keys(h).length > 0 ? h : undefined })}
              />
            </>
          )}

          <details className="text-xs">
            <summary className="cursor-pointer text-gray-500 dark:text-gray-400 select-none">
              {t('editor.dataSource.apiPagingTitle')}
            </summary>
            <div className="mt-1 flex gap-2">
              {(['limitParam', 'offsetParam', 'totalPath'] as const).map((feld) => (
                <label key={feld} className="flex flex-col gap-1 flex-1">
                  <span className="text-[11px] text-gray-500 dark:text-gray-400">
                    {t(`editor.dataSource.apiPaging_${feld}`)}
                  </span>
                  <input
                    type="text"
                    value={ds?.apiPaging?.[feld] ?? ''}
                    onChange={(e) => patchApiPaging(feld, e.target.value)}
                    className="px-2 py-1.5 text-xs font-mono border border-gray-200 dark:border-gray-700 rounded focus:outline-none focus:ring-1 focus:ring-blue-400"
                  />
                </label>
              ))}
            </div>
            <p className="mt-1 text-[11px] text-gray-400 dark:text-gray-500">
              {t('editor.dataSource.apiPagingHint')}
            </p>
          </details>

          <label className="flex flex-col gap-1">
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {t('editor.dataSource.apiCacheSeconds')}
            </span>
            <input
              type="number"
              min={0}
              value={ds?.cacheSeconds ?? ''}
              onChange={(e) =>
                patchApi({
                  cacheSeconds: e.target.value === '' ? undefined : Number(e.target.value),
                })
              }
              placeholder="0"
              className="px-2 py-1.5 text-xs w-32 border border-gray-200 dark:border-gray-700 rounded focus:outline-none focus:ring-1 focus:ring-blue-400"
            />
            <span className="text-[11px] text-gray-400 dark:text-gray-500">
              {t('editor.dataSource.apiCacheSecondsHint')}
            </span>
          </label>

          {!mitOperation && (
            <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
              <input
                type="checkbox"
                checked={ds?.skipEmptyQuery ?? false}
                onChange={(e) => patchApi({ skipEmptyQuery: e.target.checked || undefined })}
                className="rounded border-gray-300 dark:border-gray-600"
              />
              {t('editor.dataSource.apiSkipEmptyQuery')}
            </label>
          )}
          <div className="flex items-center gap-2">
            <button
              onClick={() => void runSourceTest()}
              disabled={isTesting || (!ds?.endpoint && !mitOperation)}
              className="px-3 py-1 text-xs bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 transition-colors"
            >
              {isTesting ? t('editor.dataSource.running') : t('editor.dataSource.run')}
            </button>
            <span className="text-xs text-gray-400 dark:text-gray-500">
              {t('editor.dataSource.apiTestHint')}
            </span>
          </div>

          {!mitOperation && (
            <span className="text-[11px] text-gray-400 dark:text-gray-500">
              {t('editor.dataSource.apiHint')}
            </span>
          )}
        </div>
      )}

      {/* One display for both test runs (ADR 0115): the SQL branch had it, the
          api branch would have needed a second one — the same information, two designs. */}
      {testResult && (
        <div className="border border-gray-200 dark:border-gray-700 rounded overflow-hidden">
          {testResult.error ? (
            <div className="p-2 bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 text-xs font-mono">
              {testResult.error}
            </div>
          ) : testResult.rows.length === 0 ? (
            <div className="p-2 text-xs text-gray-400 dark:text-gray-500">
              {t('editor.dataSource.noRows')}
            </div>
          ) : (
            <div className="overflow-auto max-h-40">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700">
                    {testResult.columns.map((col) => (
                      <th
                        key={col}
                        className="px-2 py-1 text-left font-medium text-gray-600 dark:text-gray-300"
                      >
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {testResult.rows.map((row, i) => (
                    <tr key={i} className="border-b border-gray-100 dark:border-gray-700">
                      {testResult.columns.map((col) => (
                        <td
                          key={col}
                          className="px-2 py-1 text-gray-700 dark:text-gray-200 max-w-24 truncate"
                        >
                          {String(row[col] ?? '')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {testResult.rows.length === 10 && (
                <p className="text-xs text-gray-400 dark:text-gray-500 px-2 py-1">
                  {t('editor.dataSource.first10')}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {ds && (
        <AssistantReleaseFields
          dataSource={ds}
          config={element?.config ?? null}
          onPatch={patchSource}
        />
      )}
    </div>
  );
}
