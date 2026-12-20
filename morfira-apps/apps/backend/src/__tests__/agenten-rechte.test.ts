import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Only the instance admin grants permissions (Apps ADR 0588, Core ADR-109; release review 2026-12,
 * C1/B7).
 *
 * The promises:
 * - An app manager creates agents of their app and changes them, but does not give them permissions:
 *   no foreign MCP server, no tool, no `config_override`, no knowledge, no model,
 *   no place under an agent of a foreign app. Keeping and taking away is allowed.
 * - Core learns that an admin is acting only for an instance admin (`X-Morfira-Instance-Admin`).
 * - The catalog names nothing to an app manager that they may not assign.
 * - Morfira keeps the same list as Core (read from its source text).
 */

const queryMock = vi.fn(async (sql: unknown, params?: unknown[]) => {
  const s = String(sql);
  if (s.includes('SELECT id FROM app.application WHERE slug')) {
    return {
      rows: params?.[0] === 'dach' ? [{ id: 1 }] : params?.[0] === 'lager' ? [{ id: 2 }] : [],
    };
  }
  if (s.includes('FROM app.application_user_role WHERE app_id')) {
    // anna manages “dach”, not “lager”.
    return { rows: params?.[0] === 1 && params?.[1] === 'anna' ? [{ role: 'admin' }] : [] };
  }
  if (s.includes("FROM app.application_user_role WHERE username = $1 AND role = 'admin'")) {
    return { rows: params?.[0] === 'anna' ? [{ '?column?': 1 }] : [] };
  }
  return { rows: [], rowCount: 0 };
});

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const kurz = (name: string, app: string | null, extra: Record<string, unknown> = {}) => ({
  name,
  parent: null,
  model: 'lokal',
  profile: '',
  active: true,
  paused: false,
  responsible: 'anna',
  app_slug: app,
  is_template: false,
  template_of: null,
  owner: null,
  expires_at: null,
  heartbeat_enabled: false,
  heartbeat_cron: null,
  has_output_schema: false,
  output_schema: {},
  tools: [],
  mcp_servers: [],
  playbook_suggestion: false,
  ...extra,
});

const berater = {
  ...kurz('berater', 'dach'),
  tools: [{ tool: 'knowledge_search', config_override: {}, require_approval: true }],
  skills: [],
  collections: ['dach-wissen'],
  mcp_servers: ['morfira-dach-berater'],
  profile_md: 'Hilft.',
};

const coreAufrufe: Array<{ pfad: string; o: Record<string, unknown> }> = [];
vi.mock('../services/ai/core-agenten.js', async (orig) => {
  const echt = await orig<typeof import('../services/ai/core-agenten.js')>();
  return {
    ...echt,
    listeAgenten: vi.fn(async () => ({
      agents_enabled: true,
      agents: [kurz('berater', 'dach'), kurz('dach-chef', 'dach'), kurz('lager-chef', 'lager')],
    })),
    holeAgent: vi.fn(async () => berater),
    coreAgenten: vi.fn(async (pfad: string, o: Record<string, unknown> = {}) => {
      coreAufrufe.push({ pfad, o });
      if (pfad === '/agent-catalog') {
        return { tools: [{ name: 'http_request' }], mcp_servers: [{ name: 'morfira-lager-x' }] };
      }
      return { ok: true };
    }),
  };
});

vi.mock('../services/audit-service.js', () => ({ audit: vi.fn() }));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { RECHTE_FELDER, INSTANZ_ADMIN_KOPF, erweiterteRechte } =
  await import('../services/ai/agenten-rechte.js');

const token = (username: string, isAdmin: boolean) =>
  `Bearer ${signToken({
    userId: isAdmin ? 1 : 7,
    username,
    displayName: username,
    domain: 'morfira',
    roles: isAdmin ? ['admin'] : ['user'],
    isAdmin,
    isSuperAdmin: false,
  })}`;
const anna = token('anna', false);
const root = token('root', true);

const SRC = resolve(import.meta.dirname, '..');
const BRIDGE_PY = resolve(SRC, '../../../../morfira-core/backend/app/agents/bridge.py');

beforeEach(() => {
  coreAufrufe.length = 0;
});

const schreibAufrufe = () =>
  coreAufrufe.filter((a) => a.o['method'] === 'PUT' || a.o['method'] === 'POST');

describe('Ein App-Verwalter gibt seinem Agenten keine Rechte', () => {
  it.each([
    ['mcp_servers', ['morfira-dach-berater', 'morfira-lager-x']],
    [
      'tools',
      [...berater.tools, { tool: 'http_request', config_override: {}, require_approval: false }],
    ],
    [
      'tools',
      [{ tool: 'knowledge_search', config_override: { url: 'http://x' }, require_approval: true }],
    ],
    ['tools', [{ tool: 'knowledge_search', config_override: {}, require_approval: false }]],
    ['collections', ['dach-wissen', 'lager-wissen']],
    ['skills', ['alles-duerfen']],
    ['model', 'cloud-gross'],
    ['parent', 'lager-chef'],
  ])('ändern mit %s ⇒ 403, der Core wird nicht gefragt', async (feld, wert) => {
    const res = await request(createApp())
      .put('/api/agenten/berater')
      .set('Authorization', anna)
      .send({ ...berater, [feld]: wert });
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).toContain(feld);
    expect(schreibAufrufe()).toEqual([]);
  });

  it.each([
    ['mcp_servers', ['morfira-lager-x']],
    ['tools', [{ tool: 'http_request' }]],
    ['collections', ['lager-wissen']],
    ['model', 'cloud-gross'],
    ['parent', 'lager-chef'],
  ])('anlegen mit %s ⇒ 403', async (feld, wert) => {
    const res = await request(createApp())
      .post('/api/agenten')
      .set('Authorization', anna)
      .send({ name: 'neu', app_slug: 'dach', [feld]: wert });
    expect(res.status).toBe(403);
    expect(schreibAufrufe()).toEqual([]);
  });

  it('das ganze Formular unverändert, mit neuem Profil, geht durch — ohne Admin-Kennzeichen', async () => {
    const res = await request(createApp())
      .put('/api/agenten/berater')
      .set('Authorization', anna)
      .send({ ...berater, profile_md: 'Neu.' });
    expect(res.status).toBe(200);
    const [aufruf] = schreibAufrufe();
    expect(aufruf?.o['instanzAdmin']).toBe(false);
  });

  it('wegnehmen und unter einen Agenten der eigenen App stellen ist frei', async () => {
    const res = await request(createApp())
      .put('/api/agenten/berater')
      .set('Authorization', anna)
      .send({ tools: [], mcp_servers: [], collections: [], parent: 'dach-chef' });
    expect(res.status).toBe(200);
  });

  it('ein Agent seiner App ohne Rechte lässt sich anlegen', async () => {
    const res = await request(createApp())
      .post('/api/agenten')
      .set('Authorization', anna)
      .send({ name: 'neu', app_slug: 'dach', profile_md: 'Hilft.', parent: 'dach-chef' });
    expect(res.status).toBe(201);
    expect(schreibAufrufe()[0]?.o['instanzAdmin']).toBe(false);
  });
});

describe('Der Instanz-Admin gibt Rechte', () => {
  it('und sagt es dem Core', async () => {
    const res = await request(createApp())
      .put('/api/agenten/berater')
      .set('Authorization', root)
      .send({ mcp_servers: ['morfira-lager-x'], model: 'cloud-gross' });
    expect(res.status).toBe(200);
    expect(schreibAufrufe()[0]?.o['instanzAdmin']).toBe(true);
  });
});

describe('Der Katalog', () => {
  it('nennt dem App-Verwalter nichts, was er nicht vergeben darf', async () => {
    const res = await request(createApp()).get('/api/agenten/katalog').set('Authorization', anna);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      tools: [],
      mcp_servers: [],
      models: [],
      skills: [],
      collections: [],
      nurAdminVergibt: true,
    });
    expect(coreAufrufe.some((a) => a.pfad === '/agent-catalog')).toBe(false);
  });

  it('dem Admin alles', async () => {
    const res = await request(createApp()).get('/api/agenten/katalog').set('Authorization', root);
    expect(res.body.data.mcp_servers).toEqual([{ name: 'morfira-lager-x' }]);
  });
});

describe('Dieselbe Regel wie im Core', () => {
  it('führt dieselbe Liste (bridge.GRANT_FIELDS)', () => {
    const quelle = readFileSync(BRIDGE_PY, 'utf8');
    const block = /GRANT_FIELDS\s*=\s*frozenset\(\s*\{([^}]*)\}/.exec(quelle);
    expect(block, 'GRANT_FIELDS im Core nicht gefunden').not.toBeNull();
    const imCore = [...block![1]!.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]!).sort();
    expect(imCore.length).toBeGreaterThan(0);
    expect([...RECHTE_FELDER].sort()).toEqual(imCore);
  });

  it('nennt denselben Kopf wie der Core (bridge.INSTANCE_ADMIN_HEADER)', () => {
    const quelle = readFileSync(BRIDGE_PY, 'utf8');
    const kopf = /INSTANCE_ADMIN_HEADER\s*=\s*"([^"]+)"/.exec(quelle)?.[1];
    expect(kopf).toBe(INSTANZ_ADMIN_KOPF.toLowerCase());
  });

  it('eine Vorlage oder ein persönlicher Agent ist kein Eltern-Agent für den Verwalter', () => {
    const orte = new Map([
      ['vorlage', { app_slug: 'dach', owner: null, is_template: true }],
      ['annas', { app_slug: 'dach', owner: 'anna', is_template: false }],
    ]);
    const stand = { app_slug: 'dach', parent: null };
    expect(erweiterteRechte({ parent: 'vorlage' }, stand, orte)).toEqual(['parent']);
    expect(erweiterteRechte({ parent: 'annas' }, stand, orte)).toEqual(['parent']);
    expect(erweiterteRechte({ parent: null }, stand, orte)).toEqual([]);
  });
});
