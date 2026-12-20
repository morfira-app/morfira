import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Plus, Upload } from 'lucide-react';
import type { Application } from '@morfira/types';
import type { DbTransferSource, RecordField } from '@morfira/zod-schemas';

import { api } from '../../../lib/api-client.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import { useSavedQueries } from '../../sql/SaveQueryPanel.js';
import AdminPageShell from '../AdminPageShell.js';
import { useDbSources } from '../db-console/use-db-console.js';
import RecordImportModal from '../records/RecordImportModal.js';
import TableDeleteDialog from '../records/TableDeleteDialog.js';
import SchemaEditorDialog from '../schema-editor/SchemaEditorDialog.js';
import { parseSchemaFocus, type SchemaFocus } from '../schema-editor/schema-focus.js';
import DatabaseTree from './DatabaseTree.js';
import ObjectPanel from './ObjectPanel.js';
import TransferDialog from './TransferDialog.js';
import { foreignSections, objectKey, type DbObject } from './database-model.js';
import { useAppIntrospection, useSchemaGrants, useSnapshots } from './use-database.js';
import DemoDatenBox from './DemoDatenBox.js';

interface CollectionRow {
  collection: string;
  count: number;
  hasSchema: boolean;
  fieldCount: number;
}
interface StoredSchema {
  collection: string;
  fields: RecordField[];
  keyField?: string;
}

/**
 * “Datenbank” (database) workspace of an app (level decided
 * 2026-10-06: app view in the “Daten” (data) bundle, the instance console stays under Operations › Tools › SQL console).
 *
 * On the left, what the app has in the way of data and may see; on the right, everything about **one**
 * object. Until now this was spread over five pages: tables and queries in one tab each, the grants under
 * “Zugriff” (access), the console under “Betrieb” (operations), the history nowhere. The building blocks are the same — data model dialog,
 * import, delete, usage search, console —, only the place where they come together is new.
 * It replaces the “Tabellen” (tables) and “Abfragen” (queries) tabs; their old URLs (`?tab=records|queries`)
 * land here via the fallback of `AdminTabs`.
 */
export default function AdminDatabase() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const params = useParams({ strict: false }) as { appSlug?: string };

  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
    select: (r) => r.data,
  });
  const app = apps?.find((a) => a.slug === params.appSlug);
  const appId = app?.id;

  const { data: collections = [], isLoading } = useQuery({
    queryKey: ['admin-records-collections', appId],
    queryFn: () =>
      api.get<{ data: CollectionRow[] }>(`/api/admin/apps/${appId}/records/collections`),
    select: (r) => r.data,
    enabled: appId !== undefined,
  });
  const { data: schemas = [] } = useQuery({
    queryKey: ['admin-records-schemas', appId],
    queryFn: () => api.get<{ data: StoredSchema[] }>(`/api/admin/apps/${appId}/records/schemas`),
    select: (r) => r.data,
    enabled: appId !== undefined,
  });
  const { data: queries = [] } = useSavedQueries(appId ?? 0, appId !== undefined);
  const grants = useSchemaGrants(appId);
  // Both hang on the DB console switch: if it is off, foreign columns, relations,
  // external sources and the console are missing — the app's tables and queries stay fully usable.
  const introspection = useAppIntrospection(appId);
  const sources = useDbSources(appId);
  const { data: snapshots = [] } = useSnapshots(appId);

  const dbSchema = app?.dbSchema ?? grants.data?.dbSchema ?? '';
  const foreign = useMemo(
    () => foreignSections(introspection.data, grants.data?.grants ?? []),
    [introspection.data, grants.data]
  );

  const [selected, setSelected] = useState<DbObject | null>(null);
  // Unsaved changes in the “Struktur” (structure) tab (ADR 0264): a switch in the tree rebuilds the
  // object panel and would silently take the draft with it — so it asks first.
  const confirm = useConfirm();
  const structureDirty = useRef(false);
  const leaveStructure = async (): Promise<boolean> => {
    if (!structureDirty.current || current?.kind !== 'table') return true;
    const ok = await confirm({
      text: t('database.structure.leaveConfirm', { collection: current.name }),
      confirmLabel: t('database.structure.discard'),
      tone: 'neutral',
    });
    if (ok) structureDirty.current = false;
    return ok;
  };
  const [importFor, setImportFor] = useState<string | null>(null);
  /** Table whose data model is in the dialog (empty string = new table). */
  const [schemaFor, setSchemaFor] = useState<string | null>(null);
  const [deleteFor, setDeleteFor] = useState<CollectionRow | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  /** Reason when the data model dialog comes from a finding of the creation check (ADR 0258). */
  const [schemaFocus, setSchemaFocus] = useState<SchemaFocus | null>(null);
  /** Running import from an external source (ADR 0233). */
  const [transfer, setTransfer] = useState<{
    connectorId: number;
    source: DbTransferSource;
  } | null>(null);

  // The selection follows the existing data: an own table with its current count, a vanished one
  // not at all anymore.
  const current: DbObject | null = useMemo(() => {
    if (!selected) return null;
    if (selected.kind === 'table') {
      const row = collections.find((c) => c.collection === selected.name);
      return row ? { kind: 'table', name: row.collection, count: row.count } : null;
    }
    if (selected.kind === 'query') {
      const q = queries.find((x) => x.name === selected.name);
      return q ? { kind: 'query', name: q.name, aktiv: q.aktiv } : null;
    }
    if (selected.kind === 'snapshot') {
      const s = snapshots.find((x) => x.id === selected.id);
      return s ? { kind: 'snapshot', ...s } : null;
    }
    return selected;
  }, [selected, collections, queries, snapshots]);
  // Names in use for the suggestion when restoring — tables and queries share the names.
  const takenNames = useMemo(
    () => new Set([...collections.map((c) => c.collection), ...queries.map((q) => q.name)]),
    [collections, queries]
  );

  const refreshStructure = () => {
    void qc.invalidateQueries({ queryKey: ['database-introspection'] });
    // A delete, replace or lossy save puts a snapshot aside (ADR 0232).
    void qc.invalidateQueries({ queryKey: ['database-snapshots', appId ?? 0] });
  };
  const selectTable = (name: string) =>
    setSelected({
      kind: 'table',
      name,
      count: collections.find((c) => c.collection === name)?.count ?? 0,
    });

  // Linkable (ADR 0258): `?table=<name>&field=<field>&reason=<reason>` marks the table and
  // opens its data model with the guide for the reason. Read once, then removed from the URL
  // — otherwise the dialog would open again on the next render after closing.
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const linkConsumed = useRef(false);
  const linkedTable = typeof search['table'] === 'string' ? search['table'] : '';
  useEffect(() => {
    if (linkConsumed.current || !linkedTable || isLoading || appId === undefined) return;
    linkConsumed.current = true;
    if (collections.some((c) => c.collection === linkedTable)) {
      selectTable(linkedTable);
      setSchemaFocus(parseSchemaFocus(search['field'], search['reason']));
      setSchemaFor(linkedTable);
    } else {
      setMessage({ ok: false, text: t('database.linkedTableMissing', { name: linkedTable }) });
    }
    void navigate({
      to: '.',
      search: (prev: Record<string, unknown>) => {
        const next = { ...prev };
        delete next['table'];
        delete next['field'];
        delete next['reason'];
        return next;
      },
      replace: true,
      resetScroll: false,
    });
    // `selectTable` and `search` change with every render; the one link is what counts.
  }, [linkedTable, isLoading, appId, collections]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!app || appId === undefined) {
    return <p className="text-sm text-content-faint">{t('common.loading')}</p>;
  }

  const ownSchema =
    current?.kind === 'table' ? schemas.find((s) => s.collection === current.name) : undefined;
  const savedQuery =
    current?.kind === 'query' ? queries.find((q) => q.name === current.name) : undefined;

  return (
    <AdminPageShell
      scope="app"
      intro={t('database.intro')}
      width="full"
      fill
      actions={
        <>
          <button
            type="button"
            onClick={() => setImportFor('')}
            className="flex items-center gap-1 rounded border border-edge px-3 py-1.5 text-sm text-content hover:bg-surface-muted"
          >
            <Upload className="h-4 w-4" />
            {t('records.importNew')}
          </button>
          <button
            type="button"
            onClick={() => setSchemaFor('')}
            className="flex items-center gap-1 rounded bg-blue-600 px-3 py-1.5 text-sm text-white hover:bg-blue-700"
          >
            <Plus className="h-4 w-4" />
            {t('records.newTable')}
          </button>
        </>
      }
    >
      <div className="flex h-full min-h-0 flex-col gap-3">
        {message && (
          <p
            className={`text-sm ${message.ok ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}
          >
            {message.text}
          </p>
        )}
        <div className="flex min-h-0 flex-1 gap-3">
          <aside className="w-72 shrink-0 overflow-auto rounded border border-edge bg-surface p-2">
            {isLoading ? (
              <p className="text-sm text-content-subtle">{t('common.loading')}</p>
            ) : (
              <DatabaseTree
                appId={appId}
                dbSchema={dbSchema}
                tables={collections}
                queries={queries}
                foreign={foreign}
                externals={sources.isError ? undefined : (sources.data?.connectors ?? [])}
                snapshots={snapshots}
                selectedKey={current ? objectKey(current) : null}
                onSelect={async (o) => {
                  if (!(await leaveStructure())) return;
                  setMessage(null);
                  setSelected(o);
                }}
              />
            )}
          </aside>
          <main className="min-h-0 min-w-0 flex-1">
            {current ? (
              <ObjectPanel
                key={objectKey(current)}
                app={{ id: appId, dbSchema, ...(params.appSlug ? { slug: params.appSlug } : {}) }}
                object={current}
                {...(ownSchema ? { fields: ownSchema.fields } : {})}
                {...(savedQuery ? { savedQuery } : {})}
                {...(introspection.data ? { introspection: introspection.data } : {})}
                onSchemaSaved={(saved) => {
                  structureDirty.current = false;
                  refreshStructure();
                  setMessage({ ok: true, text: t('records.schemaSaved', { collection: saved }) });
                }}
                onStructureDirty={(dirty) => {
                  structureDirty.current = dirty;
                }}
                onImport={() => current.kind === 'table' && setImportFor(current.name)}
                onDelete={() => {
                  if (current.kind !== 'table') return;
                  const row = collections.find((c) => c.collection === current.name);
                  if (row) setDeleteFor(row);
                }}
                onDeselect={() => setSelected(null)}
                onMessage={(text, ok) => setMessage({ ok, text })}
                takenNames={takenNames}
                onRestored={(name) => selectTable(name)}
                onOpenTable={(name) => selectTable(name)}
                onOpenSnapshot={(id) =>
                  setSelected({
                    kind: 'snapshot',
                    id,
                    collection: '',
                    reason: 'backup',
                    rowCount: 0,
                    fieldCount: 0,
                    createdBy: null,
                    createdAt: '',
                    expiresAt: '',
                  })
                }
                onTransfer={(connectorId, source) => setTransfer({ connectorId, source })}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center rounded border border-dashed border-edge p-4 text-center text-sm text-content-subtle">
                {t('database.pickObject')}
                <DemoDatenBox appId={appId} onMessage={(text, ok) => setMessage({ ok, text })} />
              </div>
            )}
          </main>
        </div>
      </div>

      {schemaFor !== null && (
        <SchemaEditorDialog
          appId={appId}
          {...(params.appSlug ? { appSlug: params.appSlug } : {})}
          collection={schemaFor}
          recordCount={collections.find((c) => c.collection === schemaFor)?.count ?? 0}
          focus={schemaFocus}
          onClose={() => {
            setSchemaFor(null);
            setSchemaFocus(null);
          }}
          onSaved={(saved) => {
            refreshStructure();
            selectTable(saved);
            // Came from a finding: say where to continue — the page editor is another
            // window and re-checks when switching back.
            setMessage({
              ok: true,
              text: schemaFocus
                ? t('records.schemaSavedFromPage', { collection: saved })
                : t('records.schemaSaved', { collection: saved }),
            });
          }}
          onMessage={(text, ok) => setMessage({ ok, text })}
        />
      )}

      {importFor !== null && (
        <RecordImportModal
          appId={appId}
          collection={importFor}
          onDone={(res) => {
            // The feedback names what happened — “142 importiert” (142 imported) conceals whether the
            // stock grew or was replaced (ADR 0077).
            const summary =
              res.mode === 'replace'
                ? t('records.importDoneReplace', { count: res.count, removed: res.removed })
                : t('records.importDoneUpsert', { created: res.created, updated: res.updated });
            const skipped =
              res.skipped > 0 ? ` ${t('records.importDoneSkipped', { count: res.skipped })}` : '';
            const trash = res.snapshotId !== undefined ? ` ${t('database.snapshotHint')}` : '';
            setMessage({ ok: true, text: `${summary}${skipped}${trash}` });
            void qc.invalidateQueries({ queryKey: ['record-preview', appId, res.collection] });
            refreshStructure();
            selectTable(res.collection);
            setImportFor(null);
          }}
          onClose={() => setImportFor(null)}
        />
      )}

      {transfer !== null && (
        <TransferDialog
          appId={appId}
          connectorId={transfer.connectorId}
          source={transfer.source}
          tables={collections.map((c) => c.collection)}
          onDone={(res, schedule, scheduleError) => {
            refreshStructure();
            const parts = [
              t('database.transferDone', {
                collection: res.collection,
                created: res.created,
                updated: res.updated,
              }),
              res.skipped > 0 ? t('records.importDoneSkipped', { count: res.skipped }) : '',
              res.snapshotId !== undefined ? t('database.snapshotHint') : '',
              schedule ? t('database.schedule.created', { name: schedule.name }) : '',
              scheduleError ? t('database.schedule.failed', { error: scheduleError }) : '',
            ].filter(Boolean);
            // The import holds; if only the schedule failed, the message should not hide that.
            setMessage({ ok: !scheduleError, text: parts.join(' ') });
            selectTable(res.collection);
            setTransfer(null);
          }}
          onClose={() => setTransfer(null)}
        />
      )}

      {deleteFor !== null && (
        <TableDeleteDialog
          appId={appId}
          collection={deleteFor.collection}
          recordCount={deleteFor.count}
          hasSchema={deleteFor.hasSchema}
          onDeleted={(res) => {
            setMessage({
              ok: true,
              text: `${t('records.deleteDone', {
                collection: deleteFor.collection,
                count: res.deletedRecords,
              })}${res.snapshotId !== undefined ? ` ${t('database.snapshotHint')}` : ''}`,
            });
            refreshStructure();
            if (current?.kind === 'table' && current.name === deleteFor.collection) {
              setSelected(null);
            }
            setDeleteFor(null);
          }}
          onClose={() => setDeleteFor(null)}
        />
      )}
    </AdminPageShell>
  );
}
