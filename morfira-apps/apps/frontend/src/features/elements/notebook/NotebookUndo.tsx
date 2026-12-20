import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { X } from 'lucide-react';

/** A step that can be undone (E1, ADR 0529). */
export interface Rueckweg {
  /** What happened — „„Angebot“ verschoben“ (“Angebot” moved). */
  text: string;
  /** Without: a pure notice („Link kopiert“ — link copied) that goes away by itself. */
  undo?: () => Promise<void>;
  /** New per step, so that the deadline starts anew each time. */
  key: number;
}

/** How long the notice stands — long enough to read and grab, short enough not to disturb. */
export const RUECKWEG_MS = 8000;

/**
 * “Verschoben — Rückgängig” (moved — undo) (E1, ADR 0529). Before moving, the notebook does not ask (phase B
 * asks only before the trash); a block that landed in the wrong place goes back with one
 * click. A new step replaces the old one — only the last one can ever be undone.
 */
export default function NotebookUndo({
  schritt,
  onClose,
  onError,
}: {
  schritt: Rueckweg | null;
  onClose: () => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const [laeuft, setLaeuft] = useState(false);
  useEffect(() => {
    if (!schritt) return;
    const timer = setTimeout(onClose, RUECKWEG_MS);
    return () => clearTimeout(timer);
  }, [schritt, onClose]);
  if (!schritt) return null;
  return (
    <div
      role="status"
      data-testid="notebook-undo"
      className="absolute bottom-3 left-1/2 z-30 flex max-w-[90%] -translate-x-1/2 items-center gap-3 rounded border border-edge bg-surface px-3 py-2 text-sm text-content shadow-lg"
    >
      <span className="min-w-0 truncate">{schritt.text}</span>
      {schritt.undo && (
        <button
          type="button"
          data-testid="notebook-undo-button"
          disabled={laeuft}
          className="shrink-0 font-medium text-accent hover:underline disabled:opacity-50"
          onClick={() => {
            const undo = schritt.undo;
            if (!undo) return;
            setLaeuft(true);
            undo()
              .catch((err: unknown) => onError(apiErrorLine(err, t)))
              .finally(() => {
                setLaeuft(false);
                onClose();
              });
          }}
        >
          {t('notebook.undo')}
        </button>
      )}
      <button
        type="button"
        aria-label={t('notebook.undoClose')}
        title={t('notebook.undoClose')}
        className="shrink-0 text-content-muted hover:text-content"
        onClick={onClose}
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
