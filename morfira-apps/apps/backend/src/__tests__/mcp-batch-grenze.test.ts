import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Guard for ADR 0174 (finding 5): a JSON-RPC batch does not bypass the MCP budget.
 *
 * `mcpLimiter` counts HTTP requests. The SDK, however, works through an array element by element;
 * without a limit a request with a hundred `tools/call` would count as “one” request just like one
 * with a single call. What is checked goes through the route (not a helper function): the batch must
 * not even reach the tool, so no record query may run.
 */

delete process.env['APPS_MCP_TOKEN'];

const queryMock = vi.fn(async (sql: unknown) => {
  const s = String(sql);
  if (s.includes('FROM app.mcp_client')) {
    return {
      rows: [{ id: 7, name: 'beispiel-zugang', scopes: ['records:read'], app_ids: [] }],
      rowCount: 1,
    };
  }
  if (s.includes('FROM app.application WHERE slug')) return { rows: [{ id: 1 }], rowCount: 1 };
  if (s.includes("key = 'AGENT_TOOLS_ENABLED'")) return { rows: [{ value: 'true' }], rowCount: 1 };
  return { rows: [], rowCount: 0 };
});

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { MCP_MAX_BATCH } = await import('../routes/mcp.js');
const app = createApp();

function rpc(body: unknown) {
  return request(app)
    .post('/mcp')
    .set('Accept', 'application/json, text/event-stream')
    .set('Content-Type', 'application/json')
    .set('Authorization', 'Bearer beispiel-token')
    .send(body as object);
}

const aufruf = (id: number) => ({
  jsonrpc: '2.0',
  id,
  method: 'tools/call',
  params: { name: 'apps_query_records', arguments: { app: 'demo', collection: 'kontakte' } },
});

beforeEach(() => queryMock.mockClear());

describe('POST /mcp — Batch-Grenze', () => {
  it('weist einen Batch über der Grenze ab, bevor ein Werkzeug läuft', async () => {
    const batch = Array.from({ length: 50 }, (_, i) => aufruf(i + 1));
    const res = await rpc(batch);
    expect(res.status).toBe(400);
    expect(res.body?.error?.code).toBe(-32600);
    const recordAbfragen = queryMock.mock.calls.filter((c) =>
      String(c[0]).includes('application_record')
    );
    expect(recordAbfragen).toHaveLength(0);
  });

  it('die Grenze ist klein — ein Batch aus zwei Nachrichten ist schon zu viel', async () => {
    expect(MCP_MAX_BATCH).toBeLessThanOrEqual(1);
    const res = await rpc([aufruf(1), aufruf(2)]);
    expect(res.status).toBe(400);
  });

  it('eine einzelne Nachricht läuft wie bisher', async () => {
    const res = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body?.result?.tools)).toBe(true);
  });
});
