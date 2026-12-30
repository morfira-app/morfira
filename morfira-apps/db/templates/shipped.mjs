/**
 * A factory template **as it ships**: the German source from `katalog.mjs` with its two translations.
 *
 * - `i18n/<slug>.json` — page texts, data model, sample texts: laid over as `$i18n` nodes (ADR 0026).
 * - `i18n/content/<slug>.json` — what the app compares, stores and says: one table in the bundle under
 *   `translations`, applied when an app is created (ADR 0640).
 *
 * One function for the seed script, the translators' tool and every test that needs the shipped state —
 * put together by hand, a test would soon check a bundle nobody receives. Needs the built packages.
 */
import { applyTemplateOverlay } from '../../packages/builder-shared/dist/index.js';
import { TEMPLATES, readContent, readOverlay } from './katalog.mjs';

/** The bundle as it ships, and the overlay entries that no longer fit (`refused`). */
export function shipped(template) {
  const { bundle, refused } = applyTemplateOverlay(template.bundle, readOverlay(template.slug));
  const en = readContent(template.slug);
  return { bundle: en ? { ...bundle, translations: { from: 'de', to: { en } } } : bundle, refused };
}

/** The shipped bundle of a template, by its slug. */
export function shippedBundle(slug) {
  const template = TEMPLATES.find((t) => t.slug === slug);
  if (!template) throw new Error(`No factory template "${slug}"`);
  return shipped(template).bundle;
}
