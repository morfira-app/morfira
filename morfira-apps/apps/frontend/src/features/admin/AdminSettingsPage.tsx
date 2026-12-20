import { useTranslation } from 'react-i18next';

import AdminTabs, { type AdminTab } from './AdminTabs.js';
import { AdminInstanceSettings } from './AdminInstanceSettings.js';
import { AdminAppearance } from './appearance/AdminAppearance.js';
import AdminAccounts from './accounts/AdminAccounts.js';
import AdminPersonAuskunft from './accounts/AdminPersonAuskunft.js';

/**
 * “Einstellungen” (settings) bundle (level “Instanz”, ADR 0098/0432): what the instance is called, how it looks,
 * which modules are on and who may sign in with a local account (ADR 0280).
 *
 * The menu item used to be called “App-übergreifend” (cross-app) — that described the level, not the content, and on
 * the instance level **every** item is cross-app anyway. The appearance sat
 * next to it as its own item, with a “moved” link from one page to the other:
 * two pages that must point at each other belong together.
 */
export default function AdminSettingsPage() {
  const { t } = useTranslation();
  const tabs: AdminTab[] = [
    { key: 'branding', label: t('instanceSettings.tabTitle'), Component: AdminInstanceSettings },
    { key: 'appearance', label: t('appearance.title'), Component: AdminAppearance },
    { key: 'konten', label: t('accounts.tabTitle'), Component: AdminAccounts },
    // Where is data about a person, across all apps (ADR 0617) — next to the accounts it is about.
    { key: 'auskunft', label: t('personAuskunft.tabTitle'), Component: AdminPersonAuskunft },
  ];
  return <AdminTabs tabs={tabs} bereich="settings" />;
}
