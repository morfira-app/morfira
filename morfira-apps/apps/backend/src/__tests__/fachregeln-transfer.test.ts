import { describe, expect, it, vi } from 'vitest';
import { appBundleSchema, collectionSchemaSchema, type AppBundle } from '@morfira/zod-schemas';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), connect: vi.fn() },
  ddlPool: { query: vi.fn(), connect: vi.fn() },
  readPool: { query: vi.fn(), connect: vi.fn() },
  queryReadOnly: vi.fn(),
}));

const { bundleSchemas } = await import('../services/app-transfer.js');
const { collectionMetaFields, collectionMetaJson } =
  await import('../services/records/collection-meta.js');

/**
 * **What a table carries travels along** (ADR 0499, follow-up App look F1). The export wrote the
 * business rules (`rules`, `transitions`, `groupRules`, `appendOnly`) — the transfer schema did not
 * know them, and Zod silently stripped them on every import. The same error had come up once before
 * (lock/retention, ADR 0320); the comment in the schema did not prevent it.
 *
 * This guard therefore checks **every** field the DDL service accepts on a table
 * (`collectionSchemaSchema`) against the transfer schema and the paths in between: `collectionMetaJson`
 * (writes `meta`), `collectionMetaFields` (reads `meta`, export), `appBundleSchema` (reads the
 * bundle), `bundleSchemas` (passes it to the DDL service). A new field there that is missing here
 * turns red.
 */

/** The structure itself (fields, keys) travels its own way — everything else is in `meta`. */
const STRUKTUR = new Set(['fields', 'keyField']);
const META_FELDER = Object.keys(collectionSchemaSchema.shape).filter((k) => !STRUKTUR.has(k));

/** One valid, non-empty value per field — empty values are deliberately not written by `collectionMetaJson`. */
const VOLL: Record<string, unknown> = {
  description: 'Eine Zeile je Termin.',
  synonyms: ['Einsätze'],
  uniqueGroups: [{ fields: ['therapeut', 'beginn'] }],
  lock: { field: 'status', values: ['abgerechnet'], editable: ['notiz'] },
  retention: { years: 10 },
  appendOnly: true,
  // Locked together with the parent record (ADR 0501).
  parentLock: { via: 'patient' },
  rules: [
    {
      name: 'ende_nach_beginn',
      when: 'NICHT(ISTLEER(ende))',
      check: 'ende >= beginn',
      fields: ['ende'],
      message: 'Das Ende liegt vor dem Beginn.',
    },
  ],
  transitions: { status: { '': ['offen'], offen: ['abgerechnet'] } },
  groupRules: [
    {
      name: 'therapeut_frei',
      kind: 'no_overlap',
      groupBy: ['therapeut'],
      start: 'beginn',
      end: 'ende',
      message: 'Der Therapeut hat zu dieser Zeit schon einen Termin.',
    },
  ],
  // Who sees which rows (ADR 0625).
  rowAccess: { see: { own: { field: 'therapeut' }, roles: ['praxisleitung'] } },
};

const FELDER = [
  { name: 'therapeut', type: 'text' },
  { name: 'beginn', type: 'datetime' },
  { name: 'ende', type: 'datetime' },
  { name: 'status', type: 'select', options: ['offen', 'abgerechnet'] },
  { name: 'notiz', type: 'text' },
  { name: 'patient', type: 'reference', reference: { collection: 'patienten' } },
];

const transferFelder = () =>
  Object.keys(appBundleSchema.shape.recordSchemas.unwrap().element.shape);

describe('Was eine Tabelle trägt, reist mit (ADR 0499)', () => {
  it('die Probe deckt jedes Feld des DDL-Dienstes ab — ein neues Feld muss hier eingetragen werden', () => {
    expect(Object.keys(VOLL).sort()).toEqual([...META_FELDER].sort());
    // …and every value is valid, otherwise the probe would check nothing.
    expect(collectionSchemaSchema.safeParse({ fields: FELDER, ...VOLL }).success).toBe(true);
  });

  it('das Transfer-Schema kennt jedes Feld des DDL-Dienstes', () => {
    const fehlt = META_FELDER.filter((k) => !transferFelder().includes(k));
    expect(fehlt).toEqual([]);
  });

  it('meta schreiben und lesen verliert nichts (collectionMetaJson → collectionMetaFields)', () => {
    const gelesen = collectionMetaFields(JSON.parse(collectionMetaJson(VOLL as never)));
    expect(gelesen).toEqual(VOLL);
  });

  it('Export → Bündel lesen → DDL-Dienst: jedes Feld kommt an', () => {
    const exportiert = { collection: 'termine', fields: FELDER, ...collectionMetaFields(VOLL) };
    const buendel = appBundleSchema.parse({
      morfiraExport: 1,
      application: { slug: 'probe', name: 'Probe' },
      recordSchemas: [exportiert],
      pages: [],
    }) as AppBundle;
    const rs = buendel.recordSchemas![0]!;
    const meta = Object.fromEntries(
      Object.entries(rs).filter(([k]) => !['collection', 'fields', 'keyField'].includes(k))
    );
    expect(meta).toEqual(VOLL);
    // The path of version restore and factory state (ADR 0212).
    const [ddl] = bundleSchemas(buendel);
    expect(ddl!.schema).toEqual({ fields: FELDER, ...VOLL });
    // And the import writes `meta` from the same bundle.
    expect(collectionMetaFields(JSON.parse(collectionMetaJson(rs)))).toEqual(VOLL);
  });

  it('eine unlesbare Regel lehnt der Import laut ab, statt sie still fallen zu lassen', () => {
    const r = appBundleSchema.safeParse({
      morfiraExport: 1,
      application: { slug: 'probe', name: 'Probe' },
      recordSchemas: [{ collection: 't', fields: [], rules: [{ name: 'X', check: '' }] }],
      pages: [],
    });
    expect(r.success).toBe(false);
  });
});
