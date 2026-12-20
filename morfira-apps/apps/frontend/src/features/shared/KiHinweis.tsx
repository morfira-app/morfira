import { useTranslation } from 'react-i18next';

/**
 * The standing notice under every place where a person talks to an AI or reads its answer:
 * that an AI produces the answers and that they can be wrong. It is part of the product, not of
 * the configuration — a label the app builder sets (e.g. `apiLabel` of the AI chat) cannot remove it.
 */
export default function KiHinweis({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <p data-testid="ki-hinweis" className={`text-[11px] text-content-muted ${className}`.trim()}>
      {t('common.kiHinweis')}
    </p>
  );
}
