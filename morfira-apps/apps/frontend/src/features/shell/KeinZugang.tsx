import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Lock } from 'lucide-react';

/**
 * The answer to an app address that is not in the person's list.
 * The server delivers in `/api/apps` only what they may open (ADR 0299) — whether the app
 * is missing or only the access, the interface does not see and should not reveal. Before, there
 * stood “Seite aus der Navigation auswählen” (over `/<app>`) or in red “Seite nicht gefunden” (over
 * `/<app>/<page>`) — both without a hint of what to do. For the fixed entry `/wissen` this counts
 * double: a bookmark or a shared link leads there before anybody has a role (ADR 0453).
 */
export default function KeinZugang() {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      data-testid="kein-zugang"
      className="mx-auto mt-12 max-w-md rounded-lg border border-edge bg-surface p-6 text-center"
    >
      <Lock className="mx-auto h-6 w-6 text-content-faint" aria-hidden="true" />
      <h1 className="mt-3 text-base font-semibold text-content">{t('shell.keinZugang.titel')}</h1>
      <p className="mt-2 text-sm text-content-muted">{t('shell.keinZugang.text')}</p>
      <Link
        to="/"
        className="mt-4 inline-block text-sm font-medium text-blue-600 hover:underline dark:text-blue-400"
      >
        {t('shell.keinZugang.start')}
      </Link>
    </div>
  );
}
