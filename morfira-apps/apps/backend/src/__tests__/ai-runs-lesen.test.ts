import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { listAiRuns, getAiRun } = await import('../services/ai/ai-runs.js');

const ZEILE = {
  id: 27,
  app_id: 203,
  kind: 'builder',
  model: 'anthropic/claude-sonnet-5',
  prompt: 'Füge der Seite „Filme" …',
  iterations: 10,
  budget: 14,
  stop_reason: null,
  input_tokens: 257086,
  output_tokens: 4064,
  duration_ms: 70070,
  suite_version: '9c42013',
  rating: null,
  started_at: new Date('2026-09-03T04:40:00Z'),
  finished_at: new Date('2026-09-03T04:41:10Z'),
  tool_call_count: 10,
  failed_call_count: 0,
};

/**
 * ADR 0129 — for twenty-six runs `app.ai_run` could be read only via `psql`. Cumbersome for a human
 * with database access, a dead end for a test bench.
 */
describe('Die Läufe sind lesbar', () => {
  beforeEach(() => {
    query.mockReset();
    query.mockResolvedValue({ rows: [ZEILE], rowCount: 1 });
  });

  it('liefert die eigenen Läufe, neueste zuerst', async () => {
    const runs = await listAiRuns('admin');
    expect(runs[0]).toMatchObject({
      id: 27,
      model: 'anthropic/claude-sonnet-5',
      iterations: 10,
      stopReason: null,
      toolCallCount: 10,
      failedCallCount: 0,
    });
    expect(runs[0]?.startedAt).toBe('2026-09-03T04:40:00.000Z');
    expect(String(query.mock.calls[0]?.[0])).toMatch(/ORDER BY id DESC/);
  });

  it('erzwingt die Zugriffsgrenze in der Abfrage, nicht davor', () => {
    // Like `rateAiRun` (ADR 0121, E3): a condition in the SQL cannot be forgotten.
    void listAiRuns('admin');
    expect(String(query.mock.calls[0]?.[0])).toMatch(/WHERE username = \$1/);
    expect(query.mock.calls[0]?.[1]?.[0]).toBe('admin');
  });

  it('kappt das Limit nach oben und unten', async () => {
    await listAiRuns('admin', { limit: 9999 });
    expect(query.mock.calls[0]?.[1]?.[2]).toBe(200);
    query.mockClear();
    await listAiRuns('admin', { limit: 0 });
    expect(query.mock.calls[0]?.[1]?.[2]).toBe(25);
  });

  it('filtert auf eine App, wenn eine genannt ist', async () => {
    await listAiRuns('admin', { appId: 203 });
    expect(query.mock.calls[0]?.[1]?.[1]).toBe(203);
  });

  it('liefert im Einzelabruf die Werkzeug-Spur samt Ausgang', async () => {
    query.mockResolvedValue({
      rows: [
        {
          ...ZEILE,
          prompt_hash: 'abc123',
          conversation_id: 12,
          checkpoint_id: 49,
          expectation: null,
          reply: 'fertig',
          tool_calls: [{ name: 'list_apps', input: {}, ok: true, result: '[…]' }],
        },
      ],
      rowCount: 1,
    });
    const lauf = await getAiRun(27, 'admin');
    expect(lauf?.toolCalls[0]).toMatchObject({ name: 'list_apps', ok: true });
    expect(lauf?.checkpointId).toBe(49);
  });

  it('unterscheidet „gibt es nicht" nicht von „gehört einem anderen"', async () => {
    query.mockResolvedValue({ rows: [], rowCount: 0 });
    expect(await getAiRun(27, 'wer-anders')).toBeNull();
  });

  it('verträgt einen Lauf ohne Werkzeug-Spur (vor ADR 0127 geschrieben)', async () => {
    query.mockResolvedValue({ rows: [{ ...ZEILE, tool_calls: null }], rowCount: 1 });
    expect((await getAiRun(27, 'admin'))?.toolCalls).toEqual([]);
  });
});
