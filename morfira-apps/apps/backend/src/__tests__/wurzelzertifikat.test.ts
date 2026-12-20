import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import https from 'node:https';
import { X509Certificate } from 'node:crypto';
import type { AddressInfo } from 'node:net';

import { ROLLEN_ABFRAGE, alsMitglied } from './helpers/rolle.js';
import { erzeugeTestKette } from './helpers/test-tls.js';

/**
 * Root certificate of the own CA (ADR 0584). What is promised:
 * - With a public CA or without HTTPS the item does not apply.
 * - "Delivered" ("Ausgeliefert") means 200 **with** a certificate content type. The SPA start page
 *   under the path does not count.
 * - The root must fit the server's chain. This is checked with real TLS, not asserted.
 * - The first matching fingerprint is remembered, a different one is never silently adopted: a
 *   change is "must" ("muss") until an admin confirms exactly the root that is now delivered.
 * - Only a confirmed root goes on the notice.
 * - The check port (ADR 0587) must present the same chain and answer the check address with 204 and
 *   `Access-Control-Allow-Origin: *`, otherwise it is a warning.
 */

const einstellungen = new Map<string, string>();
const queryMock = vi.fn(async (sql: string, p: unknown[] = []) => {
  if (ROLLEN_ABFRAGE.test(sql)) return alsMitglied();
  if (/FROM app\.instance_setting WHERE key/.test(sql)) {
    const v = einstellungen.get(p[0] as string);
    return { rows: v === undefined ? [] : [{ value: v }], rowCount: v === undefined ? 0 : 1 };
  }
  if (/INSERT INTO app\.instance_setting/.test(sql)) {
    const neu = !einstellungen.has(p[0] as string);
    if (neu || /DO UPDATE/.test(sql)) einstellungen.set(p[0] as string, p[1] as string);
    return { rows: [], rowCount: neu ? 1 : 0 };
  }
  return { rows: [], rowCount: 0 };
});
vi.mock('../db/pool.js', () => ({
  pool: { query: (...a: unknown[]) => queryMock(...(a as [string, unknown[]])), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const audit = vi.fn().mockResolvedValue(undefined);
vi.mock('../services/audit-service.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  audit: (...a: unknown[]) => audit(...a),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { config } = await import('../config.js');
const {
  leseWurzel,
  ketteFuehrtZu,
  erhebeWurzelStand,
  parseGemerkteWurzel,
  lesePruefport,
  pruefePruefport,
  mitPort,
  WURZEL_KEY,
} = await import('../services/ops/wurzelzertifikat.js');
const { bewerteWurzel, kurzerAbdruck, WURZEL_WARN_TAGE } =
  await import('../services/betriebs-check/bewertungen-wurzel.js');
const { listBetriebsChecks } = await import('../services/betriebs-check/register.js');

const app = createApp();
const token = (isAdmin = true) =>
  signToken({
    userId: isAdmin ? 1 : 2,
    username: isAdmin ? 'admin' : 'anna',
    displayName: 'x',
    domain: 'morfira',
    roles: ['user'],
    isAdmin,
    isSuperAdmin: false,
  });

type Kette = ReturnType<typeof erzeugeTestKette>;
const abdruck = (pem: string) => new X509Certificate(pem).fingerprint256;

/** The proxy's check port: presents `kette` and answers only the check address. */
async function pruefServer(
  kette: Kette,
  art: 'richtig' | 'ohneCors' | '404' = 'richtig'
): Promise<{ port: number; zu: () => Promise<void> }> {
  const server = https.createServer({ key: kette.key, cert: kette.cert }, (req, res) => {
    if (req.url === '/morfira-pruefung' && art !== '404') {
      res.writeHead(204, art === 'richtig' ? { 'Access-Control-Allow-Origin': '*' } : {}).end();
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    port: (server.address() as AddressInfo).port,
    zu: () => new Promise<void>((r) => server.close(() => r())),
  };
}

/** An HTTPS server like the proxy of a LAN instance: presents `kette` and serves under the path … */
async function proxy(
  kette: Kette,
  pfad: { art: 'pem'; pem?: string } | { art: 'spa' } | { art: '404' } = { art: 'pem' },
  pruefport: number | null = null
): Promise<{ origin: string; zu: () => Promise<void> }> {
  const server = https.createServer({ key: kette.key, cert: kette.cert }, (req, res) => {
    if (req.url === '/morfira-pruefport' && pruefport !== null) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(String(pruefport));
    } else if (req.url === '/morfira-root.crt' && pfad.art === 'pem') {
      res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert' });
      res.end(pfad.pem ?? kette.wurzel);
    } else if (pfad.art === '404') {
      res.writeHead(404).end();
    } else {
      // Without a proxy rule the SPA answers every path with its start page.
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<!doctype html><title>Morfira</title>');
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `https://127.0.0.1:${port}`,
    zu: () => new Promise<void>((r) => server.close(() => r())),
  };
}

const corsVorher = config.corsOrigin;
let zu: (() => Promise<void>) | null = null;
const weitere: (() => Promise<void>)[] = [];
/** An instance; `pruefport` unspecified: a proper check port with the same chain. */
async function instanz(
  kette: Kette,
  pfad?: Parameters<typeof proxy>[1],
  pruefport: number | null | 'richtig' = 'richtig'
) {
  const port = pruefport === 'richtig' ? await mitPruefServer(kette) : pruefport;
  const p = await proxy(kette, pfad, port);
  zu = p.zu;
  config.corsOrigin = `${p.origin},http://localhost:5173`;
  return p.origin;
}

beforeEach(() => {
  einstellungen.clear();
  audit.mockClear();
});
afterEach(async () => {
  config.corsOrigin = corsVorher;
  await zu?.();
  zu = null;
  for (const z of weitere.splice(0)) await z();
});
async function mitPruefServer(kette: Kette, art?: Parameters<typeof pruefServer>[1]) {
  const s = await pruefServer(kette, art);
  weitere.push(s.zu);
  return s.port;
}

const pruefung = () => listBetriebsChecks().find((c) => c.key === 'wurzelzertifikat')!;

// ── Pure ──────────────────────────────────────────────────────────────────────────────────────

describe('bewerteWurzel', () => {
  const now = new Date('2026-12-03T12:00:00Z');
  const info = (fp = 'AA:BB', tage = 3000) => ({
    fingerabdruck: fp,
    fingerabdruckSha1: '11:22',
    gueltigAb: new Date('2026-06-01T00:00:00Z'),
    gueltigBis: new Date(now.getTime() + tage * 86_400_000),
    name: 'Caddy Local Authority - 2026 ECC Root',
    istCa: true,
  });
  const stand = (o: Partial<Parameters<typeof bewerteWurzel>[0]> = {}) => ({
    origin: 'https://192.0.2.10',
    serverVertraut: false,
    abruf: { ausgeliefert: true as const, pem: 'x', info: info() },
    passtZurKette: true,
    gemerkt: { fingerabdruck: 'AA:BB', seit: '2026-12-01T00:00:00Z', bestaetigtVon: null },
    pruefport: { port: 8443, ok: true } as Parameters<typeof bewerteWurzel>[0]['pruefport'],
    ...o,
  });

  it('drops out with a public CA or without https', () => {
    expect(bewerteWurzel(stand({ serverVertraut: true }), now)).toEqual({
      status: 'ok',
      entfaellt: true,
    });
    expect(bewerteWurzel(stand({ origin: null }), now).entfaellt).toBe(true);
  });

  it('is ok when served, matching and unchanged — with fingerprint and remaining days', () => {
    const b = bewerteWurzel(stand(), now);
    expect(b.status).toBe('ok');
    expect(b.detail).toContain('SHA-256 AA:BB');
    expect(b.detail).toContain('check port 8443');
    expect(b).toMatchObject({ detailKey: 'wurzelAbdruckPruefport', detailWerte: { port: 8443 } });
    expect(b.werte).toEqual({ restTage: 3000, gewechselt: false, pruefport: 8443 });
  });

  it('warns when the check port does not answer right, or the proxy names none (ADR 0587)', () => {
    const kaputt = bewerteWurzel(
      stand({ pruefport: { port: 8443, ok: false, fehler: 'andere Kette' } }),
      now
    );
    expect(kaputt).toMatchObject({ status: 'warn', grund: 'pruefportFehlt', schwere: 'sollte' });
    expect(kaputt.detail).toBe('Check port 8443: andere Kette');
    expect(kaputt).toMatchObject({
      detailKey: 'pruefportFehler',
      detailWerte: { port: 8443, fehler: 'andere Kette' },
    });
    const keiner = bewerteWurzel(stand({ pruefport: { port: null, ok: false } }), now);
    expect(keiner).toMatchObject({ status: 'warn', grund: 'pruefportFehlt' });
    expect(keiner.detail).toBe('Check port: not named by the proxy');
    expect(keiner.detailKey).toBe('pruefportUngenannt');
  });

  it('asks for the file when it is not served (only „sollte“: devices can still get it by hand)', () => {
    const b = bewerteWurzel(stand({ abruf: { ausgeliefert: false, status: 200 } }), now);
    expect(b).toMatchObject({ status: 'todo', grund: 'keineDatei', schwere: 'sollte' });
  });

  it('opens a point when the file does not lead to the server chain or is no CA', () => {
    expect(bewerteWurzel(stand({ passtZurKette: false }), now).grund).toBe('passtNicht');
    const keineCa = { ausgeliefert: true as const, pem: 'x', info: { ...info(), istCa: false } };
    expect(bewerteWurzel(stand({ abruf: keineCa }), now).grund).toBe('passtNicht');
  });

  it('calls a change „muss“ and names old and new fingerprint', () => {
    const neu = { ausgeliefert: true as const, pem: 'x', info: info('CC:DD') };
    const b = bewerteWurzel(stand({ abruf: neu }), now);
    expect(b).toMatchObject({ status: 'todo', grund: 'gewechselt' });
    expect(b.schwere).toBeUndefined(); // the check's severity applies: must
    expect(b.detail).toBe('before AA:BB · now CC:DD');
    expect(b.detailWerte).toEqual({ bisher: 'AA:BB', jetzt: 'CC:DD' });
    expect(b.werte?.['gewechselt']).toBe(true);
  });

  it('warns a year ahead and opens a point once expired', () => {
    const bald = { ausgeliefert: true as const, pem: 'x', info: info('AA:BB', 100) };
    expect(bewerteWurzel(stand({ abruf: bald }), now)).toMatchObject({
      status: 'warn',
      grund: 'laeuftAb',
    });
    const um = { ausgeliefert: true as const, pem: 'x', info: info('AA:BB', -1) };
    expect(bewerteWurzel(stand({ abruf: um }), now).grund).toBe('abgelaufen');
    expect(WURZEL_WARN_TAGE).toBe(365);
  });

  it('shortens a fingerprint to start and end', () => {
    const fp = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0').toUpperCase());
    expect(kurzerAbdruck(fp.join(':'))).toBe('00:01:02:03…1E:1F');
    expect(kurzerAbdruck('AA:BB')).toBe('AA:BB');
  });

  it('reads a stored entry and ignores a broken one', () => {
    expect(parseGemerkteWurzel('{"fingerabdruck":"AA","seit":"x"}')).toEqual({
      fingerabdruck: 'AA',
      seit: 'x',
      bestaetigtVon: null,
    });
    expect(parseGemerkteWurzel('kaputt')).toBeNull();
    expect(parseGemerkteWurzel('{"seit":"x"}')).toBeNull();
  });
});

// ── Echtes TLS ────────────────────────────────────────────────────────────────────────────────

describe('Abruf und Kette (echtes TLS)', () => {
  it('reads the served root with SHA-256 and SHA-1 fingerprint and the CA flag', async () => {
    const k = erzeugeTestKette();
    const origin = await instanz(k);
    const a = await leseWurzel(origin);
    expect(a.ausgeliefert).toBe(true);
    if (!a.ausgeliefert) return;
    expect(a.info.fingerabdruck).toBe(abdruck(k.wurzel));
    expect(a.info.fingerabdruckSha1).toBe(new X509Certificate(k.wurzel).fingerprint);
    expect(a.info.istCa).toBe(true);
    expect(a.info.name).toMatch(/^Morfira TEST Root/);
  });

  it('does not count the SPA start page or a 404 as served', async () => {
    const k = erzeugeTestKette();
    expect(await leseWurzel(await instanz(k, { art: 'spa' }))).toEqual({
      ausgeliefert: false,
      status: 200,
    });
    await zu?.();
    expect(await leseWurzel(await instanz(k, { art: '404' }))).toEqual({
      ausgeliefert: false,
      status: 404,
    });
  });

  it('reads the check port only as a plain number — the SPA start page is none', async () => {
    const k = erzeugeTestKette();
    expect(await lesePruefport(await instanz(k, { art: 'pem' }, 8443))).toBe(8443);
    await zu?.();
    expect(await lesePruefport(await instanz(k, { art: 'spa' }, null))).toBeNull();
    expect(mitPort('https://192.0.2.10', 8443)).toBe('https://192.0.2.10:8443');
  });

  it('accepts a check port with the same chain, 204 and CORS — and nothing less (Gegenproben)', async () => {
    const k = erzeugeTestKette();
    const origin = await instanz(k);
    expect(await pruefePruefport(origin, await mitPruefServer(k), k.wurzel)).toMatchObject({
      ok: true,
    });
    const fremd = await mitPruefServer(erzeugeTestKette());
    expect(await pruefePruefport(origin, fremd, k.wurzel)).toMatchObject({
      ok: false,
      fehler: 'different chain',
    });
    const ohneCors = await mitPruefServer(k, 'ohneCors');
    expect((await pruefePruefport(origin, ohneCors, k.wurzel)).ok).toBe(false);
    const nichts = await mitPruefServer(k, '404');
    expect(await pruefePruefport(origin, nichts, k.wurzel)).toMatchObject({ fehler: 'HTTP 404' });
    // A port nobody listens on: error instead of an exception.
    const frei = await mitPruefServer(k);
    await weitere.pop()!();
    expect((await pruefePruefport(origin, frei, k.wurzel)).ok).toBe(false);
  });

  it('accepts the chain with its own root and rejects it with another (Gegenprobe)', async () => {
    const k = erzeugeTestKette();
    const fremd = erzeugeTestKette();
    const origin = await instanz(k);
    expect(await ketteFuehrtZu(origin, k.wurzel)).toBe(true);
    expect(await ketteFuehrtZu(origin, fremd.wurzel)).toBe(false);
  });
});

// ── Check in the register ─────────────────────────────────────────────────────────────────────

describe('Prüfung wurzelzertifikat', () => {
  it('is registered as a „muss“ point under security', () => {
    expect(pruefung()).toMatchObject({ thema: 'sicherheit', schwere: 'muss' });
  });

  it('drops out without an https origin', async () => {
    config.corsOrigin = 'http://localhost:5173';
    expect(await pruefung().pruefe()).toEqual({ status: 'ok', entfaellt: true });
  });

  it('remembers the first matching root and stays ok', async () => {
    const k = erzeugeTestKette();
    await instanz(k);
    expect((await pruefung().pruefe()).status).toBe('ok');
    expect(parseGemerkteWurzel(einstellungen.get(WURZEL_KEY) ?? null)).toMatchObject({
      fingerabdruck: abdruck(k.wurzel),
      bestaetigtVon: null,
    });
  });

  it('stays ok with a working check port and warns when it is gone', async () => {
    const k = erzeugeTestKette();
    await instanz(k);
    const gut = await pruefung().pruefe();
    expect(gut.status).toBe('ok');
    expect(gut.detail).toMatch(/check port \d+$/);
    await zu?.();
    await instanz(k, { art: 'pem' }, null); // proxy without a check-port rule
    expect(await pruefung().pruefe()).toMatchObject({ status: 'warn', grund: 'pruefportFehlt' });
  });

  it('does not remember a root that does not lead to the server chain', async () => {
    const k = erzeugeTestKette();
    const fremd = erzeugeTestKette();
    await instanz(k, { art: 'pem', pem: fremd.wurzel });
    expect(await pruefung().pruefe()).toMatchObject({ status: 'todo', grund: 'passtNicht' });
    expect(einstellungen.has(WURZEL_KEY)).toBe(false);
  });

  it('reports a new CA as a change and never takes it over silently', async () => {
    const alt = erzeugeTestKette();
    einstellungen.set(
      WURZEL_KEY,
      JSON.stringify({ fingerabdruck: abdruck(alt.wurzel), seit: '2026-12-01T00:00:00Z' })
    );
    await instanz(erzeugeTestKette());
    expect(await pruefung().pruefe()).toMatchObject({ status: 'todo', grund: 'gewechselt' });
    expect(await pruefung().pruefe()).toMatchObject({ grund: 'gewechselt' });
    expect(parseGemerkteWurzel(einstellungen.get(WURZEL_KEY)!)?.fingerabdruck).toBe(
      abdruck(alt.wurzel)
    );
  });

  it('collects nothing without merken (Aushang, Bestätigung)', async () => {
    await instanz(erzeugeTestKette());
    const s = await erhebeWurzelStand(false);
    expect(s.passtZurKette).toBe(true);
    expect(einstellungen.has(WURZEL_KEY)).toBe(false);
  });
});

// ── Routen ────────────────────────────────────────────────────────────────────────────────────

describe('Aushang und Bestätigung', () => {
  const holen = (t = token()) =>
    request(app).get('/api/admin/operations/wurzelzertifikat').set('Authorization', `Bearer ${t}`);
  const bestaetigen = (fingerabdruck: unknown, t = token()) =>
    request(app)
      .post('/api/admin/operations/wurzelzertifikat/bestaetigen')
      .set('Authorization', `Bearer ${t}`)
      .send({ fingerabdruck });

  it('is for admins only', async () => {
    await instanz(erzeugeTestKette());
    expect((await holen(token(false))).status).toBe(403);
    expect((await bestaetigen('AA', token(false))).status).toBe(403);
  });

  it('puts only a remembered, unchanged root on the notice', async () => {
    const k = erzeugeTestKette();
    await instanz(k);
    const vorher = (await holen()).body.data;
    expect(vorher).toMatchObject({ interneCa: true, ausgeliefert: true, bestaetigt: false });
    await pruefung().pruefe(); // the operations check notices it
    const nachher = (await holen()).body.data;
    expect(nachher).toMatchObject({
      bestaetigt: true,
      fingerabdruck: abdruck(k.wurzel),
      adresse: config.corsOrigin.split(',')[0],
    });
  });

  it('confirms exactly the served root after a change, with audit', async () => {
    const alt = erzeugeTestKette();
    const neu = erzeugeTestKette();
    einstellungen.set(
      WURZEL_KEY,
      JSON.stringify({ fingerabdruck: abdruck(alt.wurzel), seit: '2026-12-01T00:00:00Z' })
    );
    await instanz(neu);
    // A fingerprint other than the delivered one: rejected, nothing changed.
    const falsch = await bestaetigen(abdruck(alt.wurzel));
    expect(falsch.status).toBe(409);
    expect(audit).not.toHaveBeenCalled();

    const ok = await bestaetigen(abdruck(neu.wurzel));
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ bestaetigt: true, fingerabdruck: abdruck(neu.wurzel) });
    expect(parseGemerkteWurzel(einstellungen.get(WURZEL_KEY)!)).toMatchObject({
      fingerabdruck: abdruck(neu.wurzel),
      bestaetigtVon: 'admin',
    });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ objectType: 'instance_setting', objectId: 'tls.wurzel' })
    );
    expect(await pruefung().pruefe()).toMatchObject({ status: 'ok' });
  });

  it('refuses to confirm a root that does not lead to the server chain', async () => {
    const k = erzeugeTestKette();
    const fremd = erzeugeTestKette();
    await instanz(k, { art: 'pem', pem: fremd.wurzel });
    expect((await bestaetigen(abdruck(fremd.wurzel))).status).toBe(409);
    expect((await bestaetigen('kein Abdruck')).status).toBe(400);
  });
});
