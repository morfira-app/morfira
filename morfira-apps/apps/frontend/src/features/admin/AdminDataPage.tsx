import { useTranslation } from 'react-i18next';

import AdminTabs, { type AdminTab } from './AdminTabs.js';
import AdminDatabase from './database/AdminDatabase.js';
import { AdminResources } from './AdminResources.js';
import { AdminVariables } from './AdminVariables.js';
import { AppPapierkorb } from './AppPapierkorb.js';
import { useBestandteil } from '../shared/use-bestandteil.js';

/**
 * “Daten” (data) bundle (admin – app): the “Datenbank” (database) workspace (tables, queries, grants,
 * external sources, console), files and variables under one
 * nav entry. The former tabs `records` and `queries` were merged into the workspace; their addresses
 * fall back via `AdminTabs` to the first tab, i.e. here.
 */
export default function AdminDataPage() {
  const { t } = useTranslation();
  // Built-in part of Morfira (ADR 0450): The data model (tables, queries, DDL) comes with the
  // software; the operator keeps files and the values of the variables.
  const bestandteil = useBestandteil();
  const tabs: AdminTab[] = [
    ...(bestandteil
      ? []
      : [{ key: 'database', label: t('database.title'), Component: AdminDatabase }]),
    { key: 'resources', label: t('resources.title'), Component: AdminResources },
    { key: 'variables', label: t('variables.title'), Component: AdminVariables },
    // Recycle bin (ADR 0612): app managers reach it through an entry of their own.
    { key: 'papierkorb', label: t('papierkorb.title'), Component: AppPapierkorb },
  ];
  return <AdminTabs tabs={tabs} bereich="data" />;
}
