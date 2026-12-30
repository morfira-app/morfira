import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type {
  CheckedColumn,
  CollectionSchemaRef,
  RowPersonRule,
  SchemaFieldRef,
} from '@morfira/builder-shared';
import { tableWriteCollection } from '../../elements/table/builtin-actions.js';
import { api } from '../../../lib/api-client.js';
import { useEditorStore } from '../editor-store.js';

/** A column as configured on the selected table element (subset used by the editors). */
export interface TableColumnRef {
  field: string;
  title?: string;
}

/** Action list item from `GET /api/admin/apps/:appId/actions`. */
export interface ActionRef {
  id: number;
  name: string;
}

/** Only the part of the table configuration that the save check needs. */
interface EditingConfigRef {
  options?: { editing?: { saveActionId?: number; saveBuiltin?: string } };
}

/**
 * Does this table configuration carry a save target for the cell edit?
 *
 * The table never writes by itself (ADR 0013): a cell edit runs via an action — either
 * a self-built one (`saveActionId`) or the standard action "Änderung speichern" (save change)
 * (`saveBuiltin`, actionless record-store path, ADR 0070). If both are missing, every column marked
 * editable stays read-only in the running page.
 */
export function hasSaveTarget(config: unknown): boolean {
  const editing = (config as EditingConfigRef | undefined)?.options?.editing;
  if (typeof editing?.saveBuiltin === 'string' && editing.saveBuiltin.length > 0) return true;
  return typeof editing?.saveActionId === 'number' && editing.saveActionId > 0;
}

/**
 * Does the chosen table element have a save target under "Bearbeitung" (editing)? The column editor says
 * so instead of letting the user set an ineffective checkmark.
 */
export function useHasSaveAction(): boolean {
  const { selectedElementId, elements } = useEditorStore();
  const selected = elements.find((e) => e.id === selectedElementId);
  return hasSaveTarget(selected?.config);
}

/**
 * The table the chosen element writes to: that of the `record` data source, for SQL & co.
 * the target table chosen under "Bearbeitung" (editing; ADR 0228) — empty with neither. The
 * standard actions write into the app record store; without this target they are ineffective, and
 * the picker says so on the spot. The same rule as at runtime (`tableWriteCollection`).
 */
export function useTableCollection(): string {
  const { selectedElementId, elements } = useEditorStore();
  const selected = elements.find((e) => e.id === selectedElementId);
  const editing = (selected?.config as EditingTargetRef | undefined)?.options?.editing;
  return tableWriteCollection(selected?.data_source, editing);
}

/** Only the part of the table configuration that carries the write target. */
interface EditingTargetRef {
  options?: { editing?: { targetCollection?: string } };
}

/**
 * Does the chosen element read from a `record` source? Then its table is the write target, and
 * an own target table would be a setting leading nowhere — the editor does not even offer it.
 */
export function useReadsFromRecordSource(): boolean {
  const { selectedElementId, elements } = useEditorStore();
  return elements.find((e) => e.id === selectedElementId)?.data_source?.type === 'record';
}

/**
 * The SQL text of the data source of the chosen element — empty for any other source and for a
 * query via an external connection (whose rows do not belong to the data model of the app).
 */
export function useLocalSqlQuery(): string {
  const { selectedElementId, elements } = useEditorStore();
  const ds = elements.find((e) => e.id === selectedElementId)?.data_source;
  if (ds?.type !== 'sql' || ds.connectionId) return '';
  return (ds.query ?? '').trim();
}

/**
 * Columns of the currently selected table element, read live from the editor store.
 * Lets the structured editors offer column dropdowns instead of free-text field names.
 */
export function useTableColumns(): TableColumnRef[] {
  const { selectedElementId, elements } = useEditorStore();
  const selected = elements.find((e) => e.id === selectedElementId);
  const columns = (selected?.config as { columns?: unknown } | undefined)?.columns;
  if (!Array.isArray(columns)) return [];
  return columns
    .filter((c): c is TableColumnRef => !!c && typeof (c as TableColumnRef).field === 'string')
    .map((c) => ({ field: c.field, ...(c.title ? { title: c.title } : {}) }));
}

/**
 * The columns of the chosen element **with** their edit defaults and their visibility —
 * the input of the creation check. `useTableColumns` deliberately returns only field+title (it feeds
 * selection fields); here the whole column is needed.
 */
export function useCheckedColumns(): CheckedColumn[] {
  const { selectedElementId, elements } = useEditorStore();
  const selected = elements.find((e) => e.id === selectedElementId);
  const columns = (selected?.config as { columns?: unknown } | undefined)?.columns;
  if (!Array.isArray(columns)) return [];
  return columns.filter(
    (c): c is CheckedColumn => !!c && typeof (c as CheckedColumn).field === 'string'
  );
}

/**
 * The data model of the table the chosen element writes to (`useTableCollection`) —
 * the basis of the check "can an entry arise this way at all?". Without a write target or without a
 * stored model the result is `undefined`; both are permissible, the check is then
 * leaner.
 */
export function useCollectionSchema(): CollectionSchemaRef | undefined {
  const collection = useTableCollection();
  const data = useRecordSchemas(collection !== '');
  const found = data?.find((s) => s.collection === collection);
  if (!found) return undefined;
  return {
    fields: found.fields ?? [],
    ...(found.keyField ? { keyField: found.keyField } : {}),
    ...(found.rowAccess ? { rowAccess: found.rowAccess } : {}),
  };
}

/**
 * A schema as `GET /api/admin/apps/:appId/records/schemas?foreign=1` delivers it. Tables of other
 * apps (via a release, ADR 0236) are named qualified and state owner and kind of access.
 */
export interface StoredCollectionSchema {
  collection: string;
  fields?: SchemaFieldRef[];
  keyField?: string;
  /** Who sees and changes which rows (ADR 0625). */
  rowAccess?: RowPersonRule;
  ownerAppName?: string;
  access?: 'read' | 'write';
  /** Per field the derived column (`deriveColumn`, ADR 0080/0200). */
  columns?: Array<Record<string, unknown> & { field?: string }>;
}

/** The data model does not change by the second — as with the data source fields. */
const SCHEMA_STALE_TIME = 60_000;

/**
 * The data models of the app — one query, one cache for creation check, target table choice and the
 * UI linter in the problems panel (ADR 0486).
 */
export function useRecordSchemas(enabled: boolean): StoredCollectionSchema[] | undefined {
  const { appId } = useEditorStore();
  const { data } = useQuery({
    queryKey: ['record-schemas', appId, 'foreign'],
    queryFn: () =>
      api.get<{ data: StoredCollectionSchema[] }>(
        `/api/admin/apps/${appId}/records/schemas?foreign=1`
      ),
    select: (r) => r.data,
    enabled: appId !== null && enabled,
    staleTime: SCHEMA_STALE_TIME,
    // "Im Datenmodell klären" (clarify in the data model) opens the data model editor in a new window (ADR 0258); whoever
    // comes back should see the check against the new state, not against the one from a minute ago.
    refetchOnWindowFocus: 'always',
    retry: false,
  });
  return data;
}

/**
 * The columns of the write table derived from the data model — template when a way of the
 * creation check creates a column (ADR 0258). The same derivation as "Spalten aus Tabelle lesen" (read columns from table).
 */
export function useDerivedColumns(): Array<Record<string, unknown> & { field: string }> {
  const collection = useTableCollection();
  const data = useRecordSchemas(collection !== '');
  const found = data?.find((s) => s.collection === collection);
  return (found?.columns ?? []).filter(
    (c): c is Record<string, unknown> & { field: string } => typeof c.field === 'string'
  );
}

/**
 * The tables of the app, to choose as the write target (ADR 0228). Since ADR 0211 every table has a
 * data model — the list of models is the list of tables.
 */
export function useAppCollections(enabled: boolean): string[] | undefined {
  return useRecordSchemas(enabled)
    ?.map((s) => s.collection)
    .sort((a, b) => a.localeCompare(b));
}

/** Selection of a table: the own ones and — grouped by app — the released foreign ones. */
export interface CollectionChoices {
  own: string[];
  foreign: Array<{ app: string; collections: string[] }>;
}

/**
 * The tables to choose from (ADR 0236): own ones, plus those of other apps with a matching release — for
 * writing only where it allows `schreiben` (write). `undefined` while the list loads.
 */
export function useCollectionChoices(
  enabled: boolean,
  access: 'read' | 'write'
): CollectionChoices | undefined {
  const data = useRecordSchemas(enabled);
  return useMemo(() => {
    if (!data) return undefined;
    const own = data
      .filter((s) => !s.ownerAppName)
      .map((s) => s.collection)
      .sort((a, b) => a.localeCompare(b));
    const byApp = new Map<string, string[]>();
    for (const s of data) {
      if (!s.ownerAppName || (access === 'write' && s.access !== 'write')) continue;
      byApp.set(s.ownerAppName, [...(byApp.get(s.ownerAppName) ?? []), s.collection]);
    }
    return {
      own,
      foreign: [...byApp].map(([app, collections]) => ({ app, collections })),
    };
  }, [data, access]);
}

/** The app's actions for the action picker; shares the ActionManagerBar query cache. */
export function useAppActions(): { actions: ActionRef[]; isLoading: boolean } {
  const { appId } = useEditorStore();
  const { data, isLoading } = useQuery({
    queryKey: ['admin-actions', appId],
    queryFn: () => api.get<{ data: ActionRef[] }>(`/api/admin/apps/${appId}/actions`),
    select: (r) => r.data,
    enabled: appId !== null,
  });
  return { actions: data ?? [], isLoading };
}

/** Name + description of a stored calculation rule (selection of the function column). */
export interface JsFunctionRef {
  name: string;
  description?: string | null;
  is_active?: boolean;
}

/**
 * The stored calculation rules of this app (ADR 0068/0073). Only **active** ones are selectable —
 * a deactivated rule does not calculate at runtime, and the editor should not offer
 * what would stay empty anyway.
 */
export function useAppJsFunctions(): { functions: JsFunctionRef[]; isLoading: boolean } {
  const { appId } = useEditorStore();
  const { data, isLoading } = useQuery({
    queryKey: ['admin-js-functions', appId],
    queryFn: () => api.get<{ data: JsFunctionRef[] }>(`/api/admin/apps/${appId}/js-functions`),
    select: (r) => r.data.filter((f) => f.is_active !== false),
    enabled: appId !== null,
  });
  return { functions: data ?? [], isLoading };
}
