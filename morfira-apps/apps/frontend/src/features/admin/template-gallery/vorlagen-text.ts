import type { TFunction } from 'i18next';

/**
 * Name, description and category of a template in the UI language (Mehrsprachigkeit AP5).
 *
 * The shipped templates come from migrations (`db/templates/seed-templates.mjs`) with a German
 * name and description; the name is also how the migrations find their row again, so it stays
 * German in the database. The UI looks up `templates.catalog.<slug>.name|description` and falls
 * back to the stored text — a template someone saved from their own app keeps its own words.
 */
export interface TemplateTexts {
  name: string;
  description: string | null;
  created_by: string | null;
}

/** Key segment of a template name: `Rechnungen (Handwerk)` → `rechnungen-handwerk`. */
export function templateSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** The template with name and description in the UI language — only shipped ones are translated. */
export function localizeTemplate<T extends TemplateTexts>(t: TFunction, tpl: T): T {
  if (tpl.created_by !== 'system') return tpl;
  const base = `templates.catalog.${templateSlug(tpl.name)}`;
  return {
    ...tpl,
    name: t(`${base}.name`, { defaultValue: tpl.name }),
    description: tpl.description
      ? t(`${base}.description`, { defaultValue: tpl.description })
      : tpl.description,
  };
}

/** A category (`mittelstand`, `general` …) in the UI language; unknown ones as stored. */
export function templateCategory(t: TFunction, category: string): string {
  return t(`templates.categories.${category}`, { defaultValue: category });
}
