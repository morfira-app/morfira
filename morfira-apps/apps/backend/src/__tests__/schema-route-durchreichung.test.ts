import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), on: vi.fn() },
  ddlPool: { query: vi.fn(), connect: vi.fn() },
  readPool: { query: vi.fn(), connect: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const applyCollectionSchema = vi.hoisted(() => vi.fn());
vi.mock('../services/records/ddl.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/records/ddl.js')>()),
  applyCollectionSchema,
}));
// The preview passes its target schema to `diffCollectionSchema` — that is eavesdropped on there, computed as for real.
const diffSpy = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock('@morfira/zod-schemas', async (importOriginal) => {
  const echt = await importOriginal<typeof import('@morfira/zod-schemas')>();
  return {
    ...echt,
    diffCollectionSchema: (...args: Parameters<typeof echt.diffCollectionSchema>) => {
      diffSpy.calls.push(args);
      return echt.diffCollectionSchema(...args);
    },
  };
});

import request from 'supertest';
import { collectionSchemaSchema, diffCollectionSchema } from '@morfira/zod-schemas';
import { createApp } from '../app.js';
import { pool } from '../db/pool.js';
import { signToken } from '../middleware/auth.js';
import { schemaAusKoerper } from '../services/records/collection-meta.js';

/**
 * **What the editor sends for a table arrives at the DDL service** (ADR 0502, I1).
 *
 * The schema route (`PUT …/records/schemas/:collection`, preview `POST …/impact`) built its schema
 * from a fixed list of fields. `parentLock` (ADR 0501) was missing from it: the editor sent
 * “Mit dem Elternsatz festschreiben” (lock together with the parent record), the route answered 200 and wrote the schema without it — and with
 * `protection: 'replace'` every save in the editor removed a `parentLock` that had been set via `define_collection`.
 * The same error had previously occurred with `lock`/`retention` (ADR 0320).
 *
 * This guard holds **every** field that the route's validator accepts (`collectionSchemaSchema`,
 * from which `saveCollectionSchemaBodySchema` and `schemaImpactRequestSchema` inherit) against the schema
 * that finally arrives at the DDL service or in the preview. A new field that the route does not
 * pass through turns red (model: `fachregeln-transfer.test.ts`, ADR 0499).
 */

const FELDER = [
  { name: 'therapeut', type: 'text' },
  { name: 'beginn', type: 'datetime' },
  { name: 'ende', type: 'datetime' },
  { name: 'status', type: 'select', options: ['offen', 'abgerechnet'] },
  { name: 'notiz', type: 'text' },
  { name: 'patient', type: 'reference', reference: { collection: 'patienten' } },
];

/** A valid, non-empty value per schema field. */
const VOLL: Record<string, unknown> = {
  fields: FELDER,
  keyField: 'therapeut',
  description: 'Eine Zeile je Termin.',
  synonyms: ['Einsätze'],
  uniqueGroups: [{ fields: ['therapeut', 'beginn'] }],
  lock: { field: 'status', values: ['abgerechnet'], editable: ['notiz'] },
  retention: { years: 10 },
  appendOnly: true,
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

const FELDNAMEN = Object.keys(collectionSchemaSchema.shape);

const admin = () =>
  signToken({
    userId: 1,
    username: 'admin',
    displayName: 'Admin',
    domain: 'morfira',
    roles: ['admin'],
    isAdmin: true,
    isSuperAdmin: false,
  });

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.query).mockResolvedValue({ rows: [], rowCount: 0 } as never);
  applyCollectionSchema.mockReset().mockResolvedValue({ created: false, lostValues: 0 });
  diffSpy.calls = [];
});

describe('Schema-Route reicht jedes Feld durch (ADR 0502, I1)', () => {
  it('die Probe deckt jedes Feld des Validators ab — ein neues Feld muss hier eingetragen werden', () => {
    expect(Object.keys(VOLL).sort()).toEqual([...FELDNAMEN].sort());
    // …and the value is valid, otherwise the probe would check nothing.
    expect(collectionSchemaSchema.safeParse(VOLL).success).toBe(true);
  });

  it('PUT: jedes Feld kommt unverändert beim DDL-Dienst an', async () => {
    const res = await request(createApp())
      .put('/api/admin/apps/1/records/schemas/termine')
      .set('Authorization', `Bearer ${admin()}`)
      .send(VOLL);
    expect(res.status).toBe(200);
    const [, , schema, opts] = applyCollectionSchema.mock.calls[0] as [
      number,
      string,
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    for (const feld of FELDNAMEN)
      expect({ feld, wert: schema[feld] }).toEqual({ feld, wert: VOLL[feld] });
    expect(opts).toMatchObject({ protection: 'replace', meanings: 'replace' });
    // The answer names what was saved — the parent lock too.
    expect(res.body.data).toMatchObject({ parentLock: { via: 'patient' } });
  });

  it('Vorschau: jedes Feld kommt im Ziel-Schema des Vergleichs an', async () => {
    const res = await request(createApp())
      .post('/api/admin/apps/1/records/schemas/termine/impact')
      .set('Authorization', `Bearer ${admin()}`)
      .send(VOLL);
    expect(res.status).toBe(200);
    const after = diffSpy.calls[0]?.[1] as Record<string, unknown>;
    for (const feld of FELDNAMEN)
      expect({ feld, wert: after[feld] }).toEqual({ feld, wert: VOLL[feld] });
  });

  it('nur die Elternsperre gesetzt: Die Vorschau meldet eine Änderung am Schutz, nicht „keine Änderung“', () => {
    const vorher = { fields: FELDER } as never;
    const nachher = { fields: FELDER, parentLock: { via: 'patient' } } as never;
    expect(diffCollectionSchema(vorher, nachher)).toEqual([
      { kind: 'protection_changed', field: '', touchesData: false },
    ]);
    // Renaming the reference field is not a protection change.
    const umbenannt = {
      fields: FELDER.map((f) => (f.name === 'patient' ? { ...f, name: 'person' } : f)),
      parentLock: { via: 'person' },
    } as never;
    expect(
      diffCollectionSchema(nachher, umbenannt, [{ from: 'patient', to: 'person' }]).map(
        (c) => c.kind
      )
    ).not.toContain('protection_changed');
  });

  it('leere Bedeutung/Kombinationen sind keine Angabe — leere Regeln nehmen ausdrücklich weg', () => {
    expect(
      schemaAusKoerper({
        fields: [],
        description: '',
        synonyms: [],
        uniqueGroups: [],
        rules: [],
        transitions: {},
        groupRules: [],
      } as never)
    ).toEqual({ fields: [], rules: [], transitions: {}, groupRules: [] });
  });
});
