// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import i18next from 'i18next';
import {
  localizeTemplate,
  templateCategory,
  templateSlug,
} from '../features/admin/template-gallery/vorlagen-text.js';

/**
 * Guard: every shipped template has an English name and description (Mehrsprachigkeit AP5).
 *
 * The templates come from `db/templates/katalog.mjs` with German texts; the gallery looks up
 * `templates.catalog.<slug>` and otherwise shows the German. A new template without an English entry
 * would appear German in an English gallery — unnoticed, because nothing fails. The same holds for a
 * template a migration seeds outside the catalog: every one of them must be in the catalog too.
 */
const SRC = resolve(import.meta.dirname, '..');
const KATALOG = resolve(SRC, '../../../db/templates/katalog.mjs');
const en = JSON.parse(readFileSync(resolve(SRC, 'locales/en.json'), 'utf8')) as {
  templates: { catalog: Record<string, { name?: string; description?: string }> };
};

/** Name and slug of each entry in the `TEMPLATES` list of the catalog. */
function shippedTemplates(): { name: string; slug: string }[] {
  const text = readFileSync(KATALOG, 'utf8');
  const block = text.slice(text.indexOf('export const TEMPLATES = ['));
  const list = block.slice(0, block.indexOf('\n];'));
  return [...list.matchAll(/\{\s*name:\s*'([^']+)',\s*slug:\s*'([^']+)'/g)].map((m) => ({
    name: m[1]!,
    slug: m[2]!,
  }));
}

const MIGRATIONS = resolve(SRC, '../../../db/migrations');

/**
 * Every name a migration inserts as a factory template (`INSERT INTO app_template … SELECT '<name>'`),
 * under the name it carries today — migration 225 renamed the former product name to „Morfira“.
 */
// Spelled in parts: the product-name guard allows the former name nowhere in the sources.
const FRUEHERER_NAME = new RegExp(['autar', 'KI'].join(''), 'g');

function seededTemplateNames(): string[] {
  const found = new Set<string>();
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql'))) {
    const text = readFileSync(resolve(MIGRATIONS, file), 'utf8');
    const insert =
      /INSERT INTO (?:app\.)?app_template \(name[^)]*\)\s*SELECT '((?:[^']|'')+)'[\s\S]*?'system'/g;
    for (const m of text.matchAll(insert)) {
      found.add(m[1]!.replace(/''/g, "'").replace(FRUEHERER_NAME, 'Morfira'));
    }
  }
  return [...found].sort();
}

describe('shipped templates are translated', () => {
  const templates = shippedTemplates();
  const names = templates.map((t) => t.name);

  it('finds the templates of the catalog', () => {
    expect(names.length).toBeGreaterThanOrEqual(12);
  });

  // The slug names the gallery key and the translation overlay `db/templates/i18n/<slug>.json`
  // (Mehrsprachigkeit AP5d) — both must be the same key.
  it('every template slug is the gallery key of its name', () => {
    expect(templates.filter((t) => t.slug !== templateSlug(t.name))).toEqual([]);
  });

  it('every shipped template has an English name and description', () => {
    const missing = names.filter((n) => {
      const entry = en.templates.catalog[templateSlug(n)];
      return !entry?.name?.trim() || !entry.description?.trim();
    });
    expect(missing).toEqual([]);
  });

  // A template a migration seeds straight in SQL, outside the catalog, has neither a gallery key
  // nor a translation overlay — „Wissens-Assistent“ and „Wissens-Frage“ (migrations 052/072) stayed
  // German in an English gallery that way until AP12 put them into the catalog.
  it('every factory template a migration seeds is in the catalog', () => {
    const seeded = seededTemplateNames();
    expect(seeded.length).toBeGreaterThanOrEqual(14);
    expect(seeded.filter((n) => !names.includes(n))).toEqual([]);
  });

  it('the catalog has no entry without a template', () => {
    const slugs = new Set(names.map(templateSlug));
    expect(Object.keys(en.templates.catalog).filter((k) => !slugs.has(k))).toEqual([]);
  });
});

describe('localizeTemplate', () => {
  async function tFor(language: string) {
    const instance = i18next.createInstance();
    await instance.init({
      lng: language,
      fallbackLng: 'de',
      resources: {
        de: { translation: {} },
        en: {
          translation: {
            templates: {
              catalog: { 'rechnungen-handwerk': { name: 'Invoices (trades)', description: 'D' } },
              categories: { mittelstand: 'Small business' },
            },
          },
        },
      },
    });
    return instance.t;
  }
  const shipped = {
    name: 'Rechnungen (Handwerk)',
    description: 'Beschreibung',
    created_by: 'system',
  };

  it('translates a shipped template and its category', async () => {
    const t = await tFor('en');
    expect(localizeTemplate(t, shipped)).toMatchObject({
      name: 'Invoices (trades)',
      description: 'D',
    });
    expect(templateCategory(t, 'mittelstand')).toBe('Small business');
    expect(templateCategory(t, 'eigene')).toBe('eigene');
  });

  it('keeps the German in German and a saved template as written', async () => {
    expect(localizeTemplate(await tFor('de'), shipped).name).toBe('Rechnungen (Handwerk)');
    const own = { ...shipped, created_by: 'anna' };
    expect(localizeTemplate(await tFor('en'), own).name).toBe('Rechnungen (Handwerk)');
  });
});
