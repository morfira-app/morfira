import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Spike V1: the **end-to-end run** through the route, not just through the handlers.
 *
 * The actual question of the spike is: does the account get from the route through the server build
 * all the way to the tool callback? A handler test does not answer that; it calls the function
 * itself and passes the account in by hand. Only this test proves the chain
 * `resolveMcpClient` → `buildAppsMcpServer(client)` → `registerReadTools(server, client)` →
 * tool, and with it that the parameter path holds.
 */

// No house key in this test: `config` is evaluated at import, so the variable has to be gone
// beforehand. Otherwise the call would run via `suite-internal` instead of via the DB account.
delete process.env['APPS_MCP_TOKEN'];

const auditInserts: unknown[][] = [];
let clientRow: Record<string, unknown> | undefined;

const queryMock = vi.fn(async (sql: unknown, params?: unknown[]) => {
  const s = String(sql);
  if (s.includes('FROM app.mcp_client')) return { rows: clientRow ? [clientRow] : [], rowCount: 0 };
  if (s.includes('UPDATE app.mcp_client')) return { rows: [], rowCount: 0 };
  if (s.includes('INSERT INTO app.audit_log')) {
    auditInserts.push(params ?? []);
    return { rows: [], rowCount: 1 };
  }
  if (s.includes('FROM app.application WHERE slug')) return { rows: [{ id: 1 }], rowCount: 1 };
  if (s.includes("key = 'AGENT_TOOLS_ENABLED'")) return { rows: [{ value: 'true' }], rowCount: 1 };
  if (s.includes('application_record WHERE')) {
    return {
      rows: [{ record_key: 'r1', data: { email: 'a@b.c' }, created_at: null, updated_at: null }],
      rowCount: 1,
    };
  }
  return { rows: [], rowCount: 0 };
});

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { hashToken, SCOPE_RECORDS_READ } = await import('../mcp/client.js');
const app = createApp();

/** Streamable HTTP requires both Accept forms, even if JSON comes back here. */
function rpc(body: unknown, token?: string) {
  const req = request(app)
    .post('/mcp')
    .set('Accept', 'application/json, text/event-stream')
    .set('Content-Type', 'application/json');
  if (token) req.set('Authorization', `Bearer ${token}`);
  return req.send(body as object);
}

beforeEach(() => {
  auditInserts.length = 0;
  clientRow = {
    id: 7,
    name: 'crm-team',
    scopes: [SCOPE_RECORDS_READ],
    app_ids: [],
    verantwortlich: 'chefin',
  };
  queryMock.mockClear();
});

describe('POST /mcp — Zugang von der Route bis ins Werkzeug', () => {
  it('weist ohne Token ab, ohne die Datenbank zu fragen', async () => {
    const res = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(res.status).toBe(401);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('weist ein unbekanntes Token ab — ohne zu verraten, warum', async () => {
    clientRow = undefined;
    const res = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'fremd');
    expect(res.status).toBe(401);
    expect(JSON.stringify(res.body)).not.toMatch(/abgelaufen|entzogen|unbekannt/i);
  });

  it('sucht das Token gehasht, nie im Klartext', async () => {
    await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'geheim');
    const lookup = queryMock.mock.calls.find((c) => String(c[0]).includes('FROM app.mcp_client'));
    expect(lookup?.[1]).toEqual([hashToken('geheim')]);
  });

  it('lässt einen gültigen Zugang die Werkzeugliste sehen', async () => {
    const res = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'geheim');
    expect(res.status).toBe(200);
    const names = (res.body?.result?.tools ?? []).map((t: { name: string }) => t.name);
    expect(names).toContain('apps_query_records');
  });

  it('E4: ein fremder Zugang sieht das schreibende Werkzeug gar nicht erst', async () => {
    // Not “not allowed” but “does not exist for you”: what appears in tools/list is a promise to the
    // caller; an offered tool that rejects every call tempts the agent into retries and reveals a
    // capability that this account does not have.
    const res = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'geheim');
    const names = (res.body?.result?.tools ?? []).map((t: { name: string }) => t.name);
    expect(names).not.toContain('apps_create_record');
  });

  it('E4: der suite-interne Hausschlüssel behält das schreibende Werkzeug (P6)', async () => {
    const { config } = await import('../config.js');
    const alt = config.mcpToken;
    (config as { mcpToken: string | undefined }).mcpToken = 'haus'.repeat(10);
    try {
      const res = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'haus'.repeat(10));
      const names = (res.body?.result?.tools ?? []).map((t: { name: string }) => t.name);
      expect(names).toContain('apps_create_record');
    } finally {
      (config as { mcpToken: string | undefined }).mcpToken = alt;
    }
  });

  it('S-29: ein Zugang aus der Datenbank bekommt records:write nie — auch nicht aus Altbestand', async () => {
    clientRow = { id: 3, name: 'alt', scopes: ['records:read', 'records:write'], app_ids: [1] };
    const res = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'geheim');
    const names = (res.body?.result?.tools ?? []).map((t: { name: string }) => t.name);
    expect(names).not.toContain('apps_create_record');
    expect(names).toContain('apps_query_records');
  });

  it('DURCHSTICH: der Zugang erreicht das Werkzeug und landet im Protokoll', async () => {
    const res = await rpc(
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'apps_query_records', arguments: { app: 'demo', collection: 'kontakte' } },
      },
      'geheim'
    );
    expect(res.status).toBe(200);
    expect(res.body?.result?.isError).toBeFalsy();
    // The name comes from the DB row; it can only have got here through the chain.
    expect(auditInserts).toHaveLength(1);
    // One notation for reading and action (ADR 0420, E9), and the person who vouches for the account
    // gets into the log through the route (E7): the route sets the proof, the SDK calls the tool in the
    // same call tree.
    expect(auditInserts[0]).toContain('mcp:crm-team#7');
    expect((auditInserts[0] as unknown[]).slice(-2)).toEqual(['chefin', 'mcp']);
  });

  it('DURCHSTICH: ein Zugang ohne Scope wird im Werkzeug gestoppt, nicht erst im Store', async () => {
    clientRow = { id: 8, name: 'nur-connectoren', scopes: ['connectors:read'], app_ids: [] };
    const res = await rpc(
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'apps_query_records', arguments: { app: 'demo', collection: 'kontakte' } },
      },
      'geheim'
    );
    expect(res.body?.result?.isError).toBe(true);
    expect(
      queryMock.mock.calls.some((c) => String(c[0]).includes('application_record WHERE'))
    ).toBe(false);
    expect(auditInserts).toHaveLength(0);
  });
});
