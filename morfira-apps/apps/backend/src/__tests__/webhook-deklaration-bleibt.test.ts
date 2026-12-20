import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { normalizeActionConfig, type AppBundle } from '@morfira/zod-schemas';

/**
 * Guard for ADR 0441, addendum M1: **A stored but invalid webhook declaration breaks nothing and
 * never disappears.** It gets into the database via an older bundle, by hand, or from a schema that
 * later became stricter. Before, with a graph config it broke loading and the button run (500), and
 * with a legacy config normalizing silently discarded it — after the next save it was gone, and an
 * unsigned delivery went through.
 *
 * Shown: (a) normalizing keeps it unchanged (both forms), loading works; (b) saving other fields
 * leaves it in place — round trip load → save → declaration unchanged → unsigned delivery still
 * 401; a **changed** one must be valid; (c) the import does not create it and names where it was
 * found; (d) `update_action` leaves it in place.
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
const { importApp, exportApp } = await import('../services/app-transfer.js');
const { buildImportPreview } = await import('../services/import-vertrauen.js');
const { AGENT_TOOLS } = await import('../services/ai/tools.js');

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

/** Valid except for the tolerance (at most 3600) — this is how it arrives from a foreign bundle. */
const UNGUELTIG = {
  signature: {
    method: 'hmac_sha256',
    header: 'X-Hub-Signature-256',
    secretRef: '${secret:db:HOOK}',
    prefix: 'sha256=',
    signedPayload: '{timestamp}.{body}',
    timestampHeader: 'X-Ts',
    toleranceSeconds: 7200,
  },
};
const GRAPH = { nodes: [{ id: 'start', type: 'start', position: { x: 0, y: 0 } }], edges: [] };
const ALT = { steps: [{ type: 'log', message: 'x' }] };
const TOKEN = 'a'.repeat(48);

/** The one action row, as the routes read and write it. */
let zeile: Record<string, unknown>;

function aktionsZeile(config: Record<string, unknown>) {
  zeile = {
    id: 5,
    app_id: 7,
    name: 'Eingang',
    description: 'alt',
    config,
    is_active: true,
    verantwortlich: 'admin',
    webhook_token_hash: createHash('sha256').update(TOKEN, 'utf8').digest('hex'),
    updated_at: new Date('2026-01-01T00:00:00.000Z'),
  };
}

/** Apply `UPDATE … SET a = $1, b = $2 … WHERE id = $n` to the row. */
function schreibe(sql: string, params: unknown[]) {
  for (const m of sql.matchAll(/(\w+) = \$(\d+)/g)) {
    const [, spalte, nr] = m;
    if (spalte === 'id' || spalte === 'app_id') continue;
    const wert = params[Number(nr) - 1];
    zeile[spalte!] = spalte === 'config' ? JSON.parse(String(wert)) : wert;
  }
}

async function db(sqlIn: string, params: unknown[] = []) {
  const sql = String(sqlIn).replace(/\s+/g, ' ').trim();
  if (
    sql.startsWith('UPDATE app.application_action SET') ||
    sql.startsWith('UPDATE app.application_action ')
  ) {
    schreibe(sql, params);
    return { rows: [{ ...zeile }], rowCount: 1 };
  }
  if (sql.includes('FROM app.application_action WHERE webhook_token_hash')) {
    return { rows: params[0] === zeile['webhook_token_hash'] ? [{ ...zeile }] : [] };
  }
  if (sql.includes('FROM app.application_action WHERE id')) return { rows: [{ ...zeile }] };
  if (sql.includes('COALESCE(MAX(version)')) return { rows: [{ n: 2 }] };
  return { rows: [], rowCount: 0 };
}

beforeEach(() => {
  aktionsZeile({ ...GRAPH, webhook: UNGUELTIG });
  queryMock.mockReset().mockImplementation(db);
  clientQuery.mockReset().mockImplementation(db);
  runActionMock
    .mockReset()
    .mockResolvedValue({ runId: 1, status: 'success', vars: {}, events: [], artifacts: [] });
});

describe('(a) Normalisieren verwirft eine Deklaration nie', () => {
  it('Graph- und Alt-Form behalten die ungültige Deklaration unverändert — ohne zu werfen', () => {
    expect(normalizeActionConfig({ ...GRAPH, webhook: UNGUELTIG }).webhook).toEqual(UNGUELTIG);
    expect(normalizeActionConfig({ ...ALT, webhook: UNGUELTIG }).webhook).toEqual(UNGUELTIG);
    expect(normalizeActionConfig({ ...ALT, webhook: 'Unsinn' }).webhook).toBe('Unsinn');
  });

  it('der Editor lädt die Aktion (vorher 500)', async () => {
    const res = await request(app)
      .get('/api/admin/actions/5')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.config.webhook).toEqual(UNGUELTIG);
  });
});

describe('(b) Speichern anderer Felder lässt sie stehen', () => {
  for (const [form, config] of [
    ['Graph', GRAPH],
    ['Alt', ALT],
  ] as const) {
    it(`Rundreise (${form}-Form): Laden → Speichern → unverändert → unsignierte Zustellung 401`, async () => {
      aktionsZeile({ ...config, webhook: UNGUELTIG });
      const geladen = await request(app)
        .get('/api/admin/actions/5')
        .set('Authorization', `Bearer ${adminToken}`);
      // The editor sends the config back as it loaded it — only the description is new.
      const res = await request(app)
        .put('/api/admin/actions/5')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ description: 'neu', config: geladen.body.data.config });
      expect(res.status).toBe(200);
      expect(zeile['description']).toBe('neu');
      expect((zeile['config'] as Record<string, unknown>)['webhook']).toEqual(UNGUELTIG);

      const hook = await request(app).post(`/api/hooks/${TOKEN}`).send({ x: 1 });
      expect(hook.status).toBe(401);
      expect(runActionMock).not.toHaveBeenCalled();
    });
  }

  it('eine geänderte Deklaration muss gültig sein', async () => {
    const res = await request(app)
      .put('/api/admin/actions/5')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        config: {
          ...GRAPH,
          webhook: { signature: { ...UNGUELTIG.signature, toleranceSeconds: 9000 } },
        },
      });
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('config.webhook.signature.toleranceSeconds');
    expect((zeile['config'] as Record<string, unknown>)['webhook']).toEqual(UNGUELTIG);

    const gut = await request(app)
      .put('/api/admin/actions/5')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        config: {
          ...GRAPH,
          webhook: { signature: { ...UNGUELTIG.signature, toleranceSeconds: 300 } },
        },
      });
    expect(gut.status).toBe(200);
  });
});

describe('(c) Der Import legt keine ungültige Deklaration an', () => {
  it('scheitert mit Fundstelle, bevor etwas angelegt ist', async () => {
    const bundle = {
      morfiraExport: 1,
      application: { slug: 'hooks', name: 'Hooks' },
      pages: [],
      actions: [
        { name: 'gut', config: GRAPH },
        { name: 'Eingang GitHub', config: { ...GRAPH, webhook: UNGUELTIG } },
      ],
    } as unknown as AppBundle;
    await expect(importApp(bundle, { username: 'admin' })).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringContaining(
        'Action "Eingang GitHub": webhook.signature.toleranceSeconds'
      ),
    });
    expect(clientQuery).not.toHaveBeenCalled();
  });
});

describe('(d) update_action des Assistenten lässt sie stehen', () => {
  const tool = AGENT_TOOLS.find((t) => t.definition.name === 'update_action')!;

  for (const [form, config] of [
    ['Graph', GRAPH],
    ['Alt', ALT],
  ] as const) {
    it(`neue Schritte (${form}-Form): die Deklaration bleibt unverändert`, async () => {
      aktionsZeile({ ...config, webhook: UNGUELTIG });
      queryMock.mockImplementation(async (sql: string, params: unknown[] = []) => {
        if (String(sql).startsWith('SELECT name, description, config, is_active')) {
          return { rows: [{ ...zeile }] };
        }
        return db(sql, params);
      });
      await tool.handler(
        { actionId: 5, steps: [{ type: 'log', message: 'neu' }] },
        { appId: 7, username: 'admin' }
      );
      expect((zeile['config'] as Record<string, unknown>)['webhook']).toEqual(UNGUELTIG);
    });
  }
});

describe('`webhook: null` heißt „keine Deklaration“ (Schlussrunde)', () => {
  it('PUT speichert kein `webhook: null`', async () => {
    aktionsZeile({ ...GRAPH });
    const res = await request(app)
      .put('/api/admin/actions/5')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ config: { ...GRAPH, webhook: null } });
    expect(res.status).toBe(200);
    expect(zeile['config']).not.toHaveProperty('webhook');
  });

  it('Normalisieren, Export und Import behandeln `null` wie einen fehlenden Schlüssel', async () => {
    expect(normalizeActionConfig({ ...GRAPH, webhook: null })).not.toHaveProperty('webhook');
    queryMock.mockImplementation(async (sql: string) => {
      const t = String(sql);
      if (t.includes('FROM app.application WHERE id')) {
        return { rows: [{ slug: 'hooks', name: 'Hooks', meta: {}, db_schema: 'app_hooks' }] };
      }
      if (t.includes('FROM app.application_action WHERE app_id')) {
        return {
          rows: [{ id: 5, name: 'Alt', description: null, config: { ...GRAPH, webhook: null } }],
        };
      }
      return { rows: [], rowCount: 0 };
    });
    const datei = JSON.stringify(await exportApp(7));
    expect(datei).not.toContain('"webhook":null');
    const bundle = {
      morfiraExport: 1,
      application: { slug: 'hooks', name: 'Hooks' },
      pages: [],
      actions: [{ name: 'Alt', config: { ...GRAPH, webhook: null } }],
    } as unknown as AppBundle;
    expect(buildImportPreview(bundle, 'file', new Set()).webhookFehler).toBeUndefined();
  });
});

describe('Die Import-Vorschau nennt eine ungültige Deklaration schon vorher (Schlussrunde)', () => {
  it('dieselbe Fundstelle wie der Import, als Aktion und Pfad', () => {
    const bundle = {
      morfiraExport: 1,
      application: { slug: 'hooks', name: 'Hooks' },
      pages: [],
      actions: [{ name: 'Eingang GitHub', config: { ...GRAPH, webhook: UNGUELTIG } }],
    } as unknown as AppBundle;
    expect(buildImportPreview(bundle, 'file', new Set()).webhookFehler).toEqual({
      action: 'Eingang GitHub',
      path: ['signature', 'toleranceSeconds'],
    });
  });
});
