import { useTranslation } from 'react-i18next';

import AdminPageShell from './AdminPageShell.js';
import { SetupChecklist } from './AdminSetup.js';

/**
 * Setup (“Inbetriebnahme”) as an **app-independent** page (`/setup`).
 *
 * The same content exists as a tab in the operations bundle — but that is app-embedded and thus
 * unreachable exactly when it is needed most: on a fresh instance without
 * a single app. The same pattern as for the Help center (`/help` + `/$appSlug/help`).
 */
export default function SetupPage() {
  const { t } = useTranslation();
  return (
    <AdminPageShell scope="instance" title={t('setup.title')} intro={t('setup.pageIntro')}>
      <SetupChecklist />
    </AdminPageShell>
  );
}
