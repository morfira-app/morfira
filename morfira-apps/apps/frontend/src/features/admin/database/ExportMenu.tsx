import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';
import type { DbExportFormat, DbExportSource } from '@morfira/zod-schemas';

import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { saveBlob } from '../../../lib/save-blob.js';

interface Props {
  appId: number;
  source: DbExportSource;
  onMessage: (text: string, ok: boolean) => void;
  /** Smaller presentation (console). */
  compact?: boolean;
}

const FORMATS: DbExportFormat[] = ['csv', 'xlsx', 'json'];

/**
 * “Exportieren” (export) for a database object: CSV, XLSX or
 * JSON. It is read server-side as the app's role, without a row limit (XLSX excepted) — the
 * browser only receives the finished file. Every export is in the log.
 */
export default function ExportMenu({ appId, source, onMessage, compact }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<DbExportFormat | null>(null);

  async function run(format: DbExportFormat) {
    setOpen(false);
    setBusy(format);
    try {
      const { blob, filename } = await api.postDownload(`/api/admin/apps/${appId}/db/export`, {
        source,
        format,
      });
      saveBlob(blob, filename ?? `export.${format}`);
      onMessage(t('database.exportDone', { file: filename ?? `export.${format}` }), true);
    } catch (err) {
      onMessage(apiErrorLine(err, t), false);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={busy !== null}
        aria-expanded={open}
        data-testid="database-export"
        className={`flex items-center gap-1 rounded border border-edge text-content hover:bg-surface-muted disabled:opacity-50 ${
          compact ? 'px-2 py-1 text-xs' : 'px-2 py-1 text-sm'
        }`}
      >
        <Download className="h-4 w-4" />
        {busy ? t('database.exportRunning') : t('database.export')}
      </button>
      {open && (
        <ul
          role="menu"
          className="absolute right-0 z-20 mt-1 w-44 rounded border border-edge bg-surface py-1 shadow-lg"
        >
          {FORMATS.map((f) => (
            <li key={f}>
              <button
                type="button"
                role="menuitem"
                data-testid={`database-export-${f}`}
                onClick={() => void run(f)}
                className="w-full px-3 py-1.5 text-left text-sm text-content hover:bg-surface-muted"
              >
                {t(`database.exportFormat.${f}`)}
              </button>
            </li>
          ))}
          <li className="border-t border-edge px-3 py-1.5 text-[11px] text-content-faint">
            {t('database.exportHint')}
          </li>
        </ul>
      )}
    </div>
  );
}
