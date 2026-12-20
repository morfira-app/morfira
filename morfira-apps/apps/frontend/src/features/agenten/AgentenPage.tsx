import { useTranslation } from 'react-i18next';

import AgentenArbeitsplatz from './AgentenArbeitsplatz.js';

/**
 * Page `/agenten` (ADR 0510): the workspace for every signed-in person — what they see is decided by
 * the server (admin everything, app manager the agents of their apps, everyone their personal agents and,
 * if allowed, the templates for them).
 */
export default function AgentenPage() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6" data-testid="agenten-seite">
      <header>
        <h1 className="text-xl font-semibold text-content">{t('agenten.titel')}</h1>
        <p className="mt-1 text-sm text-content-muted">{t('agenten.intro')}</p>
      </header>
      <AgentenArbeitsplatz />
    </div>
  );
}
