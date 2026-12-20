import { useRef, useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../../../stores/auth-store.js';
import { usePageContext } from '../../page-context/use-page-context.js';
import type { ElementProps } from '../registry.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';

interface FileUploadConfig {
  label?: string;
  helpText?: string;
  /** Comma-separated accept filter, e.g. ".csv,image/*". */
  accept?: string;
  /** Maximum file size in megabytes (default 5). */
  maxSizeMb?: number;
  /**
   * `inline` (default, backward-compatible): read as a data URL, kept client-side; an action
   * (e.g. `http_request`) consumes it via tokens. `server`: upload to the app's resource store
   * (A2) and register the persisted resource URL as the element value.
   */
  storage?: 'inline' | 'server';
  /** Read-only page (ADR 0335): do not choose a file. */
  readOnly?: boolean;
}

interface SelectedFile {
  name: string;
  size: number;
  type: string;
  /** Present for inline storage. */
  dataUrl?: string;
  /** Present for server storage. */
  url?: string;
  id?: number;
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsDataURL(file);
  });
}

/**
 * File picker. With `storage: 'server'` the chosen file is uploaded to the app's resource store
 * (`POST /api/apps/:appId/resources`) and the element value becomes the persisted resource URL —
 * so a record-form/action can store the attachment reference durably. With `storage: 'inline'`
 * (default) the file is read as a data URL and kept client-side only (no server upload).
 */
export default function FileUploadElement({ element, appId }: ElementProps) {
  const config = element.config as unknown as FileUploadConfig;
  const { t } = useTranslation();
  const ctx = usePageContext();
  const refName = element.ref_name;
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<SelectedFile | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const maxBytes = (config.maxSizeMb ?? 5) * 1024 * 1024;
  const toServer = config.storage === 'server';

  useEffect(() => {
    if (!refName) return;
    return () => {
      ctx.unregister(refName);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function uploadToServer(selected: File): Promise<SelectedFile> {
    const token = useAuthStore.getState().token;
    const headers: Record<string, string> = {
      'Content-Type': selected.type || 'application/octet-stream',
    };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch(
      `/api/apps/${appId}/resources?filename=${encodeURIComponent(selected.name)}`,
      { method: 'POST', headers, body: selected }
    );
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { message?: string } | null;
      throw new Error(body?.message ?? `HTTP ${res.status}`);
    }
    const json = (await res.json()) as { data: { id: number; url: string } };
    return {
      name: selected.name,
      size: selected.size,
      type: selected.type,
      url: json.data.url,
      id: json.data.id,
    };
  }

  const handleSelect = async (selected: File | undefined) => {
    setError('');
    if (!selected) return;
    if (selected.size > maxBytes) {
      setError(t('elements.fileTooLarge', { max: config.maxSizeMb ?? 5 }));
      return;
    }
    setBusy(true);
    try {
      const meta = toServer
        ? await uploadToServer(selected)
        : {
            name: selected.name,
            size: selected.size,
            type: selected.type,
            dataUrl: await readAsDataUrl(selected),
          };
      setFile(meta);
      if (refName) {
        // Server: value = persisted URL (durable reference). Inline: value = filename + dataUrl meta.
        ctx.register(refName, {
          value: toServer ? (meta.url ?? '') : meta.name,
          _type: 'file',
          meta: {
            size: meta.size,
            type: meta.type,
            ...(meta.dataUrl ? { dataUrl: meta.dataUrl } : {}),
            ...(meta.url ? { url: meta.url, id: meta.id } : {}),
          },
        });
      }
    } catch (err) {
      setError(err instanceof Error ? apiErrorLine(err, t) : t('elements.fileReadError'));
    } finally {
      setBusy(false);
    }
  };

  const clear = () => {
    setFile(null);
    setError('');
    if (inputRef.current) inputRef.current.value = '';
    if (refName) ctx.register(refName, { value: '', _type: 'file' });
  };

  return (
    <div className="flex flex-col gap-1">
      {config.label && (
        <label className="text-sm font-medium text-gray-700 dark:text-gray-200">
          {config.label}
        </label>
      )}
      <div className="flex items-center gap-2">
        <input
          ref={inputRef}
          type="file"
          accept={config.accept}
          disabled={busy || config.readOnly === true}
          onChange={(e) => void handleSelect(e.target.files?.[0])}
          className="block w-full text-sm text-gray-600 dark:text-gray-300 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-sm file:font-medium file:bg-blue-50 dark:file:bg-blue-950/40 file:text-blue-700 dark:file:text-blue-300 hover:file:bg-blue-100 dark:hover:file:bg-blue-900/40 disabled:opacity-50"
        />
        {file && (
          <button
            type="button"
            onClick={clear}
            className="text-xs text-gray-400 dark:text-gray-500 hover:text-red-500 dark:hover:text-red-400"
          >
            ✕
          </button>
        )}
      </div>
      {busy && (
        <p className="text-xs text-blue-500 dark:text-blue-400">{t('elements.fileUploading')}</p>
      )}
      {file && !busy && (
        <p className="text-xs text-gray-500 dark:text-gray-400">
          {file.name} · {(file.size / 1024).toFixed(0)} KB
          {file.url && (
            <span className="text-green-600 dark:text-green-400">
              {' '}
              · {t('elements.fileStored')}
            </span>
          )}
        </p>
      )}
      {error && <p className="text-xs text-red-500 dark:text-red-400">{error}</p>}
      {!error && config.helpText && (
        <p className="text-xs text-gray-400 dark:text-gray-500">{config.helpText}</p>
      )}
    </div>
  );
}
