import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { isI18nNode, localizeValue } from '@morfira/token-resolver';
import type { LocalizableText, PageMeta } from '@morfira/types';
import { DEFAULT_LOCALE } from '../locales/index.js';

/**
 * Builder-written page texts — title, help, heading — may be `$i18n` nodes (ADR 0026). The page
 * load delivers them flattened; the editor lists, the page manager and every other place that gets
 * raw meta show them through here, in the reader's language, and never as `[object Object]`.
 */

/** A localizable text as the string for `language` (default language, then any as fallback). */
export function pageText(value: unknown, language: string): string {
  if (typeof value === 'string') return value;
  if (!isI18nNode(value)) return '';
  return localizeValue(value, language.slice(0, 2), DEFAULT_LOCALE);
}

/** `pageText` bound to the interface language — for components. */
export function usePageText(): (value: unknown) => string {
  const { i18n } = useTranslation();
  const sprache = i18n.language ?? DEFAULT_LOCALE;
  return useCallback((value: unknown) => pageText(value, sprache), [sprache]);
}

/** Page meta whose texts are plain strings — what the page load delivers. */
export type PlainPageMeta = Omit<PageMeta, 'title' | 'heading' | 'help' | 'description'> & {
  title: string;
  heading?: string;
  help?: string;
  description?: string;
};

/** Page meta with title, heading, help and description in `language` (raw meta from the editor). */
export function plainPageMeta(meta: PageMeta, language: string): PlainPageMeta {
  const { title, heading, help, description, ...rest } = meta;
  return {
    ...rest,
    title: pageText(title, language),
    ...(heading !== undefined ? { heading: pageText(heading, language) } : {}),
    ...(help !== undefined ? { help: pageText(help, language) } : {}),
    ...(description !== undefined ? { description: pageText(description, language) } : {}),
  };
}

/** The texts of a localizable value per language; a plain string counts as the default language. */
export function textsByLanguage(value: unknown): Record<string, string> {
  if (isI18nNode(value)) return { ...value.$i18n };
  return typeof value === 'string' && value !== '' ? { [DEFAULT_LOCALE]: value } : {};
}

/**
 * `value` with the text of one language replaced. A plain string stays a plain string as long as
 * only the default language has a text — the `$i18n` node appears with the second language, and
 * goes again when only the default language is left. An emptied language is removed.
 */
export function withLanguage(value: unknown, language: string, text: string): LocalizableText {
  const texte = textsByLanguage(value);
  if (text === '') delete texte[language];
  else texte[language] = text;
  const sprachen = Object.keys(texte);
  if (sprachen.length === 0) return '';
  if (sprachen.length === 1 && sprachen[0] === DEFAULT_LOCALE) return texte[DEFAULT_LOCALE] ?? '';
  return { $i18n: texte };
}
