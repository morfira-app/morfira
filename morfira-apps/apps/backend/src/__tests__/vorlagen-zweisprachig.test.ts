import { describe, expect, it } from 'vitest';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  isText,
  localizeTemplateData,
  templateTexts,
  textTokens,
  type OverlayRefusal,
} from '@morfira/builder-shared';
import { appBundleSchema, templateBundleSchema } from '@morfira/zod-schemas';
import { localizeDeep } from '@morfira/token-resolver';

/**
 * Guard: the factory templates speak German and English (Mehrsprachigkeit AP5d, ADR 0026).
 *
 * The bundles in `db/templates/katalog.mjs` are German; the translation lies next to them in
 * `db/templates/i18n/<slug>.json` and is laid over by `db/templates/shipped.mjs` — for the seed script and
 * here. Every text a person reads — page texts, the data model, free-text sample values — is an
 * `$i18n` node. Values, messages and queries have a guard of their own (`template-content-shipped.test.ts`).
 * Translate with `node db/templates/vorlagen-texte.mjs extract|merge <dir>`.
 */
const TEMPLATE_DIR = resolve(import.meta.dirname, '../../../../db/templates');
interface Template {
  name: string;
  slug: string;
  bundle: object;
}
const katalog = (await import(resolve(TEMPLATE_DIR, 'katalog.mjs'))) as { TEMPLATES: Template[] };
const { shipped } = (await import(resolve(TEMPLATE_DIR, 'shipped.mjs'))) as {
  shipped: (t: Template) => { bundle: object; refused: OverlayRefusal[] };
};

const i18n = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && '$i18n' in v
    ? ((v as { $i18n: Record<string, unknown> }).$i18n ?? null)
    : null;

/** Every `$i18n` node of a bundle with its pointer. */
function nodes(value: unknown, ptr = ''): [string, Record<string, unknown>][] {
  const node = i18n(value);
  if (node) return [[ptr, node]];
  if (Array.isArray(value)) return value.flatMap((v, i) => nodes(v, `${ptr}/${i}`));
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([k, v]) => nodes(v, `${ptr}/${k}`));
  }
  return [];
}

it('every template has an overlay file, and every overlay file a template', () => {
  const files = readdirSync(resolve(TEMPLATE_DIR, 'i18n'))
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.slice(0, -'.json'.length))
    .sort();
  expect(files).toEqual(katalog.TEMPLATES.map((t) => t.slug).sort());
});

describe.each(katalog.TEMPLATES.map((t) => [t.slug, t] as const))('%s', (_slug, template) => {
  const { bundle, refused } = shipped(template);

  it('every overlay entry is current — its German is the one in the template', () => {
    expect(refused).toEqual([]);
  });

  it('every $i18n node has German and English, with the same tokens', () => {
    const broken = nodes(bundle)
      .filter(
        ([, n]) =>
          !isText(n['de']) ||
          !(typeof n['en'] === 'string' && n['en'].trim()) ||
          textTokens(n['de']).join() !== textTokens(n['en']).join()
      )
      .map(([p]) => p);
    expect(broken).toEqual([]);
  });

  it('is a valid template, and in either language a valid app bundle', () => {
    expect(templateBundleSchema.safeParse(bundle).error?.issues).toBeUndefined();
    for (const locale of ['de', 'en']) {
      const app = appBundleSchema.safeParse(localizeTemplateData(bundle, locale));
      expect(app.error?.issues, locale).toBeUndefined();
    }
  });

  it('the app created in German is exactly the German source', () => {
    const app = localizeDeep(localizeTemplateData(bundle, 'de'), 'de');
    expect(app).toEqual(localizeDeep(template.bundle, 'de'));
    // Byte for byte, the order of the keys included: the fingerprint of a bundle depends on it.
    expect(JSON.stringify(app)).toBe(JSON.stringify(localizeDeep(template.bundle, 'de')));
  });

  // A page text, a field label or a sample value added later (or a template regenerated from its
  // app) arrives as a plain German string — named here, until `vorlagen-texte.mjs extract|merge`
  // brings its translation. Proper names count too: they are carried with English == German.
  it.each(['page', 'model', 'sample'] as const)(
    'has no %s text that is still a plain string',
    (kind) => {
      const plain = templateTexts(bundle)
        .filter((t) => t.kind === kind && typeof t.value === 'string')
        .map((t) => t.pointer);
      expect(plain).toEqual([]);
    }
  );
});
