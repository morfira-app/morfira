import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Request, Response } from 'express';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

/**
 * A failed OAuth2 token fetch reaches a non-admin only as a kind (ADR 0435, as in
 * ADR 0112). The plain text names the host of the token address and the error description of the
 * authorization server — information about the setup, which the admin is entitled to.
 *
 * The one place for all HTTP routes is the `errorHandler`; plus the outputs that do not run through
 * it: SSE stream, views of the user assistant (also MCP `apps_query_view`) and MCP.
 */

const { errorHandler } = await import('../middleware/error-handler.js');
const { OAuth2TokenError, fuerNichtAdmin } =
  await import('../services/http-connectors/oauth2-error.js');
const { describeDataSourceError } = await import('../services/data-sources/error-report.js');

const fehler = () =>
  new OAuth2TokenError(
    'OAuth2 token request to login.intern.example was rejected (HTTP 401) — invalid_client: Client secret not valid for realm firma-intern',
    {
      grund: 'rejected',
      host: 'login.intern.example',
      status: 401,
      error: 'invalid_client',
      description: 'Client secret not valid for realm firma-intern',
    }
  );

function antwort(isAdmin: boolean | undefined) {
  let status = 0;
  let body: unknown;
  const res = {
    status(s: number) {
      status = s;
      return this;
    },
    json(b: unknown) {
      body = b;
      return this;
    },
  } as unknown as Response;
  const req = {
    ...(isAdmin === undefined ? {} : { auth: { isAdmin } }),
    method: 'GET',
    originalUrl: '/api/apps/1/images/7',
  } as unknown as Request;
  errorHandler(fehler(), req, res, () => undefined);
  return { status, body: JSON.stringify(body) };
}

describe('Token-Fehler zu Nicht-Admins', () => {
  it('errorHandler: der Nicht-Admin bekommt die Art, nicht Host und Meldung der Gegenstelle', () => {
    for (const isAdmin of [false, undefined]) {
      const { status, body } = antwort(isAdmin);
      expect(status).toBe(502);
      expect(body).toContain('could not sign in');
      expect(body).not.toContain('login.intern.example');
      expect(body).not.toContain('firma-intern');
    }
  });

  it('errorHandler: der Admin sieht den Grund', () => {
    const { status, body } = antwort(true);
    expect(status).toBe(400);
    expect(body).toContain('login.intern.example');
    expect(body).toContain('invalid_client');
  });

  it('fuerNichtAdmin verbirgt nur Token-Fehler', () => {
    expect((fuerNichtAdmin(fehler()) as Error).message).not.toContain('login.intern.example');
    const anderer = new Error('anders');
    expect(fuerNichtAdmin(anderer)).toBe(anderer);
  });

  it('die api-Quelle (Seiten-Load, /resolve, öffentlich) zeigt Nicht-Admins nur die Art', () => {
    expect(describeDataSourceError(fehler(), false)).toEqual({ kind: 'failed' });
  });

  it('SSE-Strom, Ansichten des Assistenten und MCP gehen über dieselbe Sicht', () => {
    const src = (p: string) =>
      readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');
    const apps = src('routes/apps.ts');
    const sse = apps.slice(apps.indexOf("'/:appId/pages/:pageId/elements/:elementId/stream'"));
    expect(sse.slice(0, sse.indexOf('appsRouter.', 10))).toMatch(
      /describeDataSourceError\(err, req\.auth\?\.isAdmin \?\? false\)/
    );
    expect(src('services/assistant/query-view.ts')).toMatch(/fuerNichtAdmin\(errRoh\)/);
    expect(src('mcp/read-tools.ts')).toMatch(/fuerNichtAdmin\(errRoh\)/);
    expect(src('mcp/action-tools.ts')).toMatch(/fuerNichtAdmin\(errRoh\)/);
  });
});
