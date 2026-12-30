import { beforeEach, describe, expect, it, vi } from 'vitest';
import { recordFieldSchema } from '@morfira/zod-schemas';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: (...a: unknown[]) => query(...a) },
  ddlPool: { connect: vi.fn() },
  queryReadOnly: vi.fn(),
}));
const apply = vi.fn();
vi.mock('../services/records/ddl.js', async (orig) => ({
  ...(await orig<typeof import('../services/records/ddl.js')>()),
  applyCollectionSchema: (...a: unknown[]) => apply(...a),
}));

const { behalteUngenanntes, weggefallen } = await import('../services/ai/neu-definieren.js');
const { feldSicht } = await import('../services/ai/app-sicht.js');
const { FELD_BEDEUTUNG } = await import('../services/records/collection-meta.js');
const { AGENT_TOOLS } = await import('../services/ai/tools.js');

/**
 * ADR 0642 (finding BP31): adding one field means passing the whole table. Default values, the key field
 * and unique combinations were gone when the call left them out — and nothing said so.
 */
type Schema = Parameters<typeof behalteUngenanntes>[0];

const PROJEKTE: Schema = {
  fields: [
    { name: 'projekt_nr', type: 'text', required: true },
    { name: 'status', type: 'select', options: ['Planung', 'Bau'], default: 'Planung' },
    { name: 'mwst', type: 'number', default: 19, indexed: true },
  ],
  keyField: 'projekt_nr',
  uniqueGroups: [{ fields: ['projekt_nr', 'status'] }],
};
/** The same table the way a model repeats it: what it does not see or forgets is missing. */
const wiederholt = (extra: Record<string, unknown> = {}) =>
  ({
    fields: [
      { name: 'projekt_nr', type: 'text', required: true },
      { name: 'status', type: 'select', options: ['Planung', 'Bau'] },
      { name: 'mwst', type: 'number' },
      { name: 'planstunden', type: 'number' },
    ],
    ...extra,
  }) as Schema;

const behalte = (eingabe: Schema, vorher: Schema | null = PROJEKTE) =>
  behalteUngenanntes(eingabe, eingabe as unknown as Record<string, unknown>, vorher);

describe('behalteUngenanntes', () => {
  it('Vorgabe, Index, Schlüsselfeld und eindeutige Kombination bleiben, wenn der Aufruf sie nicht nennt', () => {
    const { schema, kept } = behalte(wiederholt());
    expect(schema).toEqual({
      ...PROJEKTE,
      fields: [...PROJEKTE.fields, { name: 'planstunden', type: 'number' }],
    });
    expect(kept).toEqual([
      'status: default',
      'mwst: default',
      'mwst: indexed',
      'keyField',
      'uniqueGroups',
    ]);
    expect(weggefallen(PROJEKTE, schema)).toEqual([]);
  });

  it('ausdrücklich leer nimmt weg — und das Ergebnis nennt es', () => {
    const eingabe = {
      fields: wiederholt().fields.map((f) =>
        f.name === 'status'
          ? { ...f, default: null }
          : f.name === 'mwst'
            ? { ...f, indexed: false }
            : f
      ),
      keyField: '',
      uniqueGroups: [],
    };
    // Zod drops the empty `keyField` before (`define_collection`), the raw input still names it.
    const geprueft: Record<string, unknown> = { ...eingabe };
    delete geprueft['keyField'];
    const { schema, kept } = behalteUngenanntes(geprueft as unknown as Schema, eingabe, PROJEKTE);
    expect(schema.keyField).toBeUndefined();
    expect(schema.uniqueGroups).toEqual([]);
    expect(schema.fields[1]).not.toHaveProperty('default');
    expect(kept).toEqual(['mwst: default']);
    expect(weggefallen(PROJEKTE, schema)).toEqual([
      'status: default Planung',
      'mwst: indexed',
      'keyField projekt_nr',
      'uniqueGroups projekt_nr + status',
    ]);
  });

  it('behält nichts, was nicht mehr passt: anderer Typ, Auswahlwert weg, automatischer Wert, Feld weg', () => {
    const { schema, kept } = behalte({
      fields: [
        { name: 'status', type: 'select', options: ['Bau'] },
        { name: 'mwst', type: 'text' },
      ],
    });
    expect(schema.fields[0]).not.toHaveProperty('default');
    expect(schema.fields[1]).not.toHaveProperty('default');
    expect(schema.keyField).toBeUndefined();
    expect(schema.uniqueGroups).toBeUndefined();
    expect(kept).toEqual(['mwst: indexed']);
    expect(weggefallen(PROJEKTE, schema)).toEqual([
      'field projekt_nr',
      'status: default Planung',
      'status: options Planung',
      'mwst: default 19',
      'keyField projekt_nr',
      'uniqueGroups projekt_nr + status',
    ]);
    const auto = behalte(
      { fields: [{ name: 'nr', type: 'text', auto: { kind: 'sequence' } }] } as Schema,
      { fields: [{ name: 'nr', type: 'text', default: 'R-1' }] }
    );
    expect(auto.schema.fields[0]).not.toHaveProperty('default');
  });

  it('eine neue Tabelle bekommt genau, was der Aufruf nennt', () => {
    expect(behalte(PROJEKTE, null)).toEqual({ schema: PROJEKTE, kept: [] });
    expect(weggefallen(null, PROJEKTE)).toEqual([]);
  });
});

describe('weggefallen nennt jede Angabe, die ein Mensch vermissen würde', () => {
  it('Pflicht, eindeutig, Grenzen, Beschriftung, Anzeigefeld — ein geänderter Wert ist kein Verlust', () => {
    expect(
      weggefallen(
        {
          fields: [
            {
              name: 'a',
              type: 'text',
              required: true,
              unique: true,
              label: 'Anzeige',
              maxLength: 80,
            },
            { name: 'b', type: 'number', min: 0, max: 100, label: 'b' },
            { name: 'c', type: 'reference', reference: { collection: 'kunden', display: 'name' } },
          ],
        },
        {
          fields: [
            { name: 'a', type: 'text' },
            { name: 'b', type: 'number', min: 0, max: 50 },
            { name: 'c', type: 'reference', reference: { collection: 'kunden' } },
          ],
        }
      )
    ).toEqual([
      'a: label Anzeige',
      'a: required',
      'a: unique',
      'a: maxLength 80',
      'c: reference.display name',
    ]);
  });
});

describe('Wächter: kein Merkmal eines Feldes ist unsichtbar und zugleich verlierbar', () => {
  it('jedes Merkmal steht in describe_collection oder bleibt von selbst', () => {
    // Each attribute filled once; what `feldSicht` leaves out must survive a call that does not name it.
    const probe: Record<string, unknown> = {
      name: 'x',
      label: 'Beschriftung',
      type: 'text',
      required: true,
      unique: true,
      indexed: true,
      default: 'v',
      options: ['v'],
      reference: { collection: 'kunden' },
      auto: { kind: 'sequence' },
      min: 1,
      max: 2,
      maxLength: 3,
      description: 'd',
      synonyms: ['s'],
      valueMeanings: { v: 'w' },
      unit: '€',
      sensitivity: 'personal',
    };
    expect(Object.keys(probe).sort()).toEqual(Object.keys(recordFieldSchema.shape).sort());
    const sichtbar = new Set(Object.keys(feldSicht([probe])[0]!));
    const bleibt = new Set<string>([
      ...FELD_BEDEUTUNG,
      ...['default', 'indexed'].filter((k) => {
        const { schema } = behalte({ fields: [{ name: 'x', type: 'text' }] }, {
          fields: [{ name: 'x', type: 'text', [k]: probe[k] }],
        } as Schema);
        return k in schema.fields[0]!;
      }),
    ]);
    expect(Object.keys(probe).filter((k) => !sichtbar.has(k) && !bleibt.has(k))).toEqual([]);
    expect(feldSicht([{ name: 'aktiv', type: 'boolean', default: false }])[0]).toMatchObject({
      default: false,
    });
  });
});

describe('define_collection verliert nichts still', () => {
  const tool = AGENT_TOOLS.find((t) => t.definition.name === 'define_collection')!;
  const ruf = async (eingabe: Record<string, unknown>) =>
    JSON.parse(
      await tool.handler({ collection: 'projekte', ...eingabe }, { appId: 7, username: 'a' })
    ) as Record<string, unknown>;

  beforeEach(() => {
    query.mockReset();
    apply.mockReset().mockResolvedValue(undefined);
    query.mockImplementation(async (sql: string) =>
      String(sql).includes('FROM app.application_record_schema')
        ? {
            rows: [
              {
                fields: PROJEKTE.fields,
                key_field: 'projekt_nr',
                meta: { uniqueGroups: PROJEKTE.uniqueGroups },
              },
            ],
          }
        : { rows: [], rowCount: 0 }
    );
  });

  it('ein neues Feld lässt Vorgaben, Schlüssel und Kombination stehen und sagt, was es behalten hat', async () => {
    const out = await ruf({ fields: wiederholt().fields });
    expect(apply.mock.calls[0]![2]).toMatchObject({
      keyField: 'projekt_nr',
      uniqueGroups: PROJEKTE.uniqueGroups,
    });
    const felder = (apply.mock.calls[0]![2] as Schema).fields;
    expect(felder.find((f) => f.name === 'mwst')).toMatchObject({ default: 19, indexed: true });
    expect(out['keptAlthoughOmitted']).toContain('mwst: default');
    expect(out['keyField']).toBe('projekt_nr');
    expect(out).not.toHaveProperty('removed');
  });

  it('nennt, was wegfiel, samt dem nächsten Schritt', async () => {
    const out = await ruf({
      fields: wiederholt().fields.map((f) =>
        f.name === 'projekt_nr' ? { name: f.name, type: f.type } : f
      ),
      keyField: '',
    });
    expect(out['removed']).toEqual(['projekt_nr: required', 'keyField projekt_nr']);
    expect(String(out['removedNote'])).toMatch(/did not ask.*tell the user/s);
    expect(apply.mock.calls[0]![2]).not.toHaveProperty('keyField');
  });

  it('prüft Behaltenes und Neues zusammen, bevor etwas geschrieben wird', async () => {
    await expect(
      ruf({
        fields: [
          {
            name: 'projekt_nr',
            type: 'text',
            auto: {
              kind: 'sequence',
              assignOn: { field: 'status', values: ['Bau'] },
            },
          },
          { name: 'status', type: 'select', options: ['Planung', 'Bau'] },
        ],
      })
    ).rejects.toThrow(/key field needs its value/);
    expect(apply).not.toHaveBeenCalled();
  });
});
