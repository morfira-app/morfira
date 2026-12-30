import { hasTemplateDataTranslations, localizeTemplateData } from '@morfira/builder-shared';
import { appBundleSchema, templateBundleSchema, type AppBundle } from '@morfira/zod-schemas';
import { instanceDefaultLocale } from './locale.js';

/**
 * The bundle of a template as the app it becomes (Mehrsprachigkeit AP5d, ADR 0026).
 *
 * A shipped template names its data model and its sample rows in German and English. They become the
 * new app's own content — a table has one label per field, a sample row one value — so they are
 * flattened to one language: the HTTP route passes the language the person sees (`resolveLocale(req)`),
 * the agent tools the one of the person they work for (`spracheVon`). A language the template does not
 * carry falls back to the instance default, as in `loadPage`. The pages keep their `$i18n` nodes: a
 * mixed team reads them in its language.
 *
 * The same goes for what the app compares, stores and says: select values, messages of actions, words in
 * a query. A template with a table for them (`translations`, ADR 0640) gets it applied to every place at
 * once, so filters, formatters and UI rules still match; a template without one keeps them in German.
 *
 * The result is a plain app bundle (`appBundleSchema`), which `importApp` takes as before. `sprache`
 * is only asked when the data carries translations — the agent's lookup costs a query.
 */
export async function vorlageAlsAppBuendel(
  raw: unknown,
  sprache: () => string | Promise<string>
): Promise<AppBundle> {
  const vorlage = templateBundleSchema.parse(raw);
  if (!hasTemplateDataTranslations(vorlage)) return appBundleSchema.parse(vorlage);
  return appBundleSchema.parse(
    localizeTemplateData(vorlage, await sprache(), instanceDefaultLocale())
  );
}
