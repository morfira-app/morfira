import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { formatCellFull } from './cell-value.js';
import { copyToClipboard } from '../../lib/clipboard.js';

interface Props {
  /** Column name as the title of the popup. */
  column: string;
  /** The complete, unformatted cell value. */
  value: unknown;
  onClose: () => void;
}

/**
 * Detail popup for a cell value of the SQL result table: outputs the full value formatted
 * (pretty JSON for objects/arrays, raw text otherwise) and offers copying. Backdrop click or
 * Escape closes — the same modal look as the other dialogs (cf. RunDetailModal).
 */
export default function CellValueModal({ column, value, onClose }: Props) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const text = formatCellFull(value);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function copy() {
    void copyToClipboard(text).then((ok) => {
      if (!ok) return;
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-white p-6 shadow-2xl dark:bg-gray-800"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-start justify-between gap-4">
          <h3 className="truncate font-mono text-sm font-semibold text-gray-900 dark:text-gray-100">
            {column}
          </h3>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={copy}
              className="rounded-lg px-3 py-1 text-sm text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
            >
              {copied ? t('common.copied') : t('common.copy')}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-3 py-1 text-sm text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
            >
              {t('common.close')}
            </button>
          </div>
        </div>
        <pre className="overflow-auto rounded-lg bg-gray-50 p-3 text-xs break-words whitespace-pre-wrap text-gray-700 dark:bg-gray-900 dark:text-gray-300">
          {text}
        </pre>
      </div>
    </div>
  );
}
