import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { Application } from '@morfira/types';

import { api } from '../../lib/api-client.js';
import AdminTabs, { type AdminTab } from './AdminTabs.js';
import AdminPageShell from './AdminPageShell.js';
import AdminAppsList from './AdminAppsList.js';
import { AppVersionsPanel } from './AppVersionsPanel.js';
import { FactoryStatePanel } from './FactoryStatePanel.js';
import { ManageAppsContext, useManageApps, type ManageAppsScope } from './manage-apps-context.js';

/** Tab “Versionen” (versions): saved configuration states of an app, can be restored (G4). */
function AppVersionsTab() {
  const { t } = useTranslation();
  const { apps, selectedAppId, setSelectedAppId } = useManageApps();
  return (
    <AdminPageShell scope="instance" intro={t('manageApps.versionsIntro')} width="wide">
      <AppVersionsPanel
        apps={apps}
        appId={selectedAppId ?? apps[0]?.id ?? null}
        onAppChange={setSelectedAppId}
      />
    </AdminPageShell>
  );
}

/** Tab “Werkszustand” (factory state): deviations from the shipped state, restorable page by page. */
function FactoryStateTab() {
  const { t } = useTranslation();
  const { apps, selectedAppId, setSelectedAppId } = useManageApps();
  return (
    <AdminPageShell scope="instance" intro={t('factoryState.intro')} width="wide">
      <FactoryStatePanel
        apps={apps}
        appId={selectedAppId ?? apps[0]?.id ?? null}
        onAppChange={setSelectedAppId}
      />
    </AdminPageShell>
  );
}

/**
 * “Apps verwalten” (manage apps) bundle (level “Instanz”, ADR 0432): Apps · Versions · Factory state.
 *
 * The tab bar was rebuilt by hand here until ADR 0098 — with the same styling as
 * `AdminTabs`, but without its URL binding. Now `AdminTabs` also carries these three tabs;
 * they are thereby linkable (`?tab=versions`).
 */
export function AdminApps() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [selectedAppId, setSelectedAppId] = useState<number | null>(null);

  const { data: apps, isLoading } = useQuery({
    queryKey: ['admin-apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/admin/apps'),
    select: (r) => r.data,
  });

  const scope = useMemo<ManageAppsScope>(
    () => ({
      apps: apps ?? [],
      isLoading,
      selectedAppId,
      setSelectedAppId,
      invalidate: () => {
        void qc.invalidateQueries({ queryKey: ['admin-apps'] });
        // The runtime app list (sidebar/switcher) only shows active apps.
        void qc.invalidateQueries({ queryKey: ['apps'] });
      },
    }),
    [apps, isLoading, selectedAppId, qc]
  );

  const tabs: AdminTab[] = [
    { key: 'apps', label: t('manageApps.tabApps'), Component: AdminAppsList },
    { key: 'versions', label: t('manageApps.tabVersions'), Component: AppVersionsTab },
    { key: 'factory', label: t('factoryState.tab'), Component: FactoryStateTab },
  ];

  return (
    <ManageAppsContext.Provider value={scope}>
      <AdminTabs tabs={tabs} bereich="apps" />
    </ManageAppsContext.Provider>
  );
}
