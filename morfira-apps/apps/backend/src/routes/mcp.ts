import { Router, type Request, type Response } from 'express';
import type { IncomingMessage } from 'node:http';
import {
  NodeStreamableHTTPServerTransport,
  toNodeHandler,
  toWebRequest,
  type NodeIncomingMessageLike,
} from '@modelcontextprotocol/node';
import { createMcpHandler, isLegacyRequest } from '@modelcontextprotocol/server';

import { laufAusKoepfen, mcpTraeger, resolveMcpClient, type McpClient } from '../mcp/client.js';
import { ressourcenMetadatenAdresse } from '../services/oauth.js';
import { runWithCostBearer } from '../services/ai/cost-bearer.js';
import { buildAppsMcpServer } from '../mcp/server.js';
import { zugangsZeilensicht } from '../services/zeilen-sicht.js';

/**
 * MCP endpoint (Streamable HTTP) for external agents — Morfira Core, which registers apps as an MCP server
 * (`transport: http`, `endpoint: …/mcp`, `headers: { Authorization: Bearer … }`), and
 * from migration 106 on also third-party projects with an access of their own. Own token auth (NOT a JWT);
 * stateless (one server instance per request), JSON responses instead of SSE.
 *
 * The resolved access is passed into the server build and from there into the tools — it is
 * thus **the one entry point** that no tool can bypass. A rejected call deliberately does not
 * reveal *why*: whether a token is unknown, expired or revoked is none of the business of a
 * caller who does not own it.
 */
export const mcpRouter = Router();

/**
 * Maximum number of JSON-RPC messages per HTTP request (ADR 0174).
 *
 * The SDK accepts JSON-RPC **arrays** and processes each element, but `mcpLimiter` counts
 * HTTP requests: 30 requests per minute with a few hundred `tools/call` each would be thousands of
 * queries against the record store and company databases — the budget would be a number without effect.
 * The MCP specification dropped batches with 2025-06-18, and no known client (Core's
 * Python SDK, the TypeScript SDK) sends them. One element in the array remains allowed; it costs as
 * much as one request.
 */
export const MCP_MAX_BATCH = 1;

/**
 * What an access **on behalf** may do as long as the call names no one (ADR 0546): set up the
 * connection and **list** the tools — that is how the Core discovers them when connecting.
 * Every tool call needs a person.
 */
const OHNE_PERSON_ERLAUBT = new Set([
  'initialize',
  'notifications/initialized',
  'ping',
  'tools/list',
  'server/discover',
]);

/** Pure: does the request contain only what is allowed without a person? */
export function nurEntdecken(body: unknown): boolean {
  const nachrichten = Array.isArray(body) ? body : [body];
  return (
    nachrichten.length > 0 &&
    nachrichten.every(
      (n) =>
        typeof n === 'object' &&
        n !== null &&
        OHNE_PERSON_ERLAUBT.has(String((n as { method?: unknown }).method))
    )
  );
}

mcpRouter.post('/', async (req, res) => {
  // Checked before sign-in: the limit applies to everyone, and a rejected batch should not
  // first cost a token check (database).
  if (Array.isArray(req.body) && req.body.length > MCP_MAX_BATCH) {
    res.status(400).json({
      jsonrpc: '2.0',
      error: {
        code: -32600,
        message: `Batch requests are not supported (max ${MCP_MAX_BATCH} message per request)`,
      },
      id: null,
    });
    return;
  }
  // Through the proxy (frontend nginx) only the accesses from the database, never the house key.
  const endUser = req.headers['x-end-user'];
  const eins = (k: string): string | undefined => {
    const v = req.headers[k];
    return Array.isArray(v) ? v[0] : v;
  };
  const client = await resolveMcpClient(req.headers.authorization, {
    viaProxy: req.headers['x-forwarded-for'] !== undefined,
    // Relevant only for an access on behalf (ADR 0546) — every other one ignores it.
    endUser: Array.isArray(endUser) ? endUser[0] : endUser,
    // Wording and taint of the run (ADR 0562, Core ADR-104) — likewise only on behalf.
    lauf: laufAusKoepfen(
      eins('x-morfira-auftrag'),
      eins('x-morfira-befleckt'),
      eins('x-morfira-run')
    ),
  });
  if (!client) {
    // Where a client can turn to (MCP specification, RFC 9728; ADR 0426): without this header
    // no client found the sign-in, and a rejected call did not say why.
    res
      .status(401)
      .set('WWW-Authenticate', `Bearer resource_metadata="${ressourcenMetadatenAdresse()}"`)
      .json({ jsonrpc: '2.0', error: { code: -32001, message: 'Unauthorized' }, id: null });
    return;
  }
  if (client.imAuftrag && !client.person && !nurEntdecken(req.body)) {
    // On behalf, but no one named: the access may not do anything itself (ADR 0546). 403, not 401 —
    // the token is right; what is missing is for whom. The Core ends its run on that (Core ADR-094).
    res.status(403).json({
      jsonrpc: '2.0',
      error: {
        code: -32001,
        message: 'On behalf of a person: the call names no person (X-End-User)',
      },
      id: null,
    });
    return;
  }
  // The entry point for third-party agents sets carrier and evidence (ADR 0420, E7): everything this
  // call writes — reads into the audit, an action together with its history — names the access as the executor
  // and the human who vouches for it. Before, the route set nothing; an action counted as
  // `unbekannt`, and nobody vouched for the reading (spike V5).
  await runWithCostBearer(
    { bearer: mcpTraeger(client), verantwortlich: client.verantwortlich, ausfuehrend: 'mcp' },
    // Who is asking, for the row rules (ADR 0627, E9): the person behind the access, or nobody.
    () => zugangsZeilensicht(client, () => bedienen(req, res, client))
  );
});

/**
 * `GET`/`DELETE /mcp` → 405 (ADR 0431 addendum). A 2025 client optionally asks via `GET` for an
 * event stream, `DELETE` ends a session — the stateless endpoint offers neither. The
 * specification requires 405 with `Allow` for this; before, the router's 404 ("Route not found") came,
 * as if the endpoint did not exist (claude.ai asks this way when creating a connector). Without sign-in:
 * the response reveals nothing that is not in the specification.
 */
function nurPost(_req: Request, res: Response): void {
  res
    .status(405)
    .set('Allow', 'POST')
    .json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null });
}
mcpRouter.get('/', nurPost);
mcpRouter.delete('/', nurPost);

/**
 * Two protocol epochs on one endpoint (finding B14, spike V9; ADR 0431). A client of
 * revision 2026-07-28 (claude.ai) first asks `server/discover` with the envelope `_meta` — SDK
 * 1.x did not know the revision, answered 400, and claude.ai fell back to `initialize` only after that
 * on **every** connection. `isLegacyRequest` is the SDK's own classification:
 *
 * - **2025 traffic** (Core, Claude Code, MCP Inspector …) stays word for word what it was: one
 *   server instance per request, stateless, JSON instead of SSE.
 * - **2026-07-28** goes to `createMcpHandler` — likewise per request, JSON only (`responseMode`),
 *   2025 traffic rejected there (`legacy: 'reject'`), because the branch above serves it.
 *
 * Both branches build the server from the **same** resolved access — the one entry point stays one.
 */
async function bedienen(req: Request, res: Response, client: McpClient): Promise<void> {
  // SDK boundary: Express' `req.auth` carries the JWT payload with us, not the SDK's `AuthInfo` — the
  // MCP route never sets it (own token auth above). Express request extends IncomingMessage; the
  // cast holds. Express has already read the body: the request is built from it.
  const nodeReq = req as unknown as NodeIncomingMessageLike & IncomingMessage;
  const alt = await isLegacyRequest(await toWebRequest(nodeReq, req.body), req.body as unknown);
  if (alt) {
    const server = buildAppsMcpServer(client);
    const transport = new NodeStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(nodeReq, res, req.body as unknown);
    return;
  }
  const modern = createMcpHandler(() => buildAppsMcpServer(client), {
    legacy: 'reject',
    responseMode: 'json',
  });
  res.on('close', () => {
    void modern.close();
  });
  await toNodeHandler(modern)(nodeReq, res, req.body as unknown);
}
