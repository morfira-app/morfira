import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The agents of Core as data sources (Apps ADR 0593, Core ADR-113).
 *
 * The promises:
 * - What a person gets is decided at **every call** from her permissions, never from the stored
 *   source: the configuration only narrows.
 * - A non-admin never asks Core for "all": every agent is named, runs are restricted to what she
 *   oversees.
 * - Figures only for whoever is responsible, manages the app, or owns a personal agent — not for a
 *   person who merely started a run.
 * - Question and answer of a run only for starter, responsible person and instance admin.
 * - No figure names who started a run.
 * - Without Core the sources are empty, not broken.
 */

const queryMock = vi.fn(async (sql: unknown, params?: unknown[]) => {
  const s = String(sql);
  if (s.includes('SELECT id FROM app.application WHERE slug')) {
    return {
      rows: params?.[0] === 'dach' ? [{ id: 1 }] : params?.[0] === 'laden' ? [{ id: 2 }] : [],
    };
  }
  if (s.includes('SELECT slug FROM app.application WHERE id')) {
    return { rows: params?.[0] === 1 ? [{ slug: 'dach' }] : [] };
  }
  if (s.includes('FROM app.application_user_role WHERE app_id')) {
    // carla manages “dach”; nobody else manages anything.
    return { rows: params?.[0] === 1 && params?.[1] === 'carla' ? [{ role: 'admin' }] : [] };
  }
  if (s.includes('FROM app.ai_usage')) {
    return {
      rows: [
        { request_id: 'req-1', cost: '0.0105', currency: 'EUR' },
        { request_id: 'req-2', cost: null, currency: null },
      ],
    };
  }
  return { rows: [], rowCount: 0 };
});

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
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
  kurz('mahnwesen', {
    app_slug: 'dach',
    responsible: 'anna',
    heartbeat_enabled: true,
    heartbeat_cron: '0 7 * * 1',
    next_run_at: '2026-12-14T06:00:00+00:00',
    last_heartbeat_at: '2026-12-07T06:00:00+00:00',
  }),
  kurz('bestellung', { app_slug: 'laden', responsible: 'dieter' }),
  kurz('assistent-bernd', { owner: 'bernd', responsible: 'bernd', template_of: 'assistent' }),
  kurz('assistent', { is_template: true }),
];

const lauf = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  agent: 'mahnwesen',
  app_slug: 'dach',
  trigger: 'morfira',
  question: 'Wer ist säumig?',
  answer: 'Meier, 412 €',
  agent_path: ['mahnwesen'],
  tokens_in: 900,
  tokens_out: 100,
  duration_ms: 3500,
  status: 'ok',
  error: null,
  finish_reason: 'stop',
  output_valid: true,
  tool_calls: 2,
  source: 'apps',
  request_id: 'req-1',
  responsible: 'anna',
  started_by: 'bernd',
  created_at: '2026-12-09T08:00:00+00:00',
  approvals: { pending: 1, rejected: 1 },
  ...extra,
});

const kennzahl = (agent: string, extra: Record<string, unknown> = {}) => ({
  agent,
  app_slug: 'dach',
  responsible: 'anna',
  active: true,
  paused: false,
  personal: false,
  runs: 10,
  delegated_runs: 0,
  by_status: { ok: 8, error: 1, cancelled: 1 },
  by_trigger: { morfira: 10 },
  error_rate: 0.1,
  cancel_rate: 0.1,
  tokens_in: 9000,
  tokens_out: 1000,
  cost: 0.02,
  avg_duration_ms: 4000,
  max_duration_ms: 9000,
  runs_tool_calls_known: 8,
  runs_without_tools: 2,
  output_checked: 8,
  output_valid: 6,
  finish_reasons: { stop: 9, max_iterations: 1 },
  tools: [{ tool: 'apps_query_view', calls: 12, errors: 3, avg_duration_ms: 80 }],
  approvals: {
    total: 4,
    by_status: { executed: 2, rejected: 1, pending: 1 },
    by_rule: 1,
    avg_decision_seconds: 420,
  },
  interventions: { cancelled: 1, rejected: 1, rate: 0.2 },
  budget: { tokens_today: 2500, max_tokens_per_day: 10000 },
  last_run: {
    id: 'r-9',
    at: '2026-12-09T08:00:00+00:00',
    status: 'ok',
    trigger: 'morfira',
    finish_reason: 'stop',
  },
  ...extra,
});

const coreAufrufe: Array<{ pfad: string; person: unknown }> = [];
let ohneCore = false;
let gesamt = 3;
let ohneWarteschlange = false;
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
    coreAgenten: vi.fn(async (pfad: string, o: { person?: string } = {}) => {
      pruefe();
      coreAufrufe.push({ pfad, person: o.person });
      if (pfad.startsWith('/agent-activity')) {
        return {
          since: 's',
          until: 'u',
          total: gesamt,
          items: [
            lauf('r-1'),
            lauf('r-2', { request_id: 'req-2', started_by: 'carla', responsible: 'dieter' }),
            lauf('r-3', { request_id: 'req-x', error: 'Kunde Meier nicht gefunden' }),
          ],
        };
      }
      const frage = new URLSearchParams(pfad.split('?')[1] ?? '');
      const namen = frage.getAll('agent');
      if (pfad.startsWith('/agent-queue')) {
        // A Core before the queue answers 404 — `coreAgenten` turns that into CORE_OUTDATED.
        if (ohneWarteschlange) throw new AppError(409, 'CORE_OUTDATED', 'old core');
        return {
          agents: (namen.length ? namen : ['mahnwesen', 'bestellung']).map((agent) => ({
            agent,
            tasks_open: 2,
            tasks_in_progress: 1,
            next_task: { id: 't-1', title: 'Mahnstufe 2 prüfen', created_at: null },
            messages_unread: 3,
            approvals_pending: 5,
            running: [
              {
                run_id: 'lauf-1',
                agent,
                current_agent: agent,
                trigger: 'morfira',
                responsible: 'anna',
                started_by: 'bernd',
                started_at: '2026-12-10T08:00:00+00:00',
                cancelling: false,
              },
            ],
          })),
        };
      }
      const agents = (namen.length ? namen : ['mahnwesen', 'bestellung']).map((n) => kennzahl(n));
      return {
        since: '2026-11-10T00:00:00+00:00',
        until: '2026-12-10T00:00:00+00:00',
        statuses: ['ok', 'error', 'cancelled'],
        triggers: ['morfira'],
        totals: {
          agents: agents.length,
          runs: 10 * agents.length,
          errors: agents.length,
          cancelled: agents.length,
          error_rate: 0.1,
          tokens_in: 9000 * agents.length,
          tokens_out: 1000 * agents.length,
          cost: 0.02 * agents.length,
          cost_unknown: 0,
          currency: 'EUR',
          approvals: 4 * agents.length,
          approvals_by_rule: agents.length,
        },
        agents,
        timeline: [{ day: '2026-12-09', runs: 3, errors: 1, cancelled: 0, tokens: 4000 }],
      };
    }),
  };
});

const { runDataSourceQuery } = await import('../services/data-source.js');
const { siehtKennzahlen, umfangAus } = await import('../services/ai/agenten-sicht.js');
const { registeredDataSourceTypes } = await import('../services/data-sources/registry.js');
const { dataSourceSchema } = await import('@morfira/zod-schemas');

const kontext = (
  username: string,
  app: Record<string, unknown> = { APP_ID: 1, APP_SLUG: 'dach' }
) =>
  ({
    sys: {},
    user: { USERNAME: username, ROLES: [], IS_ADMIN: false },
    app,
    page: { elements: { auswahl: { value: { agent: 'mahnwesen' } } } },
    params: {},
    flow: {},
  }) as never;

/** The query of the last call (default: of the last call to this path). */
const frage = (pfad = '') => {
  const aufruf = coreAufrufe.filter((a) => a.pfad.startsWith(pfad)).at(-1)!;
  return new URLSearchParams(aufruf.pfad.split('?')[1]);
};
const zeilen = (r: { rows: unknown[] | null }) => (r.rows ?? []) as Array<Record<string, unknown>>;

beforeEach(() => {
  coreAufrufe.length = 0;
  ohneCore = false;
  gesamt = 3;
  ohneWarteschlange = false;
});

describe('who sees the figures of an agent', () => {
  const rolle = async (slug: string) => (slug === 'dach' ? ('admin' as const) : null);
  const keine = async () => null;
  const [mahnwesen, , persoenlich, vorlage] = AGENTEN as [
    (typeof AGENTEN)[0],
    unknown,
    (typeof AGENTEN)[0],
    (typeof AGENTEN)[0],
  ];

  it('the responsible person, the manager of the app, the instance admin', async () => {
    expect(await siehtKennzahlen(mahnwesen, { username: 'anna', isAdmin: false }, keine)).toBe(
      true
    );
    expect(await siehtKennzahlen(mahnwesen, { username: 'carla', isAdmin: false }, rolle)).toBe(
      true
    );
    expect(await siehtKennzahlen(mahnwesen, { username: 'root', isAdmin: true }, keine)).toBe(true);
    expect(await siehtKennzahlen(mahnwesen, { username: 'bernd', isAdmin: false }, keine)).toBe(
      false
    );
  });

  it('a personal agent only its owner — not even the instance admin', async () => {
    expect(await siehtKennzahlen(persoenlich, { username: 'bernd', isAdmin: false }, keine)).toBe(
      true
    );
    expect(await siehtKennzahlen(persoenlich, { username: 'root', isAdmin: true }, keine)).toBe(
      false
    );
  });

  it('a template only the instance admin', async () => {
    expect(await siehtKennzahlen(vorlage, { username: 'anna', isAdmin: false }, rolle)).toBe(false);
  });

  it('a non-admin never asks for all agents', () => {
    const nichts = umfangAus({ username: 'bernd', isAdmin: false }, {}, [], []);
    expect(nichts.kennzahlen).toBeNull();
    expect(nichts.aktivitaet.get('visible_to')).toBe('bernd');
    expect(nichts.aktivitaet.has('all_agents')).toBe(false);
    const einer = umfangAus({ username: 'anna', isAdmin: false }, {}, [mahnwesen], ['dach']);
    expect(einer.kennzahlen!.getAll('agent')).toEqual(['mahnwesen']);
    expect(einer.kennzahlen!.has('all_agents')).toBe(false);
    expect(einer.aktivitaet.getAll('visible_app')).toEqual(['dach']);
    const admin = umfangAus({ username: 'root', isAdmin: true }, { appSlug: 'dach' }, [], []);
    expect(admin.kennzahlen!.get('all_agents')).toBe('true');
    expect(admin.kennzahlen!.get('app')).toBe('dach');
    expect(admin.aktivitaet.has('visible_to')).toBe(false);
  });
});

describe('data source agent-runs', () => {
  it('asks Core for what the person oversees, within the app of the page', async () => {
    const r = await runDataSourceQuery({ type: 'agent-runs' }, kontext('carla'), false);
    const q = frage();
    expect(coreAufrufe.at(-1)!.person).toBe('carla');
    expect(q.get('visible_to')).toBe('carla');
    expect(q.getAll('visible_app')).toEqual(['dach']);
    expect(q.get('app')).toBe('dach');
    expect(q.has('all_agents')).toBe(false);
    expect(q.get('limit')).toBe('50');
    expect(zeilen(r)).toHaveLength(3);
  });

  it('an instance admin gets everything — still within the app unless set to all', async () => {
    await runDataSourceQuery({ type: 'agent-runs' }, kontext('root'), true);
    expect(frage().get('all_agents')).toBe('true');
    expect(frage().get('app')).toBe('dach');
    await runDataSourceQuery({ type: 'agent-runs', agentScope: 'all' }, kontext('root'), true);
    expect(frage().has('app')).toBe(false);
  });

  it('question and answer only for starter, responsible person and admin', async () => {
    // carla manages the app: she sees every run, but reads only the one she started.
    const carla = zeilen(await runDataSourceQuery({ type: 'agent-runs' }, kontext('carla'), false));
    expect(carla.map((z) => z['question'])).toEqual([null, 'Wer ist säumig?', null]);
    expect(carla.map((z) => z['answer'])).toEqual([null, 'Meier, 412 €', null]);
    // The error text can quote the data — it shrinks to the fact that there was one.
    expect(carla[2]!['error']).toBe('error');
    const anna = zeilen(await runDataSourceQuery({ type: 'agent-runs' }, kontext('anna'), false));
    expect(anna.map((z) => z['question'])).toEqual(['Wer ist säumig?', null, 'Wer ist säumig?']);
    expect(anna[2]!['error']).toBe('Kunde Meier nicht gefunden');
    const root = zeilen(await runDataSourceQuery({ type: 'agent-runs' }, kontext('root'), true));
    expect(root.every((z) => z['question'] === 'Wer ist säumig?')).toBe(true);
  });

  it('cost per run from the bookings — unknown stays unknown', async () => {
    const [a, b, c] = zeilen(
      await runDataSourceQuery({ type: 'agent-runs' }, kontext('anna'), false)
    );
    expect([a!['cost'], a!['currency']]).toEqual([0.0105, 'EUR']);
    expect([b!['cost'], b!['currency']]).toEqual([null, null]); // booked without a price
    expect([c!['cost'], c!['currency']]).toEqual([null, null]); // no booking at all
    expect(a!['approvals']).toBe(2);
    expect(a!['approvals_pending']).toBe(1);
    expect(a!['tokens']).toBe(1000);
  });

  it('narrows by agent (also from a token), status, days and limit', async () => {
    await runDataSourceQuery(
      {
        type: 'agent-runs',
        agent: '${page.elements.auswahl.value.agent}',
        runStatus: 'error',
        days: 7,
        limit: 500,
        offset: 20,
      },
      kontext('anna'),
      false
    );
    const q = frage();
    expect(q.getAll('agent')).toEqual(['mahnwesen']);
    expect(q.get('status')).toBe('error');
    expect(q.get('limit')).toBe('200'); // Core's upper bound
    expect(q.get('offset')).toBe('20');
    const tage = (Date.now() - Date.parse(q.get('since')!)) / 86_400_000;
    expect(tage).toBeGreaterThan(6.9);
    expect(tage).toBeLessThan(7.1);
  });

  it('a token that did not resolve narrows nothing — no selection reads as all of it', async () => {
    await runDataSourceQuery(
      {
        type: 'agent-runs',
        agent: '${page.elements.gibtEsNicht.value.agent}',
        runStatus: '${page.elements.gibtEsNicht.value.status}',
      },
      kontext('anna'),
      false
    );
    const q = frage();
    expect(q.has('agent')).toBe(false);
    expect(q.has('status')).toBe(false);
    // The scope stays: what the person oversees, within the app of the page.
    expect(q.get('visible_to')).toBe('anna');
    expect(q.get('app')).toBe('dach');
  });

  it('reports the default limit when there are more runs than it delivers', async () => {
    const alle = await runDataSourceQuery({ type: 'agent-runs' }, kontext('anna'), false);
    expect(alle.truncatedAt).toBeUndefined(); // 3 of 3 delivered
    gesamt = 80;
    const mehr = await runDataSourceQuery({ type: 'agent-runs' }, kontext('anna'), false);
    expect(mehr.truncatedAt).toBe(50);
    const gewollt = await runDataSourceQuery(
      { type: 'agent-runs', limit: 3 },
      kontext('anna'),
      false
    );
    expect(gewollt.truncatedAt).toBeUndefined(); // an explicit limit is intended
  });

  it('looks the slug up when the context does not carry it, and is empty without one', async () => {
    await runDataSourceQuery({ type: 'agent-runs' }, kontext('anna', { APP_ID: 1 }), false);
    expect(frage().get('app')).toBe('dach');
    coreAufrufe.length = 0;
    const r = await runDataSourceQuery(
      { type: 'agent-runs' },
      kontext('anna', { APP_ID: 99 }),
      false
    );
    expect(r.rows).toEqual([]);
    expect(coreAufrufe).toHaveLength(0); // no scope: Core is not even asked
  });
});

describe('data source agent-metrics', () => {
  it('names every agent for a non-admin and merges the schedule', async () => {
    const r = await runDataSourceQuery({ type: 'agent-metrics' }, kontext('anna'), false);
    const q = frage('/agent-metrics');
    expect(q.getAll('agent')).toEqual(['mahnwesen']);
    expect(q.has('all_agents')).toBe(false);
    // The queue is asked with the same scope — and without a period: it is about now.
    expect(frage('/agent-queue').getAll('agent')).toEqual(['mahnwesen']);
    expect(frage('/agent-queue').has('since')).toBe(false);
    const [z] = zeilen(r);
    expect(z).toMatchObject({
      agent: 'mahnwesen',
      state: 'active',
      runs: 10,
      ok: 8,
      errors: 1,
      cancelled: 1,
      tokens: 10000,
      cost: 0.02,
      currency: 'EUR',
      cost_per_run: 0.002,
      without_tools_rate: 0.25,
      output_valid_rate: 0.75,
      approvals: 4,
      approvals_pending: 5, // waiting now (queue), not the one of the period
      rule_share: 0.25,
      interventions: 2,
      intervention_rate: 0.2,
      budget_used: 0.25,
      last_run_status: 'ok',
      schedule_enabled: true,
      next_run_at: '2026-12-14T06:00:00+00:00',
      tasks_open: 2,
      tasks_in_progress: 1,
      next_task: 'Mahnstufe 2 prüfen',
      messages_unread: 3,
      running: 1,
      cancel_run_id: 'lauf-1', // anna is responsible for the run
    });
  });

  it('offers a running run for cancelling only to whoever oversees it', async () => {
    // carla manages the app: she sees the figures, but neither started nor answers for the run.
    const [carla] = zeilen(
      await runDataSourceQuery({ type: 'agent-metrics' }, kontext('carla'), false)
    );
    expect(carla).toMatchObject({ running: 1, cancel_run_id: null });
    const [root] = zeilen(
      await runDataSourceQuery({ type: 'agent-metrics' }, kontext('root'), true)
    );
    expect(root!['cancel_run_id']).toBe('lauf-1');
  });

  it('a Core without the queue still delivers the figures', async () => {
    ohneWarteschlange = true;
    const [z] = zeilen(await runDataSourceQuery({ type: 'agent-metrics' }, kontext('anna'), false));
    expect(z).toMatchObject({
      runs: 10,
      approvals_pending: 1, // falls back to the period
      tasks_open: null,
      running: null,
      cancel_run_id: null,
    });
  });

  it('a person who only started runs gets no figures — and Core is not asked', async () => {
    const r = await runDataSourceQuery({ type: 'agent-metrics' }, kontext('bernd'), false);
    expect(r.rows).toEqual([]);
    expect(coreAufrufe).toHaveLength(0);
  });

  it('her own personal agent, with scope all', async () => {
    await runDataSourceQuery({ type: 'agent-metrics', agentScope: 'all' }, kontext('bernd'), false);
    expect(frage('/agent-metrics').getAll('agent')).toEqual(['assistent-bernd']);
  });

  it('views: totals, timeline, tools', async () => {
    const [summe] = zeilen(
      await runDataSourceQuery(
        { type: 'agent-metrics', metricsView: 'totals' },
        kontext('root'),
        true
      )
    );
    expect(summe).toMatchObject({
      agents: 2,
      runs: 20,
      cost: 0.04,
      currency: 'EUR',
      approvals: 8,
      approvals_pending: 2,
      rule_share: 0.25,
      interventions: 4,
      intervention_rate: 0.2,
      output_valid_rate: 0.75,
    });
    const tage = zeilen(
      await runDataSourceQuery(
        { type: 'agent-metrics', metricsView: 'timeline' },
        kontext('root'),
        true
      )
    );
    expect(tage).toEqual([{ day: '2026-12-09', runs: 3, errors: 1, cancelled: 0, tokens: 4000 }]);
    const werkzeuge = zeilen(
      await runDataSourceQuery(
        { type: 'agent-metrics', metricsView: 'tools' },
        kontext('root'),
        true
      )
    );
    expect(werkzeuge[0]).toEqual({
      agent: 'mahnwesen',
      tool: 'apps_query_view',
      calls: 12,
      errors: 3,
      error_rate: 0.25,
      avg_duration_ms: 80,
    });
  });

  it('no row names who started a run', async () => {
    for (const metricsView of ['agents', 'totals', 'timeline', 'tools'] as const) {
      const r = await runDataSourceQuery(
        { type: 'agent-metrics', metricsView },
        kontext('root'),
        true
      );
      for (const z of zeilen(r)) expect(Object.keys(z)).not.toContain('started_by');
    }
  });
});

describe('both sources', () => {
  it('are empty without Core, not broken', async () => {
    ohneCore = true;
    for (const type of ['agent-runs', 'agent-metrics'] as const) {
      const r = await runDataSourceQuery({ type }, kontext('anna'), false);
      expect(r.rows).toEqual([]);
    }
  });

  it('are registered, and the schema knows them', () => {
    expect(registeredDataSourceTypes()).toEqual(
      expect.arrayContaining(['agent-runs', 'agent-metrics'])
    );
    expect(dataSourceSchema.safeParse({ type: 'agent-runs', days: 14 }).success).toBe(true);
    expect(
      dataSourceSchema.safeParse({ type: 'agent-metrics', metricsView: 'tools' }).success
    ).toBe(true);
    expect(dataSourceSchema.safeParse({ type: 'agent-runs', days: 5000 }).success).toBe(false);
    expect(
      dataSourceSchema.safeParse({ type: 'agent-metrics', metricsView: 'people' }).success
    ).toBe(false);
  });
});
