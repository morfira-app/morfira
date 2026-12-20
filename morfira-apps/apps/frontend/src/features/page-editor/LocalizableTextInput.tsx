import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalizableText } from '@morfira/types';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, localeLabel } from '../../lib/i18n.js';
import { textsByLanguage, withLanguage } from '../../lib/page-text.js';

interface Props {
  value: LocalizableText | undefined;
  onChange: (value: LocalizableText) => void;
  /** Textarea with this many rows instead of a single line. */
  rows?: number;
  placeholder?: string;
  testId?: string;
}

/**
 * Per-language input for a page text (title, heading, help — ADR 0026), the pattern of
 * `LocalizableField`. Unlike there, a plain string stays a plain string until a second language
 * gets a text (`withLanguage`): a page in one language keeps the meta it always had.
 */
export default function LocalizableTextInput({
  value,
  onChange,
  rows,
  placeholder,
  testId,
}: Props) {
  const { i18n } = useTranslation();
  const [sprache, setSprache] = useState(
    SUPPORTED_LOCALES.includes(i18n.language) ? i18n.language : DEFAULT_LOCALE
  );
  const texte = textsByLanguage(value);
  const aktuell = texte[sprache] ?? '';
  // An untranslated language shows what readers of it get instead (the fallback) as a hint.
  const ersatz = aktuell ? undefined : (texte[DEFAULT_LOCALE] ?? Object.values(texte)[0]);
  const hinweis = ersatz ?? placeholder;
  const setze = (text: string) => onChange(withLanguage(value, sprache, text));
  const feld =
    'w-full px-2 py-1.5 border border-gray-200 dark:border-gray-700 rounded text-sm focus:outline-none focus:ring-1 focus:ring-blue-400 dark:bg-gray-800';

  return (
    <div>
      <div className="flex gap-0.5 mb-1">
        {SUPPORTED_LOCALES.map((loc) => (
          <button
            key={loc}
            type="button"
            data-testid={testId ? `${testId}-${loc}` : undefined}
            onClick={() => setSprache(loc)}
            className={[
              'px-1.5 py-0.5 text-[10px] font-semibold rounded transition-colors',
              sprache === loc
                ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300'
                : texte[loc]
                  ? 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
                  : 'text-gray-400 dark:text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700',
            ].join(' ')}
          >
            {localeLabel(loc)}
          </button>
        ))}
      </div>
      {rows ? (
        <textarea
          data-testid={testId}
          rows={rows}
          value={aktuell}
          onChange={(e) => setze(e.target.value)}
          placeholder={hinweis}
          className={feld}
        />
      ) : (
        <input
          type="text"
          data-testid={testId}
          value={aktuell}
          onChange={(e) => setze(e.target.value)}
          placeholder={hinweis}
          className={feld}
        />
      )}
    </div>
  );
}
