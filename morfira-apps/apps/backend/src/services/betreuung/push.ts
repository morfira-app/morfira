import { createHmac, randomBytes } from 'node:crypto';

import {
  PUSH_FORMAT,
  PUSH_SIGNATUR_KOPF,
  pushNutzlastSchema,
  type BetreuerMeta,
  type PushNutzlast,
  type Statusbericht,
} from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { logger } from '../../logger.js';
import { guardedFetch } from '../http-fetch.js';
import { deleteSecret, resolveSecret, setSecret } from '../secrets/service.js';
import { isFeatureEnabled } from '../feature-flags.js';
import { subscribeWorkflowEvents } from '../workflows/event-bus.js';
import { erzeugeStatusbericht, instanzKennung } from './statusbericht.js';
import { listBetreuer } from './betreuer.js';

/**
 * **Push to caretakers** (ADR 0516) — the instance reports on its own: every 15 minutes with the
 * status report (ADR 0513), on an operations alarm immediately with its key.
 *
 * Signature in the GitHub form (`X-Hub-Signature-256: sha256=<hex>` over the raw body), so that the
 * webhook intake of another Morfira instance (ADR 0441) and every common receiver can verify it.
 * Sending goes via the one fetch path (ADR 0170): SSRF protection per hop, no redirect, time limit.
 * An address in the own network (VPN) is allowed only if the customer enters it that way (`privat`) — then
 * exactly this host, no other.
 *
 * The last outcome is on the caretaker, as a key; the instance keeps sending even if it fails —
 * a caretaker that temporarily does not accept should get the next report.
 */

export const PUSH_TAKT_MS = 15 * 60_000;
const PUSH_ZEITGRENZE_MS = 10_000;

export function pushGeheimnisSchluessel(id: number): string {
  return `betreuung.push.${id}`;
}

/** Pure: the signature over the raw body. */
export function pushSignatur(geheimnis: string, koerper: string): string {
  return `sha256=${createHmac('sha256', geheimnis).update(koerper).digest('hex')}`;
}

/**
 * Sets up push or switches it off. On setup a **new** secret is created that comes back exactly
 * once (like the token); on switching off it is deleted.
 */
export async function richtePushEin(
  id: number,
  url: string | null,
  privat: boolean,
  username: string,
  vorgegeben?: string
): Promise<{ geheimnis: string | null }> {
  if (url === null) {
    await pool.query(
      `UPDATE app.betreuer SET push_url = NULL, push_privat = false, push_zuletzt_am = NULL,
              push_zuletzt_ok = NULL, push_zuletzt_grund = NULL, push_fehler_in_folge = 0
        WHERE id = $1`,
      [id]
    );
    await deleteSecret(null, pushGeheimnisSchluessel(id));
    return { geheimnis: null };
  }
  // If the caretaker specifies a secret (their control center generated it, ADR 0517), it applies — and does not
  // go back again: they already know it.
  const geheimnis = vorgegeben ?? randomBytes(32).toString('base64url');
  // First the secret (fails without SECRETS_KEY with 503), then the address — never an address without a key.
  await setSecret(null, pushGeheimnisSchluessel(id), geheimnis, username);
  await pool.query(
    `UPDATE app.betreuer SET push_url = $2, push_privat = $3, push_zuletzt_am = NULL,
            push_zuletzt_ok = NULL, push_zuletzt_grund = NULL, push_fehler_in_folge = 0
      WHERE id = $1`,
    [id, url, privat]
  );
  return { geheimnis: vorgegeben ? null : geheimnis };
}

/** Pure: classify a failed send as a key — never the foreign text. */
export function pushGrund(err: unknown): string {
  const text =
    err instanceof Error
      ? `${err.message} ${String((err as { cause?: unknown }).cause ?? '')}`
      : '';
  if (/private range|not allowed|only http/i.test(text)) return 'abgelehnt';
  if (/certificate|CERT_|self.signed|UNABLE_TO_VERIFY/i.test(text)) return 'zertifikat';
  if (/abort|timeout/i.test(text)) return 'zeitueberschreitung';
  return 'nicht_erreichbar';
}

export interface PushErgebnis {
  ok: boolean;
  grund: string | null;
  httpStatus: number | null;
}

async function vermerke(id: number, e: PushErgebnis): Promise<void> {
  await pool
    .query(
      `UPDATE app.betreuer SET push_zuletzt_am = now(), push_zuletzt_ok = $2, push_zuletzt_grund = $3,
              push_fehler_in_folge = CASE WHEN $2 THEN 0 ELSE push_fehler_in_folge + 1 END
        WHERE id = $1`,
      [id, e.ok, e.grund]
    )
    .catch((err: unknown) => logger.warn({ err, betreuer: id }, 'Push: Ausgang nicht vermerkt'));
}

/** Send a message to a caretaker and record the outcome on the caretaker. */
export async function sendePush(b: BetreuerMeta, nutzlast: PushNutzlast): Promise<PushErgebnis> {
  if (!b.push) return { ok: false, grund: 'nicht_eingerichtet', httpStatus: null };
  const geheimnis = await resolveSecret(`db:${pushGeheimnisSchluessel(b.id)}`);
  if (!geheimnis) {
    const e = { ok: false, grund: 'kein_geheimnis', httpStatus: null };
    await vermerke(b.id, e);
    return e;
  }
  const koerper = JSON.stringify(pushNutzlastSchema.parse(nutzlast));
  let ergebnis: PushErgebnis;
  try {
    const host = new URL(b.push.url).hostname.replace(/^\[|\]$/g, '').toLowerCase();
    const { response } = await guardedFetch(
      b.push.url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Morfira-Push/1',
          'X-Morfira-Ereignis': nutzlast.art,
          'X-Morfira-Instanz': nutzlast.instanz,
          [PUSH_SIGNATUR_KOPF]: pushSignatur(geheimnis, koerper),
        },
        body: koerper,
        signal: AbortSignal.timeout(PUSH_ZEITGRENZE_MS),
      },
      { kind: 'public', noRedirect: true, ...(b.push.privat ? { allowHosts: [host] } : {}) }
    );
    await response.body?.cancel();
    ergebnis = response.ok
      ? { ok: true, grund: null, httpStatus: response.status }
      : { ok: false, grund: `http_${response.status}`, httpStatus: response.status };
  } catch (err) {
    ergebnis = { ok: false, grund: pushGrund(err), httpStatus: null };
  }
  await vermerke(b.id, ergebnis);
  return ergebnis;
}

function aktiv(b: BetreuerMeta, jetzt = Date.now()): boolean {
  return !!b.push && !b.revokedAt && !(b.expiresAt && Date.parse(b.expiresAt) <= jetzt);
}

/** All caretakers with push who may currently receive — empty if the module is off. */
async function empfaenger(): Promise<BetreuerMeta[]> {
  if (!(await isFeatureEnabled('betreuung'))) return [];
  return (await listBetreuer()).filter((b) => aktiv(b));
}

/** Pure: the head of every message. */
export function pushKopf(instanz: string, jetzt = new Date()) {
  return { format: PUSH_FORMAT, instanz, gesendetAm: jetzt.toISOString() } as const;
}

/** One round: status report to every caretaker with push. The report is created once for all. */
export async function pushRunde(): Promise<number> {
  const liste = await empfaenger();
  if (liste.length === 0) return 0;
  const bericht: Statusbericht = await erzeugeStatusbericht();
  const nutzlast: PushNutzlast = { ...pushKopf(bericht.instanz), art: 'status', bericht };
  await Promise.all(liste.map((b) => sendePush(b, nutzlast)));
  return liste.length;
}

/** An operations alarm goes out immediately — only its key and whether it applies or is resolved. */
export async function pushAlarm(key: string, zustand: 'aktiv' | 'behoben'): Promise<void> {
  const liste = await empfaenger();
  if (liste.length === 0) return;
  const nutzlast: PushNutzlast = {
    ...pushKopf(await instanzKennung()),
    art: 'alarm',
    alarm: { key, zustand },
  };
  if (!pushNutzlastSchema.safeParse(nutzlast).success) return; // a key outside the contract does not go out
  await Promise.all(liste.map((b) => sendePush(b, nutzlast)));
}

/**
 * Starts the clock and listens for operations alarms (`ops:alert`/`ops:resolved`, ADR 0047). Only from
 * `index.ts` — never in `createApp()` or tests.
 */
export function startBetreuungPush(): void {
  subscribeWorkflowEvents((e) => {
    if (e.name !== 'ops:alert' && e.name !== 'ops:resolved') return;
    const key = e.payload['key'];
    if (typeof key !== 'string') return;
    void pushAlarm(key, e.name === 'ops:alert' ? 'aktiv' : 'behoben').catch((err: unknown) =>
      logger.warn({ err }, 'Push: Alarm nicht gesendet')
    );
  });
  const runde = () =>
    void pushRunde().catch((err: unknown) => logger.warn({ err }, 'Push: Runde gescheitert'));
  setTimeout(runde, 60_000).unref();
  setInterval(runde, PUSH_TAKT_MS).unref();
}
