import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), on: vi.fn() },
  ddlPool: { query: vi.fn(), connect: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const applyCollectionSchema = vi.hoisted(() => vi.fn());
vi.mock('../services/records/ddl.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/records/ddl.js')>()),
  applyCollectionSchema,
}));
vi.mock('../services/resource-storage.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/resource-storage.js')>();
  return { ...actual, readResource: vi.fn().mockResolvedValue(Buffer.from('PDFBYTES')) };
});

import request from 'supertest';

import { createApp } from '../app.js';
import { pool } from '../db/pool.js';
import { signToken } from '../middleware/auth.js';
import { protectionIssues } from '../services/records/protection-error.js';
import { toRecordError } from '../services/records/collection-table.js';
import { RecordValidationError } from '../services/records/record-schema.js';
import {
  collectionMetaFields,
  collectionMetaJson,
  keepProtection,
} from '../services/records/collection-meta.js';
import { buildRecordDueQuery } from '../services/retention/runner.js';
import { getSystemTarget } from '../services/retention/targets.js';
import { bundleSchemas } from '../services/app-transfer.js';
import '../services/retention/actions.js';

/**
 * Lock and retention (ADR 0320) without a database: what the platform makes of an error from the
 * protection trigger, which rows the deletion concept considers due, that protection is not silently
 * lost on save, and who may fetch a retained file. The trigger itself is checked by
 * `festschreiben-pg.test.ts` against a real Postgres.
 */

const pgFehler = (code: string, message: string, detail: unknown) =>
  Object.assign(new Error(message), { code, detail: JSON.stringify(detail) });

const TABELLE = {
  appId: 1,
  collection: 'rechnungen',
  dbSchema: 'buero',
  ident: '"buero"."rechnungen"',
  schema: { collection: 'rechnungen', fields: [] },
};

describe('Fehler des Schutz-Triggers', () => {
  it('festgeschrieben: ein Befund je Feld, das sich nicht ändern darf', () => {
    const err = pgFehler('AK001', 'record "R-1" is locked — betrag cannot change', {
      recordKey: 'R-1',
      field: 'status',
      fields: ['betrag', 'nummer'],
    });
    expect(protectionIssues(err).map((i) => [i.code, i.field])).toEqual([
      ['locked', 'betrag'],
      ['locked', 'nummer'],
    ]);
    const mapped = toRecordError(err, TABELLE as never);
    expect(mapped).toBeInstanceOf(RecordValidationError);
    expect((mapped as RecordValidationError).issues[0]).toMatchObject({
      code: 'locked',
      field: 'betrag',
    });
  });

  it('festgeschrieben gelöscht, aufzubewahren mit Frist — sonst nichts', () => {
    expect(
      protectionIssues(
        pgFehler('AK001', 'record "R-1" is locked and cannot be deleted', { field: 'status' })
      )
    ).toEqual([{ code: 'locked_record', message: 'record "R-1" is locked and cannot be deleted' }]);
    expect(
      protectionIssues(
        pgFehler('AK002', 'must be kept', { recordKey: 'b1', keepUntil: '2034-12-31' })
      )
    ).toEqual([{ code: 'retained', message: 'must be kept', bound: '2034-12-31' }]);
    expect(protectionIssues(Object.assign(new Error('x'), { code: '23505' }))).toEqual([]);
  });
});

describe('Löschkonzept', () => {
  const policy = { date_field: 'created_at', action: 'delete' };
  const quelle = '(SELECT …)';

  it('ohne Schutz unverändert', () => {
    const q = buildRecordDueQuery(policy, new Date(0), quelle);
    expect(q.sql).not.toContain('collection_geschuetzt');
    expect(q.params).toHaveLength(1);
  });

  it('Geschütztes ist nie fällig — löschen misst „loeschen“, anonymisieren „aendern“', () => {
    const schutz = { lock: { field: 'status', values: ['fest'] }, retention: { years: 8 } };
    const del = buildRecordDueQuery(policy, new Date(0), quelle, schutz);
    expect(del.sql).toContain(
      "AND NOT app.collection_geschuetzt($2::jsonb, r.created_at, r.data ->> 'status', $3)"
    );
    expect(del.params.slice(1)).toEqual([JSON.stringify(schutz), 'loeschen']);
    const anon = buildRecordDueQuery(
      { ...policy, action: 'anonymize' },
      new Date(0),
      quelle,
      schutz
    );
    expect(anon.params.at(-1)).toBe('aendern');
    const nurPflicht = buildRecordDueQuery(policy, new Date(0), quelle, {
      retention: { years: 8 },
    });
    expect(nurPflicht.sql).toContain('r.created_at, NULL::text, $3');
  });

  it('Historie und Audit-Log löscht es nur über die Funktionen der Migration 211', () => {
    expect(getSystemTarget('audit_log')?.purge).toContain('app.audit_log_purge_before');
    expect(getSystemTarget('mcp_read_audit')?.purge).toContain("'mcp_read'");
    expect(getSystemTarget('record_history')?.purge).toContain('app.history_purge_before');
  });
});

describe('Schutz geht beim Speichern nicht still verloren', () => {
  const vorher = {
    lock: { field: 'status', values: ['fest'], editable: ['versendet_am'] },
    retention: { years: 8 },
  };

  it('ein Weg ohne Angabe behält die Regeln — mit umbenannten Feldern', () => {
    const ohneRegeln: { fields: unknown[] } = { fields: [] };
    const schema = keepProtection(vorher, ohneRegeln, [
      { from: 'status', to: 'zustand' },
      { from: 'versendet_am', to: 'versandt' },
    ]);
    expect(schema).toEqual({
      fields: [],
      lock: { field: 'zustand', values: ['fest'], editable: ['versandt'] },
      retention: { years: 8 },
    });
  });

  it('eine ausdrückliche Angabe gilt', () => {
    const mitFrist: { fields: unknown[]; retention: { years: number } } = {
      fields: [],
      retention: { years: 10 },
    };
    expect(keepProtection(vorher, mitFrist).retention).toEqual({
      years: 10,
    });
  });

  it('meta trägt beide Regeln hin und zurück — und nur gültige', () => {
    const json = collectionMetaJson({ ...vorher, description: 'Rechnungen' });
    expect(collectionMetaFields(JSON.parse(json) as never)).toEqual({
      description: 'Rechnungen',
      ...vorher,
    });
    expect(
      collectionMetaFields({ lock: { field: 'status', values: [] }, retention: { years: '8' } })
    ).toEqual({});
  });
});

describe('Aufbewahrte Dateien', () => {
  const STORED = '7f1c0e5a-2b3d-4c5e-8a9b-0d1e2f3a4b5c.pdf';
  const zeile = (aufbewahrt: boolean) => ({
    stored_name: STORED,
    mime_type: 'application/pdf',
    filename: 'Rechnung R-1.pdf',
    aufbewahrt,
  });
  const base = { userId: 1, displayName: 'X', domain: 'morfira', isSuperAdmin: false } as const;
  const admin = signToken({ ...base, username: 'admin', roles: ['admin'], isAdmin: true });

  beforeEach(() => vi.mocked(pool.query).mockReset());

  it('ohne Aufbewahrung bleibt der Weg ohne Anmeldung offen — mit Dateinamen', async () => {
    vi.mocked(pool.query).mockResolvedValue({ rows: [zeile(false)], rowCount: 1 } as never);
    const res = await request(createApp()).get(`/api/resources/1/by-name/${STORED}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toBe('inline; filename="Rechnung R-1.pdf"');
  });

  it('aufbewahrt: ohne Anmeldung keine Bytes', async () => {
    vi.mocked(pool.query).mockResolvedValue({ rows: [zeile(true)], rowCount: 1 } as never);
    const res = await request(createApp()).get(`/api/resources/1/by-name/${STORED}`);
    expect(res.status).toBe(401);
    expect(JSON.stringify(res.body)).not.toContain('PDFBYTES');
  });

  it('aufbewahrt: angemeldet mit Zugriff auf die App schon', async () => {
    vi.mocked(pool.query).mockResolvedValue({ rows: [zeile(true)], rowCount: 1 } as never);
    const res = await request(createApp())
      .get(`/api/resources/1/by-name/${STORED}`)
      .set('Authorization', `Bearer ${admin}`);
    expect(res.status).toBe(200);
    expect(Buffer.from(res.body as Buffer).toString()).toBe('PDFBYTES');
  });

  it('die Frist steht in der Abfrage, nicht im Code', async () => {
    vi.mocked(pool.query).mockResolvedValue({ rows: [], rowCount: 0 } as never);
    await request(createApp()).get(`/api/resources/1/by-name/${STORED}`);
    const sql = String(vi.mocked(pool.query).mock.calls[0]?.[0]);
    expect(sql).toContain('retain_until >= app.collection_schutz_heute()');
  });
});

describe('Antwort der Plattform', () => {
  it('ein Schutzfehler an einem Weg ohne eigene Übersetzung wird 409, kein Serverfehler', async () => {
    vi.mocked(pool.query).mockReset();
    vi.mocked(pool.query).mockRejectedValue(
      pgFehler('AK002', 'file "r.pdf" must be kept until 2034-12-31', { keepUntil: '2034-12-31' })
    );
    const base = { userId: 1, displayName: 'X', domain: 'morfira', isSuperAdmin: false } as const;
    const admin = signToken({ ...base, username: 'admin', roles: ['admin'], isAdmin: true });
    const res = await request(createApp())
      .delete('/api/admin/apps/1/resources/5')
      .set('Authorization', `Bearer ${admin}`);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      code: 'RECORD_PROTECTED',
      details: { record: { issues: [{ code: 'retained', bound: '2034-12-31' }] } },
    });
  });
});

describe('Speichern im Editor', () => {
  it('die Route reicht beide Regeln durch und ersetzt sie wörtlich', async () => {
    // Found in the browser: the route built its schema from a fixed list of fields — `lock` and
    // `retention` were missing from it, and with the default “keep” protection could never be removed.
    vi.mocked(pool.query).mockReset();
    vi.mocked(pool.query).mockResolvedValue({ rows: [], rowCount: 0 } as never);
    applyCollectionSchema.mockReset().mockResolvedValue({ created: false, lostValues: 0 });
    const base = { userId: 1, displayName: 'X', domain: 'morfira', isSuperAdmin: false } as const;
    const admin = signToken({ ...base, username: 'admin', roles: ['admin'], isAdmin: true });
    const res = await request(createApp())
      .put('/api/admin/apps/1/records/schemas/rechnungen')
      .set('Authorization', `Bearer ${admin}`)
      .send({
        fields: [{ name: 'status', type: 'select', options: ['entwurf', 'fest'] }],
        lock: { field: 'status', values: ['fest'] },
        retention: { years: 8 },
      });
    expect(res.status).toBe(200);
    const [, , schema, opts] = applyCollectionSchema.mock.calls[0] as [
      number,
      string,
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(schema).toMatchObject({
      lock: { field: 'status', values: ['fest'] },
      retention: { years: 8 },
    });
    expect(opts).toMatchObject({ protection: 'replace', meanings: 'replace' });
  });
});

describe('Befunde des DDL-Dienstes', () => {
  it('„Leeren" mit Geschütztem wird 409 mit Zahl, kein Serverfehler', async () => {
    // Found in the browser: the route did not translate the finding — the user saw a 500.
    const ddl = await import('../services/records/ddl.js');
    const spy = vi
      .spyOn(ddl, 'truncateCollection')
      .mockRejectedValue(
        new RecordValidationError(
          [
            "table 'rechnungen' holds 2 record(s) that are locked or must be kept — it cannot be emptied",
          ],
          [{ code: 'protected_rows', message: 'x', bound: '2' }]
        )
      );
    const base = { userId: 1, displayName: 'X', domain: 'morfira', isSuperAdmin: false } as const;
    const admin = signToken({ ...base, username: 'admin', roles: ['admin'], isAdmin: true });
    vi.mocked(pool.query).mockReset();
    vi.mocked(pool.query).mockResolvedValue({ rows: [], rowCount: 0 } as never);
    const res = await request(createApp())
      .post('/api/admin/apps/1/records/collections/rechnungen/truncate')
      .set('Authorization', `Bearer ${admin}`);
    spy.mockRestore();
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      code: 'RECORD_PROTECTED',
      details: { record: { issues: [{ code: 'protected_rows', bound: '2' }] } },
    });
  });
});

describe('Bündel', () => {
  it('das Angleichen nimmt Regeln der Tabelle mit — sonst baute es Trigger und Kombinationen ab', () => {
    const [eintrag] = bundleSchemas({
      morfiraExport: 1,
      application: { slug: 'r', name: 'R' },
      pages: [],
      recordSchemas: [
        {
          collection: 'rechnungen',
          fields: [{ name: 'status', type: 'text' }],
          lock: { field: 'status', values: ['fest'] },
          retention: { years: 8 },
          uniqueGroups: [{ fields: ['status', 'nr'] }],
        },
      ],
    } as never);
    expect(eintrag?.schema).toMatchObject({
      lock: { field: 'status', values: ['fest'] },
      retention: { years: 8 },
      uniqueGroups: [{ fields: ['status', 'nr'] }],
    });
  });
});
