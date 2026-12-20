import { randomBytes } from 'node:crypto';

import {
  BAU_HOECHSTENS_TAGE,
  PERSOENLICH_HOECHSTENS_TAGE,
  type CreatePersoenlicherZugangInput,
  mcpFachrolleConsistent,
  mcpScopesConsistent,
  type CreateMcpClientInput,
  type McpClientMeta,
  type UpdateMcpClientInput,
} from '@morfira/zod-schemas';

import { pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';
import { hashToken } from '../mcp/client.js';

/**
 * The two consistency rules of the scopes, as the English `message` of the error (ADR 0591) — the
 * German wording of the same rules stays in `@morfira/zod-schemas` for the form validation.
 */
const ACTIONS_NEED_APPS_EN =
  "The scope 'actions:invoke' only applies with explicitly chosen apps, not for all.";
const FACHROLLE_NUR_AKTIONEN_EN =
  "An access bound to a role carries only the scope 'actions:invoke' — tables and connectors are not tied to any page.";

/**
 * Management of MCP accesses (migration 106) — the operator side of the access layer.
 *
 * No business logic in the routes (rule 23): everything that makes up an access lives here,
 * so the route only validates and passes on.
 */

/**
 * Generates a token with 256 bits of entropy.
 *
 * Base64url instead of hex, because the same entropy fits in fewer characters and the value is
 * therefore easier to copy into a client configuration — and without special characters that would
 * have to be escaped in an Authorization header or a YAML file.
 */
function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/** What an access shows outward — one list for all queries. */
const SPALTEN =
  'id, name, scopes, app_ids, fachrolle, verantwortlich, besitzer, bauen_bis, alle_zeilen, is_active, expires_at, last_used_at, created_at, revoked_at';

function toMeta(row: Record<string, unknown>): McpClientMeta {
  const asIso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : null);
  return {
    id: row['id'] as number,
    name: row['name'] as string,
    scopes: (Array.isArray(row['scopes']) ? row['scopes'] : []) as McpClientMeta['scopes'],
    appIds: (Array.isArray(row['app_ids']) ? row['app_ids'] : []) as number[],
    fachrolle: (row['fachrolle'] as string | null) ?? null,
    verantwortlich: (row['verantwortlich'] as string | null) ?? null,
    besitzer: (row['besitzer'] as string | null) ?? null,
    bauenBis: asIso(row['bauen_bis']),
    alleZeilen: row['alle_zeilen'] === true,
    isActive: row['is_active'] as boolean,
    expiresAt: asIso(row['expires_at']),
    lastUsedAt: asIso(row['last_used_at']),
    createdAt: (asIso(row['created_at']) ?? '') as string,
    revokedAt: asIso(row['revoked_at']),
  };
}

/** All accesses, revoked ones last — they stay visible so that logs can be resolved. */
export async function listMcpClients(): Promise<McpClientMeta[]> {
  const { rows } = await pool.query(
    `SELECT ${SPALTEN}
     FROM app.mcp_client ORDER BY revoked_at NULLS FIRST, name`
  );
  return rows.map((r) => toMeta(r as Record<string, unknown>));
}

/**
 * Creates an access and returns the plaintext token **exactly once**.
 *
 * Afterwards only the hash exists; a lost token is not restored but replaced. That is the price for
 * a database dump containing no valid accesses.
 */
export async function createMcpClient(
  input: CreateMcpClientInput & { verantwortlich: string }
): Promise<{ client: McpClientMeta; token: string }> {
  const token = newToken();
  const { rows } = await pool.query(
    `INSERT INTO app.mcp_client (name, token_hash, scopes, app_ids, expires_at, fachrolle, verantwortlich,
                                 alle_zeilen)
     VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $6, $7, $8)
     RETURNING ${SPALTEN}`,
    [
      input.name,
      hashToken(token),
      JSON.stringify(input.scopes ?? []),
      JSON.stringify(input.appIds ?? []),
      input.expiresAt ?? null,
      input.fachrolle ?? null,
      input.verantwortlich,
      input.alleZeilen === true,
    ]
  );
  return { client: toMeta(rows[0] as Record<string, unknown>), token };
}

/** Changes permissions, scope or active state. The token stays untouched. */
export async function updateMcpClient(
  id: number,
  input: UpdateMcpClientInput
): Promise<McpClientMeta | null> {
  const sets: string[] = [];
  const values: unknown[] = [];
  const push = (fragment: string, value: unknown): void => {
    values.push(value);
    sets.push(fragment.replace('$n', `$${values.length}`));
  };
  if (input.scopes !== undefined) push('scopes = $n::jsonb', JSON.stringify(input.scopes));
  if (input.appIds !== undefined) push('app_ids = $n::jsonb', JSON.stringify(input.appIds));
  if (input.isActive !== undefined) push('is_active = $n', input.isActive);
  if (input.expiresAt !== undefined) push('expires_at = $n', input.expiresAt);
  if (input.fachrolle !== undefined) push('fachrolle = $n', input.fachrolle);
  if (input.alleZeilen !== undefined) push('alle_zeilen = $n', input.alleZeilen);
  // A personal access has no permissions of its own (ADR 0423): the admin can switch it on and
  // off or revoke it, but not rebuild it into a project access with scopes.
  if (Object.keys(input).some((k) => k !== 'isActive')) {
    const vorher = await getMcpClient(id);
    if (vorher?.besitzer) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        "A personal access carries its person's rights — only whether it is active can be changed."
      ).withMessageKey('serverErrors.servicesMcpClients.personalAccessOnlyActive');
    }
  }
  if (input.verantwortlich !== undefined) push('verantwortlich = $n', input.verantwortlich);
  if (sets.length === 0) return getMcpClient(id);
  // No active access without a human who vouches for it (ADR 0420, E7) — not even an
  // existing access that is switched back on. The database checks it too (migration 252); here
  // it comes with a message that says what is missing.
  if (input.isActive === true && input.verantwortlich === undefined) {
    const vorher = await getMcpClient(id);
    if (!vorher) return null;
    if (!vorher.verantwortlich) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'An access needs a responsible person before it becomes active.'
      ).withMessageKey('serverErrors.servicesMcpClients.needsResponsible');
    }
  }
  // The rule from creation also applies when changing (ADR 0254): whoever adds `actions:invoke`
  // or empties the apps to “all” is checked against the state that applies afterwards — not against
  // the half that is in the body.
  if (input.scopes !== undefined || input.appIds !== undefined || input.fachrolle !== undefined) {
    const vorher = await getMcpClient(id);
    if (!vorher) return null;
    const scopes = input.scopes ?? vorher.scopes;
    if (!mcpScopesConsistent(scopes, input.appIds ?? vorher.appIds)) {
      throw new AppError(400, 'VALIDATION_ERROR', ACTIONS_NEED_APPS_EN).withMessageKey(
        'serverErrors.mcpClientsRollen.actionsNeedApps'
      );
    }
    // The same rule for the binding (ADR 0331) — against the state that applies afterwards.
    const fachrolle = input.fachrolle !== undefined ? input.fachrolle : vorher.fachrolle;
    if (!mcpFachrolleConsistent(scopes, fachrolle)) {
      throw new AppError(400, 'VALIDATION_ERROR', FACHROLLE_NUR_AKTIONEN_EN).withMessageKey(
        'serverErrors.mcpClientsRollen.roleOnlyActions'
      );
    }
  }
  values.push(id);
  const { rows } = await pool.query(
    `UPDATE app.mcp_client SET ${sets.join(', ')} WHERE id = $${values.length} AND revoked_at IS NULL
     RETURNING ${SPALTEN}`,
    values
  );
  return rows[0] ? toMeta(rows[0] as Record<string, unknown>) : null;
}

export async function getMcpClient(id: number): Promise<McpClientMeta | null> {
  const { rows } = await pool.query(
    `SELECT ${SPALTEN}
     FROM app.mcp_client WHERE id = $1`,
    [id]
  );
  return rows[0] ? toMeta(rows[0] as Record<string, unknown>) : null;
}

/**
 * Revokes an access — soft delete, not DELETE.
 *
 * The entry stays so that `mcp:<name>` remains resolvable in old audit lines. A log whose author
 * has vanished no longer answers the question it was written for. The hash is overwritten in the
 * process: a revoked token must not become valid again even if someone resets `revoked_at` later.
 */
export async function revokeMcpClient(id: number): Promise<boolean> {
  const { rowCount } = await pool.query(
    `UPDATE app.mcp_client
     SET revoked_at = now(), is_active = false, token_hash = 'revoked:' || id || ':' || token_hash
     WHERE id = $1 AND revoked_at IS NULL`,
    [id]
  );
  return (rowCount ?? 0) > 0;
}

// ── Personal accesses (ADR 0423) ────────────────────────────────────────────────────────────────

/**
 * Creates a person's access for their own agent (E17). No scopes, no business role: it carries the
 * person's permissions on every call (`mcp/person.ts`). Lifetime at most 90 days (E18) — the
 * database checks the same (migration 254). The token comes back **exactly once**.
 */
export async function createPersoenlicherZugang(
  person: string,
  input: CreatePersoenlicherZugangInput,
  /**
   * From an OAuth consent (ADR 0426): the access then has **no** fixed token — sign-in happens
   * only via the client's access tokens. The stored value is a placeholder that can never be a hash
   * (no SHA-256 hex), so it matches no bearer token.
   */
  opts: { oauthClientId?: string } = {}
): Promise<{ client: McpClientMeta; token: string }> {
  const tage = Math.min(input.tage, PERSOENLICH_HOECHSTENS_TAGE);
  // The build grant (ADR 0427) runs at most 7 days, never longer than the access. Whether the person
  // may get it (admin in their session, switch on) is checked by the caller — `bauFreigabePruefen`.
  const bauTage = input.bauen ? Math.min(tage, BAU_HOECHSTENS_TAGE) : null;
  const token = newToken();
  const tokenHash = opts.oauthClientId ? `oauth:${newToken()}` : hashToken(token);
  const { rows } = await pool.query(
    `INSERT INTO app.mcp_client
       (name, token_hash, scopes, app_ids, expires_at, verantwortlich, besitzer, oauth_client_id,
        bauen_bis)
     VALUES ($1, $2, '[]'::jsonb, $3::jsonb, now() + make_interval(days => $4), $5, $5, $6,
        CASE WHEN $7::int IS NULL THEN NULL ELSE now() + make_interval(days => $7::int) END)
     RETURNING ${SPALTEN}`,
    [
      input.name,
      tokenHash,
      JSON.stringify(input.appIds ?? []),
      tage,
      person,
      opts.oauthClientId ?? null,
      bauTage,
    ]
  );
  return { client: toMeta(rows[0] as Record<string, unknown>), token };
}

/** One's own personal accesses — open ones first, those revoked in the last 30 days after. */
export async function listPersoenlicheZugaenge(person: string): Promise<McpClientMeta[]> {
  const { rows } = await pool.query(
    `SELECT ${SPALTEN} FROM app.mcp_client
      WHERE besitzer = $1 AND (revoked_at IS NULL OR revoked_at > now() - interval '30 days')
      ORDER BY revoked_at NULLS FIRST, created_at DESC`,
    [person]
  );
  return rows.map((r) => toMeta(r as Record<string, unknown>));
}

/**
 * Revokes **all** open personal accesses of a person — on account deletion (ADR 0570).
 * Like every revocation it overwrites the hash; a later account with the same name revives nothing.
 */
export async function widerrufeZugaengeVon(person: string): Promise<number> {
  const { rowCount } = await pool.query(
    `UPDATE app.mcp_client
     SET revoked_at = now(), is_active = false, token_hash = 'revoked:' || id || ':' || token_hash
     WHERE besitzer = $1 AND revoked_at IS NULL`,
    [person]
  );
  return rowCount ?? 0;
}

/** Revokes one's own access. A foreign one answers like a nonexistent one. */
export async function revokePersoenlicherZugang(person: string, id: number): Promise<boolean> {
  const { rowCount } = await pool.query(
    `UPDATE app.mcp_client
     SET revoked_at = now(), is_active = false, token_hash = 'revoked:' || id || ':' || token_hash
     WHERE id = $1 AND besitzer = $2 AND revoked_at IS NULL`,
    [id, person]
  );
  return (rowCount ?? 0) > 0;
}
