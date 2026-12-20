import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

export type ConfirmTone = 'danger' | 'neutral';

export interface ConfirmDialogProps {
  title: string;
  text: string;
  /** Label of the confirming button; `common.confirm` if omitted. */
  confirmLabel?: string;
  /** `danger` (red, default) for loss, `neutral` for everything recoverable. */
  tone?: ConfirmTone;
  /**
   * Where the focus goes on opening. Default like the native dialog: the confirming button.
   * `lesen` (read) for a follow-up question whose **content** must have been read (a list of what
   * is being switched on): the focus is on the text, Enter confirms nothing — only Tab reaches
   * “Abbrechen” (Cancel) and the confirming button (ADR 0444, second round N3).
   */
  fokus?: 'bestaetigen' | 'lesen';
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * The one safety prompt of the platform (rule 19d). Replaces `window.confirm`, which bows to
 * neither dark mode nor branding and can be suppressed in some browsers.
 *
 * Keyboard parity with the native dialog is deliberate: Escape cancels, the confirming button has
 * the focus — whoever operated the native dialog by keyboard operates this one the same way.
 * It is called via `useConfirm()`, not by rendering it directly.
 */
export default function ConfirmDialog({
  title,
  text,
  confirmLabel,
  tone = 'danger',
  fokus = 'bestaetigen',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const { t } = useTranslation();
  const confirmRef = useRef<HTMLButtonElement>(null);
  const textRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (fokus === 'lesen') textRef.current?.focus();
    else confirmRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel, fokus]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      {/* Header and buttons stay fixed, only the text scrolls: a long follow-up question (20
          operations) grew beyond the window, “Aktivieren” (Activate) lay outside and the mouse
          wheel moved nothing (N3). */}
      <div
        className={`bg-surface rounded-xl shadow-2xl p-6 w-full mx-4 flex flex-col max-h-[calc(100dvh-2rem)] ${
          text.length > 400 ? 'max-w-xl' : 'max-w-sm'
        }`}
      >
        <h3 className="text-base font-semibold text-gray-900 dark:text-gray-100 mb-1 shrink-0">
          {title}
        </h3>
        <div
          ref={textRef}
          tabIndex={fokus === 'lesen' ? 0 : -1}
          data-testid="confirm-text"
          className="text-sm text-content-muted mb-5 whitespace-pre-line overflow-y-auto min-h-0 break-words outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
        >
          {text}
        </div>
        <div className="flex justify-end gap-3 shrink-0">
          <button
            onClick={onCancel}
            className="px-4 py-2 text-sm text-content-muted hover:bg-surface-muted rounded-lg transition-colors"
          >
            {t('common.cancel')}
          </button>
          <button
            ref={confirmRef}
            onClick={onConfirm}
            className={[
              'px-4 py-2 text-sm text-white rounded-lg transition-colors',
              tone === 'danger' ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700',
            ].join(' ')}
          >
            {confirmLabel ?? t('common.confirm')}
          </button>
        </div>
      </div>
    </div>
  );
}
