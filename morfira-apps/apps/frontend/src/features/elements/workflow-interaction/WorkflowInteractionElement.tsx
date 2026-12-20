import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isTaskFileRef, type TaskFileRef } from '@morfira/builder-shared';
import { api, ApiClientError } from '../../../lib/api-client.js';
import { saveBlob } from '../../../lib/save-blob.js';
import { usePageContext } from '../../page-context/use-page-context.js';
import { useAuthStore } from '../../../stores/auth-store.js';
import { blankRow, type GridRow, type InteractionColumn } from './interaction-grid.js';
import {
  cellMark,
  clearMarks,
  commentMissing,
  fieldMark,
  isOverdue,
  fileLabel,
  initialValues,
  marksFromServer,
  validateTask,
  valuesToSend,
  withoutMark,
  type TaskFieldView,
  type TaskViewData,
} from './task-form.js';
import type { ElementProps } from '../registry.js';
import { useEigeneKarte } from '../abschnitt.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import { useFormatLocale } from '../../../lib/format-locale.js';
import { useErrorLine } from '../../../lib/use-error-line.js';

interface WorkflowInteractionConfig {
  title?: string;
  emptyText?: string;
  confirm?: boolean;
  /** Read-only page (ADR 0335): show the task, do not edit, do not approve. */
  readOnly?: boolean;
  /** Fields whose value another element of this page supplies: `{ "<field>": "<ref_name>" }`. */
  fieldRefs?: Record<string, string>;
}

const inputCls =
  'w-full px-1.5 py-0.5 text-xs border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100 focus:outline-none focus:ring-1 focus:ring-blue-400';
const errCls = ' border-red-400 ring-1 ring-red-300';

/**
 * The page of a task (`user_interaction`, ADR
 * 0037/0415): loads the fields of the contract via `?runId=` (`GET …/task`) and presents them —
 * view, change, fill in, upload files, edit grids. **Zwischenspeichern** (save draft) writes the
 * draft, **Freigeben** (approve) or **Zurückgeben** (return) continues the run. A step without a
 * contract appears as one grid as before. Fields from `fieldRefs` are taken by the element from
 * other elements of the page; the check against the contract is in any case done by the server.
 */
export default function WorkflowInteractionElement({ element, appId }: ElementProps) {
  // The card of its own — from look generation 2 from the tokens of the section card (ADR 0479).
  const karte = useEigeneKarte(element);
  const { t } = useTranslation();
  const fehlerZeile = useErrorLine();
  const { locale } = useFormatLocale();
  const confirm = useConfirm();
  const ctx = usePageContext();
  const ich = useAuthStore((st) => st.user?.username ?? '');
  const cfg = element.config as unknown as WorkflowInteractionConfig;
  const fieldRefs = cfg.fieldRefs && typeof cfg.fieldRefs === 'object' ? cfg.fieldRefs : {};

  const runId = Number(new URLSearchParams(window.location.search).get('runId')) || null;

  const [data, setData] = useState<TaskViewData | null>(null);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const canAct = Boolean(data?.canAct) && cfg.readOnly !== true;
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Separate from the load error: an error on submit must not hide the form (ADR 0413).
  const [actionError, setActionError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [done, setDone] = useState<'released' | 'rejected' | null>(null);
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const [comment, setComment] = useState('');
  // Stable row identifiers per grid, so that React removes the right row on delete.
  const ridRef = useRef(0);
  const [rids, setRids] = useState<Record<string, number[]>>({});

  const base = `/api/apps/${appId}/workflow-runs/${runId}`;

  const fetchData = useCallback(async () => {
    if (!runId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ data: TaskViewData }>(
        `/api/apps/${appId}/workflow-runs/${runId}/task`
      );
      setData(res.data);
      const init = initialValues(res.data.fields);
      setValues(init);
      const r: Record<string, number[]> = {};
      for (const f of res.data.fields) {
        if (f.type === 'rows') {
          const rows = Array.isArray(f.value) ? f.value : [];
          r[f.key] = rows.map(() => ridRef.current++);
        }
      }
      setRids(r);
      setDone(null);
      setActionError(null);
      setInvalid(new Set());
    } catch (err) {
      setError(fehlerZeile(err));
    } finally {
      setLoading(false);
    }
  }, [appId, runId, fehlerZeile]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  const setValue = (key: string, v: unknown) => {
    setValues((prev) => ({ ...prev, [key]: v }));
    // A corrected field loses its red marking at once, not only on the next submit.
    setInvalid((prev) => clearMarks(prev, key));
  };
  const rowsOf = (key: string): GridRow[] =>
    Array.isArray(values[key]) ? (values[key] as GridRow[]) : [];
  const setCell = (key: string, i: number, col: string, v: unknown) =>
    setValue(
      key,
      rowsOf(key).map((r, j) => (j === i ? { ...r, [col]: v } : r))
    );
  const addRow = (f: TaskFieldView) => {
    setValue(f.key, [...rowsOf(f.key), blankRow(f.resolvedColumns ?? [])]);
    setRids((p) => ({ ...p, [f.key]: [...(p[f.key] ?? []), ridRef.current++] }));
  };
  const deleteRow = (key: string, i: number) => {
    setValue(
      key,
      rowsOf(key).filter((_, j) => j !== i)
    );
    setRids((p) => ({ ...p, [key]: (p[key] ?? []).filter((_, j) => j !== i) }));
  };

  /** Values for submitting — fields from other elements fresh from the page. */
  const collectValues = (): Record<string, unknown> => {
    if (!data) return {};
    const merged = { ...values };
    const tree = ctx.getTree();
    for (const [feld, ref] of Object.entries(fieldRefs)) {
      if (data.fields.some((f) => f.key === feld && f.mode !== 'show')) {
        merged[feld] = tree.page.elements[ref]?.value ?? null;
      }
    }
    return valuesToSend(data.fields, merged);
  };

  /** Message of a failed submit; the server itself marks the objected places. */
  const serverError = (err: unknown): string => {
    if (err instanceof ApiClientError && err.code === 'INTERACTION_INVALID') {
      setInvalid(marksFromServer(err.details));
      return t('element.workflowInteraction.serverInvalid');
    }
    return fehlerZeile(err);
  };

  const saveDraft = async () => {
    if (!data || !runId) return;
    setBusy(true);
    setActionError(null);
    try {
      const res = await api.post<{ data: { savedAt: string } }>(`${base}/task`, {
        values: collectValues(),
      });
      setSavedAt(res.data.savedAt);
    } catch (err) {
      setActionError(serverError(err));
    } finally {
      setBusy(false);
    }
  };

  const resume = async (decision: 'released' | 'rejected') => {
    if (!data || !runId) return;
    const out = collectValues();
    if (commentMissing(data.requireComment, decision, comment)) {
      setActionError(t('element.workflowInteraction.commentRequired'));
      return;
    }
    const marks = validateTask(data.fields, out, new Set(Object.keys(fieldRefs)), decision);
    if (marks.size > 0) {
      setInvalid(marks);
      setActionError(t('element.workflowInteraction.validationError'));
      return;
    }
    setInvalid(new Set());
    if (cfg.confirm !== false && decision === 'rejected') {
      if (!(await confirm({ text: t('element.workflowInteraction.confirmReject') }))) return;
    }
    setBusy(true);
    setActionError(null);
    try {
      await api.post(`${base}/resume`, {
        decision,
        output: { values: out },
        ...(comment.trim() ? { comment: comment.trim() } : {}),
      });
      setDone(decision);
    } catch (err) {
      setActionError(serverError(err));
    } finally {
      setBusy(false);
    }
  };

  const upload = async (key: string, file: File) => {
    setBusy(true);
    setActionError(null);
    try {
      const qs = new URLSearchParams({ field: key, filename: file.name });
      const res = await api.postFile<{ data: TaskFileRef }>(`${base}/task/files?${qs}`, file);
      setValue(key, res.data);
    } catch (err) {
      setActionError(serverError(err));
    } finally {
      setBusy(false);
    }
  };

  /** Take over or return a group task (ADR 0417). */
  const claim = async (nehmen: boolean) => {
    if (!runId) return;
    setBusy(true);
    setActionError(null);
    try {
      if (nehmen) await api.post(`${base}/task/claim`, {});
      else await api.delete(`${base}/task/claim`);
      await fetchData();
    } catch (err) {
      setActionError(serverError(err));
    } finally {
      setBusy(false);
    }
  };

  const download = async (ref: TaskFileRef) => {
    try {
      const blob = await api.getBlob(`${base}/task/files/${encodeURIComponent(ref.fileRef)}`);
      saveBlob(blob, ref.filename ?? ref.fileRef);
    } catch (err) {
      setActionError(serverError(err));
    }
  };

  const headerTitle =
    cfg.title || data?.workflowName || t('element.workflowInteraction.defaultTitle');

  return (
    <div
      className={`flex flex-col gap-2 h-full min-h-0 overflow-auto ${karte.flaeche} p-4`}
      {...karte.attribut}
    >
      <div className="flex items-center justify-between">
        <h3 className={karte.titel('text-sm font-semibold text-gray-700 dark:text-gray-200')}>
          {headerTitle}
        </h3>
        {runId && (
          <button
            onClick={() => void fetchData()}
            disabled={loading || busy}
            className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 rounded hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-50 transition-colors"
          >
            {loading
              ? t('element.workflowInteraction.loading')
              : t('element.workflowInteraction.refresh')}
          </button>
        )}
      </div>

      {!runId ? (
        <div className="text-xs text-gray-400 dark:text-gray-500 bg-gray-50 dark:bg-gray-900 border border-gray-100 dark:border-gray-700 rounded-lg p-3">
          {t('element.workflowInteraction.noRun')}
        </div>
      ) : error ? (
        <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-100 rounded-lg p-3">
          {error}
        </div>
      ) : done ? (
        <div className="text-xs text-green-700 dark:text-green-300 bg-green-50 dark:bg-green-950/40 border border-green-100 rounded-lg p-3">
          {done === 'released'
            ? t('element.workflowInteraction.releasedDone')
            : t('element.workflowInteraction.rejectedDone')}
        </div>
      ) : !data ? (
        <p className="text-xs text-gray-400 dark:text-gray-500 py-6 text-center">
          {loading ? t('element.workflowInteraction.loading') : (cfg.emptyText ?? '')}
        </p>
      ) : (
        <>
          {data.message && (
            <p className="text-sm text-gray-700 dark:text-gray-200">{data.message}</p>
          )}
          {data.hasDraft && (
            <p className="text-[11px] text-amber-600 dark:text-amber-400">
              {t('element.workflowInteraction.draftLoaded')}
            </p>
          )}
          {data.dueAt && (
            <p
              className={`text-[11px] ${
                isOverdue(data.dueAt)
                  ? 'text-red-600 dark:text-red-400 font-medium'
                  : 'text-gray-500 dark:text-gray-400'
              }`}
            >
              {t(
                isOverdue(data.dueAt)
                  ? 'element.workflowInteraction.overdueSince'
                  : 'element.workflowInteraction.dueAt',
                { date: new Date(data.dueAt).toLocaleString(locale) }
              )}
            </p>
          )}
          {data.claimedBy && data.claimedBy !== ich ? (
            <p className="text-[11px] text-amber-600 dark:text-amber-400">
              {t('element.workflowInteraction.claimedBy', { user: data.claimedBy })}
            </p>
          ) : (
            !data.canAct &&
            !data.canClaim && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400">
                {t('element.workflowInteraction.notAssigned')}
              </p>
            )
          )}
          {cfg.readOnly !== true && (data.canClaim || data.claimedBy === ich) && (
            <div className="flex items-center gap-2 text-[11px]">
              {data.claimedBy === ich ? (
                <>
                  <span className="text-gray-500 dark:text-gray-400">
                    {t('element.workflowInteraction.claimedByMe')}
                  </span>
                  <button
                    type="button"
                    onClick={() => void claim(false)}
                    disabled={busy}
                    className="text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50"
                  >
                    {t('element.workflowInteraction.releaseClaim')}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => void claim(true)}
                  disabled={busy}
                  data-testid="task-claim"
                  className="px-2 py-1 rounded bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/40 disabled:opacity-50"
                >
                  {t('element.workflowInteraction.claim')}
                </button>
              )}
            </div>
          )}

          <div className="flex flex-col gap-3" data-testid="task-fields">
            {data.fields
              .filter((f) => !(f.mode !== 'show' && fieldRefs[f.key]))
              .map((f) => {
                const editable = f.mode !== 'show' && canAct;
                const label = data.contract ? (
                  <span className="text-xs font-medium text-gray-600 dark:text-gray-300">
                    {f.label ?? f.key}
                    {f.required && editable && <span className="text-red-500"> *</span>}
                  </span>
                ) : null;
                const help = f.help ? (
                  <span className="text-[11px] text-gray-400 dark:text-gray-500">{f.help}</span>
                ) : null;

                if (f.type === 'rows') {
                  const rows = f.mode === 'show' ? ((f.value as GridRow[]) ?? []) : rowsOf(f.key);
                  const cols = f.resolvedColumns ?? [];
                  return (
                    <div
                      key={f.key}
                      className="flex flex-col gap-1"
                      data-testid={`task-field-${f.key}`}
                    >
                      {label}
                      {help}
                      <div className="overflow-x-auto">
                        <table className="min-w-full text-xs border-collapse">
                          <thead>
                            <tr className="border-b border-gray-200 dark:border-gray-700">
                              {cols.map((col) => (
                                <th
                                  key={col.key}
                                  className="px-2 py-1.5 text-left font-medium text-gray-600 dark:text-gray-300 whitespace-nowrap"
                                >
                                  {col.label}
                                  {col.required && col.editable && editable && (
                                    <span className="text-red-500"> *</span>
                                  )}
                                </th>
                              ))}
                              {editable && f.allowDeleteRows !== false && <th className="w-8" />}
                            </tr>
                          </thead>
                          <tbody>
                            {rows.map((row, i) => (
                              <tr
                                key={rids[f.key]?.[i] ?? i}
                                className="border-b border-gray-100 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700/40"
                              >
                                {cols.map((col) => (
                                  <td key={col.key} className="px-2 py-1 align-top">
                                    {renderCell(
                                      col,
                                      (editable ? row : withoutMark(row))[col.key],
                                      (v) => setCell(f.key, i, col.key, v),
                                      !editable,
                                      invalid.has(cellMark(f.key, i, col.key))
                                    )}
                                  </td>
                                ))}
                                {editable && f.allowDeleteRows !== false && (
                                  <td className="px-1 py-1 text-center">
                                    <button
                                      onClick={() => deleteRow(f.key, i)}
                                      title={t('element.workflowInteraction.deleteRow')}
                                      className="text-gray-400 hover:text-red-500 transition-colors"
                                    >
                                      ✕
                                    </button>
                                  </td>
                                )}
                              </tr>
                            ))}
                            {rows.length === 0 && (
                              <tr>
                                <td
                                  colSpan={cols.length + 1}
                                  className="px-2 py-4 text-center text-gray-400 dark:text-gray-500"
                                >
                                  {cfg.emptyText || t('element.workflowInteraction.empty')}
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                      {editable && f.allowAddRows !== false && (
                        <button
                          onClick={() => addRow(f)}
                          disabled={busy}
                          className="self-start px-2 py-1 text-xs text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50"
                        >
                          + {t('element.workflowInteraction.addRow')}
                        </button>
                      )}
                    </div>
                  );
                }

                const value = f.mode === 'show' ? f.value : values[f.key];
                const hasError = invalid.has(fieldMark(f.key));
                return (
                  <div
                    key={f.key}
                    className="flex flex-col gap-1"
                    data-testid={`task-field-${f.key}`}
                  >
                    {label}
                    {f.type === 'file' ? (
                      <FileField
                        value={value}
                        editable={editable}
                        busy={busy}
                        hasError={hasError}
                        onUpload={(file) => void upload(f.key, file)}
                        onClear={() => setValue(f.key, null)}
                        onDownload={(ref) => void download(ref)}
                      />
                    ) : editable ? (
                      renderInput(f, value, (v) => setValue(f.key, v), hasError)
                    ) : (
                      <span className="text-sm text-gray-800 dark:text-gray-100 whitespace-pre-wrap">
                        {displayValue(f, value)}
                      </span>
                    )}
                    {help}
                  </div>
                );
              })}
          </div>

          {actionError && (
            <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-100 dark:border-red-900/40 rounded-lg p-2">
              {actionError}
            </div>
          )}

          {canAct && (
            <textarea
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              rows={2}
              placeholder={
                data.requireComment === 'always'
                  ? t('element.workflowInteraction.commentRequiredPlaceholder')
                  : data.requireComment === 'reject'
                    ? t('element.workflowInteraction.commentOnRejectPlaceholder')
                    : t('element.workflowInteraction.commentPlaceholder')
              }
              aria-label={t('element.workflowInteraction.comment')}
              className={`${inputCls} resize-y`}
              data-testid="task-comment"
            />
          )}

          {canAct && (
            <div className="flex items-center gap-2 pt-2 border-t border-gray-100 dark:border-gray-700">
              <button
                onClick={() => void resume('released')}
                disabled={busy}
                className="px-3 py-1.5 text-xs font-medium rounded bg-green-600 text-white hover:bg-green-700 disabled:opacity-50 transition-colors"
              >
                {t('element.workflowInteraction.release')}
              </button>
              <button
                onClick={() => void resume('rejected')}
                disabled={busy}
                className="px-3 py-1.5 text-xs font-medium rounded bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/40 disabled:opacity-50 transition-colors"
              >
                {t('element.workflowInteraction.reject')}
              </button>
              <button
                onClick={() => void saveDraft()}
                disabled={busy}
                className="px-3 py-1.5 text-xs font-medium rounded bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-600 disabled:opacity-50 transition-colors"
              >
                {busy
                  ? t('element.workflowInteraction.saving')
                  : t('element.workflowInteraction.saveDraft')}
              </button>
              {savedAt && (
                <span className="text-[11px] text-gray-400 dark:text-gray-500">
                  {t('element.workflowInteraction.saved', {
                    date: new Date(savedAt).toLocaleTimeString(locale),
                  })}
                </span>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function displayValue(f: TaskFieldView, value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (f.type === 'checkbox') return value ? '✓' : '✗';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** A simple field of the task as an input. */
function renderInput(
  f: TaskFieldView,
  value: unknown,
  onChange: (v: unknown) => void,
  hasError: boolean
) {
  const col: InteractionColumn = {
    key: f.key,
    label: f.label ?? f.key,
    editable: true,
    additional: false,
    inputType: (f.type === 'file' || f.type === 'rows'
      ? 'text'
      : (f.type ?? 'text')) as InteractionColumn['inputType'],
    required: f.required ?? false,
    ...(f.options ? { options: f.options } : {}),
  };
  return renderCell(col, value, onChange, false, hasError);
}

/** A file field: upload, download, remove. */
function FileField({
  value,
  editable,
  busy,
  hasError,
  onUpload,
  onClear,
  onDownload,
}: {
  value: unknown;
  editable: boolean;
  busy: boolean;
  hasError: boolean;
  onUpload: (file: File) => void;
  onClear: () => void;
  onDownload: (ref: TaskFileRef) => void;
}) {
  const { t } = useTranslation();
  const ref = isTaskFileRef(value) ? value : null;
  return (
    <div
      className={`flex items-center gap-2 text-xs rounded border p-1.5 ${
        hasError ? 'border-red-400' : 'border-gray-200 dark:border-gray-700'
      }`}
    >
      {ref ? (
        <>
          <button
            type="button"
            onClick={() => onDownload(ref)}
            className="text-blue-600 dark:text-blue-400 hover:underline truncate"
          >
            {fileLabel(ref)}
          </button>
          {editable && (
            <button
              type="button"
              onClick={onClear}
              title={t('element.workflowInteraction.removeFile')}
              className="text-gray-400 hover:text-red-500"
            >
              ✕
            </button>
          )}
        </>
      ) : (
        <span className="text-gray-400 dark:text-gray-500">
          {t('element.workflowInteraction.noFile')}
        </span>
      )}
      {editable && (
        <label className="ml-auto cursor-pointer text-blue-600 dark:text-blue-400 hover:underline">
          {ref
            ? t('element.workflowInteraction.replaceFile')
            : t('element.workflowInteraction.chooseFile')}
          <input
            type="file"
            className="hidden"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onUpload(file);
              e.target.value = '';
            }}
          />
        </label>
      )}
    </div>
  );
}

/** Renders a single grid cell: an input for editable columns, plain text otherwise. */
function renderCell(
  col: InteractionColumn,
  value: unknown,
  onChange: (v: unknown) => void,
  disabled: boolean,
  hasError: boolean
) {
  if (!col.editable || disabled) {
    if (col.inputType === 'checkbox') {
      return <span>{value ? '✓' : '✗'}</span>;
    }
    return (
      <span className="text-gray-700 dark:text-gray-200 whitespace-nowrap">
        {value === null || value === undefined ? '' : String(value)}
      </span>
    );
  }

  const cls = `${inputCls}${hasError ? errCls : ''}`;
  const str = value === null || value === undefined ? '' : String(value);

  if (col.inputType === 'checkbox') {
    return (
      <input
        type="checkbox"
        checked={!!value}
        onChange={(e) => onChange(e.target.checked)}
        className="h-3.5 w-3.5 accent-blue-600"
      />
    );
  }
  if (col.inputType === 'select') {
    return (
      <select className={cls} value={str} onChange={(e) => onChange(e.target.value)}>
        <option value="" />
        {(col.options ?? []).map((opt) => (
          <option key={opt} value={opt}>
            {opt}
          </option>
        ))}
      </select>
    );
  }
  if (col.inputType === 'textarea') {
    return (
      <textarea className={cls} rows={2} value={str} onChange={(e) => onChange(e.target.value)} />
    );
  }
  return (
    <input
      type={col.inputType === 'number' ? 'number' : col.inputType === 'date' ? 'date' : 'text'}
      className={cls}
      value={str}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
