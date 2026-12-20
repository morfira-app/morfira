import { AppError } from '../../middleware/error-handler.js';

/**
 * **Only the instance admin grants permissions** (Apps ADR 0588, Core ADR-109).
 *
 * An app manager builds the agents of their app — but what gives an agent **permissions** they do
 * not hand out: tools (including `config_override`), skills (they carry tool references), Knowledge,
 * MCP servers, model, a place under an agent outside their app, app and
 * template ownership. They may keep or remove them. An agent gets its own MCP access
 * via `POST /api/agenten/:name/werkzeugkasten` — Morfira builds that itself, only for its app.
 *
 * Until then the route passed the whole body through to the Core for app managers: a manager
 * of A could give their agent the MCP server of B and read data of B via the test run
 * (release review 2026-12, C1/B7).
 *
 * The boundary sits in two places as with personal agents (ADR 0545): here the
 * request fails with a readable message, and the Core rejects the same thing unless Morfira
 * expressly tells it that an instance admin is acting ({@link INSTANZ_ADMIN_KOPF}). The Core keeps
 * the same list (`bridge.GRANT_FIELDS`); guard: `agenten-rechte.test.ts` reads it from its
 * source text.
 */
export const RECHTE_FELDER = [
  'tools',
  'skills',
  'collections',
  'mcp_servers',
  'model',
  'parent',
  'app_slug',
  'is_template',
] as const;

/** With this header Morfira tells the Core that an instance admin is acting (Core ADR-109). */
export const INSTANZ_ADMIN_KOPF = 'X-Morfira-Instance-Admin';

interface Werkzeug {
  tool?: unknown;
  config_override?: unknown;
  require_approval?: unknown;
}

/** What the check needs to know about other agents (parent agent). */
export interface AgentOrt {
  app_slug: string | null;
  owner: string | null;
  is_template: boolean;
}

function namen(x: unknown): string[] {
  return Array.isArray(x) ? x.map((v) => String(v)) : [];
}

function text(x: unknown): string | null {
  return typeof x === 'string' && x.trim() ? x.trim() : null;
}

/** Equal by JSON content, independent of the order of the keys. */
function gleich(a: unknown, b: unknown): boolean {
  const norm = (v: unknown): unknown =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v as Record<string, unknown>)
            .sort()
            .map((k) => [k, norm((v as Record<string, unknown>)[k])])
        )
      : Array.isArray(v)
        ? v.map(norm)
        : v;
  return JSON.stringify(norm(a ?? {})) === JSON.stringify(norm(b ?? {}));
}

/**
 * The fields from {@link RECHTE_FELDER} with which `aenderung` gives the agent **more** than it has in
 * `stand`. Pure; the same rule as `bridge.widened_grants` in the Core.
 */
export function erweiterteRechte(
  aenderung: Record<string, unknown>,
  stand: Record<string, unknown>,
  agenten: ReadonlyMap<string, AgentOrt>
): string[] {
  const aus: string[] = [];
  for (const k of ['skills', 'collections', 'mcp_servers'] as const) {
    if (!(k in aenderung)) continue;
    const vorher = new Set(namen(stand[k]));
    if (namen(aenderung[k]).some((n) => !vorher.has(n))) aus.push(k);
  }
  if ('tools' in aenderung) {
    const vorher = new Map(
      (Array.isArray(stand['tools']) ? (stand['tools'] as Werkzeug[]) : []).map((w) => [
        String(w.tool),
        w,
      ])
    );
    const neu = Array.isArray(aenderung['tools']) ? (aenderung['tools'] as Werkzeug[]) : [];
    if (
      neu.some((w) => {
        const alt = vorher.get(String(w.tool));
        return (
          !alt ||
          !gleich(w.config_override, alt.config_override) ||
          (alt.require_approval === true && w.require_approval !== true)
        );
      })
    ) {
      aus.push('tools');
    }
  }
  if ('model' in aenderung && text(aenderung['model']) !== text(stand['model'])) aus.push('model');
  if ('parent' in aenderung) {
    const gewollt = text(aenderung['parent']);
    if (gewollt && gewollt !== text(stand['parent'])) {
      const eltern = agenten.get(gewollt);
      const app = text(stand['app_slug']);
      if (!eltern || !app || eltern.owner || eltern.is_template || eltern.app_slug !== app) {
        aus.push('parent');
      }
    }
  }
  if ('app_slug' in aenderung && text(aenderung['app_slug']) !== text(stand['app_slug'])) {
    aus.push('app_slug');
  }
  if (aenderung['is_template'] === true && stand['is_template'] !== true) aus.push('is_template');
  return aus;
}

/** Throws 403 if a change without an instance admin adds permissions. */
export function pruefeRechte(
  aenderung: Record<string, unknown>,
  stand: Record<string, unknown>,
  agenten: ReadonlyMap<string, AgentOrt>
): void {
  const felder = erweiterteRechte(aenderung, stand, agenten);
  if (felder.length > 0) {
    const fieldList = [...new Set(felder)].sort().join(', ');
    throw new AppError(
      403,
      'FORBIDDEN',
      `These settings give the agent rights and only an instance admin may grant them: ${fieldList}. You may keep or remove them.`,
      { felder }
    ).withMessageKey('serverErrors.agentenRechte.adminOnlyRights', { fields: fieldList });
  }
}
