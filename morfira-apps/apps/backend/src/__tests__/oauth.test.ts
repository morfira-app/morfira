import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * OAuth for third-party agents (ADR 0426) — what can be checked without a database:
 *
 * - Discovery per MCP specification: Protected Resource Metadata (RFC 9728) at the root and with
 *   `/mcp`, server metadata (RFC 8414) with PKCE `S256`, CIMD and — only if on — DCR; a 401 at
 *   `/mcp` names the metadata (`WWW-Authenticate`).
 * - Redirects only HTTPS or `localhost`, without fragment.
 * - CIMD: the document must name itself and have valid redirects; fetched through the
 *   hardened fetch path as a public target.
 * - Request: unknown redirect, missing PKCE, foreign resource ⇒ rejected, without redirecting.
 * - Errors at the token endpoint in the form of RFC 6749; consent not on the shared device.
 */

let einstellungen: Record<string, string> = {};
let clientRow: Record<string, unknown> | undefined;
const inserts: Array<{ sql: string; params: unknown[] }> = [];

const queryMock = vi.fn(async (sql: unknown, params?: unknown[]) => {
  const s = String(sql);
  if (s.includes('FROM app.instance_setting')) {
    const v = einstellungen[String(params?.[0])];
    return { rows: v === undefined ? [] : [{ value: v }] };
  }
  if (s.includes('FROM app.oauth_client')) return { rows: clientRow ? [clientRow] : [] };
  if (s.includes('INSERT INTO app.oauth_client')) {
    inserts.push({ sql: s, params: params ?? [] });
    return { rows: [] };
  }
  return { rows: [], rowCount: 0 };
});
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

// The hardened fetch path: what is fetched, and with which target?
let dokument: unknown = {};
const abrufe: Array<{ url: string; ziel: unknown }> = [];
vi.mock('../services/http-fetch.js', async (orig) => ({
  ...(await orig<object>()),
  guardedFetch: vi.fn(async (url: string, _init: unknown, ziel: unknown) => {
    abrufe.push({ url, ziel });
    return { response: new Response(JSON.stringify(dokument), { status: 200 }), url };
  }),
}));

const oauth = await import('../services/oauth.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const token = (extra: Record<string, unknown> = {}) =>
  `Bearer ${signToken({
    userId: 7,
    username: 'erika',
    displayName: 'Erika',
    domain: 'morfira',
    roles: ['user'],
    isAdmin: false,
    isSuperAdmin: false,
    ...extra,
  })}`;

const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

beforeEach(() => {
  einstellungen = {};
  clientRow = undefined;
  inserts.length = 0;
  abrufe.length = 0;
  dokument = {};
  queryMock.mockClear();
});

describe('Discovery (MCP-Spezifikation, RFC 9728/8414)', () => {
  it('Protected Resource Metadata an der Wurzel und mit /mcp', async () => {
    const app = createApp();
    for (const pfad of [
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-protected-resource/mcp',
    ]) {
      const res = await request(app).get(pfad);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        resource: `${oauth.ursprung()}/mcp`,
        authorization_servers: [oauth.ursprung()],
      });
    }
  });

  it('Server-Metadaten: PKCE S256, CIMD, DCR nur wenn an', async () => {
    const app = createApp();
    const an = await request(app).get('/.well-known/oauth-authorization-server');
    expect(an.body).toMatchObject({
      issuer: oauth.ursprung(),
      authorization_endpoint: `${oauth.ursprung()}/oauth/authorize`,
      token_endpoint: `${oauth.ursprung()}/api/oauth/token`,
      code_challenge_methods_supported: ['S256'],
      client_id_metadata_document_supported: true,
      registration_endpoint: `${oauth.ursprung()}/api/oauth/register`,
    });
    einstellungen['mcp.oauth_dcr'] = 'false';
    const aus = await request(app).get('/.well-known/oauth-authorization-server');
    expect(aus.body.registration_endpoint).toBeUndefined();
  });

  it('ein 401 an /mcp nennt, wo die Anmeldung zu finden ist', async () => {
    const res = await request(createApp())
      .post('/mcp')
      .set('Authorization', 'Bearer falsch')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toBe(
      `Bearer resource_metadata="${oauth.ursprung()}/.well-known/oauth-protected-resource/mcp"`
    );
  });
});

describe('Weiterleitungen und Registrierung', () => {
  it('nur HTTPS oder localhost, ohne Fragment', () => {
    expect(oauth.weiterleitungErlaubt('https://claude.ai/api/mcp/auth_callback')).toBe(true);
    expect(oauth.weiterleitungErlaubt('http://localhost:33418/callback')).toBe(true);
    expect(oauth.weiterleitungErlaubt('http://127.0.0.1:9/cb')).toBe(true);
    expect(oauth.weiterleitungErlaubt('http://angreifer.example/cb')).toBe(false);
    expect(oauth.weiterleitungErlaubt('https://x.example/cb#frag')).toBe(false);
    expect(oauth.weiterleitungErlaubt('javascript:alert(1)')).toBe(false);
  });

  it('DCR: nur öffentliche Clients mit erlaubten Weiterleitungen; abschaltbar', async () => {
    const app = createApp();
    const ok = await request(app)
      .post('/api/oauth/register')
      .send({ redirect_uris: ['http://localhost:1/cb'], client_name: 'Claude Code' });
    expect(ok.status).toBe(201);
    expect(ok.body.client_id).toMatch(/^dcr_/);
    const geheim = await request(app)
      .post('/api/oauth/register')
      .send({
        redirect_uris: ['http://localhost:1/cb'],
        token_endpoint_auth_method: 'client_secret_basic',
      });
    expect(geheim.status).toBe(400);
    expect(geheim.body.error).toBe('invalid_client_metadata');
    const boese = await request(app)
      .post('/api/oauth/register')
      .send({ redirect_uris: ['http://angreifer.example/cb'] });
    expect(boese.body.error).toBe('invalid_redirect_uri');
    einstellungen['mcp.oauth_dcr'] = 'false';
    const aus = await request(app)
      .post('/api/oauth/register')
      .send({ redirect_uris: ['http://localhost:1/cb'] });
    expect(aus.status).toBe(400);
  });
});

describe('CIMD — die Kennung ist die Adresse des Metadaten-Dokuments', () => {
  const ADRESSE = 'https://claude.ai/oauth/claude-code-client-metadata';

  it('holt das Dokument über den gehärteten Weg als öffentliches Ziel und merkt es', async () => {
    dokument = {
      client_id: ADRESSE,
      client_name: 'Claude',
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
    };
    const c = await oauth.clientLaden(ADRESSE);
    expect(c).toMatchObject({ art: 'cimd', name: 'Claude' });
    expect(abrufe[0]).toEqual({ url: ADRESSE, ziel: { kind: 'public' } });
    expect(inserts).toHaveLength(1);
  });

  it('ein Dokument, das sich nicht selbst nennt, oder ohne gültige Weiterleitungen, gilt nicht', async () => {
    dokument = { client_id: 'https://anders.example/doc', redirect_uris: ['https://a.example/cb'] };
    await expect(oauth.clientLaden(ADRESSE)).rejects.toMatchObject({ code: 'invalid_client' });
    dokument = { client_id: ADRESSE, redirect_uris: ['http://angreifer.example/cb'] };
    await expect(oauth.clientLaden(ADRESSE)).rejects.toMatchObject({ code: 'invalid_client' });
  });
});

describe('Autorisierungsanfrage', () => {
  const basis = {
    client_id: 'dcr_x',
    redirect_uri: 'http://localhost:1/cb',
    response_type: 'code',
    code_challenge: CHALLENGE,
    code_challenge_method: 'S256',
  };
  beforeEach(() => {
    clientRow = {
      client_id: 'dcr_x',
      art: 'dcr',
      client_name: 'X',
      redirect_uris: ['http://localhost:1/cb'],
    };
  });

  it('gültig ⇒ geprüft, mit Warnung für localhost', async () => {
    const g = await oauth.anfragePruefen(basis);
    expect(g.localhost).toBe(true);
  });

  it('nicht eingetragene Weiterleitung, kein S256, fremde Ressource ⇒ abgelehnt', async () => {
    await expect(
      oauth.anfragePruefen({ ...basis, redirect_uri: 'http://localhost:2/cb' })
    ).rejects.toMatchObject({ code: 'invalid_redirect_uri' });
    await expect(
      oauth.anfragePruefen({ ...basis, code_challenge_method: 'plain' })
    ).rejects.toMatchObject({ code: 'invalid_request' });
    await expect(
      oauth.anfragePruefen({ ...basis, resource: 'https://anders.example/mcp' })
    ).rejects.toMatchObject({ code: 'invalid_request' });
    await expect(oauth.anfragePruefen({ ...basis, response_type: 'token' })).rejects.toMatchObject({
      code: 'invalid_request',
    });
  });

  it('Bau-Freigabe bei der Zustimmung nur für einen Instanz-Admin (ADR 0427)', async () => {
    einstellungen['mcp.persoenliche_zugaenge'] = 'true';
    einstellungen['mcp.bauen'] = 'true';
    const res = await request(createApp())
      .post('/api/oauth/entscheidung')
      .set('Authorization', token())
      .send({ ...basis, erlaubt: true, tage: 30, bauen: true });
    expect(res.status).toBe(403);
    expect(res.body.message).toContain('Only instance admins');
    const info = await request(createApp())
      .get('/api/oauth/anfrage')
      .query(basis)
      .set('Authorization', token());
    expect(info.body.data.bauenMoeglich).toBe(false);
  });

  it('Zustimmung nicht am geteilten Gerät', async () => {
    const res = await request(createApp())
      .post('/api/oauth/entscheidung')
      .set('Authorization', token({ dev: { id: 3, login: 'tablet' } }))
      .send({ ...basis, erlaubt: true, tage: 30 });
    expect(res.status).toBe(403);
    // The rejection comes from the device check — not from the switch or the client.
    expect(res.body.message).toContain('shared device');
  });
});

describe('Loopback-Weiterleitung mit freiem Port (B16, RFC 8252 §7.3)', () => {
  // This is how it appears in Claude Code's CIMD document (https://claude.ai/oauth/claude-code-client-metadata,
  // fetched 2026-11-10) — and this is how the request arrived in spike V16.
  const CLAUDE_CODE = ['http://localhost/callback', 'http://127.0.0.1/callback'];

  it('eine ohne Port eingetragene Loopback-Weiterleitung gilt für jeden Port', () => {
    expect(oauth.weiterleitungPasst(CLAUDE_CODE, 'http://localhost:53840/callback')).toBe(true);
    expect(oauth.weiterleitungPasst(CLAUDE_CODE, 'http://127.0.0.1:61617/callback')).toBe(true);
    expect(oauth.weiterleitungPasst(CLAUDE_CODE, 'http://localhost/callback')).toBe(true);
    expect(oauth.weiterleitungPasst(['http://[::1]/cb'], 'http://[::1]:9000/cb')).toBe(true);
  });

  it('Schema, Host, Pfad und Query bleiben genau; ein eingetragener Port bleibt verbindlich', () => {
    expect(oauth.weiterleitungPasst(CLAUDE_CODE, 'http://localhost:53840/anders')).toBe(false);
    expect(oauth.weiterleitungPasst(CLAUDE_CODE, 'http://localhost:53840/callback?x=1')).toBe(
      false
    );
    expect(
      oauth.weiterleitungPasst(['http://localhost/callback'], 'http://127.0.0.1:5/callback')
    ).toBe(false);
    expect(oauth.weiterleitungPasst(CLAUDE_CODE, 'https://localhost:53840/callback')).toBe(false);
    expect(oauth.weiterleitungPasst(CLAUDE_CODE, 'http://angreifer.example:53840/callback')).toBe(
      false
    );
    expect(oauth.weiterleitungPasst(CLAUDE_CODE, 'http://u:p@localhost:53840/callback')).toBe(
      false
    );
    expect(oauth.weiterleitungPasst(CLAUDE_CODE, 'http://localhost:53840/callback#x')).toBe(false);
    expect(oauth.weiterleitungPasst(['http://localhost:1/cb'], 'http://localhost:2/cb')).toBe(
      false
    );
    expect(oauth.weiterleitungPasst(['https://a.example/cb'], 'https://a.example:444/cb')).toBe(
      false
    );
    expect(oauth.weiterleitungPasst(CLAUDE_CODE, 'kein url')).toBe(false);
  });

  it('die Autorisierungsanfrage von Claude Code geht durch und behält ihren Port', async () => {
    clientRow = {
      client_id: 'dcr_cc',
      art: 'dcr',
      client_name: 'Claude Code',
      redirect_uris: CLAUDE_CODE,
    };
    const g = await oauth.anfragePruefen({
      client_id: 'dcr_cc',
      redirect_uri: 'http://localhost:53840/callback',
      response_type: 'code',
      code_challenge: CHALLENGE,
      code_challenge_method: 'S256',
    });
    expect(g.redirectUri).toBe('http://localhost:53840/callback');
    expect(g.localhost).toBe(true);
  });
});

describe('Token-Endpunkt', () => {
  it('antwortet mit Fehlern nach RFC 6749 und ohne Zwischenspeicher', async () => {
    einstellungen['mcp.persoenliche_zugaenge'] = 'true';
    const res = await request(createApp())
      .post('/api/oauth/token')
      .type('form')
      .send({ grant_type: 'password', username: 'x', password: 'y' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: 'unsupported_grant_type' });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('Verifier nach RFC 7636: auch „.“ und „~“ (wie das MCP-SDK sie zieht), sonst nichts', async () => {
    einstellungen['mcp.persoenliche_zugaenge'] = 'true';
    const app = createApp();
    const einloesen = (code_verifier: string) =>
      request(app)
        .post('/api/oauth/token')
        .type('form')
        .send({ grant_type: 'authorization_code', code: 'c', code_verifier, client_id: 'dcr_x' });
    // Valid alphabet ⇒ the form fits, only the code is unknown.
    const sdk = await einloesen('aZ09-._~'.repeat(6));
    expect(sdk.body.error).toBe('invalid_grant');
    // Foreign characters or too short ⇒ the form is already wrong.
    expect((await einloesen('a+b/'.repeat(12))).body.error).toBe('invalid_request');
    expect((await einloesen('a'.repeat(42))).body.error).toBe('invalid_request');
  });

  it('ohne Schalter gibt es kein Token', async () => {
    const res = await request(createApp())
      .post('/api/oauth/token')
      .type('form')
      .send({ grant_type: 'authorization_code', code: 'c', code_verifier: 'v'.repeat(43) });
    expect(res.body.error).toBe('invalid_grant');
  });
});
