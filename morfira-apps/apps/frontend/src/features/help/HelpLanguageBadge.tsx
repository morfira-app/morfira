import { useTranslation } from 'react-i18next';
import { isOtherLanguage } from './use-help-doc.js';

/**
 * Marks a help topic whose text is in another language than the interface (Mehrsprachigkeit AP6):
 * the server falls back to the other language where a topic has no version in the reader's — the
 * reader should know before opening it. Renders nothing for a topic in the reader's language.
 */
export default function HelpLanguageBadge({ lang }: { lang: string | undefined }) {
  const { t, i18n } = useTranslation();
  if (!lang || !isOtherLanguage(lang, i18n.language)) return null;
  const hint = t('help.otherLanguage', { language: t(`help.languageName.${lang}`) });
  return (
    <span
      title={hint}
      aria-label={hint}
      className="shrink-0 rounded border border-gray-200 px-1 text-[10px] font-semibold text-gray-500 dark:border-gray-700 dark:text-gray-400"
    >
      {lang.toUpperCase()}
    </span>
  );
}
