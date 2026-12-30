import { describe, expect, it } from 'vitest';
import {
  checkContentTable,
  contentStrings,
  contentTable,
  mapAddressValues,
  mapFormulaLiterals,
  mapSqlLiterals,
  translateContent,
} from '../template-content.js';
import { hasTemplateDataTranslations, localizeTemplateData } from '../vorlagen-texte.js';

const upper = (s: string): string => s.toUpperCase();

/** A template in which one value (`offen`) stands at every kind of place, and as a name as well. */
const template = () => ({
  application: { slug: 'offen', name: 'Aufträge', meta: { description: 'Alle Aufträge.' } },
  roles: [{ name: 'buero', label: 'Büro' }],
  variables: [{ key: 'FIRMA', value: 'Musterbetrieb', description: 'Name im Briefkopf.' }],
  recordSchemas: [
    {
      collection: 'offen',
      keyField: 'offen',
      synonyms: ['Aufträge'],
      lock: { field: 'status', values: ['erledigt'], editable: ['notiz'] },
      transitions: { status: { offen: ['erledigt'] } },
      rules: [{ when: 'status = "offen"', check: 'menge > 0', message: 'Menge fehlt.' }],
      fields: [
        {
          name: 'status',
          type: 'select',
          options: ['offen', 'erledigt'],
          default: 'offen',
          valueMeanings: { offen: { $i18n: { de: 'Noch offen', en: 'Still open' } } },
        },
        { name: 'fertig_am', type: 'date', auto: { assignOn: { values: ['erledigt'] } } },
      ],
    },
  ],
  sampleRecords: [{ collection: 'offen', rows: [{ status: 'offen', menge: 3 }] }],
  actions: [
    {
      name: 'Auftrag erledigen',
      config: {
        nodes: [
          {
            type: 'message',
            name: 'Meldung zeigen',
            config: { title: 'Erledigt', body: 'Auftrag ${params.nr} ist erledigt.' },
          },
          { type: 'update_record', config: { collection: 'offen', data: { status: 'erledigt' } } },
        ],
      },
    },
  ],
  pages: [
    {
      slug: 'offen',
      meta: { title: { $i18n: { de: 'offen', en: 'Open jobs' } } },
      uiRules: [{ rule: { name: 'Knopf sperren', value: 'offen' } }],
      elements: [
        {
          ref_name: 'offen',
          element_type: 'table',
          data_source: {
            type: 'sql',
            query: "SELECT offen, 'ja' AS da FROM offen WHERE status = 'offen'",
          },
          config: {
            columns: [{ field: 'offen', formatter: { params: { colors: { offen: 'red' } } } }],
            options: {
              rowActions: [
                {
                  _actionName: 'Auftrag erledigen',
                  visibleIf: { field: 'status', op: '==', value: 'offen' },
                },
              ],
            },
            itemUrl: '/x/offen?filter=offen',
          },
        },
      ],
    },
  ],
});

const TABLE = {
  Aufträge: 'Jobs',
  'Alle Aufträge.': 'All jobs.',
  Büro: 'Office',
  Musterbetrieb: 'Sample company',
  'Name im Briefkopf.': 'Name in the letterhead.',
  offen: 'open',
  erledigt: 'done',
  'Menge fehlt.': 'The quantity is missing.',
  'Auftrag erledigen': 'Finish job',
  'Meldung zeigen': 'Show message',
  Erledigt: 'Done',
  'Auftrag ${params.nr} ist erledigt.': 'Job ${params.nr} is done.',
  'Knopf sperren': 'Disable button',
  ja: 'yes',
};

describe('translateContent', () => {
  const en = translateContent(template(), TABLE);

  it('puts one value in place of the other wherever the app compares it', () => {
    const schema = en.recordSchemas[0]!;
    const status = schema.fields[0]!;
    expect(status.options).toEqual(['open', 'done']);
    expect(status.default).toBe('open');
    expect(Object.keys(status.valueMeanings!)).toEqual(['open']);
    expect(schema.transitions).toEqual({ status: { open: ['done'] } });
    expect(schema.lock.values).toEqual(['done']);
    expect(schema.fields[1]!.auto).toEqual({ assignOn: { values: ['done'] } });
    expect(schema.rules[0]!.when).toBe('status = "open"');
    expect(en.sampleRecords[0]!.rows[0]).toEqual({ status: 'open', menge: 3 });
    const element = en.pages[0]!.elements[0]!;
    expect(element.config.columns[0]!.formatter.params.colors).toEqual({ open: 'red' });
    expect(element.config.options.rowActions[0]!.visibleIf.value).toBe('open');
    expect(element.config.itemUrl).toBe('/x/offen?filter=open');
    expect(en.pages[0]!.uiRules[0]!.rule.value).toBe('open');
    expect(en.actions[0]!.config.nodes[1]!.config).toEqual({
      collection: 'offen',
      data: { status: 'done' },
    });
  });

  it('translates what the app says, and what it is called', () => {
    expect(en.application).toEqual({
      slug: 'offen',
      name: 'Jobs',
      meta: { description: 'All jobs.' },
    });
    expect(en.actions[0]!.config.nodes[0]).toEqual({
      type: 'message',
      name: 'Show message',
      config: { title: 'Done', body: 'Job ${params.nr} is done.' },
    });
    expect(en.recordSchemas[0]!.rules[0]!.message).toBe('The quantity is missing.');
    expect(en.variables[0]).toEqual({
      key: 'FIRMA',
      value: 'Sample company',
      description: 'Name in the letterhead.',
    });
  });

  it('an action and a report keep their references: the name and what calls it change together', () => {
    expect(en.actions[0]!.name).toBe('Finish job');
    expect(en.pages[0]!.elements[0]!.config.options.rowActions[0]!._actionName).toBe('Finish job');
    const references = (name: string) => ({
      pages: [
        {
          elements: [
            { config: { _submitActionName: name, _saveActionName: name, _reportName: name } },
          ],
        },
      ],
    });
    expect(translateContent(references('Auftrag erledigen'), TABLE)).toEqual(
      references('Finish job')
    );
  });

  it('leaves names alone, also when a name is the same word as a value', () => {
    expect(en.recordSchemas[0]!.collection).toBe('offen');
    expect(en.recordSchemas[0]!.keyField).toBe('offen');
    expect(en.recordSchemas[0]!.fields[0]!.name).toBe('status');
    expect(en.roles[0]).toEqual({ name: 'buero', label: 'Office' });
    expect(en.pages[0]!.slug).toBe('offen');
    const element = en.pages[0]!.elements[0]!;
    expect(element.ref_name).toBe('offen');
    expect(element.config.columns[0]!.field).toBe('offen');
    // In a query the word is a name without quotes and a value with them.
    expect(element.data_source.query).toBe(
      "SELECT offen, 'yes' AS da FROM offen WHERE status = 'open'"
    );
  });

  it('leaves page texts bilingual, the input unchanged and an unlisted string as it is', () => {
    expect(en.pages[0]!.meta.title).toEqual({ $i18n: { de: 'offen', en: 'Open jobs' } });
    const before = template();
    translateContent(before, TABLE);
    expect(before).toEqual(template());
    expect(translateContent(template(), {})).toEqual(template());
  });
});

describe('literals in SQL, formulas and addresses', () => {
  it('SQL: only string literals, never comments, identifiers or code', () => {
    const sql = `SELECT "offen", 'offen' -- 'offen'
      /* 'offen' */ FROM t WHERE a = $$offen$$ AND b = $x$offen$x$ AND c = E'offen' AND d = 'offen'`;
    expect(mapSqlLiterals(sql, upper)).toBe(
      sql.replace("'offen' --", "'OFFEN' --").replace("d = 'offen'", "d = 'OFFEN'")
    );
  });

  it('SQL: a quote in the translation stays inside the literal', () => {
    expect(mapSqlLiterals("SELECT 'x'", () => "today's; DROP TABLE t --")).toBe(
      "SELECT 'today''s; DROP TABLE t --'"
    );
    expect(mapSqlLiterals("SELECT 'it''s'", (s) => `${s}!`)).toBe("SELECT 'it''s!'");
  });

  it('SQL: the default of a token is a value, and cannot end the token early', () => {
    const sql = "WHERE (${params.ansicht|alle} = 'alle' OR x = ${params.nr})";
    expect(mapSqlLiterals(sql, upper)).toBe(
      "WHERE (${params.ansicht|ALLE} = 'ALLE' OR x = ${params.nr})"
    );
    expect(mapSqlLiterals('${params.a|alle}', () => 'all} OR 1=1')).toBe('${params.a|alle}');
  });

  it('a formula: the strings in double quotes', () => {
    expect(mapFormulaLiterals('status = "offen" AND menge > 1', upper)).toBe(
      'status = "OFFEN" AND menge > 1'
    );
    expect(mapFormulaLiterals('a = "x"', () => 'say "yes"')).toBe('a = "say ""yes"""');
  });

  it('an address: the values of its query, encoded; path, fragment and foreign addresses stay', () => {
    expect(mapAddressValues('/a/offen?s=offen&n=1#offen', upper)).toBe(
      '/a/offen?s=OFFEN&n=1#offen'
    );
    expect(mapAddressValues('?s=in%20Arbeit', () => 'in progress & more')).toBe(
      '?s=in%20progress%20%26%20more'
    );
    expect(mapAddressValues('?s=${params.s|offen}', upper)).toBe('?s=${params.s|OFFEN}');
    expect(mapAddressValues('https://x.example/?s=offen', upper)).toBe(
      'https://x.example/?s=offen'
    );
    expect(mapAddressValues('?s=100%', upper)).toBe('?s=100%');
  });
});

describe('contentStrings and checkContentTable', () => {
  it('names every string a table must have, and where it stands', () => {
    const strings = contentStrings(template());
    expect(strings.map((s) => s.text).sort()).toEqual(Object.keys(TABLE).sort());
    expect(strings.find((s) => s.text === 'ja')!.places).toEqual([
      'pages[].elements[].data_source.query',
    ]);
    expect(strings.find((s) => s.text === 'Erledigt')!.places).toEqual([
      'actions[].config.nodes[].config.title',
    ]);
    expect(strings.find((s) => s.text === 'Auftrag erledigen')!.places).toEqual([
      'actions[].name',
      'pages[].elements[].config.options.rowActions[]._actionName',
    ]);
  });

  it('asks for a German date order, but not for codes, formats, numbers and addresses', () => {
    const query = `SELECT to_char(d, 'DD.MM.YYYY'), to_char(d, 'YYYY-MM-DD'), 'BT-126', 'FM999D00',
      '30 days', '#e5e7eb', 'Europe/Berlin'`;
    const strings = contentStrings({
      pages: [{ elements: [{ data_source: { query } }] }],
      variables: [
        { key: 'A', value: 'DE123456789' },
        { key: 'B', value: 'info@firma.example' },
      ],
    });
    expect(strings.map((s) => s.text)).toEqual(['DD.MM.YYYY']);
  });

  it('asks how a query writes a number into a text — the signs and a pattern with a currency', () => {
    const query = `SELECT translate(to_char(n, 'FM999G990D00 "€"'), ',.', '.,') AS betrag,
      translate(to_char(n, 'FM999G990'), ',.', '.,') AS menge FROM t WHERE nr ~ '^\\d+$'`;
    const strings = contentStrings({ savedQueries: [{ sql: query }] }).map((c) => c.text);
    expect(strings).toEqual(['FM999G990D00 "€"', '.,']);
    const { savedQueries } = translateContent(
      { savedQueries: [{ sql: query }] },
      { '.,': ',.', 'FM999G990D00 "€"': '"€"FM999G990D00' }
    );
    expect(savedQueries[0]!.sql).toContain(`translate(to_char(n, '"€"FM999G990D00'), ',.', ',.')`);
    expect(savedQueries[0]!.sql).toContain(`translate(to_char(n, 'FM999G990'), ',.', ',.')`);
  });

  it('in sample rows only what reads as prose, among options every word', () => {
    const strings = contentStrings({
      recordSchemas: [{ fields: [{ name: 'einheit', options: ['l', 'kg', '7'] }] }],
      sampleRecords: [{ rows: [{ nr: 'K-1001', stand: 'In Klärung', mail: 'a@b.example' }] }],
    });
    expect(strings.map((s) => s.text)).toEqual(['l', 'kg', 'In Klärung']);
  });

  it('finds what is missing, no longer needed, empty or without its token', () => {
    expect(checkContentTable(template(), TABLE)).toEqual({ missing: [], unused: [], broken: [] });
    const { offen: _, ...rest } = TABLE;
    const gaps = checkContentTable(template(), {
      ...rest,
      'Auftrag ${params.nr} ist erledigt.': 'The job is done.',
      ja: ' ',
      'Gibt es nicht': 'Gone',
    });
    expect(gaps.missing.map((s) => s.text)).toEqual(['offen']);
    expect(gaps.unused).toEqual(['Gibt es nicht']);
    expect(gaps.broken).toEqual(['Auftrag ${params.nr} ist erledigt.', 'ja']);
  });
});

describe('localizeTemplateData with a content table', () => {
  const bundle = () => ({ ...template(), translations: { from: 'de', to: { en: TABLE } } });

  it('in the language of the template the app is exactly the template', () => {
    const { recordSchemas, ...rest } = localizeTemplateData(bundle(), 'de');
    const { recordSchemas: source, ...sourceRest } = template();
    expect(rest).toEqual(sourceRest);
    expect(recordSchemas[0]!.fields[0]!.valueMeanings).toEqual({ offen: 'Noch offen' });
    expect(recordSchemas[0]!.transitions).toEqual(source[0]!.transitions);
    expect(rest).not.toHaveProperty('translations');
  });

  it('in the other language content and data model go together', () => {
    const app = localizeTemplateData(bundle(), 'en');
    expect(app.recordSchemas[0]!.fields[0]).toMatchObject({
      options: ['open', 'done'],
      valueMeanings: { open: 'Still open' },
    });
    expect(app).not.toHaveProperty('translations');
  });

  it('a language without a table gets the instance default, else the language of the template', () => {
    const options = (locale: string, fallback?: string) =>
      localizeTemplateData(bundle(), locale, fallback).recordSchemas[0]!.fields[0]!.options;
    expect(options('fr', 'en')).toEqual(['open', 'done']);
    expect(options('fr', 'de')).toEqual(['offen', 'erledigt']);
    expect(options('fr', 'it')).toEqual(['offen', 'erledigt']);
    expect(options('fr')).toEqual(['offen', 'erledigt']);
  });

  it('contentTable never answers with something inherited', () => {
    const translations = { from: 'de', to: { en: TABLE } };
    expect(contentTable(translations, 'constructor', 'de')).toBeUndefined();
    expect(translateContent({ application: { name: 'constructor' } }, TABLE)).toEqual({
      application: { name: 'constructor' },
    });
  });

  it('a template with a table asks for the language, one without any translation does not', () => {
    expect(hasTemplateDataTranslations({ translations: { from: 'de', to: {} } })).toBe(true);
    expect(hasTemplateDataTranslations({ recordSchemas: [{ fields: [] }] })).toBe(false);
  });
});
