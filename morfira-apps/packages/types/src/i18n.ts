/**
 * A user-authored content value that may exist in several languages (ADR 0026): a plain string or an
 * `$i18n` node `{ "$i18n": { "de": "…", "en": "…" } }`. `localizeValue`/`localizeDeep` from
 * `@morfira/token-resolver` flatten it to the string for one language.
 */
export interface I18nNode {
  $i18n: Record<string, string>;
}

/** Text a builder writes that can be translated: a plain string or an `$i18n` node. */
export type LocalizableText = string | I18nNode;
