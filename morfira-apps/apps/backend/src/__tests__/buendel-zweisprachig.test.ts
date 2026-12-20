import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isText, visibleTexts, type VisibleText } from '@morfira/builder-shared';

/**
 * Guard: the shipped apps speak German and English (Mehrsprachigkeit AP5c, ADR 0026).
 *
 * Every visible text of the bundles — page title, page help, element labels, column titles, help
 * texts, empty texts, confirm texts — is an `$i18n` node with a German and an English value. A page
 * added from a new instance export brings plain German strings; this guard names them, and
 * `node scripts/inhalte-zweisprachig.mjs extract|apply` turns them into bilingual nodes.
 */
const ROOT = resolve(import.meta.dirname, '../../../..');
const BUNDLES = ['bundles/core-console/core-console.json', 'bundles/wissen/wissen.json'];

const visible = (file: string): VisibleText[] =>
  visibleTexts(JSON.parse(readFileSync(resolve(ROOT, file), 'utf8')));

const i18n = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && '$i18n' in v
    ? ((v as { $i18n: Record<string, unknown> }).$i18n ?? null)
    : null;

describe.each(BUNDLES)('%s is bilingual', (file) => {
  const texts = visible(file);

  it('finds visible texts at all', () => {
    expect(texts.length).toBeGreaterThan(200);
  });

  it('has no visible text that is still a plain string', () => {
    expect(texts.filter(([, v]) => typeof v === 'string').map(([p]) => p)).toEqual([]);
  });

  it('every text has a German and an English value', () => {
    const incomplete = texts
      .filter(([, v]) => {
        const node = i18n(v);
        return (
          !node || !isText(node['de']) || !(typeof node['en'] === 'string' && node['en'].trim())
        );
      })
      .map(([p]) => p);
    expect(incomplete).toEqual([]);
  });

  it('tokens survive the translation', () => {
    const tokens = (s: unknown) =>
      typeof s === 'string'
        ? [...s.matchAll(/\$\{[^}]*\}|\{\{[^}]*\}\}/g)].map((m) => m[0]).sort()
        : [];
    const broken = texts
      .filter(([, v]) => {
        const node = i18n(v);
        return node && tokens(node['de']).join() !== tokens(node['en']).join();
      })
      .map(([p]) => p);
    expect(broken).toEqual([]);
  });
});

describe('the guard catches what it is meant to', () => {
  it('a plain German label is found, an identifier and a token are not', () => {
    const bundle = {
      pages: [
        {
          meta: { title: 'Übersicht' },
          elements: [
            {
              config: {
                label: 'Speichern',
                field: 'status',
                options: { emptyText: { $i18n: { de: 'Leer', en: 'Empty' } } },
                data_source: { title: 'nicht anfassen' },
                columns: [{ title: '${row.name}' }],
              },
            },
          ],
        },
      ],
    };
    const found = visibleTexts(bundle).map(([p, v]) => [p, typeof v]);
    expect(found).toEqual([
      ['/pages/0/meta/title', 'string'],
      ['/pages/0/elements/0/config/label', 'string'],
      ['/pages/0/elements/0/config/options/emptyText', 'object'],
    ]);
  });
});
