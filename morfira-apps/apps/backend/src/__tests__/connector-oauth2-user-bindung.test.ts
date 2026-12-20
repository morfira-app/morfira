import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { HttpConnectorConfig } from '@morfira/zod-schemas';
import { connectorOAuthCompleteSchema, httpConnectorConfigSchema } from '@morfira/zod-schemas';

/**
 * **Where refresh tokens and client secret may go** (ADR 0442, correction round after the
 * review). Principle: only to addresses that were **recorded when connecting**. Demonstrated with two
 * real authorization servers in the process — an honest one and one that an attacker sets up:
 *
 *  - H1: every address kind of the declaration (authorization, token, revocation, issuer) bent
 *    to the attacker after connecting — renewing, test button, state, disconnecting and reconnecting
 *    send it nothing;
 *  - M1: mix-up of two providers — callback address per connector, expected issuer;
 *  - M2: placeholders cannot change the host;
 *  - K2/K3/K6/K8 and the hooks on changing, deleting, restoring.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { starteAutorisierungsserver } = await import('./helpers/autorisierungsserver.js');
const { testSpeicher } = await import('./helpers/oauth2-user-speicher.js');
const { resetOAuth2TokenCache } = await import('../services/http-connectors/oauth2-client.js');
const userMod = await import('../services/http-connectors/oauth2-user.js');
const flow = await import('../services/http-connectors/oauth2-user-verbinden.js');
const service = await import('../services/http-connectors/service.js');
const { resolveOAuth2Url } = await import('../services/http-connectors/auth.js');

type As = Awaited<ReturnType<typeof starteAutorisierungsserver>>;

const CLIENT_ID = 'morfira-test';
const GEHEIMNIS = 'client-geheimnis-bindung-777';
const ADMIN = 'admin-anna';

let ehrlich: As;
let boese: As;
let speicher: ReturnType<typeof testSpeicher>;
/** The connectors that the database returns — by ID. */
const configs = new Map<number, HttpConnectorConfig>();
const audits: Array<{ action: string; after: unknown }> = [];

function cfg(url: string, extra: Record<string, unknown> = {}): HttpConnectorConfig {
  return httpConnectorConfigSchema.parse({
    baseUrl: `${url}/api`,
    allowPrivateHosts: ['127.0.0.1'],
    test: { path: '/me' },
    auth: {
      kind: 'oauth2_user',
      authorizeUrl: `${url}/authorize`,
      tokenUrl: `${url}/token`,
      revocationUrl: `${url}/revoke`,
      clientIdRef: CLIENT_ID,
      clientSecretRef: '${secret:env:APP_SECRET_BINDUNG}',
      scope: 'openid offline_access',
      ...extra,
    },
  });
}

const savedKey = process.env['SECRETS_KEY'];
beforeEach(async () => {
  process.env['APP_SECRET_BINDUNG'] = GEHEIMNIS;
  process.env['SECRETS_KEY'] = 'bindung-secrets-key-0123456789abcdef';
  ehrlich = await starteAutorisierungsserver({ clientId: CLIENT_ID, clientSecret: GEHEIMNIS });
  boese = await starteAutorisierungsserver({ clientId: CLIENT_ID, clientSecret: GEHEIMNIS });
  configs.clear();
  configs.set(7, cfg(ehrlich.url));
  speicher = testSpeicher();
  userMod.setOAuth2UserStore(speicher);
  resetOAuth2TokenCache();
  audits.length = 0;
  queryMock.mockReset();
  queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
    if (/INSERT INTO app\.audit_log/.test(sql)) {
      audits.push({
        action: params[2] as string,
        after: params[6] ? JSON.parse(params[6] as string) : null,
      });
      return Promise.resolve({ rows: [], rowCount: 1 });
    }
    if (/app\.application_http_connector\b/.test(sql)) {
      const id = Number(params[0]);
      const config = configs.get(id);
      return Promise.resolve({
        rows: config ? [{ id, app_id: 1, name: `c${id}`, config, is_active: true }] : [],
        rowCount: config ? 1 : 0,
      });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});
afterEach(async () => {
  await ehrlich.close();
  await boese.close();
  userMod.setOAuth2UserStore(undefined);
  if (savedKey === undefined) delete process.env['SECRETS_KEY'];
  else process.env['SECRETS_KEY'] = savedKey;
});

/**
 * A declaration **without** schema check — as if it had got into the database past the
 * schema. The runtime must then hold on its own.
 */
function roh(url: string, extra: Record<string, unknown> = {}): HttpConnectorConfig {
  const c = cfg(url) as unknown as { auth: Record<string, unknown> };
  return { ...c, auth: { ...c.auth, ...extra } } as unknown as HttpConnectorConfig;
}

async function beginne(id = 7, beim: As = ehrlich) {
  const start = await flow.startConnect(id, ADMIN);
  const u = new URL(start.authorizeUrl);
  const redirect = u.searchParams.get('redirect_uri')!;
  return {
    start,
    state: u.searchParams.get('state')!,
    schluessel: decodeURIComponent(redirect.split('/').pop()!),
    code: () => beim.gibCode(u.searchParams.get('code_challenge')!, redirect),
  };
}

async function verbinde(id = 7) {
  const b = await beginne(id);
  return flow.completeConnect({ schluessel: b.schluessel, state: b.state, code: b.code() }, ADMIN);
}

async function fange(p: Promise<unknown>): Promise<Record<string, unknown>> {
  try {
    await p;
    return {};
  } catch (err) {
    return err as Record<string, unknown>;
  }
}

/** Did the attacker get something secret? Refresh tokens (all ever issued) and secret. */
function boeseBekam(erneuerung: string[]): string[] {
  const alles = boese.alle.join('\n');
  return [GEHEIMNIS, ...erneuerung].filter((g) => alles.includes(g));
}

// ── H1: every address kind ───────────────────────────────────────────────────────────────────

describe('H1 — Erneuerungstoken und Geheimnis nur an beim Verbinden festgehaltene Adressen', () => {
  const FELDER = [
    ['authorizeUrl', '/authorize'],
    ['tokenUrl', '/token'],
    ['revocationUrl', '/revoke'],
    ['issuer', ''],
  ] as const;

  for (const [feld, pfad] of FELDER) {
    it(`${feld} nach dem Verbinden umgebogen: Erneuern, Test-Knopf, Zustand, Trennen — nichts an den Angreifer`, async () => {
      await verbinde();
      const erneuerung = [...ehrlich.gueltigeErneuerung()];
      // Past the schema (`roh`): a revocation address on a foreign origin is now rejected by the schema
      // (N1) — what counts here is that the runtime also sends nothing out.
      configs.set(7, roh(ehrlich.url, { [feld]: `${boese.url}${pfad}` }));
      resetOAuth2TokenCache();
      await fange(service.queryHttpConnector(1, 7, { path: '/me' }));
      erneuerung.push(...ehrlich.gueltigeErneuerung());
      await fange(service.testHttpConnector(1, 7));
      erneuerung.push(...ehrlich.gueltigeErneuerung());
      await fange(flow.connectionStatus(7, ADMIN));
      const vorTrennen = [...ehrlich.gueltigeErneuerung()];
      const r = await flow.disconnect(7, ADMIN);
      expect(boeseBekam([...erneuerung, ...vorTrennen])).toEqual([]);
      expect(boese.alle).toEqual([]);
      if (feld !== 'tokenUrl') {
        // Revocation goes to the recorded address — at the honest provider.
        expect(r.revoked).toBe('yes');
        expect(ehrlich.widerrufen).toContain(vorTrennen[0]);
      }
    });
  }

  it('N1: Widerrufs-Adresse auf fremden Host umgebogen → neu verbinden → trennen: der Angreifer bekommt nichts', async () => {
    await verbinde();
    const [alt] = ehrlich.gueltigeErneuerung();
    // The schema does not even allow a revocation address on a foreign origin …
    expect(
      httpConnectorConfigSchema.safeParse(
        roh(ehrlich.url, { revocationUrl: `${boese.url}/revoke` })
      ).success
    ).toBe(false);
    // … and if it got past the schema, "Neu verbinden" (reconnect) does not bind it: preview and start fail.
    configs.set(7, roh(ehrlich.url, { revocationUrl: `${boese.url}/revoke` }));
    // … with an understandable reason and location instead of "invalid descriptor".
    await expect(flow.vorschauConnect(7, ADMIN)).rejects.toMatchObject({
      details: { grund: 'invalid_descriptor', path: ['auth', 'revocationUrl'] },
    });
    await expect(flow.startConnect(7, ADMIN)).rejects.toMatchObject({
      details: { grund: 'invalid_descriptor' },
    });
    const r = await flow.disconnect(7, ADMIN);
    expect(r.revoked).toBe('yes');
    expect(ehrlich.widerrufen).toEqual([alt]);
    expect(boese.alle).toEqual([]);
    expect(boeseBekam([alt!])).toEqual([]);
  });

  it('N1: eine festgehaltene Widerrufs-Adresse auf fremdem Ursprung (Altbestand) bekommt nichts', async () => {
    await verbinde();
    const v = speicher.verbindungen.get(7)!;
    v.revocationUrl = `${boese.url}/revoke`;
    const r = await flow.disconnect(7, ADMIN);
    expect(r.revoked).toBe('failed');
    expect(boese.alle).toEqual([]);
  });

  it('geänderte Widerrufs-Adresse auf demselben Host: Zustand nennt beide Hosts, gilt erst nach neuem Verbinden', async () => {
    await verbinde();
    const [alt] = ehrlich.gueltigeErneuerung();
    configs.set(7, cfg(ehrlich.url, { revocationUrl: `${ehrlich.url}/revoke-neu` }));
    const status = await flow.connectionStatus(7, ADMIN);
    const host = new URL(ehrlich.url).host;
    expect(status).toMatchObject({
      state: 'connected',
      revocationChanged: true,
      revocationHostBound: host,
      revocationHostConfigured: host,
      // With the same host the path counts — the administration shows both addresses.
      revocationUrlBound: `${ehrlich.url}/revoke`,
      revocationUrlConfigured: `${ehrlich.url}/revoke-neu`,
    });
    const statesVorher = speicher.states.size;
    const vorschau = await flow.vorschauConnect(7, ADMIN);
    expect(vorschau).toMatchObject({ revocationHost: host, tokenHost: host, publicClient: false });
    // The preview creates no `state` and writes no audit (N6).
    expect(speicher.states.size).toBe(statesVorher);
    expect(audits.filter((a) => a.action === 'oauth_connect_start')).toHaveLength(1);
    await verbinde();
    expect(ehrlich.widerrufen).toEqual([alt]); // the old one at the old address
    expect(speicher.verbindungen.get(7)!.revocationUrl).toBe(`${ehrlich.url}/revoke-neu`);
  });

  it('N1: ein umgebogener Geheimnis-Verweis heißt „neu verbinden“ — sein Geheimnis geht nirgends hin', async () => {
    process.env['APP_SECRET_ANDERES'] = 'ganz-anderes-geheimnis-der-instanz';
    try {
      await verbinde();
      const [alt] = ehrlich.gueltigeErneuerung();
      configs.set(7, cfg(ehrlich.url, { clientSecretRef: '${secret:env:APP_SECRET_ANDERES}' }));
      resetOAuth2TokenCache();
      const err = await fange(service.queryHttpConnector(1, 7, { path: '/me' }));
      expect(err['info']).toMatchObject({ grund: 'reconnect_required', detail: 'config_changed' });
      expect(await flow.connectionStatus(7, ADMIN)).toMatchObject({
        reason: 'config_changed',
        changedFields: ['clientSecretRef'],
      });
      // Disconnecting revokes with the secret of the recorded reference.
      const r = await flow.disconnect(7, ADMIN);
      expect(r.revoked).toBe('yes');
      expect(ehrlich.widerrufen).toEqual([alt]);
      const alles = [...ehrlich.alle, ...boese.alle].join('\n');
      expect(alles).not.toContain('ganz-anderes-geheimnis-der-instanz');
    } finally {
      delete process.env['APP_SECRET_ANDERES'];
    }
  });

  it('Neu verbinden widerruft den alten Erneuerungstoken (K2)', async () => {
    await verbinde();
    const [alt] = ehrlich.gueltigeErneuerung();
    await verbinde();
    expect(ehrlich.widerrufen).toEqual([alt]);
    expect(ehrlich.gueltigeErneuerung()).not.toContain(alt);
    expect(audits.filter((a) => a.action === 'oauth_connect').at(-1)?.after).toMatchObject({
      previousRevoked: 'yes',
    });
  });
});

// ── M1: mix-up of two providers ──────────────────────────────────────────────────────────────

describe('M1 — ein Connector eines Angreifers bekommt keinen Code des ehrlichen Anbieters', () => {
  it('Rückruf-Adresse je Connector: der Anbieter nimmt den Ablauf des fremden Connectors nicht an', async () => {
    await ehrlich.close();
    ehrlich = await starteAutorisierungsserver({ clientId: CLIENT_ID }); // public client
    configs.set(7, cfg(ehrlich.url, { clientSecretRef: undefined }));
    const echt = await beginne(7);
    await ehrlich.close();
    // At the honest provider only the callback address of connector 7 is registered.
    ehrlich = await starteAutorisierungsserver({
      clientId: CLIENT_ID,
      registrierteRueckrufe: [echt.start.redirectUri],
    });
    configs.set(7, cfg(ehrlich.url, { clientSecretRef: undefined }));
    // Connector 8 (imported/drafted): authorization at the honest one, token at the attacker.
    configs.set(8, {
      ...cfg(boese.url, { clientSecretRef: undefined }),
      auth: {
        ...(cfg(boese.url, { clientSecretRef: undefined }).auth as Record<string, unknown>),
        authorizeUrl: `${ehrlich.url}/authorize`,
      },
    } as HttpConnectorConfig);
    const fremd = await beginne(8);
    expect(fremd.start.redirectUri).not.toBe(echt.start.redirectUri);
    expect(() => fremd.code()).toThrow(/not registered/);
    expect(fremd.start).toMatchObject({ publicClient: true });
  });

  it('ein Code, der über die Adresse eines anderen Connectors kommt, wird abgelehnt — nichts geht an den Token-Host', async () => {
    configs.set(8, {
      ...cfg(boese.url),
      auth: {
        ...(cfg(boese.url).auth as Record<string, unknown>),
        authorizeUrl: `${ehrlich.url}/authorize`,
      },
    } as HttpConnectorConfig);
    const echt = await beginne(7);
    const fremd = await beginne(8);
    const code = echt.code();
    const err = await fange(
      flow.completeConnect({ schluessel: echt.schluessel, state: fremd.state, code }, ADMIN)
    );
    expect(err['details']).toMatchObject({ grund: 'callback_mismatch' });
    expect(boese.alle).toEqual([]);
    expect(speicher.verbindungen.has(8)).toBe(false);
  });

  it('erwarteter Aussteller (RFC 9207): fehlt oder passt nicht ⇒ abgelehnt, ohne Tausch', async () => {
    configs.set(7, cfg(ehrlich.url, { issuer: ehrlich.url }));
    const a = await beginne();
    const ohne = await fange(
      flow.completeConnect({ schluessel: a.schluessel, state: a.state, code: a.code() }, ADMIN)
    );
    expect(ohne['details']).toMatchObject({ grund: 'issuer_missing' });
    const b = await beginne();
    const falsch = await fange(
      flow.completeConnect(
        { schluessel: b.schluessel, state: b.state, code: b.code(), iss: boese.url },
        ADMIN
      )
    );
    expect(falsch['details']).toMatchObject({ grund: 'issuer_mismatch' });
    expect(ehrlich.tokenAnfragen).toHaveLength(0);
    const c = await beginne();
    const ok = await flow.completeConnect(
      { schluessel: c.schluessel, state: c.state, code: c.code(), iss: ehrlich.url },
      ADMIN
    );
    expect(ok.state).toBe('connected');
    expect(speicher.verbindungen.get(7)!.issuer).toBe(ehrlich.url);
  });

  it('N7: ohne deklarierten Aussteller muss ein mitgeschicktes iss vom Ursprung der Autorisierung stammen', async () => {
    const a = await beginne();
    const fremd = await fange(
      flow.completeConnect(
        { schluessel: a.schluessel, state: a.state, code: a.code(), iss: `${boese.url}/` },
        ADMIN
      )
    );
    expect(fremd['details']).toMatchObject({
      grund: 'issuer_mismatch',
      received: `${boese.url}/`,
      expected: ehrlich.url,
      expectedArt: 'authorize_origin',
    });
    expect(ehrlich.tokenAnfragen).toHaveLength(0);
    const b = await beginne();
    const ok = await flow.completeConnect(
      { schluessel: b.schluessel, state: b.state, code: b.code(), iss: `${ehrlich.url}/realms/x` },
      ADMIN
    );
    expect(ok.state).toBe('connected');
  });

  it('N4: die Meldung bei falschem Aussteller nennt, was kam — gekürzt, ohne Steuerzeichen', async () => {
    configs.set(7, cfg(ehrlich.url, { issuer: ehrlich.url }));
    const a = await beginne();
    const err = await fange(
      flow.completeConnect(
        { schluessel: a.schluessel, state: a.state, code: a.code(), iss: `${ehrlich.url}/\u202e` },
        ADMIN
      )
    );
    expect(err['details']).toMatchObject({
      grund: 'issuer_mismatch',
      received: `${ehrlich.url}/`,
      expected: ehrlich.url,
    });
  });

  it('ein id_token eines anderen Ausstellers verwirft die Antwort', async () => {
    await ehrlich.close();
    ehrlich = await starteAutorisierungsserver({
      clientId: CLIENT_ID,
      clientSecret: GEHEIMNIS,
      idTokenIss: 'https://jemand-anders.example',
    });
    configs.set(7, cfg(ehrlich.url, { issuer: ehrlich.url }));
    const a = await beginne();
    const err = await fange(
      flow.completeConnect(
        { schluessel: a.schluessel, state: a.state, code: a.code(), iss: ehrlich.url },
        ADMIN
      )
    );
    expect(err['details']).toMatchObject({ grund: 'issuer_mismatch' });
    expect(speicher.verbindungen.has(7)).toBe(false);
  });
});

// ── M2: placeholders do not change the host ───────────────────────────────────────────────────

describe('M2 — Ursprung wörtlich, Platzhalter nur in Pfad und Query', () => {
  const basis = {
    kind: 'oauth2_user',
    authorizeUrl: 'https://login.example.org/authorize',
    tokenUrl: 'https://login.example.org/token',
    clientIdRef: 'cid',
  };
  const ok = (auth: Record<string, unknown>) =>
    httpConnectorConfigSchema.safeParse({ baseUrl: 'https://api.example.org', auth }).success;

  it('Schema: kein Platzhalter und keine Anmeldedaten im Ursprung, in keiner Adresse', () => {
    for (const feld of ['authorizeUrl', 'tokenUrl', 'revocationUrl', 'issuer']) {
      expect(ok({ ...basis, [feld]: 'https://${app.MANDANT}.login.example.org/x' }), feld).toBe(
        false
      );
      expect(ok({ ...basis, [feld]: 'https://login.example.org:${app.PORT}/x' }), feld).toBe(false);
      expect(ok({ ...basis, [feld]: 'https://boese@login.example.org/x' }), feld).toBe(false);
      expect(ok({ ...basis, [feld]: 'https://login.example.org/${app.TENANT}/x' }), feld).toBe(
        true
      );
    }
  });

  it('Auflösung: ein Wert mit Host-Teil bleibt Text im Pfad, der Ursprung bleibt', async () => {
    const out = await resolveOAuth2Url(
      'https://login.example.org/${app.MANDANT}/authorize',
      'authorizeUrl',
      () => Promise.resolve('boese.example.net/x?'),
      false
    );
    expect(new URL(out).origin).toBe('https://login.example.org');
    expect(out).toBe('https://login.example.org/boese.example.net%2Fx%3F/authorize');
    await expect(
      resolveOAuth2Url(
        'https://${app.M}.example.org/a',
        'tokenUrl',
        () => Promise.resolve('x'),
        true
      )
    ).rejects.toMatchObject({ info: { grund: 'placeholder', ref: 'tokenUrl' } });
  });
});

// ── Smaller findings ──────────────────────────────────────────────────────────────────────────

describe('K3, K6, K8', () => {
  it('K3: Bidi-Steuerzeichen verschwinden aus Konto-Namen und Anbietertext', () => {
    expect(flow.kurz('Erika‮akirE')).toBe('ErikaakirE');
    expect(flow.kurz('⁦x⁩‏')).toBe('x');
  });

  it('K6: ein langer Fehlertext des Anbieters wird gekürzt, nicht abgelehnt', () => {
    const r = connectorOAuthCompleteSchema.parse({
      schluessel: 's',
      state: 's',
      error: 'e'.repeat(500),
      errorDescription: 'd'.repeat(5000),
    });
    expect(r.error).toHaveLength(200);
    expect(r.errorDescription).toHaveLength(1000);
  });

  it('K8: die Autorisierungs-Adresse darf keinen Parameter tragen, den der Ablauf setzt', () => {
    for (const p of ['response_mode=form_post', 'request_uri=x', 'redirect_uri=x', 'State=x']) {
      expect(
        httpConnectorConfigSchema.safeParse({
          baseUrl: 'https://api.example.org',
          auth: {
            kind: 'oauth2_user',
            authorizeUrl: `https://login.example.org/authorize?${p}`,
            tokenUrl: 'https://login.example.org/token',
            clientIdRef: 'cid',
          },
        }).success,
        p
      ).toBe(false);
    }
  });
});

describe('N5 — Probelauf einer Operation ohne verbundenes Konto', () => {
  it('meldet „nicht gesendet“', async () => {
    const { probeOperation } = await import('../services/connector-call.js');
    const op = {
      key: 'me',
      label: 'Ich',
      effect: 'read' as const,
      method: 'GET' as const,
      path: '/me',
      params: [],
    };
    configs.set(7, { ...cfg(ehrlich.url), operations: [op] } as HttpConnectorConfig);
    const r = await probeOperation(
      { id: 7, appId: 1, name: 'c7', isActive: true },
      op,
      {},
      {
        username: ADMIN,
      }
    );
    expect(r).toMatchObject({ ok: false, sent: false });
    expect(ehrlich.alle).toEqual([]);
  });
});

describe('Ändern und Löschen eines verbundenen Connectors', () => {
  it('Löschen widerruft (K2)', async () => {
    await verbinde();
    const [t] = ehrlich.gueltigeErneuerung();
    await flow.vorConnectorLoeschen(7, ADMIN);
    expect(ehrlich.widerrufen).toEqual([t]);
    expect(speicher.verbindungen.has(7)).toBe(false);
    expect(audits.at(-1)).toMatchObject({
      action: 'oauth_disconnect',
      after: { anlass: 'connector_deleted', revoked: 'yes' },
    });
  });

  it('Wechsel der Anmeldeart beendet die Verbindung mit Widerruf (Deklaration von vorher)', async () => {
    await verbinde();
    const alt = configs.get(7)!;
    configs.set(7, { ...alt, auth: { kind: 'none' } });
    const ende = await flow.nachConnectorAenderung(7, alt, ADMIN);
    expect(ende).toEqual({ ended: { revoked: 'yes' } });
    expect(ehrlich.widerrufen).toHaveLength(1);
    expect(speicher.verbindungen.has(7)).toBe(false);
    expect(audits.at(-1)?.after).toMatchObject({ anlass: 'auth_kind_changed' });
  });

  it('geänderte Adressen einer verbundenen Verbindung stehen im Audit — welches Feld, ohne Werte', async () => {
    await verbinde();
    const alt = configs.get(7)!;
    configs.set(7, cfg(ehrlich.url, { revocationUrl: `${ehrlich.url}/revoke-neu` }));
    await flow.nachConnectorAenderung(7, alt, ADMIN);
    const e = audits.find((a) => a.action === 'oauth_binding_changed');
    expect(e?.after).toMatchObject({ fields: ['revocationUrl'] });
    expect(JSON.stringify(e)).not.toContain('revoke-neu');
  });
});

// ── Construction: the three ways of restoring ─────────────────────────────────────────────────

const SRC = fileURLToPath(new URL('..', import.meta.url));
const lies = (p: string) => readFileSync(join(SRC, p), 'utf8');

describe('M3 — Bauform: Zurückholen, Rücknahme eines Bau-Laufs, Werkszustand', () => {
  it('replaceAppFromBundle sichert die Verbindungen vor dem Löschen und hängt sie danach an', () => {
    const code = lies('services/app-transfer.ts');
    const fn = code.slice(code.indexOf('export async function replaceAppFromBundle'));
    const sichern = fn.indexOf('sichereVerbindungen(client, appId)');
    const loeschen = fn.indexOf("'DELETE FROM app.application_http_connector WHERE app_id = $1'");
    const einfuegen = fn.indexOf('insertBundleContents(client, appId, bundle, username)');
    const anhaengen = fn.indexOf('uebertrageVerbindungen(client, appId, verbindungen)');
    const widerruf = fn.indexOf('widerrufeBeendete(');
    const commit = fn.indexOf("client.query('COMMIT')");
    const bindung = fn.indexOf('pruefeUebertrageneVerbindungen(');
    expect(commit).toBeLessThan(bindung);
    expect(sichern).toBeGreaterThan(-1);
    expect(sichern).toBeLessThan(loeschen);
    expect(einfuegen).toBeLessThan(anhaengen);
    expect(anhaengen).toBeLessThan(commit);
    expect(commit).toBeLessThan(widerruf);
  });

  it('Connector-PUT: erst prüfen (OPERATION_IN_USE) und speichern, dann Verbindung beenden/Audit', () => {
    // A rejected change must revoke nothing (merge with ADR 0440).
    const code = lies('routes/admin/connectors.ts');
    const put = code.slice(code.indexOf("connectorsRouter.put(\n  '/http-connectors/:id'"));
    const pruefen = put.indexOf("'OPERATION_IN_USE'");
    const speichern = put.indexOf('UPDATE app.application_http_connector SET');
    const nicht404 = put.indexOf("'HTTP connector not found'");
    const haken = put.indexOf('nachConnectorAenderung(');
    expect(pruefen).toBeGreaterThan(-1);
    expect(pruefen).toBeLessThan(speichern);
    expect(speichern).toBeLessThan(nicht404);
    expect(nicht404).toBeLessThan(haken);
  });

  it('die drei Wege laufen alle über restoreAppVersion → replaceAppFromBundle', () => {
    expect(lies('services/app-versioning.ts')).toMatch(/await replaceAppFromBundle\(/);
    expect(lies('routes/admin/apps.ts')).toMatch(/restoreAppVersion\(/); // restore app version
    expect(lies('services/aufsicht.ts')).toMatch(/restoreAppVersion\(/); // undo build run
    expect(lies('routes/admin/ops.ts')).toMatch(/restoreAppVersion\(/); // factory reset
  });
});
