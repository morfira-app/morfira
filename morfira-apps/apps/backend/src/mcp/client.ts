import { createHash, timingSafeEqual } from 'node:crypto';

import { config } from '../config.js';
import { pool } from '../db/pool.js';
import { ASSISTENT_SCOPES, PERSOENLICHE_SCOPES } from '@morfira/zod-schemas';

import { isUserSessionRevoked } from '../services/auth/revoked-tokens.js';
import { assistentRuht } from '../services/assistent-zugang.js';
import { wortlautOhneZusatz } from '../services/assistent-gespraech.js';
import {
  assistentErlaubt,
  bauenErlaubt,
  betreiber,
  persoenlicheZugaengeErlaubt,
} from '../services/instance-settings.js';

/**
 * **Who** calls an MCP tool — the identity behind the token (mig. 106).
 *
 * Until now the MCP endpoint sat behind exactly one env token: a call was "authorized" or
 * not, the server knew no more. That made it impossible to log who had read, or to
 * revoke a single account. An `McpClient` answers both — it travels as a
 * **parameter** through the tool handlers (no process-local state: the guardrail from
 * CLAUDE.md applies here too, and a request scope would be the weaker promise in a stateless
 * MCP transport anyway).
 */
export interface McpClient {
  /** DB row; `null` for the suite-internal house key, which has no row. */
  id: number | null;
  /** Readable name — ends up as `mcp:<name>` in the audit log. */
  name: string;
  /** Permitted operations, e.g. `records:read`. Empty = none. */
  scopes: string[];
  /** Positive list of app IDs; empty = all apps with `AGENT_TOOLS_ENABLED`. */
  appIds: number[];
  /**
   * Bound to this app-defined role (ADR 0331, E10b): per app only the actions of the pages it
   * sees, up to its level. `null` = like an editor of all pages (the default).
   */
  fachrolle: string | null;
  /**
   * The human who vouches for this account (ADR 0420, E7) — they appear in the record of every change
   * the account triggers. For the house key the operator of the instance; `null` only for accounts from
   * before, whose changes are then counted as a gap.
   */
  verantwortlich: string | null;
  /**
   * Personal account (ADR 0423, A4): this person's agent. It has no rights of its own — on every
   * call what the person may do today applies (`mcp/person.ts`), never as admin. `null` for a
   * project's account and for the house key.
   */
  person: string | null;
  /**
   * Account **on behalf of someone** (ADR 0546): Core holds it, and on each call names the person for whom
   * its run is running — then they are in {@link person}, and what they may do applies. **Without a person**
   * (`person === null`) it is good only for discovering the tools: the route then lets no
   * tool call through, and `resolveOptInApp` gives it no app.
   */
  imAuftrag?: true;
  /**
   * What the run knows about itself in Core (ADR 0562, Core ADR-104) — only for the account on behalf of someone, from the
   * headers of Core, never from the model's arguments: the wording with which the person started the run,
   * and why the run is tainted (Core ADR-102).
   */
  lauf?: { auftrag: string | null; befleckt: string[]; runId?: string | null };
  /**
   * Build approval (ADR 0427, E30): this person's agent may build structure (`mcp/build-tools.ts`).
   * Only for a personal account with a valid approval and the switch `mcp.bauen` — otherwise the
   * field is missing, and no build tool is offered.
   */
  bauen?: true;
  /**
   * “All rows” (ADR 0627, decision E9): an access without a person reads a protected table only with
   * this, given by the instance admin. Never for a person's agent — what that person sees applies.
   */
  alleZeilen?: true;
}

/**
 * Under this name an account appears in audit, run and history: name **and** ID — names are
 * not unique. One spelling for all logs (ADR 0420, E9); before, reading was under
 * `mcp:<name>`, the action under `mcp:<name>#<id>`, and a search for one did not find the other.
 */
export function mcpTraeger(client: Pick<McpClient, 'name' | 'id'>): string {
  return `mcp:${client.name}#${client.id ?? 0}`;
}

/** Scope names as constants — a typo should not silently lead to "no access". */
export const SCOPE_RECORDS_READ = 'records:read';
export const SCOPE_CONNECTORS_READ = 'connectors:read';
export const SCOPE_SOURCES_READ = 'sources:read';
/**
 * Writing. Deliberately **not** to be granted to foreign accounts:
 * complex write actions go through the action engine with approval, and a caller
 * outside the house has no business there. The scope exists so that the
 * suite-internal path (P6) keeps running unchanged — and so that the door later opens deliberately,
 * not accidentally.
 */
export const SCOPE_RECORDS_WRITE = 'records:write';
/**
 * Trigger the pages' actions (ADR 0254): only what a
 * page offers, only pure data actions, each reversible. Applies only with explicitly
 * chosen apps (`mcpScopesConsistent`).
 */
export const SCOPE_ACTIONS_INVOKE = 'actions:invoke';

/** All scopes — the list that the administration validates against. */
export const ALL_SCOPES = [
  SCOPE_SOURCES_READ,
  SCOPE_RECORDS_READ,
  SCOPE_CONNECTORS_READ,
  SCOPE_RECORDS_WRITE,
  SCOPE_ACTIONS_INVOKE,
] as const;

/**
 * The suite-internal account (P6) — the deliberately set house key. It carries what it carried before
 * ADR 0254, but **not** `actions:invoke`: a new write permission does not silently get added to
 * a key that sits in an env file and has no apps positive list.
 */
const INTERNAL_SCOPES: string[] = ALL_SCOPES.filter((s) => s !== SCOPE_ACTIONS_INVOKE);

/** SHA-256 hex — the same form as Core's `api_keys.key_hash`, so that the suite has one pattern. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Extracts the bearer token from the Authorization header; `null` if there is none. */
function bearer(header: string | undefined): string | null {
  if (!header || !header.toLowerCase().startsWith('bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

/**
 * Updates `last_used_at` — the one number that reveals whether an account is still needed.
 *
 * Deliberately coarse (at most once per minute per account) and as a pure WHERE condition: a
 * write on **every** read made the row the bottleneck, and throttling in
 * process memory would be exactly the process-local state that the guardrail forbids.
 * Fire-and-forget: a failed timestamp must not topple the response.
 */
function touch(id: number): void {
  void pool
    .query(
      `UPDATE app.mcp_client SET last_used_at = now()
       WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')`,
      [id]
    )
    .catch((err: unknown) => {
      console.warn('MCP: last_used_at konnte nicht fortgeschrieben werden', err);
    });
}

/**
 * Resolves the Authorization header to an account — the **one** entrance that no tool can
 * bypass (the route passes the result to `buildAppsMcpServer`).
 *
 * Two paths, deliberately in this order: first the suite-internal house key from the
 * env seam (otherwise the changeover would tear off the Core→Apps path), then the accounts from the database.
 * `null` always means 401 — the route does not distinguish *why*, so that a foreign caller
 * does not learn whether a token exists, has expired or has been revoked.
 */
export async function resolveMcpClient(
  authHeader: string | undefined,
  opts: { viaProxy?: boolean; endUser?: string | undefined; lauf?: McpClient['lauf'] } = {}
): Promise<McpClient | null> {
  const token = bearer(authHeader);
  if (!token) return null;

  // The house key is valid only in the Docker network (ADR 0254, review MCP N-1): since `/mcp` has been reachable
  // from outside via the frontend nginx, anyone who guesses it would otherwise get `records:write` for
  // all released apps. Whoever comes through the proxy carries `X-Forwarded-For` — nginx sets that
  // itself, the caller cannot remove it. Plus a minimum length and a comparison that does not reveal
  // the length.
  const internal = config.mcpToken;
  if (
    !opts.viaProxy &&
    internal &&
    internal.length >= MIN_INTERNAL_TOKEN &&
    timingSafeEquals(token, internal)
  ) {
    return {
      id: null,
      name: 'suite-internal',
      scopes: INTERNAL_SCOPES,
      appIds: [],
      fachrolle: null,
      // The house key belongs to no human; the operator of the instance vouches for it.
      verantwortlich: await betreiber(),
      person: null,
    };
  }

  const hash = hashToken(token);
  const row = ((
    await pool.query(
      `SELECT id, name, scopes, app_ids, fachrolle, verantwortlich, besitzer, created_at, bauen_bis, im_auftrag,
              alle_zeilen FROM app.mcp_client
         WHERE token_hash = $1
           AND is_active = true
           AND revoked_at IS NULL
           AND (expires_at IS NULL OR expires_at > now())`,
      [hash]
    )
  ).rows[0] ??
    // An OAuth access token (ADR 0426): valid for one hour and always bound to a **personal**
    // account — its limits apply, and whoever revokes it also ends the token.
    (
      await pool.query(
        `SELECT c.id, c.name, c.scopes, c.app_ids, c.fachrolle, c.verantwortlich, c.besitzer, c.created_at,
                c.bauen_bis
           FROM app.oauth_token t JOIN app.mcp_client c ON c.id = t.zugang_id
          WHERE t.token_hash = $1 AND t.art = 'access' AND t.revoked_at IS NULL
            AND t.expires_at > now()
            AND c.besitzer IS NOT NULL AND c.is_active = true AND c.revoked_at IS NULL
            AND (c.expires_at IS NULL OR c.expires_at > now())`,
        [hash]
      )
    ).rows[0]) as
    | {
        id: number;
        name: string;
        scopes: unknown;
        app_ids: unknown;
        fachrolle: string | null;
        verantwortlich: string | null;
        besitzer: string | null;
        created_at: Date;
        bauen_bis?: Date | null;
        im_auftrag?: boolean;
        alle_zeilen?: boolean;
      }
    | undefined;
  if (!row) return null;

  if (row.im_auftrag) return imAuftrag(row, opts);

  const person = row.besitzer?.trim() || null;
  if (person && !(await persoenlichGueltig(person, row.created_at))) return null;

  touch(row.id);
  if (person) {
    // No rights of its own (ADR 0423): fixed tools, no app-defined role, the responsible party is the
    // person themselves. What they may do per app is recomputed by `mcp/person.ts` on every call.
    // Building (ADR 0427): only with its own, still running approval and its own switch — the
    // approval was set by an admin in their session, not by this call.
    const bauen =
      row.bauen_bis instanceof Date &&
      row.bauen_bis.getTime() > Date.now() &&
      (await bauenErlaubt());
    return {
      id: row.id,
      name: row.name,
      scopes: [...PERSOENLICHE_SCOPES],
      appIds: Array.isArray(row.app_ids) ? row.app_ids.map(Number).filter(Number.isFinite) : [],
      fachrolle: null,
      verantwortlich: person,
      person,
      ...(bauen ? { bauen: true as const } : {}),
    };
  }
  const fachrolle = row.fachrolle?.trim() || null;
  return {
    id: row.id,
    name: row.name,
    // `records:write` is carried only by the house key (review MCP S-29) — even if a row from
    // the time before the rule still names it. An account bound to an app-defined role carries only
    // `actions:invoke` (ADR 0331) — even if the row names more.
    scopes: Array.isArray(row.scopes)
      ? row.scopes
          .map(String)
          .filter((s) => s !== SCOPE_RECORDS_WRITE)
          .filter((s) => !fachrolle || s === SCOPE_ACTIONS_INVOKE)
      : [],
    appIds: Array.isArray(row.app_ids) ? row.app_ids.map(Number).filter(Number.isFinite) : [],
    fachrolle,
    verantwortlich: row.verantwortlich?.trim() || null,
    person: null,
    ...(row.alle_zeilen === true ? { alleZeilen: true as const } : {}),
  };
}

/** The person from `X-End-User` — Core sends it percent-encoded (Core ADR-094). */
export function personAusKopf(kopf: string | undefined): string | null {
  const roh = (kopf ?? '').trim();
  if (!roh) return null;
  try {
    return decodeURIComponent(roh).trim().slice(0, 200) || null;
  } catch {
    // Not a valid percent format: better nobody than a guessed name.
    return null;
  }
}

/**
 * **The account on behalf of someone** (ADR 0546, Core ADR-094): Morfira trusts Core on whom it names — the
 * mirror image of `act_as` (Core ADR-018). Three conditions before anyone can be named at
 * all:
 *
 * - **Only in the Docker network**, never via the proxy (like the house key): a token that may speak for every
 *   person has no business coming from outside.
 * - **The operator allows the assistants** (`assistent.erlaubt`) — when switched off the account
 *   no longer applies, not even for discovering.
 * - **The named person has an assistant that may work** (`assistentRuht`).
 *
 * Without a person: an account that can only show the tool list (Core discovers it on
 * connecting). With a person: their permissions, **read only** ({@link ASSISTENT_SCOPES}), never as admin
 * (`mcp/person.ts`).
 */
async function imAuftrag(
  row: { id: number; name: string },
  opts: { viaProxy?: boolean; endUser?: string | undefined; lauf?: McpClient['lauf'] }
): Promise<McpClient | null> {
  if (opts.viaProxy) return null;
  if (!(await assistentErlaubt())) return null;
  const person = personAusKopf(opts.endUser);
  if (person && (await assistentRuht(person)) !== null) return null;
  touch(row.id);
  return {
    id: row.id,
    name: row.name,
    scopes: [...ASSISTENT_SCOPES],
    appIds: [],
    fachrolle: null,
    verantwortlich: person,
    person,
    imAuftrag: true,
    ...(opts.lauf ? { lauf: opts.lauf } : {}),
  };
}

/**
 * What Core sends along about its run (Core ADR-104): `X-Morfira-Auftrag` (base64url, the
 * person's wording) and `X-Morfira-Befleckt` (reasons, comma-separated). Pure, testable on its own;
 * anything unreadable silently drops out — better no value than a guessed one.
 */
export function laufAusKoepfen(
  auftragKopf: string | undefined,
  befleckt: string | undefined,
  runKopf?: string | undefined
): NonNullable<McpClient['lauf']> {
  // The run's ID in Core (ADR 0569) — only in the form that Core assigns.
  const runId = runKopf && /^[0-9a-f-]{8,64}$/i.test(runKopf) ? runKopf.toLowerCase() : null;
  let auftrag: string | null = null;
  if (auftragKopf) {
    try {
      const text = Buffer.from(auftragKopf, 'base64url').toString('utf8');
      // Morfira's note and language line below the question (ADR 0547) are not the person's wording.
      auftrag = wortlautOhneZusatz(text).trim().slice(0, 1000) || null;
    } catch {
      auftrag = null;
    }
  }
  let gruende: string[] = [];
  if (befleckt) {
    try {
      gruende = decodeURIComponent(befleckt)
        .split(',')
        .map((g) => g.trim())
        .filter((g) => /^[\w:.-]{1,120}$/.test(g))
        .slice(0, 20);
    } catch {
      gruende = [];
    }
  }
  return { auftrag, befleckt: gruende, runId };
}

/**
 * Does a personal account still apply (ADR 0423, E17/E18)? It expires with its person, not only
 * with its expiry:
 *
 * - **The operator has switched off personal accounts** — then none applies any more, not just no
 *   new one.
 * - **The account is locked** (local accounts, ADR 0280). With OIDC and LDAP there is no row; there
 *   the deadline of at most 90 days remains the limit (mig. 254).
 * - **"End sessions" ("Sitzungen beenden") after creation** (ADR 0171): whoever takes a person's sessions away also takes
 *   their agent away. A person who creates a new one afterwards has it again.
 *
 * Whether the person still has a role in an app is decided by each call itself (`opt-in.ts`).
 */
async function persoenlichGueltig(person: string, angelegt: Date): Promise<boolean> {
  if (!(await persoenlicheZugaengeErlaubt())) return false;
  if (isUserSessionRevoked(person, undefined, angelegt.getTime())) return false;
  const konto = (
    await pool.query<{ locked: boolean }>(
      'SELECT locked FROM app.user_account WHERE lower(login) = lower($1)',
      [person]
    )
  ).rows[0];
  return !konto?.locked;
}

/** A shorter house key does not count — it could be guessed in finite time. */
export const MIN_INTERNAL_TOKEN = 32;

/** Constant-time comparison over the hashes — same length, equal equal, without revealing the length. */
function timingSafeEquals(a: string, b: string): boolean {
  return timingSafeEqual(
    createHash('sha256').update(a).digest(),
    createHash('sha256').update(b).digest()
  );
}

/** Does the account cover this operation? */
export function hasScope(client: McpClient, scope: string): boolean {
  return client.scopes.includes(scope);
}
