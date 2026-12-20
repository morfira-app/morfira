import { useTranslation } from 'react-i18next';

import AdminPageShell from '../AdminPageShell.js';
import DbConsole from './DbConsole.js';

/**
 * Instance console under Operations › Tools › SQL console (ADR 0036): cross-app, local pool as
 * `app_reader`, all connectors. The app view of the same console lives in the “Datenbank” (database) workspace
 * of the “Daten” (data) bundle.
 */
export default function AdminDbConsole() {
  const { t } = useTranslation();
  return (
    <AdminPageShell scope="instance" intro={t('dbConsole.intro')} width="full" fill>
      <DbConsole />
    </AdminPageShell>
  );
}
