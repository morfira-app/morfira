import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The connection of a connector with an account against a **real** Postgres (ADR 0442, migration 259):
 * the SQL version of the store (`pgStore`) and the whole flow connect → renew → disconnect against
 * an authorization server in the process. Demonstrates what the in-process store of the other tests only
 * imitates: generation, conditional saving, `state` only for its admin and only once, cascade
 * on deleting the connector, ciphertext instead of plaintext in the table.
 *
 * Runs only with `TEST_PG_URL` and only against a test/throwaway database: it recreates `app`.
 */

const URL = process.env['TEST_PG_URL'];

const halter = vi.hoisted(() => ({ db: null as pg.Pool | null }));
vi.mock('../db/pool.js', () => ({
  pool: { query: (...a: unknown[]) => (halter.db as pg.Pool).query(...(a as [string])) },
}));
// App variables and grants do not belong to this check; the tables are missing here.
vi.mock('../services/app-variables.js', () => ({ applyAppVariables: vi.fn() }));

const { starteAutorisierungsserver } = await import('./helpers/autorisierungsserver.js');
const { resetOAuth2TokenCache } = await import('../services/http-connectors/oauth2-client.js');
const userMod = await import('../services/http-connectors/oauth2-user.js');
const flow = await import('../services/http-connectors/oauth2-user-verbinden.js');
const service = await import('../services/http-connectors/service.js');

const mig = (name: string) =>
  readFileSync(resolve(import.meta.dirname, `../../../../db/migrations/${name}`), 'utf8');

const CLIENT_ID = 'morfira-pg';
const GEHEIMNIS = 'pg-client-geheimnis-987';

describe.skipIf(!URL)('Connector-Verbindung mit Konto (Postgres)', () => {
  let as: Awaited<ReturnType<typeof starteAutorisierungsserver>>;
  const savedKey = process.env['SECRETS_KEY'];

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
      CREATE TABLE app.application_http_connector (id serial PRIMARY KEY, app_id integer,
        name varchar(100) NOT NULL, config jsonb NOT NULL DEFAULT '{}', secret_ref text,
        is_active boolean NOT NULL DEFAULT true, created_by text,
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE app.audit_log (id serial PRIMARY KEY, app_id integer, username text, action text,
        object_type text, object_id text, before jsonb, after jsonb, run_id integer, device text,
        verantwortlich text, ausfuehrend jsonb, created_at timestamptz DEFAULT now());`);
    await db.query(mig('259_connector_oauth_verbindung.sql'));
    await db.query(mig('260_connector_oauth_rueckruf.sql'));
    await db.query(mig('261_connector_oauth_geheimnis_verweis.sql'));
    await db.query(mig('262_connector_oauth_geheimnis_verweis_nachtragen.sql'));
  });

  afterAll(async () => {
    await halter.db?.query('DROP SCHEMA IF EXISTS app CASCADE;');
    await halter.db?.end();
  });

  beforeEach(async () => {
    process.env['SECRETS_KEY'] = 'pg-test-secrets-key-0123456789abcdef';
    process.env['APP_SECRET_PG_CLIENT'] = GEHEIMNIS;
    userMod.setOAuth2UserStore(undefined);
    resetOAuth2TokenCache();
    as = await starteAutorisierungsserver({ clientId: CLIENT_ID, clientSecret: GEHEIMNIS });
    const config = {
      baseUrl: `${as.url}/api`,
      allowPrivateHosts: ['127.0.0.1'],
      auth: {
        kind: 'oauth2_user',
        authorizeUrl: `${as.url}/authorize`,
        tokenUrl: `${as.url}/token`,
        revocationUrl: `${as.url}/revoke`,
        clientIdRef: CLIENT_ID,
        clientSecretRef: '${secret:env:APP_SECRET_PG_CLIENT}',
        scope: 'openid offline_access',
      },
    };
    await halter.db!.query('TRUNCATE app.application_http_connector RESTART IDENTITY CASCADE');
    await halter.db!.query('TRUNCATE app.audit_log');
    await halter.db!.query(
      `INSERT INTO app.application_http_connector (app_id, name, config) VALUES (1, 'konto', $1)`,
      [JSON.stringify(config)]
    );
  });

  afterEach(async () => {
    await as.close();
    if (savedKey === undefined) delete process.env['SECRETS_KEY'];
    else process.env['SECRETS_KEY'] = savedKey;
  });

  async function verbinde(user = 'anna', id = 1) {
    const { authorizeUrl } = await flow.startConnect(id, user);
    const u = new globalThis.URL(authorizeUrl);
    const code = as.gibCode(
      u.searchParams.get('code_challenge')!,
      u.searchParams.get('redirect_uri')!
    );
    const schluessel = decodeURIComponent(u.searchParams.get('redirect_uri')!.split('/').pop()!);
    return { schluessel, state: u.searchParams.get('state')!, code };
  }

  it('Verbinden, Erneuern mit Rotation, Neustart, Trennen — über die echte Tabelle', async () => {
    const { schluessel, state, code } = await verbinde();
    const fremd = await flow
      .completeConnect({ schluessel, state, code }, 'mallory')
      .catch((e: { details: unknown }) => e.details);
    expect(fremd).toMatchObject({ grund: 'state_foreign' });

    const status = await flow.completeConnect({ schluessel, state, code }, 'anna');
    expect(status).toMatchObject({ state: 'connected', connectedBy: 'anna' });
    const zweiter = await flow
      .completeConnect({ schluessel, state, code }, 'anna')
      .catch((e: { details: unknown }) => e.details);
    expect(zweiter).toMatchObject({ grund: 'state_used' });

    // Ciphertext, no plaintext; the state only as a hash.
    const [refresh] = as.gueltigeErneuerung();
    const zeile = await halter.db!.query(
      'SELECT refresh_ciphertext, generation FROM app.application_http_connector_oauth'
    );
    expect(zeile.rows[0].refresh_ciphertext).not.toContain(refresh);
    expect(zeile.rows[0].generation).toBe(1);
    const st = await halter.db!.query(
      'SELECT state_hash, used_at FROM app.application_http_connector_oauth_state'
    );
    expect(st.rows[0].state_hash).not.toBe(state);
    expect(st.rows[0].used_at).not.toBeNull();

    // Restart: the process forgets everything, the database does not.
    resetOAuth2TokenCache();
    userMod.resetOAuth2UserState();
    await service.queryHttpConnector(1, 1, { path: '/me' });
    const [neu] = as.gueltigeErneuerung();
    expect(neu).not.toBe(refresh);
    const nachher = await halter.db!.query(
      'SELECT refresh_ciphertext, refreshed_at FROM app.application_http_connector_oauth'
    );
    expect(nachher.rows[0].refresh_ciphertext).not.toBe(zeile.rows[0].refresh_ciphertext);
    expect(nachher.rows[0].refreshed_at).not.toBeNull();

    // Reconnecting counts the generation up; a stale renewal writes nothing any more.
    const v2 = await verbinde();
    await flow.completeConnect(v2, 'anna');
    const gen = await halter.db!.query(
      'SELECT generation FROM app.application_http_connector_oauth'
    );
    expect(gen.rows[0].generation).toBe(2);
    expect(await userMod.pgStore.saveRefresh(1, 1, 'x', undefined)).toBe(false);

    // Disconnecting deletes and revokes.
    const r = await flow.disconnect(1, 'anna');
    expect(r.revoked).toBe('yes');
    const leer = await halter.db!.query(
      'SELECT count(*)::int AS n FROM app.application_http_connector_oauth'
    );
    expect(leer.rows[0].n).toBe(0);
    const aktionen = await halter.db!.query('SELECT action FROM app.audit_log ORDER BY id');
    expect(aktionen.rows.map((x: { action: string }) => x.action)).toEqual([
      'oauth_connect_start',
      'oauth_connect',
      'oauth_connect_start',
      'oauth_connect',
      'oauth_disconnect',
    ]);
  });

  it('Zurückholen einer App-Fassung (M3): gleiche Bindung bleibt verbunden samt Schlüssel, andere endet mit Widerruf', async () => {
    const db = halter.db!;
    const roh = await db.query<{ config: Record<string, unknown> }>(
      'SELECT config FROM app.application_http_connector WHERE id = 1'
    );
    const config = roh.rows[0]!.config;
    await db.query(
      `INSERT INTO app.application_http_connector (app_id, name, config) VALUES (1, 'zweiter', $1)`,
      [JSON.stringify(config)]
    );
    await flow.completeConnect(await verbinde('anna', 1), 'anna');
    await flow.completeConnect(await verbinde('anna', 2), 'anna');
    const vorher = await db.query<{
      connector_id: number;
      refresh_ciphertext: string;
      schluessel: string;
    }>(
      `SELECT o.connector_id, o.refresh_ciphertext, r.schluessel
         FROM app.application_http_connector_oauth o
         JOIN app.application_http_connector_oauth_rueckruf r USING (connector_id) ORDER BY 1`
    );
    const [erneuerungZwei] = as.gueltigeErneuerung().slice(-1);
    // N2a: A typo in the token address of "konto" — the restored version fixes it and
    // matches the recorded binding; the comparison is against it, not against the state before.
    const tippfehler = {
      ...config,
      auth: {
        ...(config['auth'] as Record<string, unknown>),
        tokenUrl: `${as.url}/tokn`,
        revocationUrl: `${as.url}/revoke`,
      },
    };
    await db.query('UPDATE app.application_http_connector SET config = $1 WHERE id = 1', [
      JSON.stringify(tippfehler),
    ]);

    // Restoring: back up, delete, recreate (konto the same, second one with a different token address).
    const client = await db.connect();
    let ergebnis;
    try {
      await client.query('BEGIN');
      const gesichert = await userMod.sichereVerbindungen(client, 1);
      await client.query('DELETE FROM app.application_http_connector WHERE app_id = 1');
      const auth = config['auth'] as Record<string, unknown>;
      await client.query(
        `INSERT INTO app.application_http_connector (app_id, name, config) VALUES (1, 'konto', $1),
           (1, 'zweiter', $2)`,
        [
          JSON.stringify(config),
          JSON.stringify({ ...config, auth: { ...auth, tokenUrl: `${as.url}/token-neu` } }),
        ]
      );
      ergebnis = await userMod.uebertrageVerbindungen(client, 1, gesichert);
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    // Provisionally both hang; only after the commit is it checked against the recorded binding.
    expect(ergebnis.uebertragen.map((u) => u.name).sort()).toEqual(['konto', 'zweiter']);
    expect(ergebnis.beendet).toEqual([]);
    const geprueft = await flow.pruefeUebertrageneVerbindungen(ergebnis.uebertragen, 'anna');
    expect(geprueft).toEqual({ behalten: ['konto'], beendet: ['zweiter'] });
    expect(as.widerrufen).toContain(erneuerungZwei);

    const nachher = await db.query<{
      name: string;
      refresh_ciphertext: string | null;
      schluessel: string;
    }>(
      `SELECT c.name, o.refresh_ciphertext, r.schluessel FROM app.application_http_connector c
         LEFT JOIN app.application_http_connector_oauth o ON o.connector_id = c.id
         LEFT JOIN app.application_http_connector_oauth_rueckruf r ON r.connector_id = c.id
        ORDER BY c.name`
    );
    const konto = nachher.rows.find((r) => r.name === 'konto')!;
    const zweiter = nachher.rows.find((r) => r.name === 'zweiter')!;
    expect(konto.refresh_ciphertext).toBe(vorher.rows[0]!.refresh_ciphertext);
    expect(konto.schluessel).toBe(vorher.rows[0]!.schluessel);
    expect(zweiter.refresh_ciphertext).toBeNull();
    // The key stays — the callback address registered at the provider remains valid.
    expect(zweiter.schluessel).toBe(vorher.rows[1]!.schluessel);
    // The kept connector keeps working (new ID, same connection).
    const neueId = (
      await db.query<{ id: number }>(
        "SELECT id FROM app.application_http_connector WHERE name = 'konto'"
      )
    ).rows[0]!.id;
    resetOAuth2TokenCache();
    await service.queryHttpConnector(1, neueId, { path: '/me' });
  });

  it('Mig. 262: eine Verbindung ohne festgehaltenen Geheimnis-Verweis bekommt den der Konfiguration', async () => {
    const db = halter.db!;
    await flow.completeConnect(await verbinde(), 'anna');
    // Existing data before migration 261: no reference recorded.
    await db.query('UPDATE app.application_http_connector_oauth SET client_secret_ref = NULL');
    await db.query(mig('262_connector_oauth_geheimnis_verweis_nachtragen.sql'));
    const r = await db.query<{ client_secret_ref: string }>(
      'SELECT client_secret_ref FROM app.application_http_connector_oauth'
    );
    expect(r.rows[0]!.client_secret_ref).toBe('${secret:env:APP_SECRET_PG_CLIENT}');
    // … and the connection still counts as connected.
    userMod.resetOAuth2UserState();
    expect((await flow.connectionStatus(1, 'anna')).state).toBe('connected');
  });

  it('invalid_grant schreibt den Zustand fest; Löschen des Connectors nimmt alles mit', async () => {
    await flow.completeConnect(await verbinde(), 'anna');
    as.erneuerungEntwerten();
    resetOAuth2TokenCache();
    await expect(service.queryHttpConnector(1, 1, { path: '/me' })).rejects.toMatchObject({
      info: { grund: 'reconnect_required' },
    });
    const z = await halter.db!.query(
      'SELECT status, status_reason FROM app.application_http_connector_oauth'
    );
    expect(z.rows[0]).toMatchObject({
      status: 'reconnect_required',
      status_reason: 'invalid_grant',
    });
    expect(await userMod.pgStore.saveRefresh(1, 1, 'x', undefined)).toBe(false);

    await halter.db!.query('DELETE FROM app.application_http_connector WHERE id = 1');
    const rest = await halter.db!.query(
      `SELECT (SELECT count(*) FROM app.application_http_connector_oauth)::int AS v,
              (SELECT count(*) FROM app.application_http_connector_oauth_state)::int AS s`
    );
    expect(rest.rows[0]).toEqual({ v: 0, s: 0 });
  });
});
