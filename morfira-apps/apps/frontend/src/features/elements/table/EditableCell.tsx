import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { CellEditSession } from './cell-edit-session.js';
import { describeCellSaveError, type CellSaveProblem } from './cell-save-problem.js';
import {
  isSelectLike,
  validateEditValue,
  type RuntimeEdit,
  type SaveOutcome,
} from './table-edit.js';
import CellSaveError from './CellSaveError.js';
import EditInput from './EditInput.js';

/**
 * Inline cell editor (T4): double-click opens the input, Enter/blur saves via the
 * configured action, Escape cancels. Validation is client-side best effort; the
 * server-side action enforces RBAC and data rules either way.
 *
 * Opening a cell closes the one that was open before (`session`, ADR 0265) — a table has at most
 * one cell in edit mode.
 *
 * If saving fails, the cell names the reason and offers behind an “i” what to do
 * (ADR 0266) — instead of just “Speichern fehlgeschlagen” (saving failed).
 */
export default function EditableCell({
  appId,
  display,
  field,
  value,
  valueLabel,
  edit,
  onSave,
  session,
}: {
  appId: number;
  /** Formatted read view of the cell. */
  display: ReactNode;
  /** The field the cell writes — assigns the findings of the server to this cell. */
  field: string;
  /** The stored value of that field; for a relation the key, while `display` shows its label. */
  value: unknown;
  /** Relation only: the label of the current value. */
  valueLabel?: string;
  edit: RuntimeEdit;
  /** Persists the new value; the outcome carries the error when it failed. */
  onSave: (newValue: string) => Promise<SaveOutcome>;
  /** The edit session of the table — it keeps at most one cell open. */
  session: CellEditSession;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<CellSaveProblem | null>(null);
  const [saving, setSaving] = useState(false);
  const releaseRef = useRef<(() => void) | null>(null);

  // Stable per cell: the session recognizes the open cell by exactly this function.
  const close = useCallback(() => {
    setEditing(false);
    setError(null);
    setProblem(null);
  }, []);

  const release = () => {
    releaseRef.current?.();
    releaseRef.current = null;
  };
  // A cell that disappears (reload, paging) deregisters — with the deregistration that
  // then applies, not the one from the first render.
  useEffect(() => {
    const ref = releaseRef;
    return () => ref.current?.();
  }, []);

  const open = () => {
    setDraft(value === null || value === undefined ? '' : String(value));
    setError(null);
    setProblem(null);
    releaseRef.current = session.open(close);
    setEditing(true);
  };

  const cancel = () => {
    close();
    release();
  };

  const save = async (next: string) => {
    const validation = validateEditValue(edit, next);
    if (validation) {
      setProblem(null);
      setError(t(`table.edit.${validation}`));
      return;
    }
    if (next === String(value ?? '')) {
      cancel();
      return;
    }
    setSaving(true);
    const outcome = await onSave(next);
    setSaving(false);
    if (outcome.ok) {
      cancel();
    } else {
      setError(t('table.edit.failed'));
      setProblem(describeCellSaveError(outcome.error, field, next, t));
    }
  };

  /** Take over an allowed value from the error drill-down and save right away. */
  const pick = (next: string) => {
    setDraft(next);
    void save(next);
  };

  if (!editing) {
    return (
      <span
        onDoubleClick={(e) => {
          e.stopPropagation();
          open();
        }}
        className="block min-h-4 cursor-text"
        title={t('table.edit.hint')}
      >
        {display}
      </span>
    );
  }

  const inputCls = `w-full px-1.5 py-0.5 border rounded text-xs focus:outline-none focus:ring-1 ${
    error
      ? 'border-red-400 focus:ring-red-400'
      : 'border-blue-300 dark:border-blue-800 focus:ring-blue-400'
  }`;

  return (
    <span className="block" onDoubleClick={(e) => e.stopPropagation()}>
      <EditInput
        appId={appId}
        edit={edit}
        value={draft}
        {...(valueLabel !== undefined && draft === String(value ?? '') ? { valueLabel } : {})}
        onChange={setDraft}
        onCommit={(v) => void save(v)}
        onCancel={cancel}
        className={isSelectLike(edit) ? `${inputCls} bg-white dark:bg-gray-800` : inputCls}
        disabled={saving}
        autoFocus
        {...(edit.placeholder !== undefined ? { placeholder: edit.placeholder } : {})}
        onClick={(e) => e.stopPropagation()}
      />
      {problem ? (
        <CellSaveError problem={problem} onPick={pick} />
      ) : (
        error && (
          <span className="block text-[10px] text-red-600 dark:text-red-400 mt-0.5">{error}</span>
        )
      )}
    </span>
  );
}
