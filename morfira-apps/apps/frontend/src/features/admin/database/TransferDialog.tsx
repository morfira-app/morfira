import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import type {
  CollectionSchemaInput,
  DbTransferSource,
  RecordField,
  RecordFieldType,
} from '@morfira/zod-schemas';

import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import PreviewTable from './PreviewTable.js';

/** Response of `POST …/db/transfer/preview` (ADR 0233). */
interface TransferPreview {
  connector: { id: number; name: string };
  total: number;
  columns: Array<{ column: string; sourceType: string | null; fieldType: RecordFieldType }>;
  target: { collection: string; exists: boolean; schema: CollectionSchemaInput };
  mapping: Array<{ column: string; field: string }>;
  keyColumn: string | null;
  sample: Array<Record<string, unknown>>;
  issues: Array<{
    field: string;
    column: string;
    kind: 'invalid' | 'precision';
    count: number;
    example: string;
  }>;
  withoutKey: number;
  duplicateKeys: number;
  keyCandidates: string[];
}

interface TransferResult {
  collection: string;
  tableCreated: boolean;
  created: number;
  updated: number;
  skipped: number;
  removed: number;
  snapshotId?: number;
}

/** One row of the mapping for a **new** table: import?, field name, type. */
interface NewFieldRow {
  column: string;
  include: boolean;
  name: string;
  type: RecordFieldType;
  label?: string;
}

const FIELD_TYPES: RecordFieldType[] = ['text', 'number', 'boolean', 'date', 'datetime'];

/** Schedules for “regelmäßig abgleichen” (sync regularly) (ADR 0242) — finer to change in the workflow editor. */
const SCHEDULES = [
  { key: 'hourly', cron: '0 * * * *' },
  { key: 'daily', cron: '0 2 * * *' },
  { key: 'workdays', cron: '0 6 * * 1-5' },
  { key: 'weekly', cron: '0 2 * * 1' },
] as const;

interface Props {
  appId: number;
  connectorId: number;
  source: DbTransferSource;
  /** Tables of the app — target “existing table”. */
  tables: string[];
  /**
   * `schedule`: the sync workflow that was created, if “regelmäßig abgleichen” (sync regularly) was chosen;
   * `scheduleError`: it could not be created (the import itself holds anyway).
   */
  onDone: (
    result: TransferResult,
    schedule?: { id: number; name: string },
    scheduleError?: string
  ) => void;
  onClose: () => void;
}

const input =
  'rounded border border-edge bg-surface px-2 py-1 text-sm text-content disabled:opacity-50';

/**
 * Import from an external database: choose a target (new
 * or existing table), map columns, choose a key, check, import. “Prüfen” (check) sends
 * the settings to the server and has the same field check run that will write later — the
 * preview promises nothing that the writing does not hold.
 */
export default function TransferDialog({
  appId,
  connectorId,
  source,
  tables,
  onDone,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [preview, setPreview] = useState<TransferPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [targetKind, setTargetKind] = useState<'new' | 'existing'>('new');
  const [newName, setNewName] = useState('');
  // If a table with the same name as the source already exists, it is the obvious target.
  const [existingName, setExistingName] = useState(() => {
    const same = source.kind === 'table' ? source.name.toLowerCase() : '';
    return tables.includes(same) ? same : (tables[0] ?? '');
  });
  const [newFields, setNewFields] = useState<NewFieldRow[]>([]);
  const [existingMapping, setExistingMapping] = useState<Record<string, string>>({});
  const [keyColumn, setKeyColumn] = useState<string>('');
  const [mode, setMode] = useState<'upsert' | 'replace'>('upsert');
  const [scheduleOn, setScheduleOn] = useState(false);
  const [scheduleCron, setScheduleCron] = useState<string>(SCHEDULES[1].cron);
  const [scheduleName, setScheduleName] = useState('');

  const collection = targetKind === 'new' ? newName.trim() : existingName;

  /** The current settings as data model + mapping (for checking and importing). */
  const settings = useMemo(() => {
    if (targetKind === 'new') {
      const rows = newFields.filter((f) => f.include && f.name.trim());
      const fields: RecordField[] = rows.map((f) => ({
        name: f.name.trim(),
        type: f.type,
        ...(f.label ? { label: f.label } : {}),
      }));
      const keyRow = rows.find((f) => f.column === keyColumn);
      return {
        create: { fields, ...(keyRow ? { keyField: keyRow.name.trim() } : {}) },
        mapping: rows.map((f) => ({ column: f.column, field: f.name.trim() })),
      };
    }
    return {
      mapping: Object.entries(existingMapping)
        .filter(([, field]) => field)
        .map(([column, field]) => ({ column, field })),
    };
  }, [targetKind, newFields, existingMapping, keyColumn]);

  const loadPreview = useMutation({
    mutationFn: (opts: { initial: boolean }) =>
      api.post<{ data: TransferPreview }>(`/api/admin/apps/${appId}/db/transfer/preview`, {
        connectorId,
        source,
        ...(targetKind === 'existing' && existingName ? { collection: existingName } : {}),
        ...(opts.initial
          ? {}
          : {
              ...(settings.create ? { create: settings.create } : {}),
              mapping: settings.mapping,
              keyColumn: keyColumn || null,
            }),
      }),
    onSuccess: (res, opts) => {
      setError(null);
      const p = res.data;
      setPreview(p);
      if (!opts.initial) return;
      // First answer (or target change): accept the suggestion.
      setKeyColumn(p.keyColumn ?? '');
      if (p.target.exists) {
        setExistingMapping(Object.fromEntries(p.mapping.map((m) => [m.column, m.field])));
      } else {
        setNewName((n) => n || p.target.collection);
        const byColumn = new Map(p.mapping.map((m) => [m.column, m.field]));
        const fieldByName = new Map(p.target.schema.fields.map((f) => [f.name, f]));
        setNewFields(
          p.columns.map((c) => {
            const name = byColumn.get(c.column) ?? '';
            const f = fieldByName.get(name);
            return {
              column: c.column,
              include: true,
              name,
              type: f?.type ?? c.fieldType,
              ...(f?.label ? { label: f.label } : {}),
            };
          })
        );
      }
    },
    onError: (err: unknown) => setError(apiErrorLine(err, t)),
  });

  // On opening and on every target change: a fresh suggestion.
  useEffect(() => {
    loadPreview.mutate({ initial: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- propose again only when the target changes
  }, [targetKind, existingName]);

  const effectiveMode = targetKind === 'new' ? 'upsert' : mode;
  // An unattended sync without a key would double the data on every run.
  const canSchedule = Boolean(keyColumn) || effectiveMode === 'replace';
  const sourceName =
    source.kind === 'table' ? `${source.schema ? `${source.schema}.` : ''}${source.name}` : '';
  const defaultScheduleName = `${t('database.schedule.defaultName', { collection: collection || '…' })}`;

  const run = useMutation({
    mutationFn: async () => {
      const res = await api.post<{ data: TransferResult }>(`/api/admin/apps/${appId}/db/transfer`, {
        connectorId,
        source,
        collection,
        ...(settings.create ? { create: settings.create } : {}),
        mapping: settings.mapping,
        ...(keyColumn ? { keyColumn } : {}),
        mode: effectiveMode,
      });
      if (!scheduleOn || !canSchedule) return { res };
      // Only after the first import: the table certainly exists now, and the settings have
      // run successfully once. If creating fails, the import stays valid.
      try {
        const sched = await api.post<{ data: { id: number; name: string } }>(
          `/api/admin/apps/${appId}/db/transfer/schedule`,
          {
            connectorId,
            source,
            collection,
            mapping: settings.mapping,
            ...(keyColumn ? { keyColumn } : {}),
            mode: effectiveMode,
            name: scheduleName.trim() || defaultScheduleName,
            cronExpression: scheduleCron,
          }
        );
        return { res, schedule: sched.data };
      } catch (err) {
        return { res, scheduleError: apiErrorLine(err, t) };
      }
    },
    onSuccess: ({ res, schedule, scheduleError }) => {
      void qc.invalidateQueries({ queryKey: ['database-transfer-schedules', appId] });
      void qc.invalidateQueries({ queryKey: ['admin-records-collections', appId] });
      void qc.invalidateQueries({ queryKey: ['admin-records-schemas', appId] });
      void qc.invalidateQueries({ queryKey: ['database-introspection'] });
      void qc.invalidateQueries({ queryKey: ['database-snapshots', appId] });
      void qc.invalidateQueries({ queryKey: ['record-preview', appId, res.data.collection] });
      onDone(res.data, schedule, scheduleError);
    },
    onError: (err: unknown) => setError(apiErrorLine(err, t)),
  });

  const existingFields = preview?.target.exists ? preview.target.schema.fields : [];
  const busy = loadPreview.isPending || run.isPending;
  const canRun = collection.length > 0 && settings.mapping.length > 0 && !busy;
  const sourceLabel = source.kind === 'table' ? sourceName : t('database.transferQuery');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-lg border border-edge bg-surface shadow-xl"
        data-testid="database-transfer"
      >
        <header className="flex items-center gap-2 border-b border-edge px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-semibold text-content">
              {t('database.transferTitle', {
                source: sourceLabel,
                connector: preview?.connector.name ?? '…',
              })}
            </h2>
            {preview && (
              <p className="text-xs text-content-subtle">
                {t('database.transferTotal', { count: preview.total })}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="rounded p-1 text-content-muted hover:bg-surface-muted"
          >
            <X size={16} />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-auto px-4 py-3 text-sm">
          {/* Target */}
          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold uppercase text-content-subtle">
              {t('database.transferTarget')}
            </legend>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                checked={targetKind === 'new'}
                onChange={() => setTargetKind('new')}
              />
              {t('database.transferNew')}
              <input
                data-testid="database-transfer-name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                disabled={targetKind !== 'new'}
                className={`${input} w-64 font-mono`}
              />
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                checked={targetKind === 'existing'}
                onChange={() => setTargetKind('existing')}
                disabled={tables.length === 0}
              />
              {t('database.transferExisting')}
              <select
                value={existingName}
                onChange={(e) => setExistingName(e.target.value)}
                disabled={targetKind !== 'existing'}
                className={`${input} w-64 font-mono`}
              >
                {tables.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </fieldset>

          {/* Columns */}
          {preview && (
            <table className="w-full border-collapse" data-testid="database-transfer-columns">
              <thead>
                <tr className="border-b border-edge text-left text-xs uppercase text-content-subtle">
                  <th className="px-2 py-1">{t('database.transferColumn')}</th>
                  <th className="px-2 py-1">{t('database.transferSourceType')}</th>
                  <th className="px-2 py-1">{t('database.transferField')}</th>
                  {targetKind === 'new' && <th className="px-2 py-1">{t('database.colType')}</th>}
                </tr>
              </thead>
              <tbody>
                {preview.columns.map((c) => {
                  const row = newFields.find((f) => f.column === c.column);
                  return (
                    <tr key={c.column} className="border-b border-edge last:border-b-0">
                      <td className="px-2 py-1 font-mono text-content">{c.column}</td>
                      <td className="px-2 py-1 font-mono text-xs text-content-faint">
                        {c.sourceType ?? '—'}
                      </td>
                      {targetKind === 'new' && row ? (
                        <>
                          <td className="px-2 py-1">
                            <span className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={row.include}
                                aria-label={t('database.transferInclude', { column: c.column })}
                                onChange={(e) =>
                                  setNewFields((all) =>
                                    all.map((f) =>
                                      f.column === c.column
                                        ? { ...f, include: e.target.checked }
                                        : f
                                    )
                                  )
                                }
                              />
                              <input
                                value={row.name}
                                disabled={!row.include}
                                onChange={(e) =>
                                  setNewFields((all) =>
                                    all.map((f) =>
                                      f.column === c.column ? { ...f, name: e.target.value } : f
                                    )
                                  )
                                }
                                className={`${input} w-48 font-mono`}
                              />
                            </span>
                          </td>
                          <td className="px-2 py-1">
                            <select
                              value={row.type}
                              disabled={!row.include}
                              onChange={(e) =>
                                setNewFields((all) =>
                                  all.map((f) =>
                                    f.column === c.column
                                      ? { ...f, type: e.target.value as RecordFieldType }
                                      : f
                                  )
                                )
                              }
                              className={input}
                            >
                              {FIELD_TYPES.map((ft) => (
                                <option key={ft} value={ft}>
                                  {ft}
                                </option>
                              ))}
                            </select>
                          </td>
                        </>
                      ) : (
                        <td className="px-2 py-1">
                          <select
                            value={existingMapping[c.column] ?? ''}
                            onChange={(e) =>
                              setExistingMapping((m) => ({ ...m, [c.column]: e.target.value }))
                            }
                            className={`${input} w-56 font-mono`}
                          >
                            <option value="">{t('database.transferSkip')}</option>
                            {existingFields.map((f) => (
                              <option key={f.name} value={f.name}>
                                {f.name}
                              </option>
                            ))}
                          </select>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {/* Key and mode */}
          {preview && (
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2">
                <span className="text-xs text-content-muted">{t('database.transferKey')}</span>
                <select
                  data-testid="database-transfer-key"
                  value={keyColumn}
                  onChange={(e) => setKeyColumn(e.target.value)}
                  className={`${input} font-mono`}
                >
                  <option value="">{t('database.transferNoKey')}</option>
                  {preview.columns.map((c) => (
                    <option
                      key={c.column}
                      value={c.column}
                      disabled={!preview.keyCandidates.includes(c.column)}
                    >
                      {c.column}
                      {preview.keyCandidates.includes(c.column)
                        ? ''
                        : ` (${t('database.transferKeyUnfit')})`}
                    </option>
                  ))}
                </select>
              </label>
              {targetKind === 'existing' && (
                <label className="flex items-center gap-2">
                  <span className="text-xs text-content-muted">{t('database.transferMode')}</span>
                  <select
                    value={mode}
                    onChange={(e) => setMode(e.target.value as 'upsert' | 'replace')}
                    className={input}
                  >
                    <option value="upsert">{t('database.transferModeUpsert')}</option>
                    <option value="replace">{t('database.transferModeReplace')}</option>
                  </select>
                </label>
              )}
            </div>
          )}
          {!keyColumn && preview && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              {t('database.transferNoKeyHint')}
            </p>
          )}

          {/* Findings */}
          {preview &&
            (preview.issues.length > 0 || preview.withoutKey > 0 || preview.duplicateKeys > 0) && (
              <ul
                className="space-y-1 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                data-testid="database-transfer-issues"
              >
                {preview.issues.map((i) => (
                  <li key={`${i.field}:${i.kind}`}>
                    {t(`database.transferIssue.${i.kind}`, {
                      count: i.count,
                      field: i.field,
                      example: i.example,
                    })}
                  </li>
                ))}
                {preview.withoutKey > 0 && (
                  <li>{t('database.transferWithoutKey', { count: preview.withoutKey })}</li>
                )}
                {preview.duplicateKeys > 0 && (
                  <li>{t('database.transferDuplicateKeys', { count: preview.duplicateKeys })}</li>
                )}
              </ul>
            )}

          {/* First rows of the source */}
          {preview && (
            <div>
              <h3 className="mb-1 text-xs font-semibold uppercase text-content-subtle">
                {t('database.transferSample')}
              </h3>
              <PreviewTable rows={preview.sample} />
            </div>
          )}
          {/* Sync regularly (ADR 0242) */}
          {preview && (
            <div
              className="space-y-2 rounded border border-edge px-3 py-2"
              data-testid="database-transfer-schedule"
            >
              <label className="flex items-center gap-2 text-sm text-content">
                <input
                  type="checkbox"
                  checked={scheduleOn && canSchedule}
                  disabled={!canSchedule}
                  onChange={(e) => setScheduleOn(e.target.checked)}
                  data-testid="database-transfer-schedule-on"
                />
                {t('database.schedule.toggle')}
              </label>
              {!canSchedule && (
                <p className="text-xs text-content-faint">{t('database.schedule.needsKey')}</p>
              )}
              {scheduleOn && canSchedule && (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={scheduleCron}
                    onChange={(e) => setScheduleCron(e.target.value)}
                    className={input}
                    data-testid="database-transfer-schedule-cron"
                  >
                    {SCHEDULES.map((p) => (
                      <option key={p.key} value={p.cron}>
                        {t(`database.schedule.preset.${p.key}`)}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={scheduleName}
                    onChange={(e) => setScheduleName(e.target.value)}
                    placeholder={defaultScheduleName}
                    aria-label={t('database.schedule.name')}
                    className={`${input} min-w-0 flex-1`}
                    data-testid="database-transfer-schedule-name"
                  />
                  <p className="basis-full text-xs text-content-faint">
                    {t('database.schedule.hint')}
                  </p>
                </div>
              )}
            </div>
          )}
          {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-edge px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded px-3 py-1.5 text-sm text-content-muted hover:bg-surface-muted"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={() => loadPreview.mutate({ initial: false })}
            disabled={busy || !preview}
            data-testid="database-transfer-check"
            className="rounded border border-edge px-3 py-1.5 text-sm text-content hover:bg-surface-muted disabled:opacity-50"
          >
            {t('database.transferCheck')}
          </button>
          <button
            type="button"
            onClick={() => run.mutate()}
            disabled={!canRun}
            data-testid="database-transfer-run"
            className="rounded bg-blue-600 px-3 py-1.5 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {run.isPending ? t('database.transferRunning') : t('database.transferRun')}
          </button>
        </footer>
      </div>
    </div>
  );
}
