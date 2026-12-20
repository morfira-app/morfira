import type {
  BetreuerMeta,
  WartungFensterInput,
  WartungHandlung,
  WartungProtokollEintrag,
} from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { resolveSecret, setSecret } from '../secrets/service.js';
import { isBackupRunning, runBackup } from '../backup/service.js';
import { verwirfBetriebsCheckStand } from '../betriebs-check/index.js';
import { setzeAlarmEntprellungZurueck } from '../ops/alerts.js';
import { logger } from '../../logger.js';
import { erzeugeStatusbericht } from './statusbericht.js';
import { erzeugeSupportBundle } from './support-bundle.js';
import { legeAuftragAb } from './rueckweg.js';
import { neuesTotpGeheimnis, otpauthAdresse, pruefeTotp } from './totp.js';

/**
 * **Maintenance window** (ADR 0518) — interventions of a caretaker,
 * only if the customer allows it and only with a second factor.
 *
 * An action happens in this order: permission `wartung:act` (at the entrance) → second factor
 * set up → open window → action allowed in the window → TOTP code valid and **never used before**
 * (atomically: the time step is set only if it is newer than the last one) → execute. Every action,
 * even a rejected one, is in the log that the customer sees (BSI OPS.1.2.5 A20, DVO 2024/2690 6.7.2 h).
 */

export function totpSchluessel(id: number): string {
  return `betreuung.totp.${id}`;
}

/** Sets up the second factor (or replaces it). Secret and address come back exactly once. */
export async function richteTotpEin(
  b: BetreuerMeta,
  username: string
): Promise<{ geheimnis: string; otpauth: string }> {
  const geheimnis = neuesTotpGeheimnis();
  await setSecret(null, totpSchluessel(b.id), geheimnis, username);
  await pool.query(
    'UPDATE app.betreuer SET totp_eingerichtet_am = now(), totp_letzter_schritt = NULL WHERE id = $1',
    [b.id]
  );
  return { geheimnis, otpauth: otpauthAdresse(b.name, geheimnis) };
}

/** Opens a window; a still-open one of the same caretaker is closed in the process. */
export async function oeffneFenster(
  id: number,
  input: WartungFensterInput,
  username: string
): Promise<void> {
  await schliesseFenster(id, username);
  await pool.query(
    `INSERT INTO app.betreuer_fenster (betreuer_id, zweck, handlungen, geoeffnet_von, endet_am)
     VALUES ($1, $2, $3::jsonb, $4, now() + ($5::int * interval '1 hour'))`,
    [id, input.zweck, JSON.stringify([...new Set(input.handlungen)]), username, input.stunden]
  );
}

export async function schliesseFenster(id: number, username: string): Promise<number> {
  const r = await pool.query(
    `UPDATE app.betreuer_fenster SET geschlossen_am = now(), geschlossen_von = $2
      WHERE betreuer_id = $1 AND geschlossen_am IS NULL AND endet_am > now()`,
    [id, username]
  );
  return r.rowCount ?? 0;
}

export async function wartungProtokoll(id: number): Promise<WartungProtokollEintrag[]> {
  const { rows } = await pool.query<{
    am: Date;
    handlung: string;
    ok: boolean;
    grund: string | null;
  }>(
    `SELECT am, handlung, ok, grund FROM app.betreuer_handlung
      WHERE betreuer_id = $1 ORDER BY am DESC, id DESC LIMIT 50`,
    [id]
  );
  return rows.map((r) => ({
    am: r.am.toISOString(),
    handlung: r.handlung,
    ok: r.ok,
    grund: r.grund,
  }));
}

/** What an action does — one entry per action, no branch in the flow. */
const AUSFUEHRUNG: Record<
  WartungHandlung,
  (b: BetreuerMeta) => Promise<{ ok: true; ergebnis: unknown } | { ok: false; grund: string }>
> = {
  sicherung: async (b) => {
    if (isBackupRunning()) return { ok: false, grund: 'laeuft_schon' };
    void runBackup(`betreuer:${b.name}`).catch((err: unknown) =>
      logger.warn({ err, betreuer: b.id }, 'Wartung: Sicherung gescheitert')
    );
    return { ok: true, ergebnis: { gestartet: true } };
  },
  betriebsCheck: async () => {
    verwirfBetriebsCheckStand();
    return { ok: true, ergebnis: await erzeugeStatusbericht() };
  },
  bundleProtokolle: async () => ({ ok: true, ergebnis: await erzeugeSupportBundle('protokolle') }),
  alarmeZuruecksetzen: async () => ({
    ok: true,
    ergebnis: { zurueckgesetzt: await setzeAlarmEntprellungZurueck() },
  }),
  // Via the return path to the host (ADR 0519): requested, not executed — the host timer picks up the
  // job within a minute and reports the result as host message `auftrag-neustart`.
  neustart: async (b) => {
    const a = await legeAuftragAb('neustart', `betreuer:${b.name}`);
    return a.ok ? { ok: true, ergebnis: { auftrag: a.kennung } } : a;
  },
};

/** HTTP-Status je Ablehnung. */
export const WARTUNG_STATUS: Record<string, number> = {
  kein_faktor: 403,
  kein_fenster: 403,
  nicht_erlaubt: 403,
  code: 401,
  laeuft_schon: 409,
  rueckweg_fehlt: 409,
};

async function protokolliere(
  b: BetreuerMeta,
  fensterId: number | null,
  handlung: string,
  ok: boolean,
  grund: string | null
): Promise<void> {
  await pool.query(
    `INSERT INTO app.betreuer_handlung (betreuer_id, fenster_id, handlung, ok, grund)
     VALUES ($1, $2, $3, $4, $5)`,
    [b.id, fensterId, handlung, ok, grund]
  );
}

export type WartungErgebnis = { ok: true; ergebnis: unknown } | { ok: false; grund: string };

/** Checks and executes an action; every decision is in the log. */
export async function fuehreHandlungAus(
  b: BetreuerMeta,
  handlung: WartungHandlung,
  code: string,
  jetzt = Date.now()
): Promise<WartungErgebnis> {
  const fenster = b.wartung?.fenster ?? null;
  const ablehnen = async (grund: string): Promise<WartungErgebnis> => {
    await protokolliere(b, fenster?.id ?? null, handlung, false, grund);
    return { ok: false, grund };
  };
  if (!b.wartung?.totpEingerichtet) return ablehnen('kein_faktor');
  if (!fenster) return ablehnen('kein_fenster');
  if (!fenster.handlungen.includes(handlung)) return ablehnen('nicht_erlaubt');

  const geheimnis = await resolveSecret(`db:${totpSchluessel(b.id)}`);
  const { rows } = await pool.query<{ totp_letzter_schritt: string | null }>(
    'SELECT totp_letzter_schritt FROM app.betreuer WHERE id = $1',
    [b.id]
  );
  const letzter = rows[0]?.totp_letzter_schritt;
  const schritt = geheimnis
    ? pruefeTotp(
        code,
        geheimnis,
        jetzt,
        letzter === null || letzter === undefined ? null : Number(letzter)
      )
    : null;
  if (schritt === null) return ablehnen('code');
  // Atomic: two requests with the same code — only one sets the step.
  const gesetzt = await pool.query(
    `UPDATE app.betreuer SET totp_letzter_schritt = $2
      WHERE id = $1 AND (totp_letzter_schritt IS NULL OR totp_letzter_schritt < $2)`,
    [b.id, schritt]
  );
  if ((gesetzt.rowCount ?? 0) === 0) return ablehnen('code');

  const e = await AUSFUEHRUNG[handlung](b);
  await protokolliere(b, fenster.id, handlung, e.ok, e.ok ? null : e.grund);
  return e;
}
