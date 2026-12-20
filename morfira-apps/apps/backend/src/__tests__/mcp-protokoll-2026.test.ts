import type { AddressInfo } from 'node:net';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Guard for finding B14 (spike V9, ADR 0431): a client of revision 2026-07-28 is served, a client of
 * revision 2025 stays unchanged.
 *
 * claude.ai asks `server/discover` first, with the envelope `_meta`. With SDK 1.x that got a 400
 * (“Unsupported protocol version”), and on **every** connection claude.ai only then fell back to
 * `initialize`. The request below is, word for word, the one from the capture of V9.
 *
 * Checked through the route with the real SDK: no mock of the MCP layer, only of the database.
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
  return { rows: [], rowCount: 0 };
});

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const app = createApp();

/** The envelope that claude.ai sends along (capture V9, 2026-11-10). */
const META = {
  'io.modelcontextprotocol/clientCapabilities': {
    extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } },
  },
  'io.modelcontextprotocol/clientInfo': { name: 'Anthropic/ClaudeAI', version: '1.0.0' },
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
};

function modern(method: string, params: Record<string, unknown> = {}, token = 'beispiel-token') {
  const r = request(app)
    .post('/mcp')
    .set('Accept', 'application/json, text/event-stream')
    .set('Content-Type', 'application/json')
    .set('MCP-Protocol-Version', '2026-07-28')
    .set('Mcp-Method', method);
  // The revision requires the name of the tool in the header as well (header and body must match).
  if (typeof params['name'] === 'string') r.set('Mcp-Name', params['name']);
  if (token) r.set('Authorization', `Bearer ${token}`);
  return r.send({ jsonrpc: '2.0', id: 656895926, method, params: { ...params, _meta: META } });
}

beforeEach(() => queryMock.mockClear());

describe('POST /mcp — Revision 2026-07-28 (B14)', () => {
  it('beantwortet server/discover von claude.ai, statt mit 400 abzuweisen', async () => {
    const res = await modern('server/discover');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.error).toBeUndefined();
    expect(res.body.result.supportedVersions).toContain('2026-07-28');
    expect(res.body.result.capabilities.tools).toBeDefined();
  });

  it('listet die Werkzeuge des Zugangs über den Umschlag — ohne initialize', async () => {
    const res = await modern('tools/list');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    const namen = (res.body.result.tools as Array<{ name: string }>).map((t) => t.name);
    expect(namen).toContain('apps_query_records');
    // The same account as in the 2025 path: without `records:write` no write tool (E4).
    expect(namen).not.toContain('apps_create_record');
  });

  it('ruft ein Werkzeug auf — der Aufruf erreicht die Werkzeug-Schicht', async () => {
    const res = await modern('tools/call', {
      name: 'apps_query_records',
      arguments: { app: 'gibt-es-nicht', collection: 'x' },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    // The app does not exist: that is the answer of the tool, not of the protocol.
    expect(res.body.result.isError).toBe(true);
    expect(queryMock.mock.calls.some((c) => String(c[0]).includes('app.application'))).toBe(true);
  });

  it('ohne Zugang bleibt es 401 mit dem Weg zur Anmeldung — vor jeder Protokollfrage', async () => {
    queryMock.mockImplementationOnce(async () => ({ rows: [], rowCount: 0 }));
    const res = await modern('server/discover', {}, 'falsch');
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toContain('resource_metadata=');
  });
});

describe('POST /mcp — Revision 2025 bleibt, was sie war', () => {
  it('initialize ohne Umschlag: JSON-Antwort, keine Sitzung, Protokoll 2025-06-18', async () => {
    const res = await request(app)
      .post('/mcp')
      .set('Accept', 'application/json, text/event-stream')
      .set('Content-Type', 'application/json')
      .set('Authorization', 'Bearer beispiel-token')
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'core', version: '1' },
        },
      });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    expect(res.headers['mcp-session-id']).toBeUndefined();
    expect(res.body.result.protocolVersion).toBe('2025-06-18');
  });

  it('tools/list ohne Umschlag läuft wie bisher', async () => {
    const res = await request(app)
      .post('/mcp')
      .set('Accept', 'application/json, text/event-stream')
      .set('Content-Type', 'application/json')
      .set('Authorization', 'Bearer beispiel-token')
      .send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    expect(Array.isArray(res.body.result.tools)).toBe(true);
  });
});

describe('GET und DELETE /mcp', () => {
  it('antworten 405 mit Allow: POST — der Endpunkt gibt es, nur keinen Strom und keine Sitzung', async () => {
    for (const methode of ['get', 'delete'] as const) {
      const res = await request(app)[methode]('/mcp').set('Accept', 'text/event-stream');
      expect(res.status, methode).toBe(405);
      expect(res.headers['allow']).toBe('POST');
      expect(res.body.error.message).toBe('Method not allowed.');
    }
    // No login needed, so no account lookup either.
    expect(queryMock.mock.calls.some((c) => String(c[0]).includes('app.mcp_client'))).toBe(false);
  });
});

describe('der offizielle v2-Client über HTTP', () => {
  it('verbindet sich fest auf 2026-07-28, listet und ruft auf — ohne Fehlversuch', async () => {
    const { Client, StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client');
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((ok) => server.once('listening', () => ok()));
    const { port } = server.address() as AddressInfo;
    const gesehen: Array<{ status: number; version: string | null }> = [];
    const zaehlend: typeof fetch = async (url, init) => {
      const r = await fetch(url, init);
      gesehen.push({
        status: r.status,
        version: new Headers(init?.headers).get('mcp-protocol-version'),
      });
      return r;
    };
    // Pinned to the revision, without fallback: if `server/discover` fails, connecting fails.
    const c = new Client(
      { name: 'probe-v2', version: '1' },
      { versionNegotiation: { mode: { pin: '2026-07-28' } } }
    );
    try {
      await c.connect(
        new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
          requestInit: { headers: { Authorization: 'Bearer beispiel-token' } },
          fetch: zaehlend,
        })
      );
      const namen = (await c.listTools()).tools.map((t) => t.name);
      expect(namen).toContain('apps_query_records');
      const r = await c.callTool({
        name: 'apps_query_records',
        arguments: { app: 'gibt-es-nicht', collection: 'x' },
      });
      expect(r.isError).toBe(true);
      // Before: 400 on server/discover, then fallback. Now not a single 4xx, everything 2026-07-28.
      expect(gesehen.filter((g) => g.status >= 400)).toEqual([]);
      expect(gesehen.length).toBeGreaterThan(0);
      expect(gesehen.every((g) => g.version === '2026-07-28')).toBe(true);
    } finally {
      await c.close();
      await new Promise<void>((ok) => server.close(() => ok()));
    }
  });
});
