import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Extension } from '@codemirror/state';
import SqlEditorModal, { type SqlConnectionOption } from './SqlEditorModal.js';
import type { SqlDialectId } from './dialect.js';

interface Props {
  appId: number;
  /** The SQL string — lives in the text element and is the single source. */
  value: string;
  onChange: (query: string) => void;
  connectorType?: SqlDialectId;
  connectorId?: number;
  extraExtensions?: Extension[];
  /** Offer the visual builder in the pop-up (read-only SELECT contexts). */
  builder?: boolean;
  rows?: number;
  placeholder?: string;
  /** Page context for the pop-up's datasheet test run. */
  pageId?: number;
  /**
   * Selectable connections (ADR 0205): the pop-up then offers the source, and `onSourceApply` receives
   * the SQL together with the chosen connection in **one** call — two separate updates would race.
   */
  connections?: SqlConnectionOption[];
  onSourceApply?: (query: string, connectionId: number | undefined) => void;
  /** Offer “Als Abfrage speichern” (Save as query) in the pop-up (ADR 0219) — off in `write` step. */
  allowSaveQuery?: boolean;
  /**
   * Action queries (ADR 0220, `write` step): query type, preview, confirmation “alle Zeilen” (all
   * rows).
   * `onActionApply` gets SQL and confirmation in **one** call.
   */
  actions?: boolean;
  onActionApply?: (query: string, allRows: boolean) => void;
}

/**
 * Admin variant of the SQL input: a directly editable **text field** (the “Textelement” (text
 * element)) plus a button that opens the editor/builder in a **pop-up** (`SqlEditorModal`). After
 * “Übernehmen” (Accept) the generated SQL string is transferred back into the text field. Typing
 * directly in the text field remains possible.
 */
export default function SqlPopupField({
  appId,
  value,
  onChange,
  connectorType,
  connectorId,
  extraExtensions,
  builder = false,
  rows = 3,
  placeholder = 'SELECT …',
  pageId,
  connections,
  onSourceApply,
  allowSaveQuery = true,
  actions = false,
  onActionApply,
}: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <div className="space-y-1.5">
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={rows}
        placeholder={placeholder}
        className="w-full px-2 py-1.5 border border-gray-300 dark:border-gray-600 rounded text-sm font-mono resize-y focus:outline-none focus:ring-2 focus:ring-blue-500"
      />
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="px-2.5 py-1 text-xs text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-900 rounded hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors"
      >
        {t('sql.edit')}
      </button>

      {open && (
        <SqlEditorModal
          appId={appId}
          initialValue={value}
          allowVisual={builder}
          allowSaveQuery={allowSaveQuery}
          actions={actions}
          onApply={(query, _model, connectionId, meta) => {
            if (onActionApply) onActionApply(query, meta?.allRows ?? false);
            else if (onSourceApply) onSourceApply(query, connectionId);
            else onChange(query);
            setOpen(false);
          }}
          {...(pageId ? { pageId } : {})}
          {...(connections ? { connections } : {})}
          onClose={() => setOpen(false)}
          {...(connectorType ? { connectorType } : {})}
          {...(connectorId ? { connectorId } : {})}
          {...(extraExtensions ? { extraExtensions } : {})}
        />
      )}
    </div>
  );
}
