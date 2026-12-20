import { useTranslation } from 'react-i18next';

import type { BausteinApp } from './baustein-app.js';

/**
 * The selection of the app for an app-bound building block (`baustein-app.ts`) — on the right in the header of the
 * tab, where the primary actions otherwise sit. Without a chosen app “App wählen …” (choose app) is the first
 * entry; once one is chosen it disappears, so that nobody can select “keine App” (no app) again.
 */
export default function BausteinAppWahl({ wahl }: { wahl: BausteinApp }) {
  const { t } = useTranslation();
  return (
    <label className="flex items-center gap-2 text-sm text-content-muted">
      <span>{t('bausteinApp.label')}</span>
      <select
        data-testid="baustein-app"
        value={wahl.app?.slug ?? ''}
        onChange={(e) => wahl.waehle(e.target.value)}
        className="rounded border border-edge bg-surface px-2 py-1 text-sm text-content focus:outline-none focus:ring-1 focus:ring-blue-400"
      >
        {!wahl.app && <option value="">{t('bausteinApp.waehlen')}</option>}
        {wahl.apps.map((a) => (
          <option key={a.id} value={a.slug}>
            {a.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The sentence in place of the list as long as no app is chosen (or the chosen one is missing). */
export function BausteinOhneApp({ wahl }: { wahl: BausteinApp }) {
  const { t } = useTranslation();
  return (
    <p className="text-sm text-content-muted" data-testid="baustein-app-fehlt">
      {wahl.kuerzel ? t('bausteinApp.unbekannt', { app: wahl.kuerzel }) : t('bausteinApp.hinweis')}
    </p>
  );
}
