import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * GUARD for ADR 0210 — one database schema per app.
 *
 * - Creation derives the name from the abbreviation (collision → `_2`), a chosen name must be free
 *   (409), and the schema is created through the owner login (`ddlPool`).
 * - If creating the schema fails, the creation rolls the row back.
 * - Deleting removes the schema too.
 * - **Only `services/app-schema.ts` (schemas) and `services/records/ddl.ts` (collection tables,
 *   ADR 0212) use `ddlPool`** — in Apps, exactly this DDL service changes structure.
 */

const poolQuery = vi.fn();
const ddlQuery = vi.fn();
const ddlClient = { query: ddlQuery, release: vi.fn() };

vi.mock('../db/pool.js', () => ({
  pool: { query: poolQuery, connect: vi.fn(), on: vi.fn() },
  readPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  ddlPool: { query: ddlQuery, connect: vi.fn(async () => ddlClient), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const token = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['user'],
  isAdmin: true,
  isSuperAdmin: false,
});

let vergeben: Set<string>;
let deleted: unknown[][];

beforeEach(() => {
  vergeben = new Set(['public', 'app', 'core']);
  deleted = [];
  poolQuery.mockReset();
  ddlQuery.mockReset();
  ddlQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  poolQuery.mockImplementation((sql: string, params: unknown[] = []) => {
    if (/FROM pg_namespace/i.test(sql)) {
      return Promise.resolve({ rows: [{ taken: vergeben.has(params[0] as string) }] });
    }
    if (/INSERT INTO app\.application/i.test(sql)) {
      return Promise.resolve({
        rows: [
          {
            id: 7,
            slug: params[0],
            name: params[1],
            meta: {},
            is_active: true,
            is_public: false,
            db_schema: params[4],
            created_at: new Date('2026-10-02T00:00:00Z'),
          },
        ],
      });
    }
    if (/DELETE FROM app\.application/i.test(sql)) {
      deleted.push(params);
      return Promise.resolve({ rows: [], rowCount: 1 });
    }
    if (/SELECT slug, name, db_schema FROM app\.application/i.test(sql)) {
      return Promise.resolve({ rows: [{ slug: 'lager', name: 'Lager', db_schema: 'lager' }] });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

const anlegen = (body: Record<string, unknown>) =>
  request(app).post('/api/admin/apps').set('Authorization', `Bearer ${token}`).send(body);

const ddlSql = () => ddlQuery.mock.calls.map((c) => String(c[0]));

describe('App-Anlage mit Datenbank-Schema (ADR 0210)', () => {
  it('leitet den Namen aus dem Kürzel ab und legt das Schema als Eigentümer an', async () => {
    const res = await anlegen({ slug: 'lager-liste', name: 'Lager' });
    expect(res.status).toBe(201);
    expect(res.body.data.dbSchema).toBe('lager_liste');
    expect(ddlSql()).toContain('CREATE SCHEMA IF NOT EXISTS "lager_liste"');
  });

  it('weicht bei einem vergebenen abgeleiteten Namen auf _2 aus', async () => {
    vergeben.add('lager_liste');
    const res = await anlegen({ slug: 'lager-liste', name: 'Lager' });
    expect(res.body.data.dbSchema).toBe('lager_liste_2');
  });

  it('nimmt einen gewählten Namen, der schon vergeben ist, nicht still um — 409', async () => {
    vergeben.add('flotte');
    const res = await anlegen({ slug: 'fuhrpark', name: 'Fuhrpark', dbSchema: 'flotte' });
    expect(res.status).toBe(409);
    expect(ddlSql()).toEqual([]);
  });

  it('nimmt die Zeile zurück, wenn das Schema nicht angelegt werden kann', async () => {
    ddlQuery.mockImplementation((sql: string) =>
      /CREATE SCHEMA/.test(sql)
        ? Promise.reject(new Error('denied'))
        : Promise.resolve({ rows: [] })
    );
    const res = await anlegen({ slug: 'lager', name: 'Lager' });
    expect(res.status).toBe(500);
    expect(deleted).toEqual([[7]]);
  });

  it('entfernt das Schema mit der App', async () => {
    const res = await request(app)
      .delete('/api/admin/apps/7')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(ddlSql()).toContain('DROP SCHEMA IF EXISTS "lager" CASCADE');
    // Grants of other apps on this schema go along (ADR 0217) — otherwise a new app of the same name
    // would inherit them.
    expect(ddlQuery).toHaveBeenCalledWith(
      'DELETE FROM app.application_schema_grant WHERE ziel_schema = $1',
      ['lager']
    );
  });
});

describe('Struktur ändert nur der DDL-Dienst', () => {
  it('nur app-schema.ts, app-rename.ts, records/ddl.ts und records/saved-queries.ts benutzen ddlPool', () => {
    const src = join(import.meta.dirname, '..');
    const treffer: string[] = [];
    const lauf = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) {
          if (name !== '__tests__') lauf(p);
        } else if (/\.ts$/.test(name) && readFileSync(p, 'utf8').includes('ddlPool')) {
          treffer.push(p.slice(src.length + 1));
        }
      }
    };
    lauf(src);
    expect(treffer.sort()).toEqual([
      'db/pool.ts',
      // Renaming an app renames its schema and its roles (ADR 0269).
      'services/app-rename.ts',
      'services/app-schema.ts',
      'services/records/ddl.ts',
      // Stored queries are views — structure, hence owner role (ADR 0219).
      'services/records/saved-queries.ts',
    ]);
  });
});

/**
 * ADR 0497 (finding N2): if the DDL service does not create tables as `app_owner`, they belong to the
 * login — and the `app_owner` triggers (search index, delete protection) must not get in. A
 * failed package import thus left apps without a schema. The startup now says so.
 */
describe('DDL-Dienst als Eigentümer (ADR 0497)', () => {
  it('warnt, wenn Struktur nicht als app_owner entsteht und es app_owner gibt', async () => {
    const { ddlRollenWarnung } = await import('../services/app-schema.js');
    expect(ddlRollenWarnung({ wer: 'morfira', ownerDa: true })).toMatch(
      /"morfira", not app_owner.*role%3Dapp_owner/
    );
    expect(ddlRollenWarnung({ wer: 'app_owner', ownerDa: true })).toBeNull();
    // Installation before the role separation: there is no owner to whom the tables would have to belong.
    expect(ddlRollenWarnung({ wer: 'morfira', ownerDa: false })).toBeNull();
  });
});
