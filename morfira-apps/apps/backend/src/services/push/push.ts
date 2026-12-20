import { pool } from '../../db/pool.js';
import { logger } from '../../logger.js';
import { AppError } from '../../middleware/error-handler.js';
import { guardedFetch, readBodyText } from '../http-fetch.js';
import { getInstanceSetting, setInstanceSetting } from '../instance-settings.js';
import { spracheVon, text, betriebsSprache } from '../texte/index.js';
import { decryptSecret, encryptSecret, requireMasterKey } from '../secrets/crypto.js';
import {
  neueVapidSchluessel,
  vapidKopf,
  verschluessele,
  type Abo,
  type VapidSchluessel,
} from './web-push-krypto.js';

/**
 * Web push (ADR 0576) — **prototype for spike V6**, off by default (`push.erlaubt`).
 *
 * What leaves the house is decided here and made visible to the person (`Protokoll`, the log):
 * the message is end-to-end encrypted (RFC 8291); the vendor's push service (Google
 * for Chrome/Android, Apple for Safari/iOS, Mozilla, Microsoft) sees the device (endpoint), time,
 * size, `TTL`, `Urgency` and, in the VAPID key, `aud`, `exp` and the contact address `sub`.
 *
 * Only endpoints of these vendors are accepted: a subscription is an address the server
 * writes to — an arbitrary one would be a path into the internal network (SSRF), even though `guardedFetch` rejects private
 * targets anyway.
 */

export const PUSH_ERLAUBT_KEY = 'push.erlaubt';
export const PUSH_KONTAKT_KEY = 'push.kontakt';
const PUSH_VAPID_KEY = 'push.vapid';
/**
 * Contact in the VAPID key (`sub`) as long as the operator sets none. Deliberately **not** the address
 * of a person and not the address of the instance: the vendor would read either.
 */
export const PUSH_KONTAKT_VORGABE = 'mailto:webpush@example.org';

const PUSH_DIENSTE = [
  /^fcm\.googleapis\.com$/,
  /^(?:[a-z0-9-]+\.)*push\.apple\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^(?:[a-z0-9-]+\.)*notify\.windows\.com$/,
];

/** Whether an endpoint belongs to a known push service (pure). */
export function istPushDienst(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && PUSH_DIENSTE.some((r) => r.test(u.hostname));
  } catch {
    return false;
  }
}

/** “Chrome on Android” from the user agent, in the person's language — a label, not a fingerprint (pure). */
export function geraetAus(userAgent: string | undefined, sprache: string = 'de'): string | null {
  if (!userAgent) return null;
  const system = /iPhone|iPad/.test(userAgent)
    ? 'iOS'
    : /Android/.test(userAgent)
      ? 'Android'
      : /Mac OS X/.test(userAgent)
        ? 'macOS'
        : /Windows/.test(userAgent)
          ? 'Windows'
          : /Linux/.test(userAgent)
            ? 'Linux'
            : null;
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /Firefox\//.test(userAgent)
      ? 'Firefox'
      : /Chrome\//.test(userAgent)
        ? 'Chrome'
        : /Safari\//.test(userAgent)
          ? 'Safari'
          : null;
  const teile = [browser, system && text(sprache, 'heute.geraetAuf', { system })].filter(Boolean);
  return teile.length ? teile.join(' ') : null;
}

export async function pushErlaubt(): Promise<boolean> {
  try {
    return (await getInstanceSetting(PUSH_ERLAUBT_KEY)) === 'true';
  } catch {
    return false;
  }
}

async function kontakt(): Promise<string> {
  return (await getInstanceSetting(PUSH_KONTAKT_KEY)) || PUSH_KONTAKT_VORGABE;
}

/**
 * The instance's VAPID key — generated on first need, the private part only encrypted
 * (`SECRETS_KEY`). A new key would invalidate every existing subscription; so it is never
 * replaced as long as the old one is readable.
 */
export async function vapidSchluessel(): Promise<VapidSchluessel> {
  const gespeichert = await getInstanceSetting(PUSH_VAPID_KEY);
  if (gespeichert) {
    const g = JSON.parse(gespeichert) as { oeffentlich: string; privat: string };
    return { oeffentlich: g.oeffentlich, privat: decryptSecret(g.privat, requireMasterKey()) };
  }
  const neu = neueVapidSchluessel();
  const eintrag = JSON.stringify({
    oeffentlich: neu.oeffentlich,
    privat: encryptSecret(neu.privat, requireMasterKey()),
  });
  // Two simultaneous first calls: whoever writes first wins.
  await pool.query(
    `INSERT INTO app.instance_setting (key, value, updated_by) VALUES ($1, $2, 'push')
     ON CONFLICT (key) DO NOTHING`,
    [PUSH_VAPID_KEY, eintrag]
  );
  return vapidSchluessel();
}

export interface PushGeraet {
  id: number;
  geraet: string | null;
  dienst: string;
  angelegtAm: string;
  zuletztOkAm: string | null;
  letzterFehler: string | null;
}

export async function geraeteVon(person: string): Promise<PushGeraet[]> {
  const { rows } = await pool.query<{
    id: string;
    endpoint: string;
    geraet: string | null;
    angelegt_am: Date;
    zuletzt_ok_am: Date | null;
    letzter_fehler: string | null;
  }>(
    `SELECT id, endpoint, geraet, angelegt_am, zuletzt_ok_am, letzter_fehler
       FROM app.push_abo WHERE person = $1 ORDER BY angelegt_am`,
    [person]
  );
  return rows.map((r) => ({
    id: Number(r.id),
    geraet: r.geraet,
    // Only the service, never the endpoint: it is a capability address.
    dienst: new URL(r.endpoint).hostname,
    angelegtAm: r.angelegt_am.toISOString(),
    zuletztOkAm: r.zuletzt_ok_am?.toISOString() ?? null,
    letzterFehler: r.letzter_fehler,
  }));
}

export async function abonniere(person: string, abo: Abo, geraet: string | null): Promise<void> {
  if (!istPushDienst(abo.endpoint)) {
    throw new AppError(400, 'BAD_REQUEST', 'Unknown push service');
  }
  if (!/^[A-Za-z0-9_-]{80,100}$/.test(abo.p256dh) || !/^[A-Za-z0-9_-]{16,32}$/.test(abo.auth)) {
    throw new AppError(400, 'BAD_REQUEST', 'Invalid subscription keys');
  }
  // The same endpoint is the same device: if someone else signs in there, it now belongs to them.
  await pool.query(
    `INSERT INTO app.push_abo (person, endpoint, p256dh, auth, geraet)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (endpoint) DO UPDATE
       SET person = EXCLUDED.person, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth,
           geraet = EXCLUDED.geraet, angelegt_am = now(), zuletzt_ok_am = NULL, letzter_fehler = NULL`,
    [person, abo.endpoint, abo.p256dh, abo.auth, geraet?.slice(0, 120) ?? null]
  );
}

export async function abbestelleEndpunkt(person: string, endpoint: string): Promise<boolean> {
  const { rowCount } = await pool.query(
    'DELETE FROM app.push_abo WHERE person = $1 AND endpoint = $2',
    [person, endpoint]
  );
  return (rowCount ?? 0) > 0;
}

export async function abbestelleId(person: string, id: number): Promise<boolean> {
  const { rowCount } = await pool.query('DELETE FROM app.push_abo WHERE person = $1 AND id = $2', [
    person,
    id,
  ]);
  return (rowCount ?? 0) > 0;
}

export interface PushNachricht {
  titel: string;
  text?: string | null;
  url?: string;
  /** The same `tag` replaces a still-visible notice on the device instead of showing a second one. */
  tag?: string;
}

/** What left the house per device — visible to the person, without content and without endpoint. */
export interface PushProtokoll {
  geraet: string | null;
  dienst: string;
  status: number | null;
  fehler: string | null;
  dauerMs: number;
  bytes: number;
  kopf: Record<string, string>;
  vapid: { aud: string; exp: number; sub: string };
}

const TTL_SEKUNDEN = 24 * 3600;

/**
 * A message to all of the person's devices. Expired subscriptions (404/410) are deleted. Returns the
 * log; never throws because of a single device.
 */
export async function sendeAn(
  person: string,
  nachricht: PushNachricht,
  opts: { urgency?: 'normal' | 'high'; ttl?: number; sprache?: string } = {}
): Promise<PushProtokoll[]> {
  const { rows } = await pool.query<{
    id: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    geraet: string | null;
  }>('SELECT id, endpoint, p256dh, auth, geraet FROM app.push_abo WHERE person = $1', [person]);
  if (rows.length === 0) return [];
  const schluessel = await vapidSchluessel();
  const sub = await kontakt();
  const klartext = Buffer.from(
    JSON.stringify({
      titel: nachricht.titel.slice(0, 200),
      text: nachricht.text?.slice(0, 1000) ?? null,
      url: nachricht.url ?? '/heute',
      tag: nachricht.tag ?? null,
    })
  );
  const protokoll: PushProtokoll[] = [];
  for (const r of rows) {
    const begonnen = Date.now();
    const dienst = new URL(r.endpoint).hostname;
    const koerper = verschluessele(klartext, { p256dh: r.p256dh, auth: r.auth });
    const authorization = vapidKopf(r.endpoint, schluessel, sub);
    const jwt = JSON.parse(
      Buffer.from(authorization.split(' ')[1]!.slice(2).split('.')[1]!, 'base64url').toString()
    ) as { aud: string; exp: number; sub: string };
    const kopf: Record<string, string> = {
      TTL: String(opts.ttl ?? TTL_SEKUNDEN),
      Urgency: opts.urgency ?? 'normal',
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
    };
    let status: number | null = null;
    let fehler: string | null = null;
    try {
      const { response, url } = await guardedFetch(
        r.endpoint,
        {
          method: 'POST',
          headers: { ...kopf, Authorization: authorization },
          body: new Uint8Array(koerper),
          signal: AbortSignal.timeout(15_000),
        },
        { kind: 'public', resolveDns: true, noRedirect: true }
      );
      status = response.status;
      const antwort = (await readBodyText(response, url, 16 * 1024).catch(() => '')).slice(0, 200);
      if (status === 404 || status === 410) {
        await pool.query('DELETE FROM app.push_abo WHERE id = $1', [r.id]);
        fehler = text(opts.sprache ?? betriebsSprache(), 'heute.pushErloschen', { status });
      } else if (status < 200 || status >= 300) {
        fehler = `HTTP ${status}${antwort ? `: ${antwort}` : ''}`;
      }
    } catch (err) {
      fehler = err instanceof Error ? err.message.slice(0, 200) : String(err);
    }
    if (status !== 404 && status !== 410) {
      await pool.query(
        `UPDATE app.push_abo
            SET zuletzt_ok_am = CASE WHEN $2::text IS NULL THEN now() ELSE zuletzt_ok_am END,
                letzter_fehler = $2
          WHERE id = $1`,
        [r.id, fehler?.slice(0, 300) ?? null]
      );
    }
    if (fehler)
      logger.warn({ dienst, status, fehler }, 'push: delivery to the push service failed');
    protokoll.push({
      geraet: r.geraet,
      dienst,
      status,
      fehler,
      dauerMs: Date.now() - begonnen,
      bytes: koerper.length,
      kopf: { ...kopf, 'Content-Length': String(koerper.length) },
      vapid: jwt,
    });
  }
  return protokoll;
}

/**
 * A bell notification also as push (prototype): only if the switch is on and the person has registered a
 * device. Fails silently — the bell is the binding path, push only an extra.
 */
export async function pushZurMeldung(person: string, nachricht: PushNachricht): Promise<void> {
  try {
    if (!(await pushErlaubt())) return;
    await sendeAn(person, nachricht, { sprache: await spracheVon(person) });
  } catch (err) {
    logger.warn({ err }, 'push: notification not delivered as push');
  }
}

export async function setzePushEinstellungen(
  e: { erlaubt?: boolean; kontakt?: string | null },
  von: string
): Promise<void> {
  if (e.erlaubt !== undefined) await setInstanceSetting(PUSH_ERLAUBT_KEY, String(e.erlaubt), von);
  if (e.kontakt !== undefined) {
    const k = e.kontakt?.trim() ?? '';
    if (k && !/^(mailto:[^\s@]+@[^\s@]+\.[^\s@]+|https:\/\/[^\s]+)$/.test(k)) {
      throw new AppError(400, 'BAD_REQUEST', 'kontakt: mailto:… or https://…').withMessageKey(
        'serverErrors.push.contactFormat'
      );
    }
    await setInstanceSetting(PUSH_KONTAKT_KEY, k, von);
  }
}
