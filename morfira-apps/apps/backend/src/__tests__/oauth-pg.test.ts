import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The OAuth flow against a **real** Postgres (ADR 0426, migration 255) — from registration to the
 * call on `/mcp`. Proves:
 *
 * - Consenting creates a **personal access** (ADR 0423, condition from migration 254 applies);
 * - the code is bound to client, redirect and PKCE and can be redeemed only once — a second
 *   attempt revokes all tokens of this access;
 * - the access token signs in at `/mcp` as the person (`resolveMcpClient`), with fixed tools;
 * - refresh rotates, a replaced refresh token does not reappear, without ending everything;
 * - whoever revokes the access or switches off the switch ends every token.
 *
 * Runs only with `TEST_PG_URL` and only against a test/throwaway database: it recreates `app`.
 */

const URL = process.env['TEST_PG_URL'];

const halter = vi.hoisted(() => ({ db: null as pg.Pool | null }));
vi.mock('../db/pool.js', () => ({
  pool: { query: (...a: unknown[]) => (halter.db as pg.Pool).query(...(a as [string])) },
}));

const oauth = await import('../services/oauth.js');
const { resolveMcpClient } = await import('../mcp/client.js');
const { revokePersoenlicherZugang } = await import('../services/mcp-clients.js');

const mig = (name: string) =>
  readFileSync(resolve(import.meta.dirname, `../../../../db/migrations/${name}`), 'utf8');

const REDIRECT = 'http://localhost:33418/callback';
const s256 = (v: string) => createHash('sha256').update(v).digest('base64url');

describe.skipIf(!URL)('OAuth für fremde Agenten (Postgres)', () => {
  beforeAll(async () => {
    halter.db = new pg.Pool({ connectionString: URL });
    const db = halter.db;
    const name = (await db.query<{ n: string }>('SELECT current_database() AS n')).rows[0]!.n;
    if (!/test|wegwerf/i.test(name)) {
      throw new Error(`TEST_PG_URL zeigt auf '${name}' — nur Test-/Wegwerf-Datenbanken.`);
    }
    await db.query(`
      DROP SCHEMA IF EXISTS app CASCADE;
      CREATE SCHEMA app;
      CREATE TABLE app.instance_setting (key text PRIMARY KEY, value text, updated_by text,
        updated_at timestamptz DEFAULT now());
      CREATE TABLE app.user_account (login text PRIMARY KEY, locked boolean NOT NULL DEFAULT false);
      CREATE TABLE app.mcp_client (id serial PRIMARY KEY, name text NOT NULL,
        token_hash text NOT NULL UNIQUE, scopes jsonb NOT NULL DEFAULT '[]', app_ids jsonb NOT NULL DEFAULT '[]',
        expires_at timestamptz, is_active boolean NOT NULL DEFAULT true, revoked_at timestamptz,
        last_used_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), fachrolle text,
        verantwortlich text,
        -- Bau-Freigabe aus Mig. 257 (ADR 0427); die übrige Migration braucht Tabellen, die hier fehlen.
        bauen_bis timestamptz);`);
    await db.query(mig('254_persoenlicher_zugang.sql'));
    await db.query(mig('255_oauth.sql'));
    // “All rows” of an access without a person (ADR 0627) — the resolver reads the column.
    await db.query(mig('329_zugang_alle_zeilen.sql'));
    // The sign-in reads `im_auftrag` (ADR 0546) — the column belongs to the access like `besitzer`.
    await db.query(mig('302_assistent.sql'));
  });

  afterAll(async () => {
    await halter.db?.query('DROP SCHEMA IF EXISTS app CASCADE;');
    await halter.db?.end();
  });

  beforeEach(async () => {
    await halter.db!.query(
      `INSERT INTO app.instance_setting (key, value) VALUES ('mcp.persoenliche_zugaenge', 'true')
       ON CONFLICT (key) DO UPDATE SET value = 'true'`
    );
  });

  /** Register, consent, fetch the code — as a client does. */
  async function bisZumCode(verifier = randomBytes(32).toString('base64url')) {
    const reg = await oauth.registrieren({ redirect_uris: [REDIRECT], client_name: 'Claude Code' });
    const clientId = reg['client_id'] as string;
    const anfrage = {
      client_id: clientId,
      redirect_uri: REDIRECT,
      response_type: 'code',
      code_challenge: s256(verifier),
      code_challenge_method: 'S256',
      state: 'xyz',
    };
    const { redirect } = await oauth.entscheiden('erika', anfrage, { erlaubt: true, tage: 30 });
    const u = new globalThis.URL(redirect);
    return { clientId, verifier, code: u.searchParams.get('code')!, ziel: u };
  }

  it('Zustimmung ⇒ persönlicher Zugang, Weiterleitung mit Code, state und iss', async () => {
    const { ziel } = await bisZumCode();
    expect(ziel.origin + ziel.pathname).toBe(REDIRECT);
    expect(ziel.searchParams.get('state')).toBe('xyz');
    expect(ziel.searchParams.get('iss')).toBe(oauth.ursprung());
    const z = (
      await halter.db!.query(
        `SELECT besitzer, verantwortlich, oauth_client_id, token_hash FROM app.mcp_client ORDER BY id DESC LIMIT 1`
      )
    ).rows[0];
    expect(z.besitzer).toBe('erika');
    expect(z.verantwortlich).toBe('erika');
    expect(z.oauth_client_id).toMatch(/^dcr_/);
    // No fixed token: the stored value matches no bearer token.
    expect(z.token_hash).toMatch(/^oauth:/);
  });

  it('Code + PKCE ⇒ Token, das an /mcp als die Person anmeldet', async () => {
    const { clientId, verifier, code } = await bisZumCode();
    const t = await oauth.token({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: clientId,
      redirect_uri: REDIRECT,
    });
    expect(t.token_type).toBe('Bearer');
    expect(t.expires_in).toBeGreaterThan(3500);
    expect(t.expires_in).toBeLessThanOrEqual(3600);
    const client = await resolveMcpClient(`Bearer ${t.access_token}`);
    expect(client).toMatchObject({ person: 'erika', verantwortlich: 'erika', fachrolle: null });
    expect(client?.scopes).toEqual(['sources:read', 'records:read', 'actions:invoke']);
    // The refresh token is not an access token.
    expect(await resolveMcpClient(`Bearer ${t.refresh_token}`)).toBeNull();
  });

  it('ein Verifier mit „.“ und „~“ (Alphabet des MCP-SDK) wird eingelöst', async () => {
    const verifier = `${randomBytes(32).toString('base64url')}.~_-`;
    const { clientId, code } = await bisZumCode(verifier);
    const t = await oauth.token({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: clientId,
      redirect_uri: REDIRECT,
    });
    expect(await resolveMcpClient(`Bearer ${t.access_token}`)).toMatchObject({ person: 'erika' });
  });

  it('falscher Verifier, falsche Weiterleitung oder falscher Client ⇒ kein Token', async () => {
    for (const falsch of [
      { code_verifier: randomBytes(32).toString('base64url') },
      { redirect_uri: 'http://localhost:9/anders' },
      { client_id: 'dcr_fremd' },
    ]) {
      const { clientId, verifier, code } = await bisZumCode();
      await expect(
        oauth.token({
          grant_type: 'authorization_code',
          code,
          code_verifier: verifier,
          client_id: clientId,
          redirect_uri: REDIRECT,
          ...falsch,
        })
      ).rejects.toMatchObject({ code: 'invalid_grant' });
    }
  });

  it('ein zweimal eingelöster Code zieht alle Token des Zugangs zurück', async () => {
    const { clientId, verifier, code } = await bisZumCode();
    const form = {
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: clientId,
      redirect_uri: REDIRECT,
    };
    const t = await oauth.token(form);
    await expect(oauth.token(form)).rejects.toMatchObject({ code: 'invalid_grant' });
    expect(await resolveMcpClient(`Bearer ${t.access_token}`)).toBeNull();
  });

  it('Refresh rotiert; ein ersetztes Refresh-Token beendet alles', async () => {
    const { clientId, verifier, code } = await bisZumCode();
    const t1 = await oauth.token({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: clientId,
      redirect_uri: REDIRECT,
    });
    const t2 = await oauth.token({
      grant_type: 'refresh_token',
      refresh_token: t1.refresh_token,
      client_id: clientId,
    });
    expect(t2.refresh_token).not.toBe(t1.refresh_token);
    expect(await resolveMcpClient(`Bearer ${t2.access_token}`)).not.toBeNull();
    // The old refresh token reappears (stolen?) ⇒ rejected, and t2 no longer applies either.
    await expect(
      oauth.token({
        grant_type: 'refresh_token',
        refresh_token: t1.refresh_token,
        client_id: clientId,
      })
    ).rejects.toMatchObject({ code: 'invalid_grant' });
    expect(await resolveMcpClient(`Bearer ${t2.access_token}`)).toBeNull();
  });

  it('Entzug in „Mein Konto“ oder Schalter aus beenden jedes Token', async () => {
    const a = await bisZumCode();
    const ta = await oauth.token({
      grant_type: 'authorization_code',
      code: a.code,
      code_verifier: a.verifier,
      client_id: a.clientId,
      redirect_uri: REDIRECT,
    });
    const zugangId = (
      await halter.db!.query<{ id: number }>('SELECT max(id) AS id FROM app.mcp_client')
    ).rows[0]!.id;
    expect(await revokePersoenlicherZugang('erika', zugangId)).toBe(true);
    expect(await resolveMcpClient(`Bearer ${ta.access_token}`)).toBeNull();
    await expect(
      oauth.token({
        grant_type: 'refresh_token',
        refresh_token: ta.refresh_token,
        client_id: a.clientId,
      })
    ).rejects.toMatchObject({ code: 'invalid_grant' });

    const b = await bisZumCode();
    const tb = await oauth.token({
      grant_type: 'authorization_code',
      code: b.code,
      code_verifier: b.verifier,
      client_id: b.clientId,
      redirect_uri: REDIRECT,
    });
    await halter.db!.query(
      "UPDATE app.instance_setting SET value = 'false' WHERE key = 'mcp.persoenliche_zugaenge'"
    );
    expect(await resolveMcpClient(`Bearer ${tb.access_token}`)).toBeNull();
  });

  it('nach dem Entzug sagt jeder Refresh-Versuch „Zugang gilt nicht mehr“ — nicht „ersetzt“', async () => {
    const { clientId, verifier, code } = await bisZumCode();
    const t = await oauth.token({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: clientId,
      redirect_uri: REDIRECT,
    });
    const zugangId = (
      await halter.db!.query<{ id: number }>('SELECT max(id) AS id FROM app.mcp_client')
    ).rows[0]!.id;
    expect(await revokePersoenlicherZugang('erika', zugangId)).toBe(true);
    for (let versuch = 0; versuch < 2; versuch++) {
      await expect(
        oauth.token({
          grant_type: 'refresh_token',
          refresh_token: t.refresh_token,
          client_id: clientId,
        })
      ).rejects.toMatchObject({ code: 'invalid_grant', message: 'Der Zugang gilt nicht mehr.' });
    }
  });

  it('nach einem Entzug stimmt nur zu, wer es ausdrücklich bestätigt (B13)', async () => {
    const a = await bisZumCode();
    const zugangId = (
      await halter.db!.query<{ id: number }>('SELECT max(id) AS id FROM app.mcp_client')
    ).rows[0]!.id;
    expect(await oauth.letzterEntzug('erika', a.clientId)).toBeNull();
    expect(await revokePersoenlicherZugang('erika', zugangId)).toBe(true);
    const am = await oauth.letzterEntzug('erika', a.clientId);
    expect(am).toBeInstanceOf(Date);
    // Other person, other client: no revocation.
    expect(await oauth.letzterEntzug('max', a.clientId)).toBeNull();
    expect(await oauth.letzterEntzug('erika', 'dcr_anders')).toBeNull();

    const anfrage = {
      client_id: a.clientId,
      redirect_uri: REDIRECT,
      response_type: 'code',
      code_challenge: s256(randomBytes(32).toString('base64url')),
      code_challenge_method: 'S256',
      state: 'neu',
    };
    const vorher = Number(
      (await halter.db!.query('SELECT count(*) AS n FROM app.mcp_client')).rows[0].n
    );
    await expect(
      oauth.entscheiden('erika', anfrage, { erlaubt: true, tage: 30 })
    ).rejects.toMatchObject({
      code: 'invalid_request',
      message: expect.stringContaining('entzogen'),
    });
    // Rejected means: no new access.
    expect(
      Number((await halter.db!.query('SELECT count(*) AS n FROM app.mcp_client')).rows[0].n)
    ).toBe(vorher);
    // Rejecting works without confirmation.
    const nein = await oauth.entscheiden('erika', anfrage, { erlaubt: false, tage: 30 });
    expect(new globalThis.URL(nein.redirect).searchParams.get('error')).toBe('access_denied');

    const ja = await oauth.entscheiden('erika', anfrage, {
      erlaubt: true,
      tage: 30,
      trotzEntzug: true,
    });
    expect(new globalThis.URL(ja.redirect).searchParams.get('code')).toBeTruthy();
    // The new consent is now the most recent access — the notice is done.
    expect(await oauth.letzterEntzug('erika', a.clientId)).toBeNull();
    await oauth.entscheiden('erika', anfrage, { erlaubt: true, tage: 7 });
  });

  it('ein Entzug vor mehr als 30 Tagen wird nicht mehr genannt (B13)', async () => {
    const a = await bisZumCode();
    const zugangId = (
      await halter.db!.query<{ id: number }>('SELECT max(id) AS id FROM app.mcp_client')
    ).rows[0]!.id;
    expect(await revokePersoenlicherZugang('erika', zugangId)).toBe(true);
    await halter.db!.query(
      `UPDATE app.mcp_client SET revoked_at = now() - make_interval(days => $2) WHERE id = $1`,
      [zugangId, oauth.ENTZUG_HINWEIS_TAGE + 1]
    );
    expect(await oauth.letzterEntzug('erika', a.clientId)).toBeNull();
  });

  it('Schalter aus zwischen Code und Einlösen ⇒ kein Token', async () => {
    const { clientId, verifier, code } = await bisZumCode();
    await halter.db!.query(
      "UPDATE app.instance_setting SET value = 'false' WHERE key = 'mcp.persoenliche_zugaenge'"
    );
    await expect(
      oauth.token({
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
        client_id: clientId,
        redirect_uri: REDIRECT,
      })
    ).rejects.toMatchObject({ code: 'invalid_grant' });
    // The code was not consumed in the process: with the switch on it applies again.
    await halter.db!.query(
      "UPDATE app.instance_setting SET value = 'true' WHERE key = 'mcp.persoenliche_zugaenge'"
    );
    const t = await oauth.token({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: clientId,
      redirect_uri: REDIRECT,
    });
    expect(t.access_token).toBeTruthy();
  });

  it('Schalter aus ⇒ keine Zustimmung', async () => {
    const reg = await oauth.registrieren({ redirect_uris: [REDIRECT] });
    await halter.db!.query(
      "UPDATE app.instance_setting SET value = 'false' WHERE key = 'mcp.persoenliche_zugaenge'"
    );
    await expect(
      oauth.entscheiden(
        'erika',
        {
          client_id: reg['client_id'],
          redirect_uri: REDIRECT,
          response_type: 'code',
          code_challenge: s256(randomBytes(32).toString('base64url')),
          code_challenge_method: 'S256',
        },
        { erlaubt: true, tage: 30 }
      )
    ).rejects.toMatchObject({ code: 'access_denied' });
  });
});
