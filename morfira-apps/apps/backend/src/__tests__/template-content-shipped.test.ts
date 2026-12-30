import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  TOENE,
  checkContentTable,
  localizeTemplateData,
  mapSqlLiterals,
  type ContentTranslations,
} from '@morfira/builder-shared';
import { localizeDeep } from '@morfira/token-resolver';
import type { AppBundle } from '@morfira/zod-schemas';
import { describe, expect, it, vi } from 'vitest';

/**
 * Guard: an app created from a shipped template speaks one language (ADR 0640).
 *
 * The pages of a template are bilingual, its content is translated when the app is created — with the
 * table `db/templates/i18n/content/<slug>.json`, applied to every place where a value or a text stands.
 * Three things would go wrong without anyone noticing: a word without an entry stays German; a word at a
 * new kind of place is not found, and a filter no longer matches what is stored; two values that differ in
 * German get the same English word, and one of them disappears. Each has a test here. What the database makes
 * of it is checked by `template-content-pg.test.ts`.
 *
 * Translate with `node db/templates/vorlagen-texte.mjs extract|merge <dir>`.
 */
vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), on: vi.fn(), connect: vi.fn() },
  ddlPool: { query: vi.fn(), on: vi.fn(), connect: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const { findBuildIssues } = await import('../services/ai/builder-validate.js');
const { felderJeTabelle, keyFieldsByTable, seitenHinweise } =
  await import('../services/ai/oberflaechen-hinweis.js');

const TEMPLATE_DIR = resolve(import.meta.dirname, '../../../../db/templates');
interface Template {
  name: string;
  slug: string;
  bundle: object;
}
const { TEMPLATES } = (await import(resolve(TEMPLATE_DIR, 'katalog.mjs'))) as {
  TEMPLATES: Template[];
};
const { shipped } = (await import(resolve(TEMPLATE_DIR, 'shipped.mjs'))) as {
  shipped: (t: Template) => { bundle: AppBundle & { translations?: ContentTranslations } };
};

/** Templates without a table: their pages are bilingual, their values and messages stay German. */
const GERMAN_CONTENT = [
  'morfira-entdecken',
  'kontaktverwaltung',
  'urlaubsantrag',
  'wartungs-checkliste',
  'inventar',
  'besprechungsprotokolle',
  'kpi-dashboard',
  'antrags-workflow',
  'rechnungseingang',
  'rechnungen-handwerk',
  'wissens-assistent',
  'wissens-frage',
];

const BOTH = TEMPLATES.map((t) => ({ slug: t.slug, bundle: shipped(t).bundle }));
const translated = BOTH.flatMap(({ slug, bundle }) =>
  bundle.translations ? [[slug, bundle, bundle.translations.to['en']!] as const] : []
);

it('every template has its content in English, except the ones named here', () => {
  const german = BOTH.filter((t) => !t.bundle.translations).map((t) => t.slug);
  expect(german).toEqual(GERMAN_CONTENT);
  const files = readdirSync(resolve(TEMPLATE_DIR, 'i18n/content')).sort();
  expect(files).toEqual(translated.map(([slug]) => `${slug}.json`).sort());
});

it('no English text has a German word in it, except in a proper name', () => {
  const GERMAN_WORD =
    /(?<![\p{L}-])(?:und|oder|nicht|keine?|für|mit|ist|sind|wird|werden|der|das|dem|den|eine?|zum|zur|bei|vom|nach|noch|bitte|auf|aus|über)(?![\p{L}-])/iu;
  const NAMES = ['Peter und Ute Seidel', 'Landgasthof Zum Hirsch'];
  const found = BOTH.flatMap(({ slug, bundle }) =>
    [...texts(bundle).map((t) => t.en), ...Object.values(bundle.translations?.to['en'] ?? {})]
      .filter((text) => GERMAN_WORD.test(text) && !NAMES.includes(text))
      .map((text) => `${slug}: ${text}`)
  );
  expect(found).toEqual([]);
});

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const i18n = (v: unknown): { de: string; en: string } | null =>
  isObj(v) && isObj(v['$i18n']) ? (v['$i18n'] as { de: string; en: string }) : null;

/** Every string and every key (`{}`) outside the bilingual texts, with the kind of place it stands at. */
function strings(node: unknown, place = ''): [place: string, text: string][] {
  if (typeof node === 'string') return [[place, node]];
  if (Array.isArray(node)) return node.flatMap((v) => strings(v, `${place}[]`));
  if (!isObj(node) || i18n(node)) return [];
  return Object.entries(node).flatMap(([key, value]) => [
    [`${place}.{}`, key] as [string, string],
    ...strings(value, place ? `${place}.${key}` : key),
  ]);
}

/** Every bilingual text of the bundle. */
function texts(node: unknown): { de: string; en: string }[] {
  const pair = i18n(node);
  if (pair) return [pair];
  if (Array.isArray(node)) return node.flatMap(texts);
  return isObj(node) ? Object.values(node).flatMap(texts) : [];
}

/**
 * Where a word of the table is a name and stays: of an element, a column, a field, a role, a step — or a
 * tone of the platform (`gut`, `kritisch`).
 */
const isName = (place: string, word: string): boolean =>
  /\.(?:ref_name|reloadRefs|openIfParam|field|column|id|source|target)$/.test(place) ||
  /^(?:roles|recordSchemas\[\]\.fields|pages\[\]\.elements\[\]\.config\.fields)\[\]\.name$/.test(
    place
  ) ||
  place === 'sampleRecords[].rows[].{}' ||
  (/(?:[tT]one|\.colors\.[^.]+)$/.test(place) && (TOENE as readonly string[]).includes(word));

/** What a person or a query tells apart, per place: keys of an object, options, literals, sample values. */
function distinct(app: AppBundle): Map<string, number> {
  const out = new Map<string, number>();
  const count = (place: string, values: unknown[]) =>
    out.set(place, new Set(values.map((v) => JSON.stringify(v))).size);
  const walk = (node: unknown, place: string): void => {
    if (Array.isArray(node)) {
      if (node.every((v) => typeof v === 'string')) count(place, node);
      node.forEach((v, i) => walk(v, `${place}/${i}`));
    } else if (isObj(node)) {
      count(place, Object.keys(node));
      // By position: the keys themselves may be translated.
      Object.values(node).forEach((v, i) => walk(v, `${place}/${i}`));
    } else if (typeof node === 'string' && /\bSELECT\b/.test(node)) {
      const literals: string[] = [];
      mapSqlLiterals(node, (s) => (literals.push(s), s));
      // The two lists of signs for a number are one and the same in English.
      count(
        `${place} (query)`,
        literals.filter((s) => !/^[.,]{2}$/.test(s))
      );
    }
  };
  walk(app, '');
  for (const { collection, rows } of app.sampleRecords ?? []) {
    for (const field of new Set(rows.flatMap((r) => Object.keys(r)))) {
      count(
        `${collection}.${field}`,
        rows.map((r) => r[field])
      );
    }
  }
  return out;
}

/** Actions and reports the elements and steps name, and the ones that exist. */
function references(app: AppBundle): { missing: string[]; doubled: string[] } {
  const actions = (app.actions ?? []).map((a) => a.name);
  const reports = (app.reports ?? []).map((r) => r.name);
  const missing = strings(app)
    .filter(
      ([place, name]) =>
        (/\._\w*[aA]ctionName$/.test(place) && !actions.includes(name)) ||
        (/\._reportName$/.test(place) && !reports.includes(name))
    )
    .map(([, name]) => name);
  const doubled = [actions, reports].flatMap((l) => l.filter((n, i) => l.indexOf(n) !== i));
  return { missing, doubled };
}

/** What the platform's own checks say about the app: structure, references, design, interface. */
function findings(app: AppBundle): string[] {
  const schemas = app.recordSchemas ?? [];
  const context = {
    generation: 2,
    felder: felderJeTabelle(schemas),
    keyFields: keyFieldsByTable(
      schemas.map((s) => ({ collection: s.collection, key_field: s.keyField ?? null }))
    ),
  } as Parameters<typeof seitenHinweise>[3];
  return [
    ...findBuildIssues(app).map((i) => `${i.page}: ${i.messageKey}`),
    ...app.pages.flatMap((p) =>
      seitenHinweise(
        p.slug,
        p.elements.map((e, id) => ({
          id,
          type: e.element_type,
          ref: e.ref_name ?? null,
          config: e.config,
          dataSource: e.data_source,
        })) as Parameters<typeof seitenHinweise>[1],
        (p.layouts ?? {}) as Parameters<typeof seitenHinweise>[2],
        context
      ).map((h) => `${h.page}/${String(h.messageParams['element'])}: ${h.messageKey}`)
    ),
  ];
}

/** Literals that fall together on purpose: the name of a period in the address and in `date_trunc`. */
const TOGETHER: Record<string, string[]> = {
  architekturbuero: ["'woche' and 'week', 'monat' and 'month'"],
};

describe.each(translated)('%s in English', (slug, bundle, table) => {
  const german = localizeTemplateData(bundle, 'de') as AppBundle;
  const english = localizeTemplateData(bundle, 'en') as AppBundle;

  it('the table names every value, message and word in a query — and nothing else', () => {
    const { missing, unused, broken } = checkContentTable(bundle, table);
    expect(missing).toEqual([]);
    expect(unused).toEqual([]);
    // Empty, or a token (`${…}`) lost.
    expect(broken).toEqual([]);
  });

  it('a part of a text keeps the spaces around it', () => {
    const edges = (s: string) => [/^\s*/.exec(s)![0], /\s*$/.exec(s)![0]];
    const wrong = Object.entries(table).filter(
      ([de, en]) => edges(de).join('|') !== edges(en).join('|')
    );
    expect(wrong).toEqual([]);
  });

  it('no translated word is left in German, except where it is a name', () => {
    const left = strings(english)
      .filter(([, text]) => Object.hasOwn(table, text) && table[text] !== text)
      .filter(([place, text]) => !isName(place, text))
      .map(([place, text]) => `${place}: ${text}`);
    expect([...new Set(left)]).toEqual([]);
  });

  it('a query writes a number into a text in the one form that can follow the language', () => {
    // `translate(to_char(n, 'FM999G990 "€"'), ',.', '.,')` gives `1.234 €`, in English `€1,234`. With
    // `replace(…, ',', '.')` the English text would keep `1.234 €` — one euro and a bit.
    const wrong = (app: AppBundle, signs: string) =>
      strings(app)
        .filter(([place]) => /\.(?:query|sql)$/.test(place))
        .flatMap(([, query]) => [
          ...[...query.matchAll(/'[^',]*FM[^']*[09][^']*'\)(.{0,13})/g)].filter(
            (m) => m[1] !== signs
          ),
          // What a person types may have a comma: `replace(${params.stunden}::text, ',', '.')` reads it.
          ...query.matchAll(/(?<!\}::text), ?'[.,]', ?'[.,]'\)/g),
        ])
        .map((m) => m[0]);
    expect(wrong(german, `, ',.', '.,')`)).toEqual([]);
    expect(wrong(english, `, ',.', ',.')`)).toEqual([]);
  });

  it('every button finds its action and every step its report', () => {
    for (const app of [german, english]) {
      expect(references(app)).toEqual({ missing: [], doubled: [] });
    }
    expect(strings(english).some(([place]) => place.endsWith('ctionName'))).toBe(true);
  });

  it('what differs in German differs in English: options, colors per value, conditions, sample rows', () => {
    const de = distinct(german);
    const en = distinct(english);
    expect([...en.keys()]).toEqual([...de.keys()]);
    const merged = [...de].filter(([place, n]) => en.get(place) !== n).map(([place]) => place);
    expect(merged, 'two values share one translation').toHaveLength(TOGETHER[slug]?.length ?? 0);
  });

  it('a text that quotes a button, a page or a value quotes it by its English name', () => {
    const pairs = [...texts(bundle), ...Object.entries(table).map(([de, en]) => ({ de, en }))];
    const names = new Map<string, string[]>();
    for (const { de, en } of pairs) {
      if (de.length < 60) names.set(de, [...(names.get(de) ?? []), en.toLowerCase()]);
    }
    const wrong = pairs.flatMap(({ de, en }) =>
      [...de.matchAll(/„([^“”"]+)[“”"]/g)]
        .map((m) => m[1]!)
        .filter((quoted) => names.has(quoted))
        .filter((quoted) => !names.get(quoted)!.some((name) => en.toLowerCase().includes(name)))
        .map((quoted) => `„${quoted}“ (${names.get(quoted)!.join(' / ')}): ${en}`)
    );
    expect(wrong).toEqual([]);
  });

  it("the platform's own checks say the same about both apps", () => {
    const say = (app: AppBundle, locale: string) =>
      findings(localizeDeep(app, locale) as AppBundle);
    expect(say(english, 'en')).toEqual(say(german, 'de'));
  });
});
