import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { localizeTemplateData } from '@morfira/builder-shared';
import type { AppBundle, TemplateBundle } from '@morfira/zod-schemas';
import type { Express } from 'express';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * An example template in German and in English is the same app (ADR 0640).
 *
 * One value of the content table stands in many places at once: in the options of a field, in the sample
 * records, in a filter, in a `CASE` of a query, in the condition of a button. Miss one of them and the English
 * app still opens — only a list stays empty, or a button never appears. So each template is created here in both
 * languages, and what a person can reach is compared: every page as it opens, with a row selected and through
 * every address with a fixed value; every button on the rows it stands at, and on a row it is hidden from; every
 * form; at the end every table. The English side must be the German one with its texts translated, cell by cell.
 *
 * It also runs every action of the templates once, in both languages — a button that can only fail is red here.
 */
const URL_ADMIN = process.env['TEST_PG_URL'];
const PASSWORD = process.env['TEST_PG_ROLE_PASSWORD'] ?? 'wegwerf';
const files = mkdtempSync(join(tmpdir(), 'template-content-'));

function urlAs(user: string): string {
  const url = new URL(URL_ADMIN!);
  url.username = user;
  url.password = PASSWORD;
  return url.toString();
}
// The roles of operation: a query of an app runs as the role of the app, not as superuser.
if (URL_ADMIN) {
  process.env['DATABASE_URL'] = urlAs('app_rt');
  process.env['READ_DATABASE_URL'] = urlAs('app_reader');
  process.env['DDL_DATABASE_URL'] = urlAs('app_owner');
  process.env['BACKUP_DATABASE_URL'] = urlAs('morfira_backup');
  process.env['APP_DB_ROLE_SECRET'] = 'template-content-test-secret-0123456789';
  process.env['RESOURCES_DIR'] = files;
}

type Obj = Record<string, unknown>;
type Params = Record<string, string>;
type Locale = 'de' | 'en';
type Both<T> = Record<Locale, T>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const both = async <T>(make: (locale: Locale) => Promise<T> | T): Promise<Both<T>> => ({
  de: await make('de'),
  en: await make('en'),
});
/**
 * What a person types into the forms, in German — for the English app the words go through the content table.
 * `=orders` stands for the first record of that collection; fields not named here are sent empty, as the form does.
 */
const TYPED: Record<string, Params[]> = {
  'Messung speichern (Kühlprotokoll)': [
    { datum: '2026-12-01', zeit: 'morgens', geraet: '=kuehlgeraete', temperatur: '2.5' },
    // Too warm and no measure entered: rejected, with a message that is composed in SQL.
    { datum: '2026-12-01', zeit: 'abends', geraet: '=kuehlgeraete', temperatur: '40' },
  ],
  'Wareneingang buchen': [
    { datum: '2026-12-01', artikel: '=artikel', menge: '12', mhd: '2027-03-01' },
  ],
  'Abschrift buchen (Teilmenge)': [{ charge: '=wareneingang', menge: '1', grund: 'Bruch' }],
  'Einzelbuchung Zeit (Tablet)': [
    { auftrag: '=auftraege', mitarbeiter: '=mitarbeiter', art: 'Fahrt', stunden: '1,5' },
  ],
  'Kolonne: Regen-Abbruch buchen': [{ auftrag: '=auftraege' }],
  'Kolonne: 8 Std. Arbeit buchen': [{ auftrag: '=auftraege' }],
  'Materialverbrauch buchen (Tablet)': [
    { auftrag: '=auftraege', material: '=material', menge: '2' },
  ],
  'Tagesbericht buchen (Tablet)': [
    { auftrag: '=auftraege', wetter: 'bewölkt', fortschritt: '40', kolonne: 'Kolonne 2' },
  ],
  'Zusatzarbeit buchen (Tablet)': [
    { auftrag: '=auftraege', beschreibung: 'X', stunden: '2', bestaetigt: 'Ja' },
  ],
  'Anfrage aufnehmen': [{ kunde: '=kunden', titel: 'X', leistungsart: 'Sturmschaden' }],
  materialverbrauch_buchen: [
    { auftrag: '=auftraege', artikel: '=materialstamm', menge: '2', datum: '2026-12-01' },
  ],
  'Materialverbrauch buchen': [
    { auftrag: '=auftraege', artikel: '=artikel', menge: '2', datum: '2026-12-01' },
  ],
};

/** A due visit, or the button “done” would stand at no row: the sample visits lie in the future. */
const DUE_VISIT = `UPDATE "SCHEMA".pflegetermine SET datum = CURRENT_DATE
  WHERE record_key = (SELECT min(record_key) FROM "SCHEMA".pflegetermine WHERE status = $1)`;

describe.skipIf(!URL_ADMIN)('an example template in German and English is the same app', () => {
  let su: pg.Pool;
  let server: Express;
  let auth: Record<string, string>;
  let calls = 0;
  let createFrom: (bundle: TemplateBundle, locale: Locale) => Promise<number>;
  let shippedBundle: (slug: string) => TemplateBundle;

  beforeAll(async () => {
    su = new pg.Pool({ connectionString: URL_ADMIN, max: 2 });
    const { signToken } = await import('../middleware/auth.js');
    const { importApp } = await import('../services/app-transfer.js');
    const { vorlageAlsAppBuendel } = await import('../services/vorlage-anlegen.js');
    server = (await import('../app.js')).createApp();
    ({ shippedBundle } = await import(
      resolve(import.meta.dirname, '../../../../db/templates/shipped.mjs')
    ));
    createFrom = async (bundle, locale) => {
      const app = await importApp(await vorlageAlsAppBuendel(bundle, () => locale), {
        slug: `${bundle.application.slug}-${locale}`,
        username: 'admin',
      });
      expect(app.deactivated).toEqual([]);
      return app.appId;
    };
    const admin = {
      userId: 1,
      username: 'admin',
      displayName: 'Admin',
      domain: 'morfira',
      roles: ['admin'],
      isAdmin: true,
      isSuperAdmin: true,
    };
    auth = { Authorization: `Bearer ${signToken(admin)}` };
  }, 60_000);

  afterAll(async () => {
    await su?.end();
    rmSync(files, { recursive: true, force: true });
  });

  /** From ever new addresses: the rate limit per address is tested elsewhere. */
  const send = async (method: 'get' | 'post', path: string, locale: Locale, body?: object) => {
    calls += 1;
    const res = await request(server)
      [method](`/api/apps/${path}`)
      .set(auth)
      .set('Accept-Language', locale)
      .set('X-Forwarded-For', `10.0.${calls >> 8}.${calls & 255}`)
      .send(body);
    expect(res.status, `${method} ${path}: ${JSON.stringify(res.body)}`).toBe(200);
    return res.body as Obj;
  };

  it.each([
    'dorfladen',
    'architekturbuero',
    'dachdeckerei',
    'elektrohandwerk',
    'garten-und-landschaftsbau',
  ])(
    '%s',
    async (slug) => {
      const bundle = shippedBundle(slug);
      const english = translator(bundle);
      const app = await both(async (locale) => {
        const appId = await createFrom(bundle, locale);
        const schema = await su.query<{ db_schema: string }>(
          'SELECT db_schema FROM app.application WHERE id = $1',
          [appId]
        );
        const actions = await su.query<{ id: number; name: string }>(
          'SELECT id, name FROM app.application_action WHERE app_id = $1',
          [appId]
        );
        return {
          appId,
          schema: schema.rows[0]!.db_schema,
          actions: new Map(actions.rows.map((a) => [a.name, a.id])),
          // The names and texts of this language — in the shape of the template, so both sides line up.
          bundle: localizeTemplateData(bundle as AppBundle, locale, 'de'),
        };
      });
      if (slug === 'garten-und-landschaftsbau') {
        await both((locale) =>
          su.query(DUE_VISIT.replaceAll('SCHEMA', app[locale].schema), [
            locale === 'de' ? 'Eingeplant' : english('Eingeplant'),
          ])
        );
      }

      /** In one order for both languages: generated keys differ, so a row is found by what it says. */
      const inOrder = (locale: Locale, rows: Obj[] = []): Obj[] => {
        const text = new Map(rows.map((r) => [r, JSON.stringify(english(r, locale === 'de'))]));
        return [...rows].sort((a, b) => (text.get(a)! < text.get(b)! ? -1 : 1));
      };
      let filled = 0;
      const same = (value: Both<unknown>, place: string) => {
        if (Array.isArray(value.de) && value.de.length > 0) filled += 1;
        expect
          .soft(rawNumbers(value.de), `${place}: a German text with a decimal point`)
          .toEqual([]);
        expect.soft(english(value.en, false), place).toEqual(english(value.de));
      };

      // 1. The pages.
      const load = async (locale: Locale, slugOfPage: string, query = '') => {
        const path = `${app[locale].appId}/pages/${encodeURIComponent(slugOfPage)}${query}`;
        const page = (await send('get', path, locale))['data'] as LoadedPage;
        expect(page.elementErrors, path).toBeUndefined();
        return { page, rows: rowsByRef(page, page.initialData) };
      };
      const samePage = (at: Both<{ rows: Record<string, Obj[]> }>, place: string) => {
        expect(Object.keys(at.en.rows).sort(), place).toEqual(Object.keys(at.de.rows).sort());
        for (const ref of Object.keys(at.de.rows)) {
          same({ de: at.de.rows[ref], en: at.en.rows[ref] }, `${place}/${ref}`);
        }
      };
      for (const { slug: page, elements } of bundle.pages) {
        const at = await both((locale) => load(locale, page));
        samePage(at, page);
        // Master and detail: every element a query of this page refers to has its first row selected.
        const sources = JSON.stringify(elements.map((e) => e.data_source));
        const refs = [...sources.matchAll(/\$\{page\.elements\.(\w+)\.value/g)].map((m) => m[1]!);
        if (refs.length === 0) continue;
        const selected = await both(async (locale) => {
          const { page: loaded, rows } = at[locale];
          const values = refs.map((ref) => [ref, { value: inOrder(locale, rows[ref])[0] }]);
          const path = `${app[locale].appId}/pages/${loaded.page.id}/resolve`;
          const res = await send('post', path, locale, { elements: Object.fromEntries(values) });
          expect(res['errors'], path).toBeUndefined();
          return { rows: rowsByRef(loaded, res['data'] as Record<number, Obj[]>) };
        });
        samePage(selected, `${page} with ${refs.join(', ')} selected`);
      }
      const links = await both((locale) => addresses(app[locale].bundle));
      expect(links.en).toHaveLength(links.de.length);
      for (const [i, { page, query }] of links.de.entries()) {
        samePage(
          await both((locale) => load(locale, page, links[locale][i]!.query)),
          `${page}${query}`
        );
      }

      // 2. The buttons and forms. What one of them writes, the next one finds.
      const run = async (locale: Locale, name: string, params: Params) => {
        const id = app[locale].actions.get(name);
        expect(id, `${locale}: ${name}`).toBeDefined();
        const res = await send('post', `${app[locale].appId}/actions/${id}/run`, locale, {
          params,
        });
        const { status, error, field, vars } = res['data'] as Obj;
        return { status, error, field, vars };
      };
      const starts = await both((locale) => buttons(app[locale].bundle));
      expect(starts.en).toHaveLength(starts.de.length);
      const succeeded = new Set<string>();
      const press = async (i: number) => {
        const { page, ref, name } = starts.de[i]!;
        const rows = await both(async (locale) => {
          const all = inOrder(locale, (await load(locale, page)).rows[ref]);
          const { visibleIf } = starts[locale][i]!;
          const shown = all.filter((row) => applies(visibleIf, row));
          return { shown, hidden: all.filter((row) => !shown.includes(row)) };
        });
        same(await both((l) => rows[l].shown.map((r) => r['record_key'])), `rows with ${name}`);
        for (const kind of ['shown', 'hidden'] as const) {
          if (!rows.de[kind][0] || !rows.en[kind][0]) continue;
          const result = await both((locale) => {
            const button = starts[locale][i]!;
            return run(locale, button.name, fromRow(button.params, rows[locale][kind][0]!));
          });
          same(result, `${name} on a row it is ${kind} at`);
          if (kind === 'hidden') continue;
          expect.soft(result.de, name).toMatchObject({ status: 'success' });
          succeeded.add(name);
        }
      };
      const type = async (i: number) => {
        const { name, fields } = starts.de[i]!;
        expect(Object.keys(TYPED), `${name}: what does a person type here?`).toContain(name);
        const results = [];
        for (const typed of TYPED[name]!) {
          const result = await both(async (locale) => {
            const params: Params = Object.fromEntries(fields.map((field) => [field, '']));
            for (const [field, text] of Object.entries(typed)) {
              if (text.startsWith('=')) {
                const table = `"${app[locale].schema}"."${text.slice(1)}"`;
                const found = await su.query(`SELECT min(record_key) AS key FROM ${table}`);
                params[field] = found.rows[0].key;
              } else params[field] = locale === 'de' ? text : (english(text) as string);
            }
            return run(locale, starts[locale][i]!.name, params);
          });
          same(result, `${name} ${JSON.stringify(typed)}`);
          results.push(result.de);
        }
        expect.soft(results[0], name).toMatchObject({ status: 'success' });
        succeeded.add(name);
      };
      for (const i of starts.de.keys()) await (starts.de[i]!.inRow ? press(i) : type(i));
      // A second round for the buttons that only stand at a row another button has made.
      for (const [i, { inRow, name }] of starts.de.entries()) {
        if (inRow && !succeeded.has(name)) await press(i);
      }
      expect([...succeeded].sort()).toEqual([...app.de.actions.keys()].sort());

      // 3. Everything that is stored now.
      for (const { collection } of bundle.recordSchemas ?? []) {
        const rows = await both(async (locale) => {
          const table = `"${app[locale].schema}"."${collection}"`;
          return (await su.query(`SELECT to_jsonb(t) AS row FROM ${table} t`)).rows.map(
            (r) => r.row
          );
        });
        same(rows, `table ${collection}`);
      }
      // Two empty lists are the same, too: most of what is compared here must have rows.
      expect(filled).toBeGreaterThan(30);
    },
    120_000
  );
});

interface LoadedPage {
  page: { id: number };
  elements: { id: number; ref_name: string | null }[];
  initialData: Record<number, Obj[]>;
  elementErrors?: Record<number, unknown>;
}
/** The rows of each named element. */
const rowsByRef = (page: LoadedPage, rows: Record<number, Obj[]>): Record<string, Obj[]> =>
  Object.fromEntries(
    page.elements.flatMap(({ id, ref_name }) =>
      ref_name && rows[id] ? [[ref_name, rows[id]]] : []
    )
  );

interface Condition {
  field: string;
  op: string;
  value?: unknown;
}
/** The conditions that occur in the templates, as the table evaluates them (`row-format.ts`). */
const applies = (conditions: Condition[], row: Obj): boolean =>
  conditions.every(({ field, op, value }) => {
    const cell = row[field] ?? '';
    if (op === '==') return cell === value;
    if (op === 'in') return (value as string[]).includes(String(cell));
    if (op === 'not_in') return !(value as string[]).includes(String(cell));
    if (op === 'empty') return cell === '';
    if (op === 'not_empty') return cell !== '';
    throw new Error(`this test does not know the condition “${op}”`);
  });

const fromRow = (params: Params, row: Obj): Params =>
  Object.fromEntries(
    Object.entries(params).map(([key, value]) => [
      key,
      value.replace(/\$\{row\.(\w+)\}/g, (_, field: string) => String(row[field] ?? '')),
    ])
  );

interface Button {
  page: string;
  ref: string;
  name: string;
  /** At every row of a table — otherwise a form or a single button. */
  inRow: boolean;
  params: Params;
  visibleIf: Condition[];
  fields: string[];
}
/** Every place an action is started from, in the order of the pages. */
function buttons(bundle: AppBundle): Button[] {
  return bundle.pages.flatMap((page) =>
    page.elements.flatMap((element) =>
      nodes(element.config).flatMap(([key, node]) => {
        const name = node['_actionName'] ?? node['_submitActionName'];
        if (typeof name !== 'string') return [];
        const button: Button = {
          page: page.slug,
          ref: element.ref_name ?? '',
          name,
          inRow: key === 'rowActions',
          params: (node['params'] ?? {}) as Params,
          visibleIf: (node['visibleIf'] ?? []) as Condition[],
          fields: ((node['fields'] ?? []) as { name: string }[]).map((f) => f.name),
        };
        return [button];
      })
    )
  );
}

/** Every address with a fixed value that leads to a page of the app (`?filter=offen`). */
function addresses(bundle: AppBundle): { page: string; query: string }[] {
  return bundle.pages.flatMap((page) =>
    page.elements.flatMap((element) =>
      nodes(element.config).flatMap(([, node]) =>
        Object.values(node).flatMap((value) => {
          const address = /^(?:\/\$\{app\.APP_SLUG\}\/([\w-]+))?(\?[^$\s]+=[^$\s]+)$/;
          const found = typeof value === 'string' && address.exec(value);
          return found ? [{ page: found[1] ?? page.slug, query: found[2]! }] : [];
        })
      )
    )
  );
}

/** Every object in a configuration, with the key it (or its list) stands under. */
const nodes = (value: unknown, key = ''): [key: string, node: Obj][] =>
  Array.isArray(value)
    ? value.flatMap((v) => nodes(v, key))
    : isObj(value)
      ? [[key, value], ...Object.entries(value).flatMap(([k, v]) => nodes(v, k))]
      : [];

/**
 * Texts with a number as the database writes it (`Rest 3.5 kg`): a query joined a number to a text without
 * writing it in German. A cell that is nothing but a number is formatted by the page.
 */
const rawNumbers = (value: unknown): string[] =>
  typeof value === 'string'
    ? /\p{L}|€/u.test(value) && /(?<![\w.])\d+\.\d{1,2}(?![\w.])/.test(value)
      ? [value]
      : []
    : isObj(value) || Array.isArray(value)
      ? Object.values(value).flatMap(rawNumbers)
      : [];

/**
 * What the English app must show for a value of the German one: a text of the template in its translation, a
 * composed text part by part, a date in the English order, a number with English signs. With `translate: false`
 * only the preparation for the comparison: lists of rows in one order, and without what differs between any two
 * apps (generated keys, times).
 */
function translator(bundle: TemplateBundle) {
  const words = new Map<string, string>();
  for (const [, node] of nodes(bundle.sampleRecords)) {
    const text = node['$i18n'] as Both<string> | undefined;
    if (text) words.set(text.de, text.en);
  }
  for (const [de, en] of Object.entries(bundle.translations!.to['en']!)) {
    // How a query writes a number is not a word of a text; `part` below knows it.
    if (/\p{L}/u.test(de)) words.set(de, en);
  }
  // `initcap(…)` in a query: “morgens” is shown as “Morgens”.
  const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  for (const [de, en] of [...words]) {
    if (!words.has(capital(de))) words.set(capital(de), capital(en));
  }

  const LETTER = '[\\p{L}\\p{N}]';
  const whole = (word: string) => {
    const before = /^[\p{L}\p{N}]/u.test(word) ? `(?<!${LETTER})` : '';
    const after = /[\p{L}\p{N}]$/u.test(word) ? `(?!${LETTER})` : '';
    return before + word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + after;
  };
  const longestFirst = [...words.keys()].sort((a, b) => b.length - a.length).map(whole);
  const MAIL = '[\\w.+-]+@[\\w.-]+';
  const DATE = '(?<!\\d)\\d{2}\\.\\d{2}\\.(?:\\d{4}|\\d{2})?(?!\\d)';
  // As a query writes it into a text: `1.234,50 €`, `48,2`, `420 €`.
  const NUMBER =
    '(?<![\\d.,])(?:\\d{1,3}(?:\\.\\d{3})+(?:,\\d+)?|\\d+,\\d+|\\d+(?= €))(?![\\d.,]*\\d)(?: €)?';
  const parts = new RegExp([MAIL, ...longestFirst, DATE, NUMBER].join('|'), 'gu');
  const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
  const part = (text: string) => {
    if (words.has(text)) return words.get(text)!;
    const date = /^(\d{2})\.(\d{2})\.(\d*)$/.exec(text);
    if (date) return `${date[1]} ${MONTHS[Number(date[2]) - 1]} ${date[3]}`.trim();
    const number = /^([\d.,]+)( €)?$/.exec(text);
    if (!number) return text;
    return (
      (number[2] ? '€' : '') + number[1]!.replace(/[.,]/g, (sign) => (sign === '.' ? ',' : '.'))
    );
  };
  const prepared = (text: string) =>
    text
      .replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '<key>')
      .replace(/^\/api\/resources\/\d+\//, '/api/resources/<app>/')
      .replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|\+00:00)$/, '<time>');

  const convert = (value: unknown, translate: boolean): unknown => {
    if (typeof value === 'string') {
      const text = prepared(value);
      // `12.500` alone is a number of the database, not a text.
      if (!translate || /^-?\d+(?:\.\d+)?$/.test(text)) return text;
      return words.get(text) ?? text.replace(parts, part);
    }
    if (Array.isArray(value)) {
      const list = value.map((v) => convert(v, translate));
      const order = new Map(list.map((v) => [v, JSON.stringify(v)]));
      return list.sort((a, b) => (order.get(a)! < order.get(b)! ? -1 : 1));
    }
    if (!isObj(value)) return value;
    // A stored file: its bytes and its number are its own.
    const own = 'base64' in value ? ['base64'] : 'retainUntil' in value ? ['id'] : [];
    return Object.fromEntries(
      Object.keys(value)
        .filter((key) => !own.includes(key))
        .sort()
        .map((key) => [key, convert(value[key], translate)])
    );
  };
  return (value: unknown, translate = true): unknown => convert(value, translate);
}
