import { useTranslation } from 'react-i18next';
import { LayoutTemplate } from 'lucide-react';

import TemplateGallery from './TemplateGallery.js';

/** Template gallery as a page of its own (`/templates`, `/$appSlug/templates`). */
export default function TemplateGalleryPage() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="space-y-2">
        <h1 className="flex items-center gap-2 text-xl font-semibold text-gray-800 dark:text-gray-100">
          <LayoutTemplate className="h-5 w-5 text-blue-600 dark:text-blue-400" />
          {t('templates.title')}
        </h1>
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('templates.intro')}</p>
      </header>
      <TemplateGallery />
    </div>
  );
}
