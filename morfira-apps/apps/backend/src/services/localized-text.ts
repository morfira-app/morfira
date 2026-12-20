import pg from 'pg';
import { isI18nNode, localizeDeep, localizeValue } from '@morfira/token-resolver';
import { instanceDefaultLocale } from './locale.js';

/**
 * Builder-written texts that may carry an `$i18n` node (ADR 0026) — page title, page help,
 * heading — in the language a reader needs.
 *
 * `loadPage` flattens the meta of the page it delivers; every other place that hands a page title
 * to a person (menu, search, share targets, permissions) or to a model (tools, prompts) goes
 * through here, so a translated title never reaches anyone as `[object Object]` or as raw JSON.
 * The fallback is always the instance default, as in `loadPage`.
 */

/** One localizable value as text in `locale` (instance default, then any language as fallback). */
export function localizedText(value: unknown, locale: string = instanceDefaultLocale()): string {
  return localizeValue(value, locale, instanceDefaultLocale());
}

/** Every language of a localizable value, joined by spaces — what a search matches against. */
export function allLanguagesText(value: unknown): string {
  if (isI18nNode(value)) return Object.values(value.$i18n).join(' ');
  return typeof value === 'string' ? value : '';
}

/** Page meta with every `$i18n` node flattened to `locale` — what a reader of the menu receives. */
export function localizedPageMeta(meta: unknown, locale: string): Record<string, unknown> {
  if (typeof meta !== 'object' || meta === null) return {};
  return localizeDeep(meta, locale, instanceDefaultLocale()) as Record<string, unknown>;
}

/**
 * SQL text of `<meta>->'<key>'` in the instance default language — for queries that sort or list
 * page titles without a reader at hand (usage lists, table titles). A plain string stays as it is;
 * an `$i18n` node yields the instance default, otherwise its first non-empty language. `meta` and
 * `key` are code constants, never input; the language is quoted as a literal.
 */
export function metaTextSql(meta: string, key: 'title' | 'help' | 'heading'): string {
  const node = `${meta}->'${key}'`;
  const sprache = pg.escapeLiteral(instanceDefaultLocale());
  // The node is checked before `jsonb_each_text`, which fails on anything but an object.
  return `CASE
            WHEN jsonb_typeof(${node}) = 'string' THEN ${meta}->>'${key}'
            WHEN jsonb_typeof(${node}->'$i18n') = 'object' THEN COALESCE(
              NULLIF(${node}->'$i18n'->>${sprache}, ''),
              (SELECT l.wert FROM jsonb_each_text(${node}->'$i18n') AS l(lang, wert)
                WHERE l.wert <> '' ORDER BY l.lang LIMIT 1))
          END`;
}

/** SQL: the page title of table alias `alias` in the instance default language, else its slug. */
export function pageTitleOrSlugSql(alias: string): string {
  return `COALESCE(NULLIF(${metaTextSql(`${alias}.meta`, 'title')}, ''), ${alias}.slug)`;
}

/**
 * SQL text of `<meta>->'<key>'` in **every** language, joined by spaces — for searching, so a
 * title is found whichever language the searcher types in.
 */
export function metaAllLanguagesSql(meta: string, key: 'title' | 'help'): string {
  const node = `${meta}->'${key}'`;
  return `CASE
            WHEN jsonb_typeof(${node}) = 'string' THEN ${meta}->>'${key}'
            WHEN jsonb_typeof(${node}->'$i18n') = 'object' THEN (SELECT string_agg(l.wert, ' ')
                                  FROM jsonb_each_text(${node}->'$i18n') AS l(lang, wert))
          END`;
}
