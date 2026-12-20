import { z } from 'zod';

/**
 * MCP access grants: one entry per consuming project (migration 106).
 *
 * The MCP endpoint used to hang off a single env token — not revocable, not attributable.
 * An access is now an object with a name, permissions and lifetime, which the operator creates
 * and revokes at any time.
 */

/** The permissions that can be granted. Deliberately coarse: one permission per tool family, not per tool. */
export const mcpScopeSchema = z.enum([
  'sources:read',
  'records:read',
  'connectors:read',
  'records:write',
  'actions:invoke',
]);
export type McpScope = z.infer<typeof mcpScopeSchema>;

/**
 * Trigger actions (ADR 0254): an access that writes names its apps **explicitly**.
 * “All released apps” would include every app that releases tools in the future — for a
 * read permission a convenience, for a write permission a door that nobody opened deliberately.
 */
export const MCP_ACTIONS_NEED_APPS =
  "Der Scope 'actions:invoke' gilt nur mit ausdrücklich gewählten Apps, nicht für alle.";

/**
 * `records:write` (`apps_create_record`) belongs only to the suite-internal house key:
 * it writes without a run, without rollback and bypassing every
 * page. A foreign access writes via `actions:invoke` — what a page offers.
 */
export const MCP_RECORDS_WRITE_INTERNAL =
  "Der Scope 'records:write' ist dem suite-internen Zugang vorbehalten; fremde Zugänge schreiben über 'actions:invoke'.";

const fremdeScopes = z
  .array(mcpScopeSchema)
  .refine((v) => !v.includes('records:write'), MCP_RECORDS_WRITE_INTERNAL);

export function mcpScopesConsistent(scopes: readonly string[], appIds: readonly number[]): boolean {
  return !scopes.includes('actions:invoke') || appIds.length > 0;
}

/**
 * Bound to a role (ADR 0331, E10b): per app the access sees only what the pages of this
 * role offer. This can currently be derived only for actions; tables and connectors read the
 * read scopes bypassing every page. A bound access therefore carries only `actions:invoke`.
 */
export const MCP_FACHROLLE_NUR_AKTIONEN =
  "Ein an eine Fachrolle gebundener Zugang trägt nur den Scope 'actions:invoke' — Tabellen und Connectoren hängen an keiner Seite.";

export function mcpFachrolleConsistent(
  scopes: readonly string[],
  fachrolle: string | null | undefined
): boolean {
  return !fachrolle || scopes.every((s) => s === 'actions:invoke');
}

/** Name of a role (like `app_role.name`); `null` lifts the binding. */
const fachrolleSchema = z
  .string()
  .trim()
  .regex(
    /^[a-z][a-z0-9_-]{0,63}$/,
    'fachrolle: Name einer Fachrolle (Kleinbuchstaben, Ziffern, _ und -)'
  )
  .nullable();

/**
 * The human who vouches for an access (ADR 0420, E7) — a login name. Prefilled on creation
 * with whoever creates it; an active access without one is not accepted.
 */
const verantwortlichSchema = z.string().trim().min(1).max(200);

export const createMcpClientSchema = z
  .object({
    name: z
      .string()
      .min(1)
      .max(100)
      .regex(
        /^[A-Za-z0-9 _.-]+$/,
        'Name darf nur Buchstaben, Ziffern, Leerzeichen, _, . und - enthalten'
      ),
    scopes: fremdeScopes.default([]),
    /** Empty = all apps with `AGENT_TOOLS_ENABLED`; filled = exclusively these. */
    appIds: z.array(z.number().int().positive()).default([]),
    /** ISO date; if missing, the access is unlimited — visibly unlimited. */
    expiresAt: z.string().datetime().optional(),
    /** Optional (ADR 0331): actions only of the pages of this role, up to its level. */
    fachrolle: fachrolleSchema.optional(),
    /** If missing, the route inserts the human who creates it (ADR 0420, E7). */
    verantwortlich: verantwortlichSchema.optional(),
    /** Reads every row of tables with a row rule (ADR 0627, E9) — off unless set. */
    alleZeilen: z.boolean().optional(),
  })
  .refine((v) => mcpScopesConsistent(v.scopes, v.appIds), {
    message: MCP_ACTIONS_NEED_APPS,
    path: ['appIds'],
  })
  .refine((v) => mcpFachrolleConsistent(v.scopes, v.fachrolle), {
    message: MCP_FACHROLLE_NUR_AKTIONEN,
    path: ['fachrolle'],
  });
export type CreateMcpClientInput = z.infer<typeof createMcpClientSchema>;

export const updateMcpClientSchema = z.object({
  scopes: fremdeScopes.optional(),
  appIds: z.array(z.number().int().positive()).optional(),
  isActive: z.boolean().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
  fachrolle: fachrolleSchema.optional(),
  /** Rename — it cannot be emptied (ADR 0420, E7). */
  verantwortlich: verantwortlichSchema.optional(),
  /** Reads every row of tables with a row rule (ADR 0627, E9). */
  alleZeilen: z.boolean().optional(),
});
export type UpdateMcpClientInput = z.infer<typeof updateMcpClientSchema>;

/**
 * What comes back when listing — **never** the token, not even hashed.
 *
 * The hash does not belong in the API: it is not reversible, but it allows an
 * offline comparison against guessed tokens, and nobody needs it in the UI.
 */
export interface McpClientMeta {
  id: number;
  name: string;
  scopes: McpScope[];
  appIds: number[];
  /** Bound to this role (ADR 0331) — `null`: like an editor of all pages. */
  fachrolle: string | null;
  /** The human who vouches for the access (ADR 0420) — `null` only for earlier accesses. */
  verantwortlich: string | null;
  /** Personal access (ADR 0423): the person whose permissions it carries — `null` for the project access. */
  besitzer: string | null;
  /**
   * Build approval (ADR 0427): until when this person's agent may build structure — `null` without
   * approval. Only an instance admin sets it for themselves, at most {@link BAU_HOECHSTENS_TAGE} days.
   */
  bauenBis: string | null;
  /**
   * “All rows” (ADR 0627, E9): an access without a person reads every row of tables with a row
   * rule. Without it a protected table shows it nothing; a personal access never uses it.
   */
  alleZeilen: boolean;
  isActive: boolean;
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  revokedAt: string | null;
}

/**
 * **A person's agent** (ADR 0423). A personal access has
 * no permissions of its own: on every call it carries what its person may do today. That is why the
 * person only chooses name, term and optionally a restriction to apps on creation — no scopes,
 * no role.
 */
export const PERSOENLICH_HOECHSTENS_TAGE = 90;

/** The fixed tool family of a personal access — reading via the mask, actions, templates. */
export const PERSOENLICHE_SCOPES: readonly McpScope[] = [
  'sources:read',
  'records:read',
  'actions:invoke',
];

/**
 * What the personal assistant may do in Morfira (ADR 0546):
 * **read**, via the person's masks. No `actions:invoke` — acting comes with phase 4 via the
 * template for approval, not silently with a scope.
 */
export const ASSISTENT_SCOPES: readonly McpScope[] = ['sources:read', 'records:read'];

/** Without a sign of life from the person, their assistant goes dormant after this many days (decision E8). */
export const ASSISTENT_LEBENSZEICHEN_TAGE = 30;

export const createPersoenlicherZugangSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(
      /^[A-Za-z0-9 _.-]+$/,
      'Name darf nur Buchstaben, Ziffern, Leerzeichen, _, . und - enthalten'
    ),
  /** Term in days — mandatory and capped (E18): a departure must reach the access. */
  tage: z.number().int().min(1).max(PERSOENLICH_HOECHSTENS_TAGE),
  /** Empty = all apps in which the person has a role; filled = only these. Never extends. */
  appIds: z.array(z.number().int().positive()).default([]),
  /**
   * Build approval (ADR 0427, E30): the agent may build structure. Only an instance admin in their
   * session, only with switch `mcp.bauen`; expires after at most {@link BAU_HOECHSTENS_TAGE} days.
   */
  bauen: z.boolean().default(false),
});
export type CreatePersoenlicherZugangInput = z.infer<typeof createPersoenlicherZugangSchema>;

/**
 * How long a build approval lasts at most (ADR 0427, E30). Shorter than the access: with OIDC and LDAP
 * a revoked admin group reaches the agent only when the approval expires.
 */
export const BAU_HOECHSTENS_TAGE = 7;

/** The instance switch (E17): may people create an access for their own agent themselves? */
export const persoenlicheZugaengeSchalterSchema = z
  .object({
    erlaubt: z.boolean().optional(),
    /** Dynamic registration of OAuth clients (ADR 0426, E26) — on by default, can be turned off. */
    dcr: z.boolean().optional(),
    /** Building from outside (ADR 0427, E34) — off by default. */
    bauen: z.boolean().optional(),
  })
  .refine(
    (v) => v.erlaubt !== undefined || v.dcr !== undefined || v.bauen !== undefined,
    'erlaubt, dcr oder bauen angeben'
  );
