import { Link } from '@tanstack/react-router';
import { Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/**
 * The notice at a place that is locked for a **built-in part of Morfira** (ADR 0450) — instead of
 * an editor that failed on saving with `409 SYSTEM_APP_PROTECTED`. With `appSlug`, a link leads to
 * what remains for the operator (overview of the app administration).
 */
export default function BestandteilHinweis({
  name,
  text,
  appSlug,
}: {
  name: string;
  /** What does not work here — without it, the general sentence about pages, actions and reports. */
  text?: string;
  appSlug?: string;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="note"
      data-testid="bestandteil-hinweis"
      className="flex items-start gap-3 rounded-lg border border-edge bg-surface-muted p-4 text-sm text-content"
    >
      <Lock className="mt-0.5 h-4 w-4 shrink-0 text-content-muted" aria-hidden="true" />
      <div className="space-y-1">
        <p className="font-medium">{t('bestandteil.titel', { name })}</p>
        <p className="text-content-muted">{text ?? t('bestandteil.editorGesperrt')}</p>
        {appSlug && (
          <Link
            to="/$appSlug/admin/overview"
            params={{ appSlug }}
            className="inline-block text-blue-600 hover:underline dark:text-blue-400"
          >
            {t('bestandteil.zurVerwaltung')}
          </Link>
        )}
      </div>
    </div>
  );
}
