import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Autonomy level, rule suggestion and feedback in Morfira (Apps ADR 0598, Core ADR-119).
 *
 * The promises:
 * - The rows of `agent-metrics` (and so the tiles) carry level, suggestion and feedback flat; an
 *   older Core gives empty values, not a broken row.
 * - Feedback on a result: only the person who started the run, only a run of the element's agent;
 *   Core is told nothing else. Whoever did not start it does not find the run here.
 */

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../middleware/rbac.js', async (orig) => ({
  ...(await orig<typeof import('../middleware/rbac.js')>()),
  requireAppAccess: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
vi.mock('../services/seitenrecht/sichtbar.js', async (orig) => ({
  ...(await orig<typeof import('../services/seitenrecht/sichtbar.js')>()),
  sichtbareSeiten: vi.fn(async () => null),
}));
vi.mock('../services/ai/element-context-sources.js', async (orig) => ({
  ...(await orig<typeof import('../services/ai/element-context-sources.js')>()),
  runtimeAiElement: vi.fn(async (_app: number, pageId?: number, elementId?: number) =>
    pageId === undefined || elementId === undefined
      ? undefined
      : { id: elementId, element_type: 'agent', config: { agent: 'mahnwesen' } }
  ),
}));

const LAEUFE: Record<string, { agent: string; started_by: string | null }> = {
  'lauf-anna': { agent: 'mahnwesen', started_by: 'anna' },
  'lauf-bernd': { agent: 'mahnwesen', started_by: 'bernd' },
  'lauf-fremd': { agent: 'bestellung', started_by: 'anna' },
};
const coreAufrufe: Array<{ pfad: string; o: Record<string, unknown> }> = [];
vi.mock('../services/ai/core-agenten.js', async (orig) => {
  const echt = await orig<typeof import('../services/ai/core-agenten.js')>();
  return {
    ...echt,
    coreAgenten: vi.fn(async (pfad: string, o: Record<string, unknown> = {}) => {
      coreAufrufe.push({ pfad, o });
      const bewertung = pfad.match(/^\/agent-runs\/([^/]+)\/rating$/);
      if (bewertung) {
        return { run_id: bewertung[1], rating: (o['body'] as { rating: number | null }).rating };
      }
      const lauf = pfad.match(/^\/agent-runs\/([^/]+)$/);
      if (lauf && LAEUFE[lauf[1]!]) return LAEUFE[lauf[1]!];
      throw new Error(`unexpected ${pfad}`);
    }),
  };
});

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { agentZeile } = await import('../services/ai/agenten-kennzahlen.js');

const token = (username: string) =>
  `Bearer ${signToken({
    userId: 7,
    username,
    displayName: username,
    domain: 'morfira',
    roles: ['user'],
    isAdmin: false,
    isSuperAdmin: false,
  })}`;

beforeEach(() => {
  coreAufrufe.length = 0;
});

const bewerte = (wer: string, runId: string, wert: unknown) =>
  request(createApp())
    .post(`/api/apps/3/agenten/laeufe/${runId}/bewertung`)
    .set('Authorization', token(wer))
    .send({ pageId: 1, elementId: 2, wert });
const anCore = () => coreAufrufe.filter((a) => a.pfad.endsWith('/rating'));

describe('POST /api/apps/:appId/agenten/laeufe/:runId/bewertung', () => {
  it('the person who started the run gives feedback — and Core hears the value only', async () => {
    const res = await bewerte('anna', 'lauf-anna', 1);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ runId: 'lauf-anna', wert: 1 });
    expect(anCore()).toEqual([
      {
        pfad: '/agent-runs/lauf-anna/rating',
        o: { method: 'POST', body: { rating: 1 }, person: 'anna' },
      },
    ]);
    // Taking it back is allowed.
    expect((await bewerte('anna', 'lauf-anna', null)).status).toBe(200);
  });

  it('nobody else, and no run of another agent — 404, nothing reaches Core', async () => {
    expect((await bewerte('anna', 'lauf-bernd', 1)).status).toBe(404);
    expect((await bewerte('anna', 'lauf-fremd', 1)).status).toBe(404);
    expect((await bewerte('anna', 'gibt-es-nicht', 1)).status).toBe(404);
    expect(anCore()).toEqual([]);
  });

  it('only helpful, not helpful or nothing', async () => {
    expect((await bewerte('anna', 'lauf-anna', 5)).status).toBe(400);
    expect((await bewerte('anna', 'lauf-anna', 'gut')).status).toBe(400);
    expect(anCore()).toEqual([]);
  });
});

describe('the row of an agent (Core ADR-119)', () => {
  const basis = {
    agent: 'mahnwesen',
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
    tokens_in: 1,
    tokens_out: 1,
    cost: null,
    avg_duration_ms: null,
    max_duration_ms: null,
    runs_tool_calls_known: 0,
    runs_without_tools: 0,
    output_checked: 0,
    output_valid: 0,
    finish_reasons: {},
    tools: [],
    approvals: { total: 6, by_status: {}, by_rule: 0, avg_decision_seconds: null },
    interventions: { cancelled: 0, rejected: 0, rate: 0 },
    budget: { tokens_today: 0, max_tokens_per_day: null },
    last_run: null,
  };

  it('carries level, suggestion and feedback flat', () => {
    const zeile = agentZeile(
      {
        ...basis,
        autonomy: { level: 'with_approval', outward_tools: ['email_send', 'post'], rules: 0 },
        rule_suggestions: [
          { tool: 'mcp_morfira-dach-mahnwesen_email_send', label: 'email_send', approved: 6 },
          { tool: 'post', approved: 5 },
        ],
        ratings: { up: 3, down: 1 },
        helpful_rate: 0.75,
      },
      'EUR'
    );
    expect(zeile).toMatchObject({
      autonomy_level: 'with_approval',
      outward_tools: 'email_send, post',
      approval_rules: 0,
      rule_suggestion_tool: 'mcp_morfira-dach-mahnwesen_email_send',
      rule_suggestion_label: 'email_send',
      rule_suggestion_approved: 6,
      rated_up: 3,
      rated_down: 1,
      helpful_rate: 0.75,
    });
  });

  it('from an older Core the columns are empty, the row stands', () => {
    expect(agentZeile(basis, 'EUR')).toMatchObject({
      agent: 'mahnwesen',
      autonomy_level: null,
      rule_suggestion_tool: null,
      rated_up: null,
      helpful_rate: null,
    });
  });
});
