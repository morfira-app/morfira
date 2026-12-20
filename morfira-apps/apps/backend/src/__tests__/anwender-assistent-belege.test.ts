import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Evidence below the answers of the **user assistant** of an app (ADR 0600): the route makes
 * evidence of the readings of the question — by the same rules as for the personal assistant —,
 * keeps it at the answer with the run, and reads it again only in the own thread. The tool loop,
 * the run, the quota and the page view are stubbed; the threads live in a small database imitation.
 */

let faeden: Array<Record<string, unknown>> = [];
const queryMock = vi.fn(async (sql: unknown, params?: unknown[]) => {
  const s = String(sql);
  if (s.includes('INSERT INTO app.ai_conversation')) {
    const id = 500 + faeden.length;
    faeden.push({
      id,
      app_id: params?.[0],
      username: params?.[1],
      title: params?.[2],
      messages: JSON.parse(String(params?.[3])),
      kind: params?.[4],
    });
    return { rows: [{ id }], rowCount: 1 };
  }
  if (s.includes('FROM app.ai_conversation') && s.includes('WHERE id = $1')) {
    return {
      rows: faeden.filter(
        (f) => f['id'] === params?.[0] && f['username'] === params?.[1] && f['kind'] === params?.[2]
      ),
    };
  }
  if (s.includes('SELECT slug FROM app.application WHERE id')) return { rows: [{ slug: 'dach' }] };
  return { rows: [], rowCount: 0 };
});
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  ddlPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../middleware/rbac.js', async (orig) => ({
  ...(await orig<object>()),
  requireAppAccess: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
vi.mock('../services/ai/llm-client.js', async (orig) => ({
  ...(await orig<object>()),
  isAiConfigured: vi.fn(async () => true),
}));
vi.mock('../services/ai/ai-runs.js', async (orig) => ({
  ...(await orig<object>()),
  startAiRun: vi.fn(async () => 77),
  finishAiRun: vi.fn(async () => undefined),
  linkAiRunConversation: vi.fn(async () => undefined),
}));
vi.mock('../services/ai/ai-budget.js', async (orig) => ({
  ...(await orig<object>()),
  assertWithinAiBudget: vi.fn(async () => undefined),
}));
vi.mock('../services/records/lauf-ruecknahme.js', () => ({
  laufAenderungen: vi.fn(async () => null),
  laufRuecknehmen: vi.fn(),
}));
vi.mock('../services/assistant/usage.js', () => ({ recordAssistantTurn: vi.fn() }));
vi.mock('../services/app-variables.js', () => ({ applyAppVariables: vi.fn() }));
vi.mock('../services/seitenrecht/sichtbar.js', async (orig) => ({
  ...(await orig<object>()),
  sichtbareSeiten: vi.fn(async () => ({ gesperrt: new Set<number>() })),
}));

const offen = {
  view: 'rechnungen.liste',
  filters: [{ field: 'status', op: 'ne', value: 'Bezahlt' }],
};
vi.mock('../services/assistant/agent.js', async (orig) => ({
  ...(await orig<object>()),
  runAssistant: vi.fn(async () => ({
    reply: 'Sieben Rechnungen sind offen.',
    calls: [{ name: 'query_view', view: 'rechnungen.liste', rows: 7, total: 7 }],
    iterations: 2,
    readings: [
      // A corrected empty attempt, the reading that counted, and another view.
      {
        args: { view: 'rechnungen.liste', filters: [{ field: 'st', value: 'x' }] },
        total: 0,
        fingerprint: 'a'.repeat(16),
      },
      { args: offen, total: 7, fingerprint: 'b'.repeat(16) },
      { args: { view: 'auftraege.liste' }, total: 3, fingerprint: 'c'.repeat(16) },
    ],
  })),
}));
const nachgelesen: unknown[][] = [];
vi.mock('../services/assistant-evidence.js', async (orig) => ({
  ...(await orig<object>()),
  readViewEvidence: vi.fn(async (...a: unknown[]) => {
    nachgelesen.push(a);
    return { ok: true, total: 6, totalThen: 7, changed: true };
  }),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { resetRevocationCache } = await import('../services/auth/revoked-tokens.js');

const app = createApp();
const als = (username: string) => ({
  Authorization: `Bearer ${signToken({
    userId: 1,
    username,
    displayName: username,
    domain: 'morfira',
    roles: [],
    isAdmin: false,
    isSuperAdmin: false,
  })}`,
});

beforeEach(() => {
  faeden = [];
  nachgelesen.length = 0;
  resetRevocationCache();
});

describe('Belege des Anwender-Assistenten (ADR 0600, Phase 4)', () => {
  it('hängt die Abfragen als Belege an die Antwort — mit Lauf, ohne Zeilen, ohne korrigierte Versuche', async () => {
    const res = await request(app)
      .post('/api/apps/5/assistant/chat')
      .set(als('anna'))
      .send({ messages: [{ role: 'user', content: 'Welche Rechnungen sind offen?' }] });
    expect(res.status).toBe(200);
    const erwartet = [
      { tool: 'apps_query_view', args: offen, total: 7, fingerprint: 'b'.repeat(16) },
      {
        tool: 'apps_query_view',
        args: { view: 'auftraege.liste' },
        total: 3,
        fingerprint: 'c'.repeat(16),
      },
    ];
    expect(res.body.data.belege).toMatchObject(erwartet);
    expect(res.body.data).not.toHaveProperty('readings');
    const antwort = (faeden[0]!['messages'] as Array<Record<string, unknown>>)[1]!;
    expect(antwort['belege']).toMatchObject(erwartet);
    expect(antwort['belegeLauf']).toBe(77);
    // `lauf` stays what it was: the rollback of data changes, here none.
    expect(antwort).not.toHaveProperty('lauf');
    // No rows in the evidence — only what was asked and how many came back.
    for (const b of antwort['belege'] as Array<Record<string, unknown>>) {
      expect(Object.keys(b).sort()).toEqual(['args', 'day', 'fingerprint', 'tool', 'total']);
    }
  });

  it('liest einen Beleg nur im eigenen Faden dieser App nach', async () => {
    await request(app)
      .post('/api/apps/5/assistant/chat')
      .set(als('anna'))
      .send({ messages: [{ role: 'user', content: 'Welche Rechnungen sind offen?' }] });
    const ok = await request(app)
      .get('/api/apps/5/assistant/conversations/500/belege/77/0')
      .set(als('anna'));
    expect(ok.status).toBe(200);
    expect(ok.body.data).toEqual({ ok: true, total: 6, totalThen: 7, changed: true });
    expect(nachgelesen[0]![0]).toBe(5);
    expect(nachgelesen[0]![1]).toBe('dach');
    expect(nachgelesen[0]![2]).toMatchObject({ tool: 'apps_query_view', args: offen });

    for (const [wer, pfad] of [
      ['bernd', '/api/apps/5/assistant/conversations/500/belege/77/0'],
      ['anna', '/api/apps/6/assistant/conversations/500/belege/77/0'],
      ['anna', '/api/apps/5/assistant/conversations/500/belege/78/0'],
      ['anna', '/api/apps/5/assistant/conversations/500/belege/77/2'],
    ] as const) {
      expect((await request(app).get(pfad).set(als(wer))).status).toBe(404);
    }
    expect(nachgelesen).toHaveLength(1);
  });
});
