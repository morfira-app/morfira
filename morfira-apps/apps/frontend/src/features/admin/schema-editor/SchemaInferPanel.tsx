import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Upload, X } from 'lucide-react';
import type { RecordFieldType } from '@morfira/zod-schemas';

import { apiErrorLine } from '../../../lib/api-error-text.js';
import { api } from '../../../lib/api-client.js';
import {
  formatBytes,
  guessFormat,
  readFileContent,
  MAX_IMPORT_PAYLOAD_BYTES,
} from '../records/read-file-content.js';

/**
 * “Aus Daten ableiten” (derive from data) (phase 1 in the editor): fetches a schema **suggestion** from the existing data of a
 * collection, a database table or an uploaded file. The suggestion is never saved
 * directly — it lands as a draft in the field table, where a human reviews it.
 *
 * **The file is chosen, not pasted** (ADR 0079). Before, there was only a text field here: XLSX
 * is binary and would have had to be pasted base64-encoded — the existing XLSX parser was
 * practically unreachable this way, and whoever wanted to derive *and* import pasted the same
 * content twice. The text field stays as a fallback: it is the fastest way to try out
 * an excerpt from an email.
 */

export interface InferenceResult {
  fields: Array<{
    name: string;
    label?: string;
    type: RecordFieldType;
    required?: boolean;
    options?: string[];
  }>;
  keyFieldCandidate?: string;
  /**
   * `message` is English (the build agent reads the same notes); the person reads `messageKey`
   * (`schemaEditor.inferNotes.…`, AP9).
   */
  notes: Array<{
    field?: string;
    message: string;
    messageKey?: string;
    messageParams?: Record<string, string | number>;
  }>;
  sampledRows: number;
}

type Source = 'collection' | 'table' | 'file';

const inputCls =
  'w-full rounded border border-edge bg-surface px-2 py-1 text-sm text-content focus:border-edge-strong focus:outline-none';

interface Props {
  appId: number;
  collection: string;
  onApply: (result: InferenceResult) => void;
  onClose: () => void;
}

export default function SchemaInferPanel({ appId, collection, onApply, onClose }: Props) {
  const { t } = useTranslation();
  const [source, setSource] = useState<Source>('collection');
  const [table, setTable] = useState('');
  const [format, setFormat] = useState('csv');
  const [content, setContent] = useState('');
  const [filename, setFilename] = useState('');
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  /** The same reading routine as the import — one place that knows how a file becomes text. */
  async function handleFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    const guessed = guessFormat(file.name, ['csv', 'json', 'xlsx']);
    const effective = guessed ?? format;
    if (guessed) setFormat(guessed);
    try {
      const { content: text, payloadBytes } = await readFileContent(file, effective === 'xlsx');
      if (payloadBytes > MAX_IMPORT_PAYLOAD_BYTES) {
        setError(
          t('records.fileTooLarge', {
            size: formatBytes(payloadBytes),
            max: formatBytes(MAX_IMPORT_PAYLOAD_BYTES),
          })
        );
        return;
      }
      setContent(text);
      setFilename(file.name);
    } catch (err) {
      setError(apiErrorLine(err, t));
    }
  }

  const inferMutation = useMutation({
    mutationFn: () => {
      const body =
        source === 'collection'
          ? { source, collection }
          : source === 'table'
            ? { source, table: table.trim() }
            : { source, format, content };
      return api.post<{ data: InferenceResult }>(
        `/api/admin/apps/${appId}/records/infer-schema`,
        body
      );
    },
    onSuccess: (res) => {
      setError(null);
      onApply(res.data);
    },
    onError: (err: unknown) => setError(apiErrorLine(err, t)),
  });

  const canRun =
    source === 'collection'
      ? collection.trim().length > 0
      : source === 'table'
        ? table.trim().length > 0
        : content.trim().length > 0;

  return (
    <div className="mb-4 rounded border border-edge bg-surface p-3">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-content">{t('schemaEditor.inferTitle')}</h3>
        <button
          type="button"
          aria-label={t('common.close')}
          onClick={onClose}
          className="text-content-subtle hover:text-content"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <p className="mb-3 text-xs text-content-muted">{t('schemaEditor.inferHint')}</p>

      <div className="mb-3 flex gap-2">
        {(['collection', 'table', 'file'] as Source[]).map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => setSource(option)}
            className={`rounded border px-2 py-1 text-sm ${
              source === option
                ? 'border-edge-strong bg-surface-muted text-content'
                : 'border-edge text-content-muted hover:bg-surface-muted'
            }`}
          >
            {t(`schemaEditor.source_${option}`)}
          </button>
        ))}
      </div>

      {source === 'collection' && (
        <p className="mb-3 text-sm text-content-muted">
          {collection.trim()
            ? t('schemaEditor.sourceCollectionReady', { collection })
            : t('schemaEditor.sourceCollectionMissing')}
        </p>
      )}

      {source === 'table' && (
        <input
          className={`${inputCls} mb-3`}
          value={table}
          placeholder={t('schemaEditor.tablePlaceholder')}
          onChange={(e) => setTable(e.target.value)}
        />
      )}

      {source === 'file' && (
        <div className="mb-3 space-y-2">
          <div className="flex items-center gap-2">
            <select
              className={`${inputCls} w-32`}
              value={format}
              onChange={(e) => setFormat(e.target.value)}
            >
              <option value="csv">CSV</option>
              <option value="json">JSON</option>
              <option value="xlsx">XLSX</option>
            </select>
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              className="flex items-center gap-1 rounded border border-edge px-3 py-1 text-sm text-content hover:bg-surface-muted"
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
          {format !== 'xlsx' && (
            <textarea
              className={`${inputCls} h-28 font-mono`}
              value={content}
              placeholder={t('schemaEditor.filePlaceholder')}
              onChange={(e) => {
                setContent(e.target.value);
                setFilename('');
              }}
            />
          )}
          {format === 'xlsx' && content.length > 0 && (
            <p className="text-xs text-content-subtle">
              {t('records.binaryReady', { name: filename })}
            </p>
          )}
        </div>
      )}

      {error && <p className="mb-2 text-sm text-red-600 dark:text-red-400">{error}</p>}

      <button
        type="button"
        disabled={!canRun || inferMutation.isPending}
        onClick={() => inferMutation.mutate()}
        className="rounded bg-blue-600 px-3 py-1 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
      >
        {inferMutation.isPending ? t('common.loading') : t('schemaEditor.inferRun')}
      </button>
    </div>
  );
}
