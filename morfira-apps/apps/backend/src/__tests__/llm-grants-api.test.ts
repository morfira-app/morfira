import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * GUARD for ADR 0223 on the administration side: granting/revoking models of global AI connections
 * (row + audit), the view in the “Datenzugriff” (data access) tab (default AI + grants per
 * connection), the instance matrix (ADR 0468: all apps × all global connections in one response),
 * “freigegeben für …” (granted to …) on the instance level, and the grant that setting a global
 * default connection for an app brings with it.
 */

const poolQuery = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: poolQuery, connect: vi.fn(), on: vi.fn() },
  readPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  ddlPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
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

const VERBINDUNGEN = [
  {
    id: 1,
    app_id: null,
    name: 'OpenRouter',
    slug: 'openrouter',
    provider: 'openai-compatible',
    config: { defaultModel: 'openai/gpt-4o-mini' },
    secret_ref: null,
    is_active: true,
  },
  {
    id: 2,
    app_id: null,
    name: 'Zweit',
    slug: 'zweit',
    provider: 'openai-compatible',
    config: {},
    secret_ref: null,
    is_active: true,
  },
];

const calls = () => poolQuery.mock.calls.map((c) => [String(c[0]), c[1] as unknown[]] as const);
const auditCalls = () => calls().filter(([sql]) => /INSERT INTO app\.audit_log/.test(sql));
const inserts = () => calls().filter(([sql]) => /INSERT INTO app\.application_llm_grant/.test(sql));

beforeEach(() => {
  delete process.env['AI_OPENAI_BASE_URL'];
  process.env['AI_PROVIDER'] = 'openai-compatible';
  poolQuery.mockReset();
  poolQuery.mockImplementation((sql: string, params: unknown[] = []) => {
    if (/SELECT 1 FROM app\.application WHERE id = \$1/.test(sql))
      return Promise.resolve({ rows: [{}], rowCount: 1 });
    if (/FROM app\.instance_setting WHERE key = \$1 OR key LIKE \$2/.test(sql))
      return Promise.resolve({ rows: [{ key: 'ai.default_model.agent', value: '@zweit/stark' }] });
    if (/FROM app\.instance_setting WHERE key = \$1/.test(sql))
      return Promise.resolve({
        rows: params[0] === 'ai.default_connection' ? [{ value: 'openrouter' }] : [],
      });
    if (/FROM app\.llm_connection WHERE slug = \$1/.test(sql))
      return Promise.resolve({ rows: VERBINDUNGEN.filter((c) => c.slug === params[0]) });
    if (/FROM app\.llm_connection/.test(sql))
      return Promise.resolve({ rows: VERBINDUNGEN.filter((c) => c.app_id === null) });
    if (/SELECT id, connection_slug, model, erteilt_von, erteilt_am/.test(sql))
      return Promise.resolve({
        rows: [
          {
            id: 21,
            connection_slug: 'zweit',
            model: null,
            erteilt_von: 'migration-177',
            erteilt_am: new Date('2026-10-03T10:00:00Z'),
          },
        ],
      });
    if (/SELECT id, slug, name, system_key FROM app\.application/.test(sql))
      return Promise.resolve({
        rows: [
          { id: 5, slug: 'listen', name: 'Listen', system_key: null },
          { id: 9, slug: 'wissen', name: 'Wissen', system_key: 'wissen' },
        ],
      });
    if (/SELECT id, app_id, connection_slug, model, erteilt_von, erteilt_am/.test(sql))
      return Promise.resolve({
        rows: [
          {
            id: 21,
            app_id: 9,
            connection_slug: 'zweit',
            model: null,
            erteilt_von: 'migration-177',
            erteilt_am: new Date('2026-10-03T10:00:00Z'),
          },
        ],
      });
    if (/INSERT INTO app\.application_llm_grant/.test(sql))
      return Promise.resolve({ rows: [{ id: 22 }], rowCount: 1 });
    if (/DELETE FROM app\.application_llm_grant/.test(sql))
      return Promise.resolve({
        rows: params[0] === 21 ? [{ connection_slug: 'zweit', model: null }] : [],
      });
    if (/array_agg\(DISTINCT a\.name/.test(sql))
      return Promise.resolve({ rows: [{ connection_slug: 'zweit', apps: ['Wissen'] }] });
    if (/app\.globale_llm_freigeben/.test(sql)) return Promise.resolve({ rows: [{ n: 1 }] });
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

describe('KI-Freigaben verwalten (ADR 0223)', () => {
  it('zeigt die Standard-KI und je globale Verbindung ihre Freigaben', async () => {
    const res = await request(app)
      .get('/api/admin/apps/5/llm-grants')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const { standard, connections } = res.body.data;
    expect(standard.connectionSlug).toBe('openrouter');
    expect(standard.models).toEqual(['@openrouter/openai/gpt-4o-mini', '@zweit/stark']);
    expect(connections.map((c: { slug: string }) => c.slug)).toEqual(['openrouter', 'zweit']);
    expect(connections[0].isStandard).toBe(true);
    expect(connections[1].grants).toEqual([
      { id: 21, model: null, erteiltVon: 'migration-177', erteiltAm: '2026-10-03T10:00:00.000Z' },
    ]);
  });

  it('die Matrix der Instanz: Apps, globale Verbindungen, alle Freigaben und die Standard-KI', async () => {
    const res = await request(app)
      .get('/api/admin/llm-grants')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const { standard, apps, connections, grants } = res.body.data;
    expect(standard).toEqual({
      connectionSlug: 'openrouter',
      models: ['@openrouter/openai/gpt-4o-mini', '@zweit/stark'],
    });
    expect(apps).toEqual([
      { id: 5, slug: 'listen', name: 'Listen', bestandteil: false },
      { id: 9, slug: 'wissen', name: 'Wissen', bestandteil: true },
    ]);
    expect(connections).toEqual([
      { slug: 'openrouter', name: 'OpenRouter', isActive: true, isStandard: true },
      { slug: 'zweit', name: 'Zweit', isActive: true, isStandard: false },
    ]);
    expect(grants).toEqual([
      {
        id: 21,
        appId: 9,
        connectionSlug: 'zweit',
        model: null,
        erteiltVon: 'migration-177',
        erteiltAm: '2026-10-03T10:00:00.000Z',
      },
    ]);
  });

  it('die Matrix verlangt den Admin', async () => {
    const nutzer = signToken({
      userId: 2,
      username: 'nutzer',
      displayName: 'N',
      domain: 'morfira',
      roles: ['user'],
      isAdmin: false,
      isSuperAdmin: false,
    });
    const res = await request(app)
      .get('/api/admin/llm-grants')
      .set('Authorization', `Bearer ${nutzer}`);
    expect(res.status).toBe(403);
  });

  it('erteilt ein Modell: Zeile mit Verbindung, Modell und Audit-Eintrag', async () => {
    const res = await request(app)
      .post('/api/admin/apps/5/llm-grants')
      .set('Authorization', `Bearer ${token}`)
      .send({ connectionSlug: 'openrouter', model: 'anthropic/claude-sonnet-5' });
    expect(res.status).toBe(201);
    expect(inserts()).toHaveLength(1);
    expect(inserts()[0]![1]).toEqual([5, 'openrouter', 1, 'anthropic/claude-sonnet-5', 'admin']);
    expect(auditCalls()).toHaveLength(1);
    expect(JSON.stringify(auditCalls()[0]![1])).toContain('llm_grant');
  });

  it('erteilt ohne Modell die ganze Verbindung (model = NULL)', async () => {
    const res = await request(app)
      .post('/api/admin/apps/5/llm-grants')
      .set('Authorization', `Bearer ${token}`)
      .send({ connectionSlug: 'zweit' });
    expect(res.status).toBe(201);
    expect(inserts()[0]![1]).toEqual([5, 'zweit', 2, null, 'admin']);
  });

  it('weist eine Verbindung ab, die nicht global ist (oder nicht existiert)', async () => {
    const res = await request(app)
      .post('/api/admin/apps/5/llm-grants')
      .set('Authorization', `Bearer ${token}`)
      .send({ connectionSlug: 'fremd', model: 'x' });
    expect(res.status).toBe(400);
    expect(inserts()).toHaveLength(0);
  });

  it('entzieht: nur die Freigabe DIESER App, mit Audit; unbekannte ist 404', async () => {
    const res = await request(app)
      .delete('/api/admin/apps/5/llm-grants/21')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const del = calls().find(([sql]) => /DELETE FROM app\.application_llm_grant/.test(sql))!;
    expect(del[1]).toEqual([21, 5]);
    expect(auditCalls()).toHaveLength(1);
    const weg = await request(app)
      .delete('/api/admin/apps/5/llm-grants/99')
      .set('Authorization', `Bearer ${token}`);
    expect(weg.status).toBe(404);
  });

  it('verweigert Nicht-Admins', async () => {
    const user = signToken({
      userId: 2,
      username: 'u',
      displayName: 'U',
      domain: 'morfira',
      roles: ['user'],
      isAdmin: false,
      isSuperAdmin: false,
    });
    const res = await request(app)
      .post('/api/admin/apps/5/llm-grants')
      .set('Authorization', `Bearer ${user}`)
      .send({ connectionSlug: 'zweit' });
    expect(res.status).toBe(403);
    expect(inserts()).toHaveLength(0);
  });
});

describe('Verbindungen und Standardverbindung (ADR 0223)', () => {
  it('Instanz-Ebene: globale Verbindungen nennen die Apps mit Freigabe', async () => {
    const res = await request(app)
      .get('/api/admin/global/llm-connections')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const bySlug = Object.fromEntries(
      res.body.data.connections.map((c: { slug: string; granted_apps?: string[] }) => [
        c.slug,
        c.granted_apps,
      ])
    );
    expect(bySlug).toEqual({ openrouter: [], zweit: ['Wissen'] });
  });

  it('eine Standardverbindung je App gibt es nicht mehr (ADR 0470): 400, keine Freigabe, nichts gesetzt', async () => {
    const res = await request(app)
      .put('/api/admin/apps/5/llm-default')
      .set('Authorization', `Bearer ${token}`)
      .send({ slug: 'zweit' });
    expect(res.status).toBe(400);
    expect(calls().some(([sql]) => /app\.globale_llm_freigeben/.test(sql))).toBe(false);
    expect(calls().some(([sql]) => /INSERT INTO app\.instance_setting/.test(sql))).toBe(false);
  });

  it('die Instanz-Standardverbindung braucht keine Freigabe-Runde', async () => {
    const res = await request(app)
      .put('/api/admin/global/llm-default')
      .set('Authorization', `Bearer ${token}`)
      .send({ slug: 'zweit' });
    expect(res.status).toBe(200);
    expect(calls().some(([sql]) => /app\.globale_llm_freigeben/.test(sql))).toBe(false);
  });
});
