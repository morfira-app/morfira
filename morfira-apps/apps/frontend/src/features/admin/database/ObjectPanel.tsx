import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  Copy,
  Download,
  Eraser,
  History,
  LayoutTemplate,
  TextCursorInput,
  Trash2,
  Upload,
} from 'lucide-react';
import type { DbTransferSource, RecordField } from '@morfira/zod-schemas';

import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { dependentQueriesOf, type DependentQueries } from '../../../lib/schema-loss.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import { savedQueriesKey, type SavedQueryRow } from '../../sql/SaveQueryPanel.js';
import type { SchemaIntrospection } from '../../sql/use-schema.js';
import CrudPageDialog from '../records/CrudPageDialog.js';
import DependentQueriesDialog from '../records/DependentQueriesDialog.js';
import UsagesList from '../UsagesList.js';
import DbConsole from '../db-console/DbConsole.js';
import AccessTab from './AccessTab.js';
import DuplicateDialog from './DuplicateDialog.js';
import RenameDialog from './RenameDialog.js';
import TableSqlTab from './TableSqlTab.js';
import TableHealthBox from './TableHealthBox.js';
import TransferSchedulesBox from './TransferSchedulesBox.js';
import BackupLoadDialog from './BackupLoadDialog.js';
import ExportMenu from './ExportMenu.js';
import HistoryTab from './HistoryTab.js';
import PreviewTable from './PreviewTable.js';
import RelationsTab from './RelationsTab.js';
import SnapshotPanel from './SnapshotPanel.js';
import StructureEditor from './StructureEditor.js';
import StructureTab from './StructureTab.js';
import {
  QUERY_HISTORY_TYPES,
  TABLE_HISTORY_TYPES,
  columnsOf,
  relationsOf,
  type DbObject,
} from './database-model.js';
import { useConnectorIntrospection, useObjectPreview, useRecordSample } from './use-database.js';

type TabKey = 'structure' | 'data' | 'relations' | 'usages' | 'access' | 'history' | 'sql';

/** Which tabs an object kind has — own tables everything, read-only objects only what exists there. */
/** Objects with tabs — console and trash have their own view. */
type TabbedObject = Exclude<DbObject, { kind: 'console' | 'snapshot' }>;

const TABS: Record<TabbedObject['kind'], TabKey[]> = {
  table: ['structure', 'sql', 'data', 'relations', 'usages', 'access', 'history'],
  query: ['sql', 'data', 'history'],
  foreign: ['structure', 'data', 'relations'],
  external: ['structure', 'data'],
};

export interface ObjectPanelProps {
  app: { id: number; slug?: string; dbSchema: string };
  object: DbObject;
  /** Own table: fields of the data model (columns of the “Daten” (data) tab). */
  fields?: RecordField[];
  /** Own query: row of the saved query. */
  savedQuery?: SavedQueryRow;
  /** Introspection as the app's role — columns of foreign tables, relations. */
  introspection?: SchemaIntrospection;
  /** The data model was saved in the “Struktur” (structure) tab. */
  onSchemaSaved: (collection: string) => void;
  /** Unsaved changes in the “Struktur” (structure) tab — the page asks before a switch. */
  onStructureDirty?: (dirty: boolean) => void;
  onImport: () => void;
  onDelete: () => void;
  onDeselect: () => void;
  onMessage: (text: string, ok: boolean) => void;
  /** Trash: names in use (tables, queries) for the suggestion when restoring. */
  takenNames?: ReadonlySet<string>;
  /** Trash: after restoring, select the new table. */
  onRestored?: (collection: string) => void;
  /** Open a table of this app (after restoring or duplicating). */
  onOpenTable?: (collection: string) => void;
  /** Open a snapshot in the trash (after “Aus Sicherung holen” (fetch from backup), ADR 0240). */
  onOpenSnapshot?: (id: number) => void;
  /** Start an import from an external source (ADR 0233) — the page holds the dialog. */
  onTransfer?: (connectorId: number, source: DbTransferSource) => void;
}

const actionClass =
  'flex items-center gap-1 rounded border border-edge px-2 py-1 text-sm text-content hover:bg-surface-muted disabled:opacity-50';

/**
 * Right side of the “Datenbank” (database) workspace: everything about **one** object in tabs. The building blocks
 * are the existing ones — data model dialog, import, delete, usage search, grants, console —,
 * here they just come together in one place (embed, do not rebuild).
 */
export default function ObjectPanel(props: ObjectPanelProps) {
  const { object } = props;
  if (object.kind === 'console') {
    return (
      <div className="h-full min-h-[28rem]">
        <DbConsole
          app={{ id: props.app.id, dbSchema: props.app.dbSchema }}
          {...(props.onTransfer ? { onTransfer: props.onTransfer } : {})}
        />
      </div>
    );
  }
  if (object.kind === 'snapshot') {
    return (
      <SnapshotPanel
        appId={props.app.id}
        snapshot={object}
        takenNames={props.takenNames ?? new Set()}
        onRestored={props.onRestored ?? (() => undefined)}
        onDeselect={props.onDeselect}
        onMessage={props.onMessage}
      />
    );
  }
  return <ObjectTabs {...props} object={object} tabs={TABS[object.kind]} />;
}

function ObjectTabs({
  app,
  object,
  tabs,
  fields,
  savedQuery,
  introspection,
  onTransfer,
  onOpenTable,
  onOpenSnapshot,
  onSchemaSaved,
  onStructureDirty,
  onImport,
  onDelete,
  onDeselect,
  onMessage,
}: ObjectPanelProps & { object: TabbedObject; tabs: TabKey[] }) {
  const { t } = useTranslation();
  const [active, setActive] = useState<TabKey>(tabs[0] ?? 'structure');
  const tab = tabs.includes(active) ? active : (tabs[0] ?? 'structure');

  const schema =
    object.kind === 'foreign' || object.kind === 'external' ? object.schema : app.dbSchema;
  const kindLabel =
    object.kind === 'foreign'
      ? t('database.kindForeign', { app: object.appName ?? object.schema })
      : object.kind === 'external'
        ? t('database.kindExternal', { source: object.connectorName })
        : t(`database.kind.${object.kind}`);

  return (
    <section className="flex h-full min-h-0 flex-col rounded border border-edge bg-surface">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-edge px-4 py-3">
        <div className="min-w-0">
          <h2 className="truncate font-mono text-sm font-semibold text-content">
            {object.kind === 'foreign' || object.kind === 'external'
              ? `${object.schema}.${object.name}`
              : object.name}
          </h2>
          <p className="text-xs text-content-subtle">
            {kindLabel}
            {object.kind === 'table' && ` · ${t('records.recordCount', { count: object.count })}`}
            {object.kind === 'foreign' &&
              ` · ${object.recht === 'schreiben' ? t('database.rightWrite') : t('database.rightRead')}`}
          </p>
        </div>
        <ObjectActions
          app={app}
          object={object}
          onImport={onImport}
          onDelete={onDelete}
          onDeselect={onDeselect}
          onMessage={onMessage}
          {...(onTransfer ? { onTransfer } : {})}
          {...(onOpenTable ? { onOpenTable } : {})}
          {...(onOpenSnapshot ? { onOpenSnapshot } : {})}
        />
      </header>

      <nav className="flex gap-1 border-b border-edge px-3" role="tablist">
        {tabs.map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            data-testid={`database-tab-${key}`}
            onClick={() => setActive(key)}
            className={`border-b-2 px-2 py-1.5 text-sm ${
              tab === key
                ? 'border-blue-600 text-content'
                : 'border-transparent text-content-muted hover:text-content'
            }`}
          >
            {t(`database.tab.${key}`)}
          </button>
        ))}
      </nav>

      <div className="min-h-0 flex-1 overflow-auto px-4 py-3">
        {/* The structure of an own table stays in place when switching tabs (only hidden):
            its draft should survive a look at “Daten” (data) or “SQL” (ADR 0264). */}
        {object.kind === 'table' && (
          <div className={tab === 'structure' ? 'space-y-3' : 'hidden'}>
            <StructureEditor
              appId={app.id}
              collection={object.name}
              recordCount={object.count}
              onSaved={onSchemaSaved}
              {...(onStructureDirty ? { onDirtyChange: onStructureDirty } : {})}
            />
            <TableHealthBox appId={app.id} collection={object.name} />
            <TransferSchedulesBox appId={app.id} collection={object.name} />
          </div>
        )}
        {tab === 'structure' &&
          object.kind !== 'table' &&
          (object.kind === 'external' ? (
            <ExternalStructure appId={app.id} object={object} />
          ) : (
            <StructureTab columns={columnsOf(introspection, schema, object.name)} />
          ))}
        {tab === 'data' && <DataPanel appId={app.id} object={object} fields={fields} />}
        {tab === 'relations' && (
          <RelationsTab
            relations={relationsOf(introspection, schema, object.name)}
            schema={schema}
          />
        )}
        {tab === 'usages' && (
          <div className="text-sm">
            <UsagesList appId={app.id} target={{ kind: 'collection', key: object.name }} />
            <p className="mt-3 text-[11px] text-content-faint">{t('usages.hint')}</p>
          </div>
        )}
        {tab === 'access' && (
          <AccessTab
            appId={app.id}
            dbSchema={app.dbSchema}
            {...(app.slug ? { appSlug: app.slug } : {})}
          />
        )}
        {tab === 'history' && (
          <HistoryTab
            appId={app.id}
            objectId={object.name}
            objectTypes={object.kind === 'query' ? QUERY_HISTORY_TYPES : TABLE_HISTORY_TYPES}
          />
        )}
        {tab === 'sql' && object.kind === 'table' && (
          <TableSqlTab appId={app.id} collection={object.name} onMessage={onMessage} />
        )}
        {tab === 'sql' && object.kind === 'query' && (
          <div className="space-y-2">
            {savedQuery?.beschreibung && (
              <p className="text-sm text-content-muted">{savedQuery.beschreibung}</p>
            )}
            {savedQuery && !savedQuery.aktiv && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                {t('database.queryInactive')}
              </p>
            )}
            <pre className="overflow-auto rounded border border-edge bg-surface-sunken p-3 font-mono text-xs text-content-muted">
              {savedQuery?.sql ?? ''}
            </pre>
            <p className="text-[11px] text-content-faint">{t('database.queryEditHint')}</p>
          </div>
        )}
      </div>
    </section>
  );
}

/** Columns of an external table — from the introspection of its source (loaded on expanding). */
function ExternalStructure({
  appId,
  object,
}: {
  appId: number;
  object: Extract<DbObject, { kind: 'external' }>;
}) {
  const { t } = useTranslation();
  const schema = useConnectorIntrospection(appId, object.connectorId, true);
  if (schema.isLoading) return <p className="text-sm text-content-subtle">{t('common.loading')}</p>;
  return <StructureTab columns={columnsOf(schema.data, object.schema, object.name)} />;
}

/** “Daten” (data) tab: own tables via the record store, everything else read-only via the console. */
function DataPanel({
  appId,
  object,
  fields,
}: {
  appId: number;
  object: TabbedObject;
  fields: RecordField[] | undefined;
}) {
  if (object.kind === 'table') {
    return <OwnTableData appId={appId} collection={object.name} fields={fields ?? []} />;
  }
  return <ReadOnlyData appId={appId} object={object} />;
}

function OwnTableData({
  appId,
  collection,
  fields,
}: {
  appId: number;
  collection: string;
  fields: RecordField[];
}) {
  const { data: rows = [], isLoading } = useRecordSample(appId, collection);
  return <PreviewTable rows={rows} columns={fields.map((f) => f.name)} isLoading={isLoading} />;
}

function ReadOnlyData({
  appId,
  object,
}: {
  appId: number;
  object: Extract<DbObject, { kind: 'query' | 'foreign' | 'external' }>;
}) {
  const { t } = useTranslation();
  const target =
    object.kind === 'query'
      ? { schema: '', name: object.name }
      : object.kind === 'external'
        ? {
            schema: object.schema,
            name: object.name,
            connectorId: object.connectorId,
            ...(object.dialect ? { dialect: object.dialect } : {}),
          }
        : { schema: object.schema, name: object.name };
  // An own query (empty schema) lives in the app's schema, which is the search path of its read role
  // (ADR 0216) — read unqualified, the way every query of the app reads it.
  const preview = useObjectPreview(appId, target, t);
  return (
    <div className="space-y-2">
      <PreviewTable
        rows={preview.rows}
        columns={preview.columns}
        isLoading={preview.isLoading}
        error={preview.error}
      />
      <p className="font-mono text-[11px] text-content-faint">{preview.query}</p>
    </div>
  );
}

/** The handles on the object — only on own tables and queries; read-only objects have none. */
function ObjectActions({
  app,
  object,
  onImport,
  onDelete,
  onDeselect,
  onMessage,
  onTransfer,
  onOpenTable,
  onOpenSnapshot,
}: Pick<
  ObjectPanelProps,
  | 'app'
  | 'onImport'
  | 'onDelete'
  | 'onDeselect'
  | 'onMessage'
  | 'onTransfer'
  | 'onOpenTable'
  | 'onOpenSnapshot'
> & { object: TabbedObject }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [deps, setDeps] = useState<DependentQueries | null>(null);
  const [duplicating, setDuplicating] = useState(false);
  const [crudOpen, setCrudOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [fromBackup, setFromBackup] = useState(false);

  // Emptying (ADR 0234): structure stays, records go — into the trash first (ADR 0232).
  const truncate = useMutation({
    mutationFn: (collection: string) =>
      api.post<{ data: { deletedRecords: number; snapshotId?: number } }>(
        `/api/admin/apps/${app.id}/records/collections/${encodeURIComponent(collection)}/truncate`,
        {}
      ),
    onSuccess: (res, collection) => {
      void qc.invalidateQueries({ queryKey: ['admin-records-collections', app.id] });
      void qc.invalidateQueries({ queryKey: ['record-preview', app.id, collection] });
      void qc.invalidateQueries({ queryKey: ['database-snapshots', app.id] });
      onMessage(
        `${t('database.truncateDone', { collection, count: res.data.deletedRecords })} ${t(
          'database.snapshotHint'
        )}`,
        true
      );
    },
    onError: (err: unknown) => onMessage(apiErrorLine(err, t), false),
  });

  const removeQuery = useMutation({
    mutationFn: ({ name, drop }: { name: string; drop: boolean }) =>
      api.delete(
        `/api/admin/apps/${app.id}/saved-queries/${encodeURIComponent(name)}${
          drop ? '?dependentQueries=drop' : ''
        }`
      ),
    onSuccess: (_res, args) => {
      setDeps(null);
      void qc.invalidateQueries({ queryKey: savedQueriesKey(app.id) });
      void qc.invalidateQueries({ queryKey: ['database-introspection'] });
      onMessage(t('database.queryDeleted', { name: args.name }), true);
      onDeselect();
    },
    onError: (err: unknown) => {
      const found = dependentQueriesOf(err);
      if (found) {
        setDeps(found);
        return;
      }
      onMessage(apiErrorLine(err, t), false);
    },
  });

  if (object.kind === 'table') {
    return (
      <div className="flex flex-wrap gap-2">
        <ExportMenu
          appId={app.id}
          source={{ kind: 'table', name: object.name }}
          onMessage={onMessage}
        />
        <button type="button" onClick={onImport} className={actionClass}>
          <Upload className="h-4 w-4" />
          {t('records.import')}
        </button>
        <button
          type="button"
          onClick={() => setCrudOpen(true)}
          data-testid="database-crud-open"
          className={actionClass}
        >
          <LayoutTemplate className="h-4 w-4" />
          {t('records.generateCrud')}
        </button>
        <button
          type="button"
          onClick={() => setFromBackup(true)}
          data-testid="database-backup-open"
          className={actionClass}
        >
          <History className="h-4 w-4" />
          {t('database.backup.open')}
        </button>
        <button
          type="button"
          onClick={() => setRenaming(true)}
          data-testid="database-rename-open"
          className={actionClass}
        >
          <TextCursorInput className="h-4 w-4" />
          {t('database.rename')}
        </button>
        <button
          type="button"
          onClick={() => setDuplicating(true)}
          data-testid="database-duplicate-open"
          className={actionClass}
        >
          <Copy className="h-4 w-4" />
          {t('database.duplicate')}
        </button>
        <button
          type="button"
          data-testid="database-truncate"
          disabled={truncate.isPending || object.count === 0}
          onClick={async () => {
            const ok = await confirm({
              text: t('database.truncateConfirm', { collection: object.name, count: object.count }),
              confirmLabel: t('database.truncate'),
            });
            if (ok) truncate.mutate(object.name);
          }}
          className="flex items-center gap-1 rounded border border-edge px-2 py-1 text-sm text-red-600 hover:bg-red-50 disabled:opacity-50 dark:text-red-400 dark:hover:bg-red-900/20"
        >
          <Eraser className="h-4 w-4" />
          {t('database.truncate')}
        </button>
        <button
          type="button"
          onClick={onDelete}
          className="flex items-center gap-1 rounded border border-edge px-2 py-1 text-sm text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20"
        >
          <Trash2 className="h-4 w-4" />
          {t('records.deleteTable')}
        </button>
        {fromBackup && (
          <BackupLoadDialog
            appId={app.id}
            collection={object.name}
            onClose={() => setFromBackup(false)}
            onLoaded={(id) => {
              setFromBackup(false);
              onMessage(t('database.backup.loaded'), true);
              onOpenSnapshot?.(id);
            }}
          />
        )}
        {renaming && (
          <RenameDialog
            appId={app.id}
            collection={object.name}
            onClose={() => setRenaming(false)}
            onDone={(to) => {
              setRenaming(false);
              onMessage(t('database.renameDone', { from: object.name, to }), true);
              onOpenTable?.(to);
            }}
          />
        )}
        {crudOpen && (
          <CrudPageDialog
            appId={app.id}
            appSlug={app.slug}
            collection={object.name}
            onClose={() => setCrudOpen(false)}
            onCreated={(slug) => onMessage(t('crudPage.done', { slug }), true)}
          />
        )}
        {duplicating && (
          <DuplicateDialog
            appId={app.id}
            collection={object.name}
            onClose={() => setDuplicating(false)}
            onDone={(res) => {
              setDuplicating(false);
              const parts = [
                t('database.duplicateDone', { collection: res.collection, count: res.rowCount }),
                res.convertedReferences.length > 0
                  ? t('database.duplicateConverted', { fields: res.convertedReferences.join(', ') })
                  : '',
              ].filter(Boolean);
              onMessage(parts.join(' '), true);
              if (res.appId === app.id) onOpenTable?.(res.collection);
            }}
          />
        )}
      </div>
    );
  }

  if (object.kind === 'query') {
    return (
      <div className="flex flex-wrap gap-2">
        <ExportMenu
          appId={app.id}
          source={{ kind: 'relation', name: object.name }}
          onMessage={onMessage}
        />
        <button
          type="button"
          onClick={async () => {
            const ok = await confirm({
              text: t('database.queryDeleteConfirm', { name: object.name }),
              confirmLabel: t('common.delete'),
            });
            if (ok) removeQuery.mutate({ name: object.name, drop: false });
          }}
          disabled={removeQuery.isPending}
          className="flex items-center gap-1 rounded border border-edge px-2 py-1 text-sm text-red-600 hover:bg-red-50 disabled:opacity-50 dark:text-red-400 dark:hover:bg-red-900/20"
        >
          <Trash2 className="h-4 w-4" />
          {t('database.queryDelete')}
        </button>
        {deps && (
          <DependentQueriesDialog
            deps={deps}
            ownSchema={app.dbSchema}
            pending={removeQuery.isPending}
            onCancel={() => setDeps(null)}
            onChoose={() => removeQuery.mutate({ name: object.name, drop: true })}
          />
        )}
      </div>
    );
  }
  // External table: import into a table of the app (ADR 0233).
  if (object.kind === 'external' && onTransfer) {
    return (
      <button
        type="button"
        data-testid="database-transfer-open"
        onClick={() =>
          onTransfer(object.connectorId, {
            kind: 'table',
            ...(object.schema ? { schema: object.schema } : {}),
            name: object.name,
          })
        }
        className={actionClass}
      >
        <Download className="h-4 w-4" />
        {t('database.transferOpen')}
      </button>
    );
  }
  // Shared tables can be exported — read as the app's role, so only what the
  // grant allows. External sources not (yet): their driver reads everything at once.
  if (object.kind === 'foreign') {
    return (
      <ExportMenu
        appId={app.id}
        source={{ kind: 'relation', schema: object.schema, name: object.name }}
        onMessage={onMessage}
      />
    );
  }
  return null;
}
