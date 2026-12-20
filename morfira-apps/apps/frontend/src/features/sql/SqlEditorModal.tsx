import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import type { Application } from '@morfira/types';
import { BookmarkPlus, Maximize2, Minimize2 } from 'lucide-react';
import type { Extension } from '@codemirror/state';
import { sqlTouchesAllRows, type ConnectorType, type SqlQueryModel } from '@morfira/zod-schemas';
import SqlField from './SqlField.js';
import SqlDatasheet from './SqlDatasheet.js';
import { connectionDialect, dialectLabel, type SqlDialectId } from './dialect.js';
import { api } from '../../lib/api-client.js';
import { useSchema } from './use-schema.js';
import { pickDefaultSchema, schemaNamesOf } from './sql-schema-scope.js';
import SaveQueryPanel from './SaveQueryPanel.js';
import ActionPreview from './ActionPreview.js';

/** A selectable connection — as the admin area's connector list delivers it. */
export interface SqlConnectionOption {
  id: number;
  name: string;
  type: ConnectorType;
  config?: { dialect?: 'postgres' | 'mysql' | 'mssql' } | null;
}

type Tab = 'design' | 'sql' | 'sheet' | 'preview';

interface Props {
  appId: number;
  /** Page whose context a test run in the datasheet uses (optional). */
  pageId?: number;
  initialValue: string;
  initialModel?: SqlQueryModel;
  /** Fixed dialect if the caller offers no connection choice. */
  connectorType?: SqlDialectId;
  connectorId?: number;
  /**
   * Selectable connections (ADR 0205). With a list the header bar shows the source for selection
   * (“Lokal” (Local) + these); without a list the source stays as the caller specifies it.
   */
  connections?: SqlConnectionOption[];
  extraExtensions?: Extension[];
  /** When false, the modal offers only the textual editor (no visual builder, no datasheet). */
  allowVisual?: boolean;
  /**
   * Offer “Als Abfrage speichern” (Save as query) (ADR 0219) — only for the local source and only
   * where the SQL is a read query. The `write` step of an action turns it off.
   */
  allowSaveQuery?: boolean;
  /**
   * Action queries (ADR 0220, `write` step only): query type in the draft, “Vorschau” (Preview) (n rows
   * affected) instead of datasheet, and before accepting a statement that hits all rows, an
   * explicit confirmation — it travels along as `allRows`.
   */
  actions?: boolean;
  /** Called with the edited SQL, the builder model and the chosen connection when the user confirms. */
  onApply: (
    query: string,
    model?: SqlQueryModel,
    connectionId?: number,
    meta?: { allRows: boolean }
  ) => void;
  onClose: () => void;
}

/** Remembers the full-screen choice per browser — convenience, no state that is needed anywhere. */
const MAXIMIZED_KEY = 'morfira.sqlEditor.maximized';

function readMaximized(): boolean {
  try {
    return localStorage.getItem(MAXIMIZED_KEY) === '1';
  } catch {
    return false; // No storage (private window, blocked): open at normal size.
  }
}

function storeMaximized(value: boolean): void {
  try {
    localStorage.setItem(MAXIMIZED_KEY, value ? '1' : '0');
  } catch {
    // Without storage the choice holds only for this pop-up — the button still works.
  }
}

/**
 * Pop-up editor for SQL in the admin area (ADR 0205): three views like in the query design of
 * Access — **Design · SQL · Datasheet** — and a header bar with **source** and **dialect**. Holds a
 * draft (text, model, connection) and transfers it only on “Übernehmen” (Accept); “Abbrechen”
 * (Cancel) discards.
 * The text is the truth: the draft reads it on switching (ADR 0206), the datasheet runs it
 * as it stands.
 */
export default function SqlEditorModal({
  appId,
  pageId,
  initialValue,
  initialModel,
  connectorType,
  connectorId,
  connections,
  extraExtensions,
  allowVisual = true,
  allowSaveQuery = true,
  actions = false,
  onApply,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(initialValue);
  const [model, setModel] = useState<SqlQueryModel | undefined>(initialModel);
  const [connectionId, setConnectionId] = useState<number | undefined>(connectorId);
  const [tab, setTab] = useState<Tab>('sql');
  const [maximized, setMaximized] = useState(readMaximized);
  const [saveOpen, setSaveOpen] = useState(false);
  const [savedAs, setSavedAs] = useState<string | null>(null);
  const [confirmAll, setConfirmAll] = useState<null | boolean>(null);

  // Schema choice (ADR 0215): the schemas come from the introspection of the chosen source; preset
  // for the local source is the app's schema (its collections lie there as tables), for
  // a connection `public`. The same query shares the cache with the field below.
  const { data: introspection } = useSchema(appId, connectionId);
  const { data: appDbSchema } = useQuery({
    queryKey: ['admin-apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/admin/apps'),
    select: (r) => r.data.find((a) => a.id === appId)?.dbSchema,
    staleTime: 60_000,
  });
  const schemaNames = useMemo(() => schemaNamesOf(introspection), [introspection]);
  const preferredSchema = useMemo(
    () => pickDefaultSchema(schemaNames, connectionId ? ['public'] : [appDbSchema, 'app']),
    [schemaNames, connectionId, appDbSchema]
  );
  const [chosenSchema, setChosenSchema] = useState<string | undefined>(undefined);
  // Source changed → new schemas: the own choice holds only as long as the schema exists there.
  useEffect(() => {
    setChosenSchema((current) => (current && schemaNames.includes(current) ? current : undefined));
  }, [schemaNames]);
  const defaultSchema = chosenSchema ?? preferredSchema;

  const toggleMaximized = () => {
    setMaximized((current) => {
      storeMaximized(!current);
      return !current;
    });
  };

  // With a connection list the dialect follows the chosen connection, otherwise the caller's default.
  const dialect = connections
    ? connectionDialect(connections.find((c) => c.id === connectionId))
    : connectorType;
  const tabs: Tab[] = allowVisual
    ? ['design', 'sql', actions ? 'preview' : 'sheet']
    : actions
      ? ['sql', 'preview']
      : ['sql'];

  const touchesAll = actions && sqlTouchesAllRows(draft);
  const apply = () => {
    // All rows? First the explicit confirmation (ADR 0220) — the checkbox is at the bottom.
    if (touchesAll && confirmAll !== true) {
      setConfirmAll(false);
      return;
    }
    onApply(draft, model, connectionId, ...(actions ? [{ allRows: touchesAll }] : []));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        className={`bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full flex flex-col ${
          maximized ? 'h-full' : 'max-w-3xl max-h-[90vh]'
        }`}
      >
        <div className="px-6 pt-4 pb-3 border-b border-gray-100 dark:border-gray-700 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-base font-semibold text-gray-900 dark:text-gray-100">
              {t('sql.editorTitle')}
            </h3>
            <button
              type="button"
              onClick={toggleMaximized}
              aria-label={maximized ? t('sql.restore') : t('sql.maximize')}
              title={maximized ? t('sql.restore') : t('sql.maximize')}
              className="p-1.5 rounded text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
            >
              {maximized ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
            {connections && (
              <label className="flex items-center gap-1.5">
                <span className="text-gray-500 dark:text-gray-400">{t('sql.source')}</span>
                <select
                  value={connectionId ?? ''}
                  onChange={(e) =>
                    setConnectionId(e.target.value ? Number(e.target.value) : undefined)
                  }
                  className="px-2 py-1 border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
                >
                  <option value="">{t('sql.localSource')}</option>
                  {connections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {schemaNames.length > 0 && (
              <label className="flex items-center gap-1.5">
                <span className="text-gray-500 dark:text-gray-400">{t('sql.schema')}</span>
                <select
                  data-testid="sql-schema-select"
                  value={defaultSchema ?? ''}
                  onChange={(e) => setChosenSchema(e.target.value || undefined)}
                  title={t('sql.schemaHint')}
                  className="px-2 py-1 border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
                >
                  {!defaultSchema && <option value="">{t('sql.schemaNone')}</option>}
                  {schemaNames.map((name) => (
                    <option key={name} value={name}>
                      {name === appDbSchema && !connectionId
                        ? `${name} (${t('sql.ownSchema')})`
                        : name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <span className="text-gray-500 dark:text-gray-400">
              {t('sql.dialect')}:{' '}
              <span className="font-medium text-gray-700 dark:text-gray-200">
                {dialectLabel(dialect)}
              </span>
            </span>
          </div>
          {tabs.length > 1 && (
            <div role="tablist" className="flex gap-1">
              {tabs.map((id) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  onClick={() => setTab(id)}
                  className={`px-3 py-1 text-xs rounded-t border-b-2 transition-colors ${
                    tab === id
                      ? 'border-blue-600 text-blue-700 dark:text-blue-300 font-medium'
                      : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
                  }`}
                >
                  {t(`sql.tabs.${id}`)}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="px-6 py-4 overflow-y-auto flex-1 min-h-0">
          {tab === 'preview' ? (
            <ActionPreview
              appId={appId}
              query={draft}
              dialect={dialect}
              {...(pageId ? { pageId } : {})}
            />
          ) : tab === 'sheet' ? (
            <SqlDatasheet
              appId={appId}
              query={draft}
              {...(pageId ? { pageId } : {})}
              {...(connectionId ? { connectionId } : {})}
            />
          ) : (
            <SqlField
              appId={appId}
              value={draft}
              onChange={setDraft}
              allowVisual={allowVisual}
              mode={tab === 'design' ? 'visual' : 'text'}
              onModeChange={(m) => setTab(m === 'visual' ? 'design' : 'sql')}
              onModelChange={setModel}
              height={maximized ? 'calc(100vh - 300px)' : '240px'}
              tall={maximized}
              {...(model ? { model } : {})}
              {...(dialect ? { connectorType: dialect } : {})}
              {...(connectionId ? { connectorId: connectionId } : {})}
              {...(extraExtensions ? { extraExtensions } : {})}
              {...(defaultSchema ? { defaultSchema } : {})}
              actions={actions}
            />
          )}
        </div>

        {saveOpen && (
          <div className="px-6 pb-3">
            <SaveQueryPanel
              appId={appId}
              sql={draft}
              onCancel={() => setSaveOpen(false)}
              onSaved={(name) => {
                setSaveOpen(false);
                setSavedAs(name);
              }}
            />
          </div>
        )}

        {touchesAll && confirmAll !== null && (
          <div className="px-6 pb-3">
            <label
              className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
              data-testid="sql-confirm-all-rows"
            >
              <input
                type="checkbox"
                checked={confirmAll}
                onChange={(e) => setConfirmAll(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-red-600"
              />
              {t('sql.preview.confirmAllRows')}
            </label>
          </div>
        )}

        <div className="px-6 py-4 border-t border-gray-100 dark:border-gray-700 flex justify-end gap-3">
          {allowSaveQuery && !connectionId && (
            <div className="mr-auto flex items-center gap-2">
              <button
                type="button"
                data-testid="sql-save-as-query"
                onClick={() => {
                  setSavedAs(null);
                  setSaveOpen((o) => !o);
                }}
                disabled={!draft.trim()}
                title={t('savedQueries.save.hint')}
                className="flex items-center gap-1.5 px-3 py-2 text-sm text-violet-700 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-950/40 rounded-lg disabled:opacity-50"
              >
                <BookmarkPlus className="h-4 w-4" />
                {t('savedQueries.save.button')}
              </button>
              {savedAs && (
                <span className="text-xs text-green-700 dark:text-green-400" role="status">
                  {t('savedQueries.save.done', { name: savedAs })}
                </span>
              )}
            </div>
          )}
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg"
          >
            {t('common.cancel')}
          </button>
          <button
            onClick={apply}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700"
          >
            {t('sql.apply')}
          </button>
        </div>
      </div>
    </div>
  );
}
