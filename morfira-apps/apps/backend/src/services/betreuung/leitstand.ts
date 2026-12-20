import { randomBytes } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

import {
  LEITSTAND_TOKEN_PRAEFIX,
  LEITSTAND_VERALTET_MINUTEN,
  LEITSTAND_ZEITFENSTER_MINUTEN,
  PUSH_SIGNATUR_KOPF,
  pushNutzlastSchema,
  statusberichtSchema,
  type CreateLeitstandInput,
  type LeitstandInstanzDetail,
  type LeitstandInstanzMeta,
  type LeitstandZustand,
  type PluginStatus,
  type PushNutzlast,
  type Statusbericht,
  type WebhookSignature,
} from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { hashToken } from '../../mcp/client.js';
import { deleteSecret, resolveSecret, setSecret } from '../secrets/service.js';
import { pruefeWebhookSignatur } from '../actions/webhook-signatur.js';

/**
 * **The control center** (ADR 0517) — receives the push messages
 * (ADR 0516) of the cared-for instances and keeps the latest state per instance.
 *
 * What a message must pass is checked by the server, not by a configuration:
 *
 * 1. **Token** (stored only as a hash) → exactly one entry, not revoked.
 * 2. **Signature** over the raw body with the secret of **this** entry — the same check as
 *    the webhook intake (ADR 0441), in the GitHub form.
 * 3. **Contract**: the payload matches `pushNutzlastSchema` (strict).
 * 4. **Time window**: `gesendetAm` at most ten minutes away from its own clock.
 * 5. **Replay**: `gesendetAm` newer than the last accepted message.
 * 6. **Binding**: the first valid message fixes the instance identifier; afterwards only that one.
 *
 * The sender gets a rejection only as a code; the control center sees the reason on the entry.
 */

export function leitstandGeheimnisSchluessel(id: number): string {
  return `leitstand.${id}`;
}

/** The signature the push sends — as a declaration for the shared check. */
const SIGNATUR: WebhookSignature = {
  method: 'hmac_sha256',
  header: PUSH_SIGNATUR_KOPF,
  prefix: 'sha256=',
  encoding: 'hex',
  // Not resolved: the secret comes from storage per entry.
  secretRef: '${secret:db:leitstand}',
};

const SPALTEN =
  'id, name, kontakt, angelegt_von, created_at, revoked_at, instanz_kennung, zuletzt_am, meldungen, ' +
  'status, status_code, bericht, bericht_am, alarme, abgelehnt_am, abgelehnt_grund';

const PLUGIN: readonly PluginStatus[] = ['OK', 'WARNING', 'CRITICAL', 'UNKNOWN'];

/** Pure: the state of an entry — silence weighs like a critical finding. */
export function leitstandZustand(
  z: { revokedAt: string | null; zuletztAm: string | null; status: PluginStatus | null },
  jetzt = Date.now()
): LeitstandZustand {
  if (z.revokedAt) return 'widerrufen';
  if (!z.zuletztAm) return 'wartet';
  if (jetzt - Date.parse(z.zuletztAm) > LEITSTAND_VERALTET_MINUTEN * 60_000) return 'veraltet';
  return z.status ?? 'UNKNOWN';
}

/** Pure: the open checks of a report, must-have items first. */
export function offenePunkte(b: Statusbericht | null): string[] {
  if (!b) return [];
  const offen = b.pruefungen.filter((p) => p.status !== 'ok' && p.schwere !== 'info');
  const muss = offen.filter((p) => p.schwere === 'muss' && p.status === 'todo');
  return [...muss, ...offen.filter((p) => !muss.includes(p))].map((p) => p.key);
}

function toDetail(row: Record<string, unknown>, jetzt = Date.now()): LeitstandInstanzDetail {
  const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : null);
  const geparst = statusberichtSchema.safeParse(row['bericht']);
  const bericht = geparst.success ? geparst.data : null;
  const status = PLUGIN.includes(row['status'] as PluginStatus)
    ? (row['status'] as PluginStatus)
    : null;
  const alarme = Array.isArray(row['alarme'])
    ? (row['alarme'] as unknown[]).filter((a): a is string => typeof a === 'string')
    : [];
  const basis = {
    revokedAt: iso(row['revoked_at']),
    zuletztAm: iso(row['zuletzt_am']),
    status,
  };
  return {
    id: row['id'] as number,
    name: row['name'] as string,
    kontakt: (row['kontakt'] as string | null) ?? null,
    angelegtVon: row['angelegt_von'] as string,
    createdAt: iso(row['created_at']) ?? '',
    ...basis,
    instanzKennung: (row['instanz_kennung'] as string | null) ?? null,
    meldungen: Number(row['meldungen'] ?? 0),
    zustand: leitstandZustand(basis, jetzt),
    version: bericht?.version.software ?? null,
    offen: offenePunkte(bericht),
    alarme: [...new Set([...(bericht?.alarme ?? []), ...alarme])],
    abgelehntAm: iso(row['abgelehnt_am']),
    abgelehntGrund: (row['abgelehnt_grund'] as string | null) ?? null,
    bericht,
    berichtAm: iso(row['bericht_am']),
  };
}

function ohneBericht(d: LeitstandInstanzDetail): LeitstandInstanzMeta {
  // The overview does not carry the report — it can be large and comes individually (`getLeitstand`).
  const { bericht, berichtAm, ...meta } = d;
  void bericht;
  void berichtAm;
  return meta;
}

/** Ranking of the overview: what needs action comes first. */
const RANG: Record<LeitstandZustand, number> = {
  CRITICAL: 0,
  veraltet: 1,
  UNKNOWN: 2,
  WARNING: 3,
  wartet: 4,
  OK: 5,
  widerrufen: 6,
};

export async function listLeitstand(): Promise<LeitstandInstanzMeta[]> {
  const { rows } = await pool.query(`SELECT ${SPALTEN} FROM app.leitstand_instanz`);
  return rows
    .map((r) => ohneBericht(toDetail(r as Record<string, unknown>)))
    .sort((a, b) => RANG[a.zustand] - RANG[b.zustand] || a.name.localeCompare(b.name));
}

export async function getLeitstand(id: number): Promise<LeitstandInstanzDetail | null> {
  const { rows } = await pool.query(`SELECT ${SPALTEN} FROM app.leitstand_instanz WHERE id = $1`, [
    id,
  ]);
  return rows[0] ? toDetail(rows[0] as Record<string, unknown>) : null;
}

/** Creates an entry; token and secret come back **exactly once**. */
export async function createLeitstand(
  input: CreateLeitstandInput,
  angelegtVon: string
): Promise<{ eintrag: LeitstandInstanzMeta; token: string; geheimnis: string }> {
  const token = `${LEITSTAND_TOKEN_PRAEFIX}${randomBytes(32).toString('base64url')}`;
  const geheimnis = randomBytes(32).toString('base64url');
  const { rows } = await pool.query(
    `INSERT INTO app.leitstand_instanz (name, kontakt, token_hash, angelegt_von)
     VALUES ($1, $2, $3, $4) RETURNING ${SPALTEN}`,
    [input.name, input.kontakt ?? null, hashToken(token), angelegtVon]
  );
  const eintrag = ohneBericht(toDetail(rows[0] as Record<string, unknown>));
  try {
    await setSecret(null, leitstandGeheimnisSchluessel(eintrag.id), geheimnis, angelegtVon);
  } catch (err) {
    // Without a secret no entry — otherwise there would be one that rejects every message.
    await pool.query('DELETE FROM app.leitstand_instanz WHERE id = $1', [eintrag.id]);
    throw err;
  }
  return { eintrag, token, geheimnis };
}

/** Revokes an entry: token worthless, secret deleted, the latest state stays visible. */
export async function revokeLeitstand(id: number): Promise<LeitstandInstanzMeta | null> {
  const { rows } = await pool.query(
    `UPDATE app.leitstand_instanz
        SET revoked_at = now(), token_hash = 'revoked:' || id || ':' || token_hash
      WHERE id = $1 AND revoked_at IS NULL RETURNING ${SPALTEN}`,
    [id]
  );
  if (!rows[0]) return null;
  await deleteSecret(null, leitstandGeheimnisSchluessel(id));
  return ohneBericht(toDetail(rows[0] as Record<string, unknown>));
}

export type LeitstandAblehnung =
  | 'unbekannt'
  | 'signatur'
  | 'vertrag'
  | 'zeitfenster'
  | 'wiederholung'
  | 'andere_instanz';

/** HTTP status per rejection — the counterpart should tell “wrongly signed” from “too old”. */
export const ABLEHNUNG_STATUS: Record<LeitstandAblehnung, number> = {
  unbekannt: 404,
  signatur: 401,
  vertrag: 422,
  zeitfenster: 409,
  wiederholung: 409,
  andere_instanz: 409,
};

export type EingangsErgebnis =
  | { ok: true; art: PushNutzlast['art'] }
  | { ok: false; grund: LeitstandAblehnung };

/** Pure: time window and replay of an already signature-checked message. */
export function pruefeZeit(
  gesendetAm: string,
  zuletztGesendetAm: string | null,
  jetzt = Date.now()
): LeitstandAblehnung | null {
  const t = Date.parse(gesendetAm);
  if (!Number.isFinite(t) || Math.abs(jetzt - t) > LEITSTAND_ZEITFENSTER_MINUTEN * 60_000) {
    return 'zeitfenster';
  }
  if (zuletztGesendetAm && t <= Date.parse(zuletztGesendetAm)) return 'wiederholung';
  return null;
}

async function vermerkeAblehnung(id: number, grund: LeitstandAblehnung): Promise<void> {
  await pool.query(
    'UPDATE app.leitstand_instanz SET abgelehnt_am = now(), abgelehnt_grund = $2 WHERE id = $1',
    [id, grund]
  );
}

/** Accepts a message (or rejects it with a reason) and keeps the latest state. */
export async function empfangeMeldung(
  token: string,
  roh: Buffer,
  headers: IncomingHttpHeaders,
  jetzt = Date.now()
): Promise<EingangsErgebnis> {
  if (!token.startsWith(LEITSTAND_TOKEN_PRAEFIX)) return { ok: false, grund: 'unbekannt' };
  const { rows } = await pool.query<{
    id: number;
    instanz_kennung: string | null;
    zuletzt_gesendet_am: Date | null;
    alarme: unknown;
  }>(
    `SELECT id, instanz_kennung, zuletzt_gesendet_am, alarme FROM app.leitstand_instanz
      WHERE token_hash = $1 AND revoked_at IS NULL`,
    [hashToken(token)]
  );
  const e = rows[0];
  if (!e) return { ok: false, grund: 'unbekannt' };

  const ablehnen = async (grund: LeitstandAblehnung): Promise<EingangsErgebnis> => {
    await vermerkeAblehnung(e.id, grund);
    return { ok: false, grund };
  };

  const geheimnis = await resolveSecret(`db:${leitstandGeheimnisSchluessel(e.id)}`);
  const signatur = pruefeWebhookSignatur(SIGNATUR, {
    rawBody: roh,
    headers,
    secret: geheimnis,
    nowSeconds: Math.floor(jetzt / 1000),
  });
  if (!signatur.ok) return ablehnen('signatur');

  let roheDaten: unknown;
  try {
    roheDaten = JSON.parse(roh.toString('utf8'));
  } catch {
    return ablehnen('vertrag');
  }
  const geparst = pushNutzlastSchema.safeParse(roheDaten);
  if (!geparst.success) return ablehnen('vertrag');
  const m = geparst.data;

  const zeit = pruefeZeit(
    m.gesendetAm,
    e.zuletzt_gesendet_am ? e.zuletzt_gesendet_am.toISOString() : null,
    jetzt
  );
  if (zeit) return ablehnen(zeit);
  if (e.instanz_kennung && e.instanz_kennung !== m.instanz) return ablehnen('andere_instanz');

  const alarme = new Set(
    Array.isArray(e.alarme)
      ? (e.alarme as unknown[]).filter((a): a is string => typeof a === 'string')
      : []
  );
  if (m.art === 'alarm') {
    if (m.alarm.zustand === 'aktiv') alarme.add(m.alarm.key);
    else alarme.delete(m.alarm.key);
    await pool.query(
      `UPDATE app.leitstand_instanz
          SET instanz_kennung = $2, zuletzt_am = now(), zuletzt_gesendet_am = $3,
              meldungen = meldungen + 1, alarme = $4::jsonb
        WHERE id = $1`,
      [e.id, m.instanz, m.gesendetAm, JSON.stringify([...alarme])]
    );
    return { ok: true, art: m.art };
  }
  // A report replaces the state: its alarm list is the valid one, individually reported alarms are absorbed into it.
  await pool.query(
    `UPDATE app.leitstand_instanz
        SET instanz_kennung = $2, zuletzt_am = now(), zuletzt_gesendet_am = $3, meldungen = meldungen + 1,
            status = $4, status_code = $5, bericht = $6::jsonb, bericht_am = $3, alarme = '[]'::jsonb
      WHERE id = $1`,
    [
      e.id,
      m.instanz,
      m.gesendetAm,
      m.bericht.status,
      m.bericht.statusCode,
      JSON.stringify(m.bericht),
    ]
  );
  return { ok: true, art: m.art };
}
