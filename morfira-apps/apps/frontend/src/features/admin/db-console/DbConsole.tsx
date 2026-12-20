import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DbTransferSource, SqlQueryModel } from '@morfira/zod-schemas';
import { sqlStatementScopes } from '@morfira/zod-schemas';

import SqlEditor from '../../sql/SqlEditor.js';
import DdlPlanPanel from '../database/DdlPlanPanel.js';
import { isDdlText } from '../database/ddl-text.js';
import WritePanel from './WritePanel.js';
import SqlBuilder, { emptyQueryModel } from '../../sql/SqlBuilder.js';
import SqlDesignGate from '../../sql/SqlDesignGate.js';
import SqlResult from '../../sql/SqlResult.js';
import { buildSql } from '../../sql/build-sql.js';
import { connectorTypeToDialect, builderDialect, dialectOf } from '../../sql/dialect.js';
import { toCodeMirrorSchema } from '../../sql/use-schema.js';
import { pickDefaultSchema, schemaNamesOf } from '../../sql/sql-schema-scope.js';
import { useDesignModel } from '../../sql/use-design-model.js';
import SourcePicker from './SourcePicker.js';
import SchemaTree from './SchemaTree.js';
import ExportMenu from '../database/ExportMenu.js';
import {
  useDbConsoleRunner,
  useDbConsoleSchema,
  useDbSources,
  type DbSource,
} from './use-db-console.js';

interface Props {
  /**
   * App view (“Datenbank” (database) workspace): the local pool reads as the
   * read role of this app, the sources are its connectors and the global ones shared with it.
   * Without: the instance view under Operations › Tools › SQL console (`app_reader`, all connectors).
   */
  app?: { id: number; dbSchema?: string };
  /** App view: import the result of an external source into a table (ADR 0233). */
  onTransfer?: (connectorId: number, source: DbTransferSource) => void;
}

/**
 * Database console (ADR 0036). Choose source → browse schema → run ad-hoc `SELECT` → result
 * in the shared `DataTable` (via `SqlResult`). Strictly read-only: the server enforces the hardening (`assertReadOnly` +
 * READ-ONLY transaction), the console only passes source, app and SQL through.
 * Reuse of the shared `features/sql/` building block; the caller therefore provides the page shell.
 */
export default function DbConsole({ app, onTransfer }: Props) {
  const { t } = useTranslation();
  const appId = app?.id;
  const sources = useDbSources(appId);
  // In the app view the local pool is preselected — there it is the app itself.
  const [source, setSource] = useState<DbSource | null>(app ? { kind: 'local' } : null);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<'text' | 'visual'>('text');
  const [model, setModel] = useState<SqlQueryModel>(emptyQueryModel());
  const schema = useDbConsoleSchema(source, appId);
  const { run, result, error, isRunning } = useDbConsoleRunner(appId);
  const [exportMsg, setExportMsg] = useState<{ text: string; ok: boolean } | null>(null);

  // The source's dialect — for `remote` the one recorded on the connector, not the type (ADR 0205).
  const connectorType =
    source?.kind === 'connector'
      ? dialectOf({
          type: source.type,
          config: source.dialect ? { dialect: source.dialect } : null,
        })
      : undefined;
  const dialect = useMemo(() => connectorTypeToDialect(connectorType), [connectorType]);
  const bDialect = useMemo(() => builderDialect(connectorType), [connectorType]);
  // Schema choice (ADR 0215): the platform DB is not assigned to any app — there `app` is preselected,
  // in the app view its own schema, for a connection `public`. Unqualified names mean
  // the chosen schema.
  const schemaNames = useMemo(() => schemaNamesOf(schema.data), [schema.data]);
  const [chosenSchema, setChosenSchema] = useState<string | undefined>(undefined);
  useEffect(() => {
    setChosenSchema((current) => (current && schemaNames.includes(current) ? current : undefined));
  }, [schemaNames]);
  const defaultSchema =
    chosenSchema ??
    pickDefaultSchema(
      schemaNames,
      source?.kind === 'connector'
        ? ['public']
        : app?.dbSchema
          ? [app.dbSchema, 'public']
          : ['app', 'public']
    );
  const cmSchema = useMemo(
    () => toCodeMirrorSchema(schema.data, defaultSchema, t('sql.queries.section')),
    [schema.data, defaultSchema, t]
  );

  function insert(identifier: string) {
    setQuery((q) => (q.trim() ? `${q} ${identifier}` : identifier));
  }
  // The text is the truth (ADR 0206): on switching to the draft it is read; the draft
  // only writes `buildSql(model)` back on a change.
  const [overwriteConfirmed, setOverwriteConfirmed] = useState(false);
  const design = useDesignModel({
    active: mode === 'visual' && source !== null,
    value: query,
    dialect: connectorType,
    model,
    onModel: setModel,
  });
  function handleModelChange(next: SqlQueryModel) {
    setModel(next);
    if (next.from.table) setQuery(buildSql(next, bDialect));
  }
  function handleTextChange(next: string) {
    setOverwriteConfirmed(false);
    setQuery(next);
  }
  // In the app view DDL goes to the translator (ADR 0237), never as text to the database — the
  // console stays read-only for queries. The plan then appears in the place of the result.
  const ddl = Boolean(app) && source?.kind === 'local' && isDdlText(query);
  const [ddlSql, setDdlSql] = useState<string | null>(null);
  const [ddlMsg, setDdlMsg] = useState<string | null>(null);
  // Writing (ADR 0238): only in the app view on the own database, explicitly switched on —
  // then INSERT/UPDATE/DELETE go to the preview instead of as a query to the read-only console.
  const canWrite = Boolean(app) && source?.kind === 'local';
  const [writeMode, setWriteMode] = useState(false);
  const dml =
    canWrite &&
    writeMode &&
    sqlStatementScopes(query).some(
      (s) => s.kind === 'insert' || s.kind === 'update' || s.kind === 'delete'
    );
  const [writeSql, setWriteSql] = useState<string | null>(null);
  function handleRun() {
    setDdlMsg(null);
    setDdlSql(null);
    setWriteSql(null);
    if (ddl) {
      setDdlSql(query);
      return;
    }
    if (dml) {
      setWriteSql(query);
      return;
    }
    if (source) void run(source, query);
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {sources.data && (
          <SourcePicker
            sources={sources.data}
            value={source}
            onChange={setSource}
            {...(app?.dbSchema
              ? { localLabel: t('dbConsole.appPool', { schema: app.dbSchema }) }
              : {})}
          />
        )}
        {source?.kind === 'local' && !app && (
          <span className="rounded bg-amber-50 px-2 py-0.5 text-xs text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
            {t('dbConsole.internalHint')}
          </span>
        )}
        <span className="text-xs text-content-faint">
          {app && source?.kind === 'local'
            ? t('dbConsole.readOnlyHintApp')
            : t('dbConsole.readOnlyHint')}
        </span>
      </div>
      {sources.isError && (
        <p className="pb-4 text-sm text-red-600 dark:text-red-400">{t('dbConsole.loadError')}</p>
      )}

      <div className="flex min-h-0 flex-1 rounded-lg border border-edge">
        <aside className="w-64 shrink-0 overflow-auto border-r border-edge p-2">
          {source ? (
            <SchemaTree schema={schema.data} isLoading={schema.isLoading} onInsert={insert} />
          ) : (
            <p className="p-2 text-xs text-content-faint">{t('dbConsole.pickSourceHint')}</p>
          )}
        </aside>

        <main className="flex min-w-0 flex-1 flex-col gap-2 p-3">
          {source && (
            <div className="flex items-center gap-1">
              <ModeBtn active={mode === 'text'} onClick={() => setMode('text')}>
                {t('sql.mode.text')}
              </ModeBtn>
              <ModeBtn active={mode === 'visual'} onClick={() => setMode('visual')}>
                {t('sql.mode.visual')}
              </ModeBtn>
              {schemaNames.length > 0 && (
                <label className="ml-3 flex items-center gap-1.5 text-xs">
                  <span className="text-content-faint">{t('sql.schema')}</span>
                  <select
                    data-testid="sql-schema-select"
                    value={defaultSchema ?? ''}
                    onChange={(e) => setChosenSchema(e.target.value || undefined)}
                    title={t('sql.schemaHint')}
                    className="rounded border border-edge bg-surface px-2 py-1"
                  >
                    {!defaultSchema && <option value="">{t('sql.schemaNone')}</option>}
                    {schemaNames.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}

          {mode === 'visual' && source ? (
            <div className="max-h-[55vh] shrink-0 overflow-y-auto rounded border border-edge p-2">
              <SqlDesignGate
                state={design}
                overwriteConfirmed={overwriteConfirmed}
                onConfirmOverwrite={() => setOverwriteConfirmed(true)}
                onBackToText={() => setMode('text')}
              >
                <SqlBuilder
                  model={model}
                  onChange={handleModelChange}
                  dialect={bDialect}
                  {...(schema.data ? { schema: schema.data } : {})}
                  {...(defaultSchema ? { defaultSchema } : {})}
                />
              </SqlDesignGate>
            </div>
          ) : (
            <SqlEditor
              value={query}
              onChange={handleTextChange}
              dialect={dialect}
              schema={cmSchema}
              {...(defaultSchema ? { defaultSchema } : {})}
              height="160px"
            />
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRun}
              disabled={!source || isRunning || !query.trim()}
              className="rounded bg-[var(--app-accent,#2563eb)] px-3 py-1.5 text-sm font-medium text-[var(--accent-contrast,#fff)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isRunning
                ? t('sql.running')
                : ddl
                  ? t('database.ddl.check')
                  : dml
                    ? t('dbConsole.write.preview')
                    : t('sql.run')}
            </button>
            {!source && (
              <span className="text-xs text-content-faint">{t('dbConsole.pickSourceHint')}</span>
            )}
            {canWrite && (
              <label className="flex items-center gap-1 text-xs text-content-muted">
                <input
                  type="checkbox"
                  data-testid="db-console-write-mode"
                  checked={writeMode}
                  onChange={(e) => {
                    setWriteMode(e.target.checked);
                    setWriteSql(null);
                  }}
                />
                {t('dbConsole.write.mode')}
              </label>
            )}
            {/* Export of the query — in the app view and only on the own database: it is read
                server-side as the app's role, without the console's row limit. */}
            {app && source?.kind === 'local' && query.trim() && !ddl && !dml && (
              <ExportMenu
                appId={app.id}
                source={{ kind: 'query', sql: query }}
                onMessage={(text, ok) => setExportMsg({ text, ok })}
                compact
              />
            )}
            {app && onTransfer && source?.kind === 'connector' && query.trim() && (
              <button
                type="button"
                data-testid="database-console-transfer"
                onClick={() => onTransfer(source.connectorId, { kind: 'query', sql: query })}
                className="rounded border border-edge px-2 py-1 text-xs text-content hover:bg-surface-muted"
              >
                {t('database.transferFromQuery')}
              </button>
            )}
            {exportMsg && (
              <span
                className={`text-xs ${exportMsg.ok ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}
              >
                {exportMsg.text}
              </span>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {ddlMsg && <p className="mb-2 text-sm text-green-600 dark:text-green-400">{ddlMsg}</p>}
            {app && writeSql !== null ? (
              <WritePanel
                appId={app.id}
                sql={writeSql}
                onDone={(message) => {
                  setWriteSql(null);
                  setDdlMsg(message);
                }}
              />
            ) : app && ddlSql !== null ? (
              <DdlPlanPanel
                appId={app.id}
                sql={ddlSql}
                onApplied={() => {
                  setDdlSql(null);
                  setDdlMsg(t('database.ddl.done'));
                }}
              />
            ) : (
              <SqlResult result={result} error={error} />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

/** Text / Grafisch mode switch (mirrors the shared SqlField toggle styling). */
function ModeBtn({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded px-2.5 py-1 text-xs transition-colors ${
        active ? 'bg-blue-600 text-white' : 'bg-surface-muted text-content-muted hover:bg-edge'
      }`}
    >
      {children}
    </button>
  );
}
