import { randomBytes } from 'node:crypto';

import {
  BETREUER_SCOPES,
  BETREUER_TOKEN_PRAEFIX,
  type BetreuerMeta,
  WARTUNG_HANDLUNGEN,
  type BetreuerScope,
  type CreateBetreuerInput,
  type WartungFenster,
  type WartungHandlung,
} from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { hashToken } from '../../mcp/client.js';
import { logger } from '../../logger.js';

/**
 * **Caretakers of the instance** (ADR 0514, migration 293) — who may query the status report (ADR 0513).
 *
 * Same design as the MCP accesses (ADR 0063): the token is created once, shown once and afterwards
 * kept only as a SHA-256 hash; a lost token is replaced, not recovered. A
 * database dump therefore contains no valid access.
 */

const SPALTEN =
  'id, name, kontakt, scopes, expires_at, angelegt_von, created_at, last_used_at, abrufe, revoked_at, ' +
  'push_url, push_privat, push_zuletzt_am, push_zuletzt_ok, push_zuletzt_grund, push_fehler_in_folge, ' +
  'totp_eingerichtet_am, ' +
  // The currently open maintenance window (ADR 0518) — at most one, the most recent.
  '(SELECT row_to_json(f) FROM app.betreuer_fenster f WHERE f.betreuer_id = betreuer.id ' +
  'AND f.geschlossen_am IS NULL AND f.endet_am > now() ORDER BY f.id DESC LIMIT 1) AS offenes_fenster';

function istScope(s: unknown): s is BetreuerScope {
  return (BETREUER_SCOPES as readonly unknown[]).includes(s);
}

function toMeta(row: Record<string, unknown>): BetreuerMeta {
  const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : null);
  return {
    id: row['id'] as number,
    name: row['name'] as string,
    kontakt: (row['kontakt'] as string | null) ?? null,
    scopes: (Array.isArray(row['scopes']) ? row['scopes'] : []).filter(istScope),
    expiresAt: iso(row['expires_at']),
    angelegtVon: row['angelegt_von'] as string,
    createdAt: iso(row['created_at']) ?? '',
    lastUsedAt: iso(row['last_used_at']),
    abrufe: Number(row['abrufe'] ?? 0),
    revokedAt: iso(row['revoked_at']),
    push:
      typeof row['push_url'] === 'string' && row['push_url']
        ? {
            url: row['push_url'],
            privat: row['push_privat'] === true,
            zuletztAm: iso(row['push_zuletzt_am']),
            zuletztOk: typeof row['push_zuletzt_ok'] === 'boolean' ? row['push_zuletzt_ok'] : null,
            grund: (row['push_zuletzt_grund'] as string | null) ?? null,
            fehlerInFolge: Number(row['push_fehler_in_folge'] ?? 0),
          }
        : null,
    wartung: (Array.isArray(row['scopes']) ? row['scopes'] : []).includes('wartung:act')
      ? {
          totpEingerichtet: row['totp_eingerichtet_am'] instanceof Date,
          fenster: fensterAus(row['offenes_fenster']),
        }
      : null,
  };
}

/** The open window from `row_to_json` — points in time arrive there as text. */
function fensterAus(v: unknown): WartungFenster | null {
  if (!v || typeof v !== 'object') return null;
  const f = v as Record<string, unknown>;
  const iso = (x: unknown) => (typeof x === 'string' ? new Date(x).toISOString() : '');
  return {
    id: Number(f['id']),
    zweck: String(f['zweck'] ?? ''),
    handlungen: (Array.isArray(f['handlungen']) ? f['handlungen'] : []).filter(
      (h): h is WartungHandlung => (WARTUNG_HANDLUNGEN as readonly unknown[]).includes(h)
    ),
    geoeffnetVon: String(f['geoeffnet_von'] ?? ''),
    geoeffnetAm: iso(f['geoeffnet_am']),
    endetAm: iso(f['endet_am']),
  };
}

/** 256 bits, base64url, with a recognizable prefix (`mfb_…`). */
export function neuesBetreuerToken(): string {
  return `${BETREUER_TOKEN_PRAEFIX}${randomBytes(32).toString('base64url')}`;
}

/** All caretakers, revoked ones last — they stay visible so that the customer sees who it was. */
export async function listBetreuer(): Promise<BetreuerMeta[]> {
  const { rows } = await pool.query(
    `SELECT ${SPALTEN} FROM app.betreuer ORDER BY revoked_at NULLS FIRST, name`
  );
  return rows.map((r) => toMeta(r as Record<string, unknown>));
}

/** Creates a caretaker and returns the plaintext token **exactly once**. */
export async function createBetreuer(
  input: CreateBetreuerInput,
  angelegtVon: string
): Promise<{ betreuer: BetreuerMeta; token: string }> {
  const token = neuesBetreuerToken();
  const { rows } = await pool.query(
    `INSERT INTO app.betreuer (name, kontakt, token_hash, scopes, expires_at, angelegt_von)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6)
     RETURNING ${SPALTEN}`,
    [
      input.name,
      input.kontakt ?? null,
      hashToken(token),
      // Every caretaker has `status:read`; plus what the customer chose — without duplicates, in fixed order.
      JSON.stringify(
        BETREUER_SCOPES.filter((s) => s === 'status:read' || (input.scopes ?? []).includes(s))
      ),
      input.expiresAt ?? null,
      angelegtVon,
    ]
  );
  return { betreuer: toMeta(rows[0] as Record<string, unknown>), token };
}

/**
 * Revokes a caretaker. The hash is overwritten (as with the MCP accesses) so that the same
 * value never matches again; the row stays. `null` if it does not exist or is already revoked.
 */
export async function revokeBetreuer(id: number): Promise<BetreuerMeta | null> {
  const { rows } = await pool.query(
    `UPDATE app.betreuer
        SET revoked_at = now(), token_hash = 'revoked:' || id || ':' || token_hash
      WHERE id = $1 AND revoked_at IS NULL
      RETURNING ${SPALTEN}`,
    [id]
  );
  return rows[0] ? toMeta(rows[0] as Record<string, unknown>) : null;
}

/**
 * Resolves a token to a valid caretaker — not revoked, not expired. `null` otherwise;
 * the route then answers the same for every case (no hint whether the caretaker exists).
 */
export async function betreuerZumToken(token: string | null): Promise<BetreuerMeta | null> {
  if (!token || !token.startsWith(BETREUER_TOKEN_PRAEFIX)) return null;
  const { rows } = await pool.query(
    `SELECT ${SPALTEN} FROM app.betreuer
      WHERE token_hash = $1 AND revoked_at IS NULL
        AND (expires_at IS NULL OR expires_at > now())`,
    [hashToken(token)]
  );
  return rows[0] ? toMeta(rows[0] as Record<string, unknown>) : null;
}

/**
 * Counts a fetch and records the time — the page “Was sieht mein Betreuer?” (What does my caretaker see?) shows both.
 * Incidental: a counter that cannot write must not topple the answer.
 */
export function notiereAbruf(id: number): void {
  void pool
    .query('UPDATE app.betreuer SET abrufe = abrufe + 1, last_used_at = now() WHERE id = $1', [id])
    .catch((err: unknown) => {
      logger.warn({ err, betreuer: id }, 'Betreuer: Abruf konnte nicht gezählt werden');
    });
}
