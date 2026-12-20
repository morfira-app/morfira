import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Upload } from 'lucide-react';

import { api } from '../../../lib/api-client.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import { cellText } from '../../elements/table/formatters.js';
import ErrorNotice from '../ErrorNotice.js';
import {
  defaultOptionValues,
  mergeMappingSuggestion,
  optionsForRequest,
  type ColumnMapping,
  type FormatOption,
  type ParserOptionValue,
  type TargetField,
} from './import-options.js';
import ImportOptionFields from './ImportOptionFields.js';
import ColumnMappingFields from './ColumnMappingFields.js';
import {
  formatBytes,
  guessFormat,
  readFileContent,
  MAX_IMPORT_PAYLOAD_BYTES,
  TEXT_ENCODINGS,
  type TextEncoding,
} from './read-file-content.js';

/**
 * Import data into **one** table.
 *
 * Three things were missing here, and all three cost data rather than just time:
 *
 * 1. **The format's settings.** The CSV parser split strictly at the comma. A German
 *    Excel CSV (semicolon) therefore produced a table with **one** column — without an error message,
 *    because formally the file was readable. The switches now come from the parser's declaration.
 * 2. **A look before writing.** The import replaces the collection. What came out of it was only
 *    seen afterwards. The preview shows field names, row count and the first rows — and reports
 *    the suspicion (“only one field detected”) before it becomes fact.
 * 3. **An error message you can do something with.** Instead of the server's raw message,
 *    this shows what happened, where, and what helps (`ErrorNotice`).
 *
 * With ADR 0077 came a fourth, and it was the most expensive: **the mode.** The import replaced the
 * collection — always, silently. Whoever delivered the monthly state lost everything that had been
 * added by hand since. Now appending is the default, replacing the explicit choice, and the
 * preview says beforehand what each costs.
 */

interface ImportPreview {
  /** Columns of the file — mapping is done against them. */
  sourceFields: string[];
  /** Fields after the mapping — what would be written. */
  fields: string[];
  rowCount: number;
  rows: Array<Record<string, unknown>>;
  warnings: Array<{ code: string; detail?: string }>;
  target?: {
    collection: string;
    fields: TargetField[];
    suggestion: ColumnMapping;
  };
  balance?: {
    mode: ImportMode;
    created: number;
    updated: number;
    removed: number;
    keyless: number;
  };
  sourceFormatHints?: Array<{
    field: string;
    suggestion: SourceFormat;
    rate: number;
    sample?: { raw: string; converted: string };
  }>;
}

type ImportMode = 'upsert' | 'replace';
type SourceFormat = 'none' | 'de-number' | 'de-date' | 'de-datetime' | 'de-boolean';
type SourceFormats = Record<string, SourceFormat>;
type OnInvalid = 'abort' | 'skip';

interface ImportResult {
  collection: string;
  count: number;
  mode: ImportMode;
  created: number;
  updated: number;
  skipped: number;
  removed: number;
  issues: Array<{ record: number; errors: string[] }>;
  /** Snapshot of the previous data on “Ersetzen” (replace) (ADR 0232). */
  snapshotId?: number;
}

interface Props {
  appId: number;
  /** Target table; empty = new table, then the name can be entered. */
  collection: string;
  onDone: (result: ImportResult) => void;
  onClose: () => void;
}

const inputCls =
  'rounded border border-edge bg-surface px-2 py-1.5 text-sm text-content focus:outline-none focus:ring-1 focus:ring-blue-400';

/** Accept the value only after a pause — keeps the preview from reacting to every keystroke. */
function useDebounced<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}

export default function RecordImportModal({ appId, collection, onDone, onClose }: Props) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const fileInput = useRef<HTMLInputElement>(null);

  const isNew = collection.length === 0;
  const [name, setName] = useState(collection);
  const [format, setFormat] = useState('csv');
  const [keyField, setKeyField] = useState('');
  // Appending is the default (ADR 0077) — the common case, not the dangerous one.
  const [mode, setMode] = useState<ImportMode>('upsert');
  const [onInvalid, setOnInvalid] = useState<OnInvalid>('abort');
  // Source formatting per field (ADR 0079). Empty = the server's suggestion applies.
  const [sourceFormats, setSourceFormats] = useState<SourceFormats>({});
  const [content, setContent] = useState('');
  const [filename, setFilename] = useState('');
  const [encoding, setEncoding] = useState<TextEncoding>('auto');
  const [optionValues, setOptionValues] = useState<Record<string, ParserOptionValue>>({});
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [readError, setReadError] = useState<unknown>(null);
  /** Counts every content change — the content itself is no good as a query key (up to 900 KB). */
  const [contentVersion, setContentVersion] = useState(0);

  const { data: formats = [] } = useQuery({
    queryKey: ['admin-records-formats', appId],
    queryFn: () => api.get<{ data: FormatOption[] }>(`/api/admin/apps/${appId}/records/formats`),
    select: (r) => r.data,
    // The registry's formats do not change at runtime. Without this pause, a
    // window focus change reloaded the list — and the effect below reset the just-set
    // options to their defaults.
    staleTime: 5 * 60_000,
  });
  const activeFormat = formats.find((f) => f.format === format);
  const isBinary = activeFormat?.binary === true;

  // A format change resets the settings to the defaults of the NEW format — a `headerRow` from
  // the XLSX selection has no business in a CSV.
  useEffect(() => {
    setOptionValues(defaultOptionValues(activeFormat));
  }, [activeFormat]);

  const requestOptions = useMemo(
    () => optionsForRequest(activeFormat, optionValues),
    [activeFormat, optionValues]
  );

  // The preview runs along automatically: it is only a help when you do not have to request it.
  // Purely read-only — it cannot break anything. Debounced, because every keystroke in the
  // paste field would otherwise send the whole file over the wire again.
  //
  // The **target table** travels along: only with it can the preview hold the file's columns against the
  // data model — and exactly this comparison was missing when a flawless preview ran into an
  // import that failed on the required field.
  const previewKey = useDebounced(
    useMemo(
      () => ({
        version: contentVersion,
        format,
        options: requestOptions,
        mapping,
        mode,
        keyField,
        sourceFormats,
      }),
      [contentVersion, format, requestOptions, mapping, mode, keyField, sourceFormats]
    ),
    400
  );
  const {
    data: preview,
    error: previewError,
    isFetching: previewLoading,
  } = useQuery({
    queryKey: ['admin-records-import-preview', appId, collection, previewKey],
    queryFn: () =>
      api.post<{ data: ImportPreview }>(`/api/admin/apps/${appId}/records/import/preview`, {
        format,
        content,
        ...(collection ? { collection } : {}),
        ...(Object.keys(requestOptions).length > 0 ? { options: requestOptions } : {}),
        ...(Object.keys(mapping).length > 0 ? { columnMapping: mapping } : {}),
        ...(keyField.trim() ? { keyField: keyField.trim() } : {}),
        ...(Object.keys(sourceFormats).length > 0 ? { sourceFormats } : {}),
        mode,
      }),
    select: (r) => r.data,
    enabled: content.length > 0,
    retry: false,
    staleTime: 60_000,
  });

  // Accept the suggestion without overwriting a choice already made (`mergeMappingSuggestion`):
  // the server sends it again with every preview — set blindly, a hand-changed mapping would jump
  // back on the next keystroke.
  const suggestion = preview?.target?.suggestion;
  useEffect(() => {
    if (!suggestion) return;
    setMapping((current) => {
      const next = mergeMappingSuggestion(current, suggestion);
      const same =
        Object.keys(next).length === Object.keys(current).length &&
        Object.entries(next).every(([k, v]) => current[k] === v);
      return same ? current : next;
    });
  }, [suggestion]);

  const importMutation = useMutation({
    mutationFn: () =>
      api.post<{ data: ImportResult }>(`/api/admin/apps/${appId}/records/import`, {
        collection: name.trim(),
        format,
        content,
        ...(keyField.trim() ? { keyField: keyField.trim() } : {}),
        ...(Object.keys(requestOptions).length > 0 ? { options: requestOptions } : {}),
        ...(Object.keys(mapping).length > 0 ? { columnMapping: mapping } : {}),
        mode,
        onInvalid,
        ...(effectiveFormats && Object.keys(effectiveFormats).length > 0
          ? { sourceFormats: effectiveFormats }
          : {}),
      }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['admin-records-collections', appId] });
      void qc.invalidateQueries({ queryKey: ['record-preview', appId, res.data.collection] });
      onDone(res.data);
    },
  });

  function setContentValue(next: string): void {
    setContent(next);
    setContentVersion((v) => v + 1);
    // Different file, different columns: a mapping onto columns that no longer exist would be
    // worse than none — the next suggestion fills it anew. The same applies to the
    // source formats.
    setMapping({});
    setSourceFormats({});
  }

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setReadError(null);
    const guessed = guessFormat(
      file.name,
      formats.map((f) => f.format)
    );
    const effective = guessed ?? format;
    if (guessed) setFormat(guessed);
    const binary = formats.find((f) => f.format === effective)?.binary === true;
    try {
      const { content: text, payloadBytes } = await readFileContent(file, binary, encoding);
      if (payloadBytes > MAX_IMPORT_PAYLOAD_BYTES) {
        setFilename('');
        setContentValue('');
        setReadError(
          new Error(
            t('records.fileTooLarge', {
              size: formatBytes(payloadBytes),
              max: formatBytes(MAX_IMPORT_PAYLOAD_BYTES),
            })
          )
        );
        return;
      }
      setContentValue(text);
      setFilename(file.name);
    } catch (err) {
      setReadError(err);
    }
  }

  /**
   * What is actually imported: the formats set by hand, supplemented by the server's suggestions
   * for everything untouched. Without this merge the user would have to confirm every suggestion
   * individually — they see them already, and whoever changes nothing means them.
   */
  const effectiveFormats = useMemo<SourceFormats>(() => {
    const out: SourceFormats = {};
    for (const hint of preview?.sourceFormatHints ?? []) out[hint.field] = hint.suggestion;
    return { ...out, ...sourceFormats };
  }, [preview?.sourceFormatHints, sourceFormats]);

  // Without a key field “Ergänzen” (append) is none: every row would get a fresh UUID and the existing
  // data would be there twice afterwards. The server rejects that — the UI should not even lead there.
  //
  // **Only on a filled table.** The first file into a new table needs no
  // key; there, appending and filling are the same. `balance.removed` is the number of already
  // existing records — as long as it is unknown (no preview yet), nothing is blocked.
  const existingCount = preview?.balance?.removed ?? 0;
  const keyMissing = mode === 'upsert' && keyField.trim().length === 0 && existingCount > 0;
  const canImport =
    name.trim().length > 0 && content.length > 0 && !keyMissing && !importMutation.isPending;

  /**
   * “Alles ersetzen” (replace everything) stays reachable — and thus stays a risk of a slip. The countermeasure
   * is **the number** in the confirmation, not hiding the function.
   */
  async function handleImport(): Promise<void> {
    if (mode === 'replace') {
      const removed = existingCount;
      const ok = await confirm({
        title: t('records.replaceConfirmTitle'),
        text:
          removed > 0
            ? t('records.replaceConfirmText', { count: removed })
            : t('records.replaceConfirmEmpty'),
        confirmLabel: t('records.replaceConfirmLabel'),
      });
      if (!ok) return;
    }
    importMutation.mutate();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-xl bg-surface shadow-2xl">
        <div className="border-b border-edge px-6 pb-4 pt-6">
          <h3 className="mb-1 text-base font-semibold text-content">{t('records.importTitle')}</h3>
          <p className="text-sm text-content-muted">
            {isNew ? t('records.importIntoNew') : t('records.importInto', { collection })}
          </p>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-6 py-4">
          {isNew && (
            <label className="flex flex-col gap-1">
              <span className="text-xs text-content-subtle">{t('records.collection')}</span>
              <input
                type="text"
                value={name}
                autoFocus
                onChange={(e) => setName(e.target.value)}
                placeholder="kunden"
                className={`${inputCls} font-mono`}
              />
            </label>
          )}

          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-xs text-content-subtle">{t('records.format')}</span>
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value)}
                className={inputCls}
              >
                {formats.map((f) => (
                  <option key={f.format} value={f.format}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>

            {/* The encoding belongs to READING the file, not to the parser — it acts in the browser,
                before any byte reaches the server. That is why it is here and not in the
                format options. Binary formats bring their own encoding. */}
            {!isBinary && (
              <label className="flex flex-col gap-1">
                <span className="text-xs text-content-subtle">{t('records.encoding')}</span>
                <select
                  value={encoding}
                  onChange={(e) => setEncoding(e.target.value as TextEncoding)}
                  className={inputCls}
                >
                  {TEXT_ENCODINGS.map((enc) => (
                    <option key={enc} value={enc}>
                      {t(`records.encoding_${enc.replace(/-/g, '')}`)}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <div className="flex flex-col gap-1">
              <span className="text-xs text-content-subtle">{t('records.file')}</span>
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                className="flex items-center gap-1 rounded border border-edge px-3 py-1.5 text-sm text-content hover:bg-surface-muted"
              >
                <Upload className="h-4 w-4" />
                {filename || t('records.chooseFile')}
              </button>
              <input
                ref={fileInput}
                type="file"
                className="hidden"
                accept=".csv,.tsv,.txt,.json,.xlsx,.xls"
                onChange={(e) => {
                  void handleFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </div>
          </div>

          {activeFormat && (
            <ImportOptionFields
              format={activeFormat}
              values={optionValues}
              onChange={(key, value) => setOptionValues((cur) => ({ ...cur, [key]: value }))}
            />
          )}

          {!isBinary && (
            <label className="flex flex-col gap-1">
              <span className="text-xs text-content-subtle">{t('records.orPaste')}</span>
              <textarea
                value={content}
                onChange={(e) => {
                  setContentValue(e.target.value);
                  setFilename('');
                }}
                rows={6}
                placeholder={'name,alter\nAda,42'}
                className={`${inputCls} font-mono text-xs`}
              />
            </label>
          )}
          {isBinary && content.length > 0 && (
            <p className="text-xs text-content-subtle">
              {t('records.binaryReady', { name: filename })}
            </p>
          )}

          {/* ── Preview ─────────────────────────────────────────────────────────────── */}
          {content.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold uppercase text-content-subtle">
                  {t('records.previewHeading')}
                </h4>
                {previewLoading && (
                  <span className="text-xs text-content-subtle">{t('common.loading')}</span>
                )}
              </div>

              <ErrorNotice error={previewError} />

              {preview && !previewError && (
                <>
                  {/* Two counters, two keys: i18next pluralizes via `count`, and “1 Felder” (1 fields)
                      shows up exactly at the moment when the number has something to say. */}
                  <p className="text-sm text-content-muted">
                    {t('records.previewFields', { count: preview.sourceFields.length })}
                    {' · '}
                    {t('records.previewRows', { count: preview.rowCount })}
                  </p>

                  {preview.target && (
                    <ColumnMappingFields
                      sourceFields={preview.sourceFields}
                      targetFields={preview.target.fields}
                      mapping={mapping}
                      onChange={(column, target) =>
                        setMapping((cur) => ({ ...cur, [column]: target }))
                      }
                    />
                  )}

                  {preview.warnings.map((w) => (
                    <p
                      key={w.code}
                      className="flex items-start gap-2 rounded border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200"
                    >
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{t(`records.previewWarn_${w.code}`, { detail: w.detail ?? '' })}</span>
                    </p>
                  ))}

                  {preview.rows.length > 0 && (
                    <div className="max-h-56 overflow-auto rounded border border-edge">
                      <table className="w-full border-collapse text-xs">
                        <thead className="sticky top-0">
                          <tr className="border-b border-edge bg-surface-sunken text-left uppercase text-content-subtle">
                            {preview.fields.map((f) => (
                              <th key={f} className="px-2 py-1 font-mono">
                                {f}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {preview.rows.map((row, i) => (
                            <tr key={i} className="border-b border-edge last:border-b-0">
                              {preview.fields.map((f) => (
                                <td key={f} className="px-2 py-1 text-content-muted">
                                  {row[f] === undefined ? (
                                    <span className="text-content-faint">—</span>
                                  ) : (
                                    cellText(row[f])
                                  )}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          {/* ── Mode ─────────────────────────────────────────────────────────────────
              The choice is deliberately placed NEXT TO the key field: one conditions the other, and
              set apart you would have chosen “Ergänzen” (append) and only learned on failure
              that the row below belongs with it. */}
          <fieldset className="rounded border border-edge p-3">
            <legend className="px-1 text-xs font-semibold uppercase text-content-subtle">
              {t('records.modeHeading')}
            </legend>
            <div className="space-y-2">
              {(['upsert', 'replace'] as const).map((m) => (
                <label key={m} className="flex cursor-pointer items-start gap-2">
                  <input
                    type="radio"
                    name="import-mode"
                    value={m}
                    checked={mode === m}
                    onChange={() => setMode(m)}
                    className="mt-1"
                  />
                  <span className="text-sm">
                    <span className="text-content">{t(`records.mode_${m}`)}</span>
                    <span className="block text-xs text-content-subtle">
                      {t(`records.modeHint_${m}`)}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          {/* What the import would do — before it does it. */}
          {preview?.balance && (
            <p
              className={`rounded border p-2 text-sm ${
                mode === 'replace'
                  ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200'
                  : 'border-edge bg-surface-sunken text-content-muted'
              }`}
            >
              {mode === 'replace'
                ? t('records.balanceReplace', {
                    total: preview.rowCount,
                    removed: preview.balance.removed,
                  })
                : t('records.balanceUpsert', {
                    created: preview.balance.created,
                    updated: preview.balance.updated,
                  })}
              {preview.balance.keyless > 0 && mode === 'upsert' && (
                <span className="block text-xs">
                  {t('records.balanceKeyless', { count: preview.balance.keyless })}
                </span>
              )}
            </p>
          )}

          {/* ── Source formats ───────────────────────────────────────────────────────
              The detection was there long ago, the consequence was missing: German numbers and dates
              were taken over as text, and with that the column could be neither calculated nor sorted.
              The example pair is the actual proof — a percentage does not say whether the
              result is what was wanted. */}
          {(preview?.sourceFormatHints?.length ?? 0) > 0 && (
            <fieldset className="rounded border border-edge p-3">
              <legend className="px-1 text-xs font-semibold uppercase text-content-subtle">
                {t('records.sourceFormatHeading')}
              </legend>
              <div className="space-y-2">
                {preview!.sourceFormatHints!.map((hint) => (
                  <div key={hint.field} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-mono text-xs text-content">{hint.field}</span>
                    <select
                      value={effectiveFormats[hint.field] ?? 'none'}
                      onChange={(e) =>
                        setSourceFormats((cur) => ({
                          ...cur,
                          [hint.field]: e.target.value as SourceFormat,
                        }))
                      }
                      className={`${inputCls} py-1 text-xs`}
                    >
                      <option value="none">{t('records.sourceFormat_none')}</option>
                      <option value="de-number">{t('records.sourceFormat_deNumber')}</option>
                      <option value="de-date">{t('records.sourceFormat_deDate')}</option>
                      <option value="de-datetime">{t('records.sourceFormat_deDatetime')}</option>
                      <option value="de-boolean">{t('records.sourceFormat_deBoolean')}</option>
                    </select>
                    {hint.sample && effectiveFormats[hint.field] !== 'none' && (
                      <span className="text-xs text-content-subtle">
                        <span className="font-mono">{hint.sample.raw}</span>
                        {' → '}
                        <span className="font-mono text-green-700 dark:text-green-400">
                          {hint.sample.converted}
                        </span>
                      </span>
                    )}
                    {hint.rate < 1 && effectiveFormats[hint.field] !== 'none' && (
                      <span className="text-xs text-amber-600 dark:text-amber-400">
                        {t('records.sourceFormatRate', { percent: Math.round(hint.rate * 100) })}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </fieldset>
          )}

          {/* The key field becomes a selection as soon as the fields are known — a typed
              field that does not exist used to fall back to UUID keys without a word. */}
          <label className="flex flex-col gap-1">
            <span className="text-xs text-content-subtle">{t('records.keyField')}</span>
            {preview && preview.fields.length > 0 ? (
              <select
                value={keyField}
                onChange={(e) => setKeyField(e.target.value)}
                className={`${inputCls} w-56 font-mono`}
              >
                <option value="">{t('records.keyFieldNone')}</option>
                {preview.fields.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={keyField}
                onChange={(e) => setKeyField(e.target.value)}
                placeholder={t('records.keyFieldPlaceholder')}
                className={`${inputCls} w-56 font-mono`}
              />
            )}
            {keyMissing && (
              <span className="text-xs text-amber-600 dark:text-amber-400">
                {t('records.keyFieldRequiredForUpsert')}
              </span>
            )}
          </label>
        </div>

        <div className="space-y-3 border-t border-edge px-6 py-4">
          {/* The sentence used to be here unconditionally — even when the import could not yet replace
              what it announced. Now it applies exactly when it is true. */}
          {mode === 'replace' && (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              {t('records.replaceWarning')}
            </p>
          )}
          <label className="flex cursor-pointer items-center gap-2 text-xs text-content-muted">
            <input
              type="checkbox"
              checked={onInvalid === 'skip'}
              onChange={(e) => setOnInvalid(e.target.checked ? 'skip' : 'abort')}
            />
            {t('records.onInvalidSkip')}
          </label>
          <ErrorNotice error={readError ?? importMutation.error} />

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-4 py-2 text-sm text-content-muted hover:bg-surface-muted"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              onClick={() => void handleImport()}
              disabled={!canImport}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {importMutation.isPending ? t('records.importing') : t('records.import')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
