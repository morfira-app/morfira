import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import request from 'supertest';

/**
 * Guard for ADR 0179: **Webhook tokens exist only as a hash.**
 *
 * Before, the secret of an inbound webhook sat in plain text in the action row (mig. 012),
 * `GET /api/admin/actions/:id` returned it on every call, and every backup carried it along.
 * Now: creating returns the token exactly once, only its SHA-256 hash is stored, receiving looks
 * up by the hash, and neither the call nor an export carries the token or the hash.
 *
 * The database here is a row in memory that records exactly what the routes write — so the test
 * sees **what** is stored, not just that something was written.
 */

const queryMock = vi.fn();
const clientQuery = vi.fn();
const runActionMock = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: {
    query: queryMock,
    connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })),
    on: vi.fn(),
  },
  // The import creates the schema and collection tables as owner (ADR 0210/0212).
  ddlPool: {
    query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
    connect: vi.fn(async () => ({
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
      release: vi.fn(),
    })),
    on: vi.fn(),
  },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/actions/engine.js', () => ({ runAction: runActionMock }));
vi.mock('../services/workflows/event-bus.js', () => ({ emitWorkflowEvent: vi.fn() }));
vi.mock('../middleware/rbac.js', async (orig) => ({
  ...(await orig<typeof import('../middleware/rbac.js')>()),
  grantOwnerRole: vi.fn(),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { exportApp, importApp } = await import('../services/app-transfer.js');
const { hashWebhookToken } = await import('../services/actions/webhook-token.js');

const app = createApp();
const adminToken = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'admin',
  domain: 'beispiel',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: false,
});

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/** The one action row — holds what the routes write into it, under the column name. */
let zeile: Record<string, unknown>;

/**
 * A tiny imitation of the queries on `application_action`: `UPDATE … SET <column> = $1`
 * writes, `SELECT <list> … WHERE id = $1` projects the named columns (also
 * `<column> IS NOT NULL AS <name>`), `WHERE <column> = $1 AND is_active` searches.
 */
async function tabelle(sql: string, params: unknown[] = []) {
  const s = String(sql).replace(/\s+/g, ' ').trim();
  let m = /^UPDATE app\.application_action SET (\w+) = \$1/.exec(s);
  if (m) {
    zeile[m[1]!] = params[0];
    return { rows: [{ id: zeile['id'], app_id: zeile['app_id'] }], rowCount: 1 };
  }
  m = /^UPDATE app\.application_action SET (\w+) = NULL/.exec(s);
  if (m) {
    zeile[m[1]!] = null;
    return { rows: [{ id: zeile['id'], app_id: zeile['app_id'] }], rowCount: 1 };
  }
  m = /FROM app\.application_action WHERE (\w+) = \$1 AND is_active = true/.exec(s);
  if (m && m[1] !== 'id') {
    const treffer = zeile[m[1]!] !== undefined && zeile[m[1]!] === params[0];
    return { rows: treffer ? [{ id: zeile['id'], app_id: zeile['app_id'] }] : [], rowCount: 0 };
  }
  m = /^SELECT (.+?) FROM app\.application_action WHERE id = \$1$/.exec(s);
  if (m) {
    const row: Record<string, unknown> = {};
    for (const teil of m[1]!.split(',').map((x) => x.trim())) {
      const alias = /^(\w+) IS NOT NULL AS (\w+)$/.exec(teil);
      if (alias) row[alias[2]!] = zeile[alias[1]!] !== undefined && zeile[alias[1]!] !== null;
      else if (/^\w+$/.test(teil)) row[teil] = zeile[teil];
    }
    return { rows: [row], rowCount: 1 };
  }
  return { rows: [], rowCount: 0 };
}

beforeEach(() => {
  zeile = {
    id: 5,
    app_id: 7,
    name: 'Eingang',
    description: null,
    config: { nodes: [], edges: [] },
    is_active: true,
    updated_at: new Date('2026-01-01T00:00:00.000Z'),
  };
  queryMock.mockReset().mockImplementation(tabelle);
  runActionMock
    .mockReset()
    .mockResolvedValue({ runId: 1, status: 'success', vars: {}, events: [], artifacts: [] });
});

describe('Webhook-Token wird nur als Hash gespeichert (ADR 0179)', () => {
  it('Erzeugen gibt den Token genau einmal zurück und legt nur seinen Hash ab', async () => {
    const res = await request(app)
      .post('/api/admin/actions/5/webhook')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(res.status).toBe(200);
    const token = res.body.data.webhookToken as string;
    expect(token).toMatch(/^[0-9a-f]{48}$/);
    // The plain text appears nowhere in the row — only its hash.
    expect(Object.values(zeile)).not.toContain(token);
    expect(zeile['webhook_token_hash']).toBe(sha256(token));
  });

  it('der Abruf der Aktion sagt nur „gesetzt", nie den Token oder seinen Hash', async () => {
    const erzeugt = await request(app)
      .post('/api/admin/actions/5/webhook')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    const token = erzeugt.body.data.webhookToken as string;

    const res = await request(app)
      .get('/api/admin/actions/5')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.has_webhook).toBe(true);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain(token);
    expect(text).not.toContain(sha256(token));
  });

  it('Widerrufen leert den Hash, der Abruf sagt danach „nicht gesetzt"', async () => {
    zeile['webhook_token_hash'] = sha256('beispiel-token-alt');
    const del = await request(app)
      .delete('/api/admin/actions/5/webhook')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(del.status).toBe(200);
    const res = await request(app)
      .get('/api/admin/actions/5')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.body.data.has_webhook).toBe(false);
  });
});

describe('Empfang sucht über den Hash (ADR 0179)', () => {
  const TOKEN = 'beispiel-token-0123456789abcdef';

  beforeEach(() => {
    // This is how it is in the database after migration 152: only the hash.
    zeile['webhook_token_hash'] = sha256(TOKEN);
  });

  it('der richtige Token löst die Aktion aus', async () => {
    const res = await request(app).post(`/api/hooks/${TOKEN}`).send({ x: 1 });
    expect(res.status).toBe(200);
    expect(runActionMock).toHaveBeenCalledWith(7, 5, expect.anything());
  });

  it('ein falscher Token nicht', async () => {
    const res = await request(app).post('/api/hooks/beispiel-token-falsch').send({});
    expect(res.status).toBe(404);
    expect(runActionMock).not.toHaveBeenCalled();
  });

  it('auch der gespeicherte Hash selbst ist kein Schlüssel', async () => {
    const res = await request(app).post(`/api/hooks/${sha256(TOKEN)}`).send({});
    expect(res.status).toBe(404);
    expect(runActionMock).not.toHaveBeenCalled();
  });
});

describe('Export und Import tragen keinen Webhook-Token (ADR 0179)', () => {
  it('ein Export enthält weder Token noch Hash, selbst wenn die Zeile beides hätte', async () => {
    queryMock.mockReset().mockImplementation(async (sql: string) => {
      const s = String(sql);
      if (s.includes('FROM app.application WHERE id')) {
        return { rows: [{ slug: 'x', name: 'X', meta: {} }] };
      }
      if (s.includes('FROM app.application_action WHERE app_id')) {
        return {
          rows: [
            {
              id: 5,
              name: 'Eingang',
              description: null,
              config: { nodes: [], edges: [] },
              webhook_token: 'beispiel-klartext',
              webhook_token_hash: sha256('beispiel-klartext'),
            },
          ],
        };
      }
      return { rows: [], rowCount: 0 };
    });
    const bundle = await exportApp(7);
    const text = JSON.stringify(bundle);
    expect(text).toContain('Eingang');
    expect(text).not.toContain('beispiel-klartext');
    expect(text).not.toContain(sha256('beispiel-klartext'));
    expect(text).not.toMatch(/webhook_?token/i);
  });

  it('ein Import legt keinen Webhook an, auch wenn das Bündel einen mitbringt', async () => {
    clientQuery.mockReset().mockImplementation(async (sql: string) => {
      if (String(sql).includes('INSERT INTO app.application (')) return { rows: [{ id: 42 }] };
      if (String(sql).includes('INSERT INTO app.application_action')) return { rows: [{ id: 9 }] };
      return { rows: [], rowCount: 0 };
    });
    await importApp(
      {
        morfiraExport: 1,
        application: { slug: 'fremd', name: 'Fremd' },
        pages: [],
        actions: [
          {
            name: 'Eingang',
            config: { nodes: [], edges: [] },
            webhook_token: 'beispiel-fremd',
            webhook_token_hash: sha256('beispiel-fremd'),
          },
        ],
      } as never,
      { username: 'admin' }
    );
    const aktionen = clientQuery.mock.calls.filter((c) =>
      String(c[0]).includes('app.application_action')
    );
    expect(aktionen.length).toBeGreaterThan(0);
    for (const [sql, params] of aktionen) {
      expect(String(sql)).not.toMatch(/webhook/i);
      expect(JSON.stringify(params ?? [])).not.toContain('beispiel-fremd');
    }
  });
});

describe('Kein Klartext-Webhook-Token mehr im Code (ADR 0179)', () => {
  const WURZEL = resolve(import.meta.dirname, '../../../..');

  function dateien(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const pfad = join(dir, name);
      if (name === '__tests__' || name === 'node_modules' || name === 'dist') return [];
      if (statSync(pfad).isDirectory()) return dateien(pfad);
      return /\.(ts|tsx)$/.test(name) ? [pfad] : [];
    });
  }

  it('Backend und Frontend nennen die Klartext-Spalte nirgends mehr', () => {
    const treffer = [
      ...dateien(join(WURZEL, 'apps/backend/src')),
      ...dateien(join(WURZEL, 'apps/frontend/src')),
    ].filter((f) => /\bwebhook_token\b(?!_hash)/.test(readFileSync(f, 'utf8')));
    expect(treffer).toEqual([]);
  });

  it('Migration 152 hasht wie der Server und entfernt die Klartext-Spalte', () => {
    const sql = readFileSync(join(WURZEL, 'db/migrations/152_webhook_token_nur_als_hash.sql'), 'utf8');
    expect(sql).toContain("encode(sha256(convert_to(webhook_token, 'UTF8')), 'hex')");
    expect(sql).toMatch(/DROP COLUMN webhook_token\b/);
    expect(sql).toMatch(/UNIQUE INDEX IF NOT EXISTS \w+\s+ON app\.application_action \(webhook_token_hash\)/);
    // The same calculation in the server — known SHA-256 check value for "abc" (Postgres returns it
    // the same way for `encode(sha256(convert_to('abc', 'UTF8')), 'hex')`).
    expect(hashWebhookToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });
});
