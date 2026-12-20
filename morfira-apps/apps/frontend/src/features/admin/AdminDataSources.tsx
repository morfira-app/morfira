import { useTranslation } from 'react-i18next';

import { AdminConnectors } from './AdminConnectors.js';
import { AdminHttpConnectors } from './AdminHttpConnectors.js';
import { useConnectionScope } from './connections/scope.js';
import AdminPageShell from './AdminPageShell.js';

/**
 * Tab “Datenquellen” (data sources): external data suppliers of an app or of the whole instance — **one** page with
 * two sections instead of two tabs. Database (SQL connectors, ADR 0021) and REST API
 * (HTTP descriptors, ADR 0039) remain technically separate objects with their own seams; for the
 * operator both are the same question — “where does the data come from” —, and the answer is in one
 * place. The scope comes from `useConnectionScope` (app or cross-app).
 */
export default function AdminDataSources() {
  const { t } = useTranslation();
  const scope = useConnectionScope();

  return (
    <AdminPageShell scope={scope.isGlobal ? 'instance' : 'app'} intro={t('dataSources.intro')}>
      <div className="space-y-10">
        <AdminConnectors />
        <AdminHttpConnectors />
      </div>
    </AdminPageShell>
  );
}
