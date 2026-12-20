import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Overview and pausing (Apps ADR 0594).
 *
 * The promises:
 * - Pausing: whoever may edit the agent — and the person **responsible**, who otherwise may only
 *   oversee. Nobody else; whoever does not even see the agent gets 404, not 403.
 * - Only the one field travels to Core, and the change is in the audit log.
 * - The overview reads scope and period only from the element's configuration and delivers the
 *   rows of the data source `agent-metrics` — for exactly the person who asks.
 * - Without Core the overview is empty, not broken.
 */

const queryMock = vi.fn(async (sql: unknown, params?: unknown[]) => {
  const s = String(sql);
  if (s.includes('SELECT id FROM app.application WHERE slug')) {
    return { rows: params?.[0] === 'dach' ? [{ id: 3 }] : [] };
  }
  if (s.includes('SELECT slug FROM app.application WHERE id')) {
    return { rows: params?.[0] === 3 ? [{ slug: 'dach' }] : [] };
  }
  if (s.includes('FROM app.application_user_role WHERE app_id')) {
    // carla manages “dach”.
    return { rows: params?.[0] === 3 && params?.[1] === 'carla' ? [{ role: 'admin' }] : [] };
  }
  return { rows: [], rowCount: 0 };
});
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../middleware/rbac.js', async (orig) => ({
  ...(await orig<typeof import('../middleware/rbac.js')>()),
  requireAppAccess: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
const auditMock = vi.fn();
vi.mock('../services/audit-service.js', () => ({ audit: auditMock, logAudit: vi.fn() }));

let elementConfig: Record<string, unknown> = {};
vi.mock('../services/ai/element-context-sources.js', async (orig) => ({
  ...(await orig<typeof import('../services/ai/element-context-sources.js')>()),
  runtimeAiElement: vi.fn(async (_app: number, pageId?: number, elementId?: number) =>
    pageId === undefined || elementId === undefined
      ? undefined
      : { id: elementId, element_type: 'agent-overview', config: elementConfig }
  ),
}));

const kurz = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  parent: null,
  model: 'lokal',
  profile: '',
  active: true,
  paused: false,
  responsible: null,
  app_slug: null,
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
const AGENTEN = [
  kurz('mahnwesen', { app_slug: 'dach', responsible: 'anna' }),
  kurz('bestellung', { app_slug: 'laden', responsible: 'dieter' }),
  kurz('assistent-bernd', { owner: 'bernd', responsible: 'bernd', template_of: 'assistent' }),
  kurz('assistent', { is_template: true }),
];

const coreAufrufe: Array<{ pfad: string; o: Record<string, unknown> }> = [];
let ohneCore = false;
vi.mock('../services/ai/core-agenten.js', async (orig) => {
  const echt = await orig<typeof import('../services/ai/core-agenten.js')>();
  const { AppError } = await import('../middleware/error-handler.js');
  const pruefe = () => {
    if (ohneCore) throw new AppError(409, 'CORE_NOT_CONNECTED', 'no core');
  };
  return {
    ...echt,
    listeAgenten: vi.fn(async () => {
      pruefe();
      return { agents_enabled: true, agents: AGENTEN };
    }),
    coreAgenten: vi.fn(async (pfad: string, o: Record<string, unknown> = {}) => {
      pruefe();
      coreAufrufe.push({ pfad, o });
      const namen = new URLSearchParams(pfad.split('?')[1] ?? '').getAll('agent');
      if (pfad.startsWith('/agent-queue')) {
        return {
          agents: namen.map((agent) => ({
            agent,
            tasks_open: 1,
            tasks_in_progress: 0,
            next_task: null,
            messages_unread: 0,
            approvals_pending: 2,
            running: [],
          })),
        };
      }
      if (pfad.startsWith('/agent-metrics')) {
        return {
          since: 's',
          until: 'u',
          statuses: [],
          triggers: [],
          totals: { currency: 'EUR' },
          timeline: [],
          agents: namen.map((agent) => ({
            agent,
            app_slug: 'dach',
            responsible: 'anna',
            active: true,
            paused: false,
            personal: false,
            runs: 4,
            delegated_runs: 0,
            by_status: { ok: 4 },
            by_trigger: {},
            error_rate: 0,
            cancel_rate: 0,
            tokens_in: 10,
            tokens_out: 5,
            cost: null,
            avg_duration_ms: 100,
            max_duration_ms: 200,
            runs_tool_calls_known: 4,
            runs_without_tools: 0,
            output_checked: 0,
            output_valid: 0,
            finish_reasons: {},
            tools: [],
            approvals: { total: 0, by_status: {}, by_rule: 0, avg_decision_seconds: null },
            interventions: { cancelled: 0, rejected: 0, rate: 0 },
            budget: { tokens_today: 0, max_tokens_per_day: null },
            last_run: null,
          })),
        };
      }
      return { ok: true };
    }),
  };
});

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const token = (username: string, isAdmin = false) =>
  `Bearer ${signToken({
    userId: isAdmin ? 1 : 7,
    username,
    displayName: username,
    domain: 'morfira',
    roles: isAdmin ? ['admin'] : ['user'],
    isAdmin,
    isSuperAdmin: false,
  })}`;

beforeEach(() => {
  coreAufrufe.length = 0;
  auditMock.mockReset();
  ohneCore = false;
  elementConfig = {};
});

const pausiere = (name: string, wer: string, admin = false, body: unknown = { pausiert: true }) =>
  request(createApp())
    .post(`/api/agenten/${name}/pausieren`)
    .set('Authorization', token(wer, admin))
    .send(body as object);

describe('POST /api/agenten/:name/pausieren', () => {
  it.each([
    ['the person responsible', 'anna', false],
    ['the manager of the app', 'carla', false],
    ['the instance admin', 'root', true],
  ])('%s may pause', async (_wer, username, admin) => {
    const res = await pausiere('mahnwesen', username, admin);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ name: 'mahnwesen', paused: true });
    const schreiben = coreAufrufe.filter((a) => a.o['method'] === 'PUT');
    expect(schreiben).toHaveLength(1);
    expect(schreiben[0]!.pfad).toBe('/agents/mahnwesen');
    // Only this one field — the route is no second way to change an agent.
    expect(schreiben[0]!.o['body']).toEqual({ paused: true });
    expect(schreiben[0]!.o['person']).toBe(username);
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        username,
        objectType: 'core_agent',
        objectId: 'mahnwesen',
        after: { paused: true },
      })
    );
  });

  it('lets it continue again', async () => {
    const res = await pausiere('mahnwesen', 'anna', false, { pausiert: false });
    expect(res.body.data.paused).toBe(false);
    expect(coreAufrufe.find((a) => a.o['method'] === 'PUT')!.o['body']).toEqual({ paused: false });
  });

  it('whoever does not see the agent gets 404 — and Core is not asked to change anything', async () => {
    const res = await pausiere('mahnwesen', 'bernd');
    expect(res.status).toBe(404);
    expect(coreAufrufe.filter((a) => a.o['method'] === 'PUT')).toHaveLength(0);
    expect(auditMock).not.toHaveBeenCalled();
  });

  it('a personal agent only its owner — not even the instance admin', async () => {
    expect((await pausiere('assistent-bernd', 'bernd')).status).toBe(200);
    coreAufrufe.length = 0;
    // The admin sees it in the workspace, but its schedule is its person's.
    const admin = await pausiere('assistent-bernd', 'root', true);
    expect(admin.status).toBe(403);
    expect(coreAufrufe.filter((a) => a.o['method'] === 'PUT')).toHaveLength(0);
  });

  it('a template is not paused', async () => {
    expect((await pausiere('assistent', 'root', true)).status).toBe(403);
  });

  it('needs a boolean', async () => {
    expect((await pausiere('mahnwesen', 'anna', false, { pausiert: 'ja' })).status).toBe(400);
    expect((await pausiere('mahnwesen', 'anna', false, {})).status).toBe(400);
  });
});

describe('GET /api/apps/:appId/agenten/uebersicht', () => {
  const url = '/api/apps/3/agenten/uebersicht?pageId=11&elementId=5';
  const hole = (wer: string, admin = false, adresse = url) =>
    request(createApp()).get(adresse).set('Authorization', token(wer, admin));
  const frage = (pfad: string) =>
    new URLSearchParams(
      coreAufrufe
        .filter((a) => a.pfad.startsWith(pfad))
        .at(-1)!
        .pfad.split('?')[1]
    );

  it('one row per agent the person sees — within the app of the page', async () => {
    const res = await hole('anna');
    expect(res.status).toBe(200);
    expect(res.body.data.verfuegbar).toBe(true);
    expect(res.body.data.agenten).toHaveLength(1);
    expect(res.body.data.agenten[0]).toMatchObject({
      agent: 'mahnwesen',
      state: 'active',
      runs: 4,
      tasks_open: 1,
      approvals_pending: 2,
      cost: null,
    });
    expect(frage('/agent-metrics').getAll('agent')).toEqual(['mahnwesen']);
    expect(frage('/agent-metrics').has('all_agents')).toBe(false);
  });

  it('nothing for a person who is responsible for nothing here', async () => {
    const res = await hole('dieter');
    expect(res.body.data).toEqual({ verfuegbar: true, agenten: [] });
    expect(coreAufrufe.filter((a) => a.pfad.startsWith('/agent-metrics'))).toHaveLength(0);
  });

  it('scope and period come from the element, never from the address', async () => {
    elementConfig = { scope: 'all', days: 7 };
    await hole('bernd', false, `${url}&scope=app&days=365&agent=mahnwesen`);
    // With scope `all` bernd reaches his own personal agent — the address changed nothing.
    expect(frage('/agent-metrics').getAll('agent')).toEqual(['assistent-bernd']);
    const tage = (Date.now() - Date.parse(frage('/agent-metrics').get('since')!)) / 86_400_000;
    expect(tage).toBeGreaterThan(6.9);
    expect(tage).toBeLessThan(7.1);
  });

  it('an instance admin gets the app of the page', async () => {
    await hole('root', true);
    expect(frage('/agent-metrics').get('all_agents')).toBe('true');
    expect(frage('/agent-metrics').get('app')).toBe('dach');
  });

  it('without page and element there is nothing to read', async () => {
    const res = await hole('anna', false, '/api/apps/3/agenten/uebersicht');
    expect(res.status).toBe(400);
  });

  it('without Core it is empty and says so', async () => {
    ohneCore = true;
    const res = await hole('anna');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ verfuegbar: false, agenten: [] });
  });
});
