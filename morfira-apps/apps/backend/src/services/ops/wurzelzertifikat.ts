import { X509Certificate } from 'node:crypto';
import https from 'node:https';
import { isIP } from 'node:net';
import tls from 'node:tls';

import { config } from '../../config.js';
import { pool } from '../../db/pool.js';
import { getInstanceSetting, setInstanceSetting } from '../instance-settings.js';
import { leseZertifikat } from './zertifikat.js';

/**
 * The root certificate of the instance's own CA (ADR 0584).
 *
 * Without a domain name, Caddy's internal CA issues the server certificate, and every device must
 * explicitly trust its root once. The proxy serves it at `/morfira-root.crt`
 * (Caddyfile). Here we read what a device would get there, whether it matches the server's chain, and
 * which fingerprint applied last. A **change** means: every device that was set up no longer trusts the
 * instance. That is either a data loss (`caddy_data` is not backed up) or a
 * planted certificate, and both belong in front of the admin's eyes.
 *
 * It is fetched without verifying the chain (`rejectUnauthorized: false`): the root is public,
 * the server does not trust it, and whether it is right is decided only by `ketteFuehrtZu`.
 *
 * Plus the **check port** (ADR 0587): on a second port the proxy answers a single
 * address, with a certificate from the same CA. The page “Dieses Gerät einrichten” (Set up this device) queries it.
 * Firefox remembers a dismissed warning per address and port, so the query only succeeds on
 * a device that really trusts the root. Here we check that the port answers and presents
 * the same chain; otherwise every device reports “not confirmed”.
 */

export const WURZEL_PFAD = '/morfira-root.crt';
/** The proxy names the number of the check port here, as the devices see it (ADR 0587). */
export const PRUEFPORT_PFAD = '/morfira-pruefport';
/** The only address on the check port: 204 with `Access-Control-Allow-Origin: *`. */
export const PRUEFUNG_PFAD = '/morfira-pruefung';
/** Where the fingerprint that applied last is stored. */
export const WURZEL_KEY = 'tls.wurzel';
/** A root certificate is a few hundred bytes; anything larger is not one. */
const MAX_BYTES = 64 * 1024;
/** Three fetches must fit in the deadline of the operations check (6 s, `register.ts`). */
const TIMEOUT_MS = 2_500;

export interface WurzelInfo {
  /** SHA-256 in the devices' notation (`AA:BB:…`). */
  fingerabdruck: string;
  /** SHA-1 — Windows shows only this in the certificate dialog. */
  fingerabdruckSha1: string;
  gueltigAb: Date;
  gueltigBis: Date;
  /** `CN` of the holder, e.g. “Caddy Local Authority - 2026 ECC Root”. */
  name: string | null;
  istCa: boolean;
}

export type WurzelAbruf =
  | { ausgeliefert: false; status: number | null }
  | { ausgeliefert: true; pem: string; info: WurzelInfo };

/** The check port, as the operations check finds it. */
export interface PruefportStand {
  /** `null`: the proxy names none (older configuration). */
  port: number | null;
  /** Does it answer with the same chain and the check address? */
  ok: boolean;
  /** Why not, briefly. */
  fehler?: string;
}

export interface GemerkteWurzel {
  fingerabdruck: string;
  /** Since when this fingerprint has applied. */
  seit: string;
  /** Who confirmed a change; nobody on the first remembering. */
  bestaetigtVon: string | null;
}

/** The `https://` address at which browsers reach the instance, or `null`. */
export function eigeneHttpsOrigin(): string | null {
  return (
    config.corsOrigin
      .split(',')
      .map((o) => o.trim())
      .find((o) => o.startsWith('https://')) ?? null
  );
}

function hostUndPort(origin: string): { host: string; port: number } {
  const url = new URL(origin);
  return {
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port: url.port ? Number(url.port) : 443,
  };
}

/** Pure: the details a device shows on installation. */
export function wurzelInfo(cert: X509Certificate): WurzelInfo {
  const cn = /(?:^|\n)CN=([^\n]*)/.exec(cert.subject)?.[1] ?? null;
  return {
    fingerabdruck: cert.fingerprint256,
    fingerabdruckSha1: cert.fingerprint,
    gueltigAb: new Date(cert.validFrom),
    gueltigBis: new Date(cert.validTo),
    name: cn,
    istCa: cert.ca,
  };
}

/** Pure: the stored entry, or `null` if it is missing or unreadable. */
export function parseGemerkteWurzel(wert: string | null): GemerkteWurzel | null {
  if (!wert) return null;
  try {
    const g = JSON.parse(wert) as Partial<GemerkteWurzel>;
    if (typeof g.fingerabdruck !== 'string' || typeof g.seit !== 'string') return null;
    return {
      fingerabdruck: g.fingerabdruck,
      seit: g.seit,
      bestaetigtVon: typeof g.bestaetigtVon === 'string' ? g.bestaetigtVon : null,
    };
  } catch {
    return null;
  }
}

/**
 * What a device would get at `/morfira-root.crt`. Served means: reply 200 **with the
 * content type of a certificate**. Without a TLS proxy the SPA answers every path with its start page
 * and 200 (the same rule as `AgentEinbinden.tsx`).
 */
export function leseWurzel(origin: string, timeoutMs = TIMEOUT_MS): Promise<WurzelAbruf> {
  const { host, port } = hostUndPort(origin);
  return new Promise((resolve, reject) => {
    const req = https.get(
      {
        host,
        port,
        path: WURZEL_PFAD,
        ...(isIP(host) ? {} : { servername: host }),
        rejectUnauthorized: false,
        agent: false,
        timeout: timeoutMs,
      },
      (res) => {
        const typ = String(res.headers['content-type'] ?? '');
        if (res.statusCode !== 200 || !typ.includes('x509')) {
          res.resume();
          resolve({ ausgeliefert: false, status: res.statusCode ?? null });
          return;
        }
        const teile: Buffer[] = [];
        let laenge = 0;
        res.on('data', (c: Buffer) => {
          laenge += c.length;
          if (laenge > MAX_BYTES) {
            req.destroy(new Error(`${WURZEL_PFAD} is larger than ${MAX_BYTES} bytes`));
            return;
          }
          teile.push(c);
        });
        res.on('end', () => {
          try {
            const cert = new X509Certificate(Buffer.concat(teile));
            resolve({ ausgeliefert: true, pem: cert.toString(), info: wurzelInfo(cert) });
          } catch {
            reject(new Error(`${WURZEL_PFAD} is not a readable certificate`));
          }
        });
        res.on('error', reject);
      }
    );
    req.on('timeout', () =>
      req.destroy(new Error(`no answer on ${WURZEL_PFAD} after ${timeoutMs} ms`))
    );
    req.on('error', reject);
  });
}

/** A small fetch without chain verification: status, content type, the first bytes, headers. */
function kurzAbruf(
  origin: string,
  pfad: string,
  timeoutMs = TIMEOUT_MS
): Promise<{ status: number; typ: string; text: string; kopf: Record<string, unknown> }> {
  const { host, port } = hostUndPort(origin);
  return new Promise((resolve, reject) => {
    const req = https.get(
      {
        host,
        port,
        path: pfad,
        ...(isIP(host) ? {} : { servername: host }),
        rejectUnauthorized: false,
        agent: false,
        timeout: timeoutMs,
      },
      (res) => {
        const teile: Buffer[] = [];
        let laenge = 0;
        res.on('data', (c: Buffer) => {
          laenge += c.length;
          if (laenge <= 1024) teile.push(c);
        });
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            typ: String(res.headers['content-type'] ?? ''),
            text: Buffer.concat(teile).toString('utf8').slice(0, 1024),
            kopf: res.headers,
          })
        );
        res.on('error', reject);
      }
    );
    req.on('timeout', () => req.destroy(new Error(`no answer after ${timeoutMs} ms`)));
    req.on('error', reject);
  });
}

/**
 * The number of the check port that the proxy names at `/morfira-pruefport`, or `null`. Without this
 * rule the SPA answers with its start page, which is not a number.
 */
export async function lesePruefport(
  origin: string,
  timeoutMs = TIMEOUT_MS
): Promise<number | null> {
  const r = await kurzAbruf(origin, PRUEFPORT_PFAD, timeoutMs);
  const zahl = r.text.trim();
  if (r.status !== 200 || !r.typ.startsWith('text/plain') || !/^\d{1,5}$/.test(zahl)) return null;
  const n = Number(zahl);
  return n >= 1 && n <= 65_535 ? n : null;
}

/** The same address, a different port. */
export function mitPort(origin: string, port: number): string {
  const url = new URL(origin);
  url.port = String(port);
  return url.origin;
}

/**
 * Does the check port answer in such a way that a device can query it? It must present the same chain
 * (otherwise even a device that trusts the root fails) and release the check address to foreign pages
 * (`Access-Control-Allow-Origin`), otherwise the browser refuses the reply.
 */
export async function pruefePruefport(
  origin: string,
  port: number,
  wurzelPem: string,
  timeoutMs = TIMEOUT_MS
): Promise<PruefportStand> {
  const ziel = mitPort(origin, port);
  try {
    const [kette, antwort] = await Promise.all([
      ketteFuehrtZu(ziel, wurzelPem, timeoutMs),
      kurzAbruf(ziel, PRUEFUNG_PFAD, timeoutMs),
    ]);
    if (!kette) return { port, ok: false, fehler: 'different chain' };
    if (antwort.status !== 204) return { port, ok: false, fehler: `HTTP ${antwort.status}` };
    if (antwort.kopf['access-control-allow-origin'] !== '*') {
      return { port, ok: false, fehler: 'without Access-Control-Allow-Origin' };
    }
    return { port, ok: true };
  } catch (err) {
    return { port, ok: false, fehler: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Does the chain that the server presents lead to this root? That is exactly what a device that installed it
 * checks. The name is not checked here (`checkServerIdentity`): the browser does that
 * against the address it calls, and that is not the point here.
 */
export function ketteFuehrtZu(
  origin: string,
  wurzelPem: string,
  timeoutMs = TIMEOUT_MS
): Promise<boolean> {
  const { host, port } = hostUndPort(origin);
  return new Promise((resolve, reject) => {
    const socket = tls.connect({
      host,
      port,
      ...(isIP(host) ? {} : { servername: host }),
      ca: [wurzelPem],
      rejectUnauthorized: false,
      checkServerIdentity: () => undefined,
    });
    socket.setTimeout(timeoutMs, () => {
      socket.destroy();
      reject(new Error(`no TLS answer from ${host} after ${timeoutMs} ms`));
    });
    socket.once('error', reject);
    socket.once('secureConnect', () => {
      const ok = socket.authorized;
      socket.end();
      resolve(ok);
    });
  });
}

export async function leseGemerkteWurzel(): Promise<GemerkteWurzel | null> {
  return parseGemerkteWurzel(await getInstanceSetting(WURZEL_KEY));
}

/**
 * Remember the first fingerprint there is. Two simultaneous first checks: whoever writes
 * first wins (as with the VAPID key, ADR 0576). A later, different one is never silently
 * adopted, only through `bestaetigeWurzel`.
 */
export async function merkeWurzelEinmal(fingerabdruck: string, now = new Date()): Promise<void> {
  const eintrag: GemerkteWurzel = { fingerabdruck, seit: now.toISOString(), bestaetigtVon: null };
  await pool.query(
    `INSERT INTO app.instance_setting (key, value, updated_by) VALUES ($1, $2, 'betriebs-check')
     ON CONFLICT (key) DO NOTHING`,
    [WURZEL_KEY, JSON.stringify(eintrag)]
  );
}

/** The admin confirms a new root. From then on it applies. */
export async function bestaetigeWurzel(
  fingerabdruck: string,
  von: string,
  now = new Date()
): Promise<GemerkteWurzel> {
  const eintrag: GemerkteWurzel = { fingerabdruck, seit: now.toISOString(), bestaetigtVon: von };
  await setInstanceSetting(WURZEL_KEY, JSON.stringify(eintrag), von);
  return eintrag;
}

/** Everything that the check, the notice and the confirmation need, in one go. */
export interface WurzelStand {
  /** `null`: without an `https://` address there is nothing to check. */
  origin: string | null;
  /** Does Node trust the server certificate on its own (public CA)? Then no device needs a root. */
  serverVertraut: boolean;
  abruf: WurzelAbruf | null;
  passtZurKette: boolean;
  gemerkt: GemerkteWurzel | null;
  /** `null`: not checked, because there is no matching own root. */
  pruefport: PruefportStand | null;
}

/**
 * Collect the state. The first time, the fingerprint is remembered, but only if the root is a
 * CA certificate and matches the chain. A wrong file should not become the yardstick.
 */
export async function erhebeWurzelStand(merken = true): Promise<WurzelStand> {
  const origin = eigeneHttpsOrigin();
  if (!origin) {
    return {
      origin,
      serverVertraut: false,
      abruf: null,
      passtZurKette: false,
      gemerkt: null,
      pruefport: null,
    };
  }
  // Everything that does not wait on anything else, at the same time: two rounds of 2.5 s fit in the 6 s deadline.
  const [server, abruf, gemerktVorher, port] = await Promise.all([
    leseZertifikat(origin, TIMEOUT_MS),
    leseWurzel(origin),
    leseGemerkteWurzel(),
    lesePruefport(origin).catch(() => null),
  ]);
  if (server.vertraut || !abruf.ausgeliefert) {
    return {
      origin,
      serverVertraut: server.vertraut,
      abruf,
      passtZurKette: false,
      gemerkt: gemerktVorher,
      pruefport: null,
    };
  }
  const [kette, pruefport] = await Promise.all([
    ketteFuehrtZu(origin, abruf.pem),
    port === null
      ? Promise.resolve<PruefportStand>({ port: null, ok: false })
      : pruefePruefport(origin, port, abruf.pem),
  ]);
  const passtZurKette = abruf.info.istCa && kette;
  let gemerkt = gemerktVorher;
  if (!gemerkt && passtZurKette && merken) {
    await merkeWurzelEinmal(abruf.info.fingerabdruck);
    gemerkt = await leseGemerkteWurzel();
  }
  return {
    origin,
    serverVertraut: false,
    abruf,
    passtZurKette,
    gemerkt,
    pruefport: passtZurKette ? pruefport : null,
  };
}
