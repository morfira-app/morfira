import { useTranslation } from 'react-i18next';

import AdminTabs, { type AdminTab } from './AdminTabs.js';
import { AdminRoles } from './AdminRoles.js';
import { AdminAccessRequests } from './AdminAccessRequests.js';
import { AdminAudit } from './AdminAudit.js';
import { AdminAssistantViews } from './AdminAssistantViews.js';
import { AdminAssistantUsage } from './AdminAssistantUsage.js';
import { AdminSchemaGrants } from './AdminSchemaGrants.js';

/**
 * “Zugriff & Audit” (access and audit) bundle (admin – app): RBAC + log under one nav entry — roles,
 * access requests and the app-filtered audit log.
 *
 * Since ADR 0102 the two assistant tabs belong to it: **who sees what** (which views the
 * user assistant may read) and **what was done** (its evidence including open questions). Both
 * are the same question as with roles and audit — and a seventh menu entry would have been against the
 * rule from ADR 0098 at the time (since ADR 0432 `admin-nav-structure.test.ts` checks the levels, no
 * longer the length).
 */
export default function AdminAccessPage() {
  const { t } = useTranslation();
  const tabs: AdminTab[] = [
    { key: 'roles', label: t('roles.title'), Component: AdminRoles },
    { key: 'access-requests', label: t('accessRequests.title'), Component: AdminAccessRequests },
    { key: 'audit', label: t('audit.title'), Component: AdminAudit },
    { key: 'data-access', label: t('schemaGrants.title'), Component: AdminSchemaGrants },
    { key: 'assistant-views', label: t('assistantAdmin.viewsTab'), Component: AdminAssistantViews },
    { key: 'assistant-usage', label: t('assistantAdmin.usageTab'), Component: AdminAssistantUsage },
  ];
  return <AdminTabs tabs={tabs} bereich="access" />;
}
