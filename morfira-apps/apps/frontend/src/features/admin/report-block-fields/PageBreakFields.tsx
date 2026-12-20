import { useTranslation } from 'react-i18next';

/**
 * The `pageBreak` block has no properties — it produces a page break solely through its position in the
 * document. Instead of an empty panel, the explanatory hint appears here.
 */
export default function PageBreakFields() {
  const { t } = useTranslation();
  return (
    <p className="text-xs text-gray-400 dark:text-gray-500">{t('reports.field.pageBreakHint')}</p>
  );
}
