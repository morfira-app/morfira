// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import i18next, { type TFunction } from 'i18next';
import type { ConfigSchemaField } from '@morfira/types';
import {
  localizeSchemaField,
  nestKeys,
  schemaDrawerName,
  schemaTextEntries,
  textFingerprint,
  type SchemaTextRow,
} from '../lib/schema-texte.js';

/**
 * Guard for the texts of the element settings (ADR 0026, Nachtrag Mehrsprachigkeit AP5).
 *
 * The German source is `app.config_schema`, exported to `db/schema-export/config-schema.json`
 * (`pnpm db:schema-export`; the canon guard forces the export after every migration that touches
 * the table). From it:
 *
 * 1. `locales/schema/de.json` holds exactly the German texts of the export —
 *    rewrite: `MORFIRA_SCHEMA_TEXTE=de pnpm vitest run schema-texte`.
 * 2. `locales/schema/en.json` has the same keys, the same `{{placeholders}}` and backtick spans.
 * 3. `locales/schema/en-source.json` keeps the fingerprint of the German text each English text was
 *    translated from. A migration that changes a German text turns this red until the English is
 *    checked — then: `MORFIRA_SCHEMA_TEXTE=quelle pnpm vitest run schema-texte`.
 */
const SRC = resolve(import.meta.dirname, '..');
const ROOT = resolve(SRC, '../../..');
const EXPORT_FILE = resolve(ROOT, 'db/schema-export/config-schema.json');
const DE_FILE = resolve(SRC, 'locales/schema/de.json');
const EN_FILE = resolve(SRC, 'locales/schema/en.json');
const SOURCE_FILE = resolve(SRC, 'locales/schema/en-source.json');

const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;
const writeJson = (file: string, data: unknown) =>
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8');

const exported = readJson<{ fields: SchemaTextRow[] }>(EXPORT_FILE);
const expectedDe = schemaTextEntries(exported.fields);

const mode = process.env['MORFIRA_SCHEMA_TEXTE'];
if (mode === 'de') writeJson(DE_FILE, expectedDe);

const de = readJson<Record<string, string>>(DE_FILE);
const en = readJson<Record<string, string>>(EN_FILE);

if (mode === 'quelle') {
  writeJson(
    SOURCE_FILE,
    Object.fromEntries(
      Object.keys(en)
        .filter((k) => k in de)
        .sort()
        .map((k) => [k, textFingerprint(de[k]!)])
    )
  );
}
const source = readJson<Record<string, string>>(SOURCE_FILE);

/** The parts of a text a translation must keep verbatim. */
function fixedParts(text: string): string[] {
  return [...text.matchAll(/\{\{[^}]*\}\}|\$\{[^}]*\}|`[^`]*`/g)].map((m) => m[0]).sort();
}

/** Keys whose English was translated from another German text than the current one. */
function staleKeys(german: Record<string, string>, fingerprints: Record<string, string>): string[] {
  return Object.keys(german).filter((k) => fingerprints[k] !== textFingerprint(german[k]!));
}

describe('schema texts (element settings) in de and en', () => {
  it('the export has texts', () => {
    expect(Object.keys(expectedDe).length).toBeGreaterThan(1000);
  });

  it('de.json holds exactly the German texts of the export', () => {
    expect(de).toEqual(expectedDe);
  });

  it('en.json has every key of de.json and no other', () => {
    const missing = Object.keys(de).filter((k) => !en[k]?.trim());
    const orphans = Object.keys(en).filter((k) => !(k in de));
    expect({ missing, orphans }).toEqual({ missing: [], orphans: [] });
  });

  it('placeholders and code spans survive the translation', () => {
    const broken = Object.keys(de).filter(
      (k) => k in en && fixedParts(de[k]!).join('\n') !== fixedParts(en[k]!).join('\n')
    );
    expect(broken).toEqual([]);
  });

  it('every English text was translated from the current German text', () => {
    expect(staleKeys(de, source)).toEqual([]);
    expect(Object.keys(source).filter((k) => !(k in de))).toEqual([]);
  });

  it('both files nest without collisions', () => {
    expect(() => nestKeys(de)).not.toThrow();
    expect(() => nestKeys(en)).not.toThrow();
  });
});

describe('the guard catches what it is meant to', () => {
  it('a changed German text makes its English stale', () => {
    const german = { 'element.x.a.label': 'Alt' };
    const fingerprints = { 'element.x.a.label': textFingerprint('Alt') };
    expect(staleKeys(german, fingerprints)).toEqual([]);
    expect(staleKeys({ 'element.x.a.label': 'Neu' }, fingerprints)).toEqual(['element.x.a.label']);
  });

  it('a key that is both a text and a parent is rejected', () => {
    expect(() => nestKeys({ 'element.x.a': 'A', 'element.x.a.label': 'B' })).toThrow(/collides/);
  });

  it('a lost placeholder is visible', () => {
    expect(fixedParts('Wert `x` mit {{n}}')).not.toEqual(fixedParts('Value with {{n}}'));
  });
});

describe('localizeSchemaField', () => {
  const field = {
    id: 1,
    scope: 'element.demo',
    field_key: 'mode',
    sort_order: 1,
    definition: {
      type: 'select',
      label: 'Modus',
      helpText: 'Wie es läuft.',
      placeholder: 'Wählen',
      drawer: 'Zweite Aktion',
      options: [
        { label: 'Nein', value: '' },
        { label: { $i18n: { de: 'Schnell', en: 'Fast' } }, value: 'fast' },
      ],
      defaultValue: { $i18n: { de: 'a', en: 'b' } },
    },
  } as unknown as ConfigSchemaField;

  async function tFor(language: string): Promise<TFunction> {
    const instance = i18next.createInstance();
    await instance.init({
      lng: language,
      fallbackLng: 'de',
      resources: {
        de: { translation: { schema: nestKeys({}) } },
        en: {
          translation: {
            schema: nestKeys({
              'element.demo.mode.label': 'Mode',
              'element.demo.mode.help': 'How it runs.',
              'element.demo.mode.options._none': 'No',
              'drawer.zweite-aktion': 'Second action',
            }),
          },
        },
      },
    });
    return instance.t;
  }

  it('takes the English texts from the locale file', async () => {
    const t = await tFor('en');
    const def = localizeSchemaField(t, 'en', field).definition;
    expect(def.label).toBe('Mode');
    expect(def.helpText).toBe('How it runs.');
    expect(def.options?.map((o) => o.label)).toEqual(['No', 'Fast']);
    expect(schemaDrawerName(t, 'Zweite Aktion')).toBe('Second action');
  });

  it('falls back to the stored text and keeps grouping and default values', async () => {
    const t = await tFor('en');
    const def = localizeSchemaField(t, 'en', field).definition;
    expect(def.placeholder).toBe('Wählen');
    expect(def.drawer).toBe('Zweite Aktion');
    expect(def.defaultValue).toEqual({ $i18n: { de: 'a', en: 'b' } });
  });

  it('shows the German texts in German', async () => {
    const t = await tFor('de');
    const def = localizeSchemaField(t, 'de', field).definition;
    expect(def.label).toBe('Modus');
    expect(def.options?.map((o) => o.label)).toEqual(['Nein', 'Schnell']);
  });
});

describe('the real locale bundles carry the schema texts', () => {
  it('a known field reads English in English', async () => {
    const { LOCALE_BUNDLES } = await import('../locales/index.js');
    const enBundle = LOCALE_BUNDLES.find((b) => b.code === 'en')!;
    const instance = i18next.createInstance();
    await instance.init({ lng: 'en', resources: { en: { translation: enBundle.messages } } });
    const key = 'schema.element.agent.label.label';
    expect(instance.exists(key)).toBe(true);
    expect(instance.t(key)).toBe(en['element.agent.label.label']);
  });
});
