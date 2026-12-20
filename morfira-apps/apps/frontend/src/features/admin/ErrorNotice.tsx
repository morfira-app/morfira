import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';

import { describeApiError } from '../../lib/api-error-text.js';
import { copyToClipboard } from '../../lib/clipboard.js';

/**
 * An error as a human must be able to read it: **what** happened, **what to do**, and
 * — only when nobody can do anything — the diagnostic code with which the incident can be found
 * again (ADR 0061).
 *
 * The mapping is done by `describeApiError` (pure, tested); this component is the presentation.
 * It replaces the widespread line `err instanceof Error ? err.message : String(err)` — which showed
 * “Internal server error” verbatim on a server error and left the user without a next step.
 */

export default function ErrorNotice({
  error,
  className = '',
}: {
  /** Any error value (TanStack Query supplies `unknown`). `null` renders nothing. */
  error: unknown;
  className?: string;
}) {
  const { t } = useTranslation();
  if (error === null || error === undefined) return null;

  const d = describeApiError(error, t);

  return (
    <div
      role="alert"
      className={`rounded border border-red-300 bg-red-50 p-3 text-sm dark:border-red-800 dark:bg-red-900/20 ${className}`}
    >
      <div className="flex gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-medium text-red-900 dark:text-red-200">{d.message}</p>

          {d.issues && d.issues.length > 0 && (
            <ul className="list-inside list-disc space-y-0.5 text-red-800 dark:text-red-300">
              {d.issues.map((issue, i) => (
                <li key={i}>{issue}</li>
              ))}
            </ul>
          )}

          {d.advice && <p className="text-red-800 dark:text-red-300">{d.advice}</p>}

          {d.detail && (
            <p className="break-words font-mono text-xs text-red-700/80 dark:text-red-400/80">
              {d.detail}
            </p>
          )}

          {d.requestId && (
            <button
              type="button"
              onClick={() => void copyToClipboard(d.requestId ?? '')}
              title={t('errors.copyDiagnostic')}
              className="font-mono text-xs text-red-700 underline decoration-dotted hover:text-red-900 dark:text-red-400 dark:hover:text-red-200"
            >
              {t('errors.diagnosticCode', { id: d.requestId })}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
