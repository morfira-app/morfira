import { useTranslation } from 'react-i18next';

import AdminTabs, { type AdminTab } from './AdminTabs.js';
import { AdminStepTypes } from './AdminStepTypes.js';
import { AdminTemplates } from './AdminTemplates.js';
import { AdminSkills } from './AdminSkills.js';
import { AdminJsFunctions } from './AdminJsFunctions.js';
import { AdminSolverModels } from './AdminSolverModels.js';

/**
 * “Bausteine” (building blocks) bundle (admin – global): instance-wide, reusable building blocks under one
 * nav entry — codeless step types (macros), the app template library and skills (agentic low
 * code, level A — versioned bundles of declarative seam artifacts) as well as the optimization models
 * of the solver (ADR 0147).
 */
export default function AdminBuildingBlocksPage() {
  const { t } = useTranslation();
  const tabs: AdminTab[] = [
    { key: 'step-types', label: t('stepTypes.title'), Component: AdminStepTypes },
    { key: 'skills', label: t('skills.title'), Component: AdminSkills },
    { key: 'js-functions', label: t('jsFunctions.title'), Component: AdminJsFunctions },
    { key: 'solver-models', label: t('solverModels.title'), Component: AdminSolverModels },
    { key: 'templates', label: t('templates.title'), Component: AdminTemplates },
  ];
  return <AdminTabs tabs={tabs} bereich="building-blocks" />;
}
