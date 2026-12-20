import { useEffect, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Info } from 'lucide-react';
import { copyToClipboard } from '../../../lib/clipboard.js';
import { useFloatingPanel } from '../../shared/use-floating-panel.js';
import type { CellSaveProblem } from './cell-save-problem.js';

/** This many allowed values are shown for clicking; the rest is only counted. */
const MAX_CHIPS = 40;

/**
 * A failed save under the input field of the cell (ADR 0266): a short line that names the
 * reason, and an “i” behind which stands what to do now — with the allowed values to
 * click, if the field is a choice list.
 *
 * Two traps of the table cell: a click that takes the focus from the input field saves it
 * (leaving = saving) — so button and window prevent the focus from moving. And a
 * click in the portal still bubbles up to the row in React and would trigger its row click — so
 * it ends here.
 */
export default function CellSaveError({
  problem,
  onPick,
}: {
  problem: CellSaveProblem;
  /** Takes over an allowed value and saves again. */
  onPick: (value: string) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { anchorRef, panelRef, style } = useFloatingPanel<HTMLButtonElement, HTMLDivElement>(open);
  const { description, issues, allowed, suggestion } = problem;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (anchorRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open, anchorRef, panelRef]);

  const keepFocus = (e: MouseEvent) => e.preventDefault();
  const stop = (e: MouseEvent) => e.stopPropagation();
  const pick = (value: string) => {
    setOpen(false);
    onPick(value);
  };

  return (
    <span
      className="mt-0.5 flex items-start gap-1 text-[10px] text-red-600 dark:text-red-400"
      onClick={stop}
    >
      <span role="alert" className="min-w-0 flex-1">
        {problem.summary}
      </span>
      <button
        ref={anchorRef}
        type="button"
        onMouseDown={keepFocus}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={t('table.edit.moreInfo')}
        title={t('table.edit.moreInfo')}
        className="shrink-0 rounded-full text-red-600 hover:text-red-800 focus:outline-none focus:ring-1 focus:ring-red-400 dark:text-red-400 dark:hover:text-red-200"
      >
        <Info className="h-3.5 w-3.5" />
      </button>

      {open &&
        createPortal(
          <div
            ref={panelRef}
            style={style}
            role="dialog"
            aria-label={t('table.edit.moreInfo')}
            data-cell-error-panel=""
            onMouseDown={keepFocus}
            onClick={stop}
            onDoubleClick={stop}
            className="fixed z-[130] w-80 space-y-2 overflow-y-auto rounded-lg border border-edge bg-surface p-3 text-xs text-content shadow-xl"
          >
            <p className="font-medium text-red-700 dark:text-red-300">{description.message}</p>

            {issues.length > 0 && (
              <ul className="list-inside list-disc space-y-0.5 text-content">
                {issues.map((issue, i) => (
                  <li key={i}>{issue}</li>
                ))}
              </ul>
            )}

            {suggestion && (
              <button
                type="button"
                onClick={() => pick(suggestion)}
                className="w-full rounded border border-blue-300 bg-blue-50 px-2 py-1 text-left text-blue-800 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-900/30 dark:text-blue-200 dark:hover:bg-blue-900/50"
              >
                {t('table.edit.suggestion', { value: suggestion })}
              </button>
            )}

            {allowed.length > 0 && (
              <div>
                <p className="mb-1 text-content-muted">{t('table.edit.allowedValues')}</p>
                <div className="flex flex-wrap gap-1">
                  {allowed.slice(0, MAX_CHIPS).map((value) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => pick(value)}
                      className="rounded border border-edge px-1.5 py-0.5 text-content hover:bg-surface-muted"
                    >
                      {value}
                    </button>
                  ))}
                  {allowed.length > MAX_CHIPS && (
                    <span className="px-1 py-0.5 text-content-faint">
                      {t('table.edit.moreAllowed', { count: allowed.length - MAX_CHIPS })}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-content-muted">{t('table.edit.listHint')}</p>
              </div>
            )}

            {description.advice && <p className="text-content-muted">{description.advice}</p>}
            <p className="text-content-muted">{t('table.edit.keys')}</p>

            {description.detail && (
              <p className="break-words border-t border-edge pt-2 font-mono text-[10px] text-content-faint">
                {t('table.edit.technical')}: {description.detail}
              </p>
            )}
            {description.requestId && (
              <button
                type="button"
                onClick={() => void copyToClipboard(description.requestId ?? '')}
                title={t('errors.copyDiagnostic')}
                className="font-mono text-[10px] text-content-faint underline decoration-dotted hover:text-content"
              >
                {t('errors.diagnosticCode', { id: description.requestId })}
              </button>
            )}
          </div>,
          document.body
        )}
    </span>
  );
}
