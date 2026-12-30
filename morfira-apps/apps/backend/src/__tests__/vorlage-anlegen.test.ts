import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appBundleSchema, templateBundleSchema } from '@morfira/zod-schemas';

/**
 * An app from a bilingual template (Mehrsprachigkeit AP5d, ADR 0026): data model and sample rows in
 * the language of the person who creates the app, pages bilingual — and never an `$i18n` node in a table
 * schema or a record. With a table for its content (ADR 0640) values and messages follow as well; without
 * one they stay as they are.
 */

const clientQuery = vi.fn();
const poolQuery = vi.fn();
const ddlQuery = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: {
    query: poolQuery,
    connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })),
    on: vi.fn(),
  },
  ddlPool: {
    query: ddlQuery,
    connect: vi.fn(async () => ({ query: ddlQuery, release: vi.fn() })),
    on: vi.fn(),
  },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../middleware/rbac.js', () => ({ grantOwnerRole: vi.fn() }));

const { vorlageAlsAppBuendel } = await import('../services/vorlage-anlegen.js');
const { importApp } = await import('../services/app-transfer.js');
const { spracheVon } = await import('../services/texte/index.js');

const de_en = (de: string, en: string) => ({ $i18n: { de, en } });

const VORLAGE = {
  morfiraExport: 1,
  application: { slug: 'kontakte', name: 'Kontaktverwaltung' },
  recordSchemas: [
    {
      collection: 'kontakte',
      keyField: 'nummer',
      description: de_en('Eine Zeile je Kontakt.', 'One row per contact.'),
      fields: [
        { name: 'nummer', label: de_en('Nummer', 'Number'), type: 'text' },
        { name: 'notiz', label: de_en('Notiz', 'Note'), type: 'text' },
        {
          name: 'typ',
          label: de_en('Typ', 'Type'),
          type: 'select',
          options: ['Kunde', 'Lieferant'],
        },
      ],
    },
  ],
  sampleRecords: [
    {
      collection: 'kontakte',
      keyField: 'nummer',
      rows: [
        { nummer: 'K-1', notiz: de_en('Ruft vormittags an', 'Calls in the morning'), typ: 'Kunde' },
      ],
    },
  ],
  pages: [{ slug: 'liste', meta: { title: de_en('Kontakte', 'Contacts') }, elements: [] }],
};

/** The person `anna` chose English; everyone else has no choice (instance default: German). */
function spracheWahl(sql: string, params: unknown[] = []) {
  if (String(sql).includes('app.user_preference')) {
    return { rows: params[0] === 'anna' ? [{ locale: 'en' }] : [] };
  }
  return null;
}

beforeEach(() => {
  poolQuery.mockReset().mockImplementation(async (sql: string, params: unknown[] = []) => {
    const wahl = spracheWahl(sql, params);
    if (wahl) return wahl;
    if (String(sql).startsWith('SELECT 1 FROM app.application')) return { rows: [{ x: 1 }] };
    return { rows: [], rowCount: 0 };
  });
  ddlQuery
    .mockReset()
    .mockImplementation(async (sql: string) =>
      String(sql).includes('SELECT db_schema FROM app.application')
        ? { rows: [{ db_schema: 'kontakte' }] }
        : { rows: [], rowCount: 0 }
    );
});

describe('vorlageAlsAppBuendel', () => {
  it('flattens data model and sample rows to the given language, pages stay bilingual', async () => {
    // The HTTP route passes the language the person sees (`resolveLocale(req)`).
    const bundle = await vorlageAlsAppBuendel(VORLAGE, () => 'en');
    const rs = bundle.recordSchemas![0]!;
    expect(rs.description).toBe('One row per contact.');
    expect(rs.fields.map((f) => f.label)).toEqual(['Number', 'Note', 'Type']);
    expect(bundle.sampleRecords![0]!.rows[0]).toEqual({
      nummer: 'K-1',
      notiz: 'Calls in the morning',
      typ: 'Kunde',
    });
    // Pages stay bilingual — a mixed team reads them in its language.
    expect(bundle.pages[0]!.meta!['title']).toEqual(de_en('Kontakte', 'Contacts'));
  });

  it('the agent path asks the stored choice of the person, else the instance default', async () => {
    const anna = await vorlageAlsAppBuendel(VORLAGE, () => spracheVon('anna'));
    expect(anna.recordSchemas![0]!.fields[1]!.label).toBe('Note');
    const ben = await vorlageAlsAppBuendel(VORLAGE, () => spracheVon('ben'));
    expect(ben.recordSchemas![0]!.fields[1]!.label).toBe('Notiz');
    expect(ben.sampleRecords![0]!.rows[0]!['notiz']).toBe('Ruft vormittags an');
  });

  it('a language the template does not carry falls back to the instance default', async () => {
    const bundle = await vorlageAlsAppBuendel(VORLAGE, () => 'fr');
    expect(bundle.recordSchemas![0]!.fields[1]!.label).toBe('Notiz');
  });

  it('a template without translations in its data does not ask for the language', async () => {
    const einsprachig = {
      ...VORLAGE,
      recordSchemas: [{ collection: 'kontakte', fields: [{ name: 'notiz', type: 'text' }] }],
      sampleRecords: [],
    };
    const sprache = vi.fn(() => 'en');
    await vorlageAlsAppBuendel(einsprachig, sprache);
    expect(sprache).not.toHaveBeenCalled();
  });

  it('an $i18n label passes only as a template — a plain app bundle stays strict', () => {
    expect(templateBundleSchema.safeParse(VORLAGE).success).toBe(true);
    expect(appBundleSchema.safeParse(VORLAGE).success).toBe(false);
  });
});

describe('vorlageAlsAppBuendel with a table for the content (ADR 0640)', () => {
  const MIT_INHALT = {
    ...VORLAGE,
    pages: [
      {
        slug: 'liste',
        meta: { title: de_en('Kontakte', 'Contacts') },
        elements: [
          {
            element_type: 'table',
            ref_name: 'liste',
            config: {
              columns: [{ field: 'typ', formatter: { params: { colors: { Kunde: 'gut' } } } }],
            },
            data_source: { type: 'sql', query: "SELECT * FROM kontakte WHERE typ = 'Kunde'" },
          },
        ],
      },
    ],
    translations: {
      from: 'de',
      to: { en: { Kontaktverwaltung: 'Contacts', Kunde: 'Customer', Lieferant: 'Supplier' } },
    },
  };

  it('stores, filters and colors the same word', async () => {
    const bundle = await vorlageAlsAppBuendel(MIT_INHALT, () => 'en');
    expect(bundle.application.name).toBe('Contacts');
    expect(bundle.recordSchemas![0]!.fields[2]!.options).toEqual(['Customer', 'Supplier']);
    expect(bundle.sampleRecords![0]!.rows[0]!['typ']).toBe('Customer');
    const table = bundle.pages[0]!.elements[0]!;
    expect(table.data_source).toMatchObject({
      query: "SELECT * FROM kontakte WHERE typ = 'Customer'",
    });
    expect(table.config).toMatchObject({
      columns: [{ field: 'typ', formatter: { params: { colors: { Customer: 'gut' } } } }],
    });
  });

  it('the app carries no table: neither in the language of the template nor in another one', async () => {
    for (const language of ['de', 'en', 'fr']) {
      const bundle = await vorlageAlsAppBuendel(MIT_INHALT, () => language);
      expect(bundle, language).not.toHaveProperty('translations');
    }
    const german = await vorlageAlsAppBuendel(MIT_INHALT, () => 'fr');
    expect(german.recordSchemas![0]!.fields[2]!.options).toEqual(['Kunde', 'Lieferant']);
  });

  it('a plain app bundle drops the table instead of keeping it as a setting', () => {
    const app = appBundleSchema.parse({ ...MIT_INHALT, recordSchemas: [], sampleRecords: [] });
    expect(app).not.toHaveProperty('translations');
  });

  it('a table that is no table of words is refused', () => {
    const broken = { ...MIT_INHALT, translations: { from: 'de', to: { en: { Kunde: 7 } } } };
    expect(templateBundleSchema.safeParse(broken).success).toBe(false);
  });
});

describe('importApp with the bundle of a bilingual template', () => {
  it('stores the table schema and the sample row in the creator language', async () => {
    const bundle = await vorlageAlsAppBuendel(VORLAGE, () => 'en');
    clientQuery.mockReset().mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (String(sql).includes('INSERT INTO app.application (')) return { rows: [{ id: 42 }] };
      if (String(sql).includes('JOIN app.application_record_schema')) {
        const rs = bundle.recordSchemas![0]!;
        return {
          rows: [
            { db_schema: 'kontakte', collection: params[1], fields: rs.fields, key_field: null },
          ],
        };
      }
      return { rows: [], rowCount: 0 };
    });
    // Without pages: what matters here are the table and its rows.
    await importApp({ ...bundle, pages: [] }, { username: 'anna' });

    const schemaRow = clientQuery.mock.calls.find((c) =>
      String(c[0]).includes('INSERT INTO app.application_record_schema')
    );
    const fields = JSON.parse((schemaRow![1] as string[])[2]!) as { label: unknown }[];
    expect(fields.map((f) => f.label)).toEqual(['Number', 'Note', 'Type']);

    const row = clientQuery.mock.calls.find((c) =>
      String(c[0]).includes('INSERT INTO "kontakte".')
    );
    expect(JSON.parse((row![1] as string[])[1]!)).toEqual({
      nummer: 'K-1',
      notiz: 'Calls in the morning',
      typ: 'Kunde',
    });
  });
});
