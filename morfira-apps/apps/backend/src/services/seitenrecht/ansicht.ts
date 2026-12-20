// ── “Ansehen als Rolle” (view as role): see the app as a role sees it (ADR 0334) ───────────────
// An app manager or global admin sends the header `X-Ansicht-Als: <appId>:<fachrolle>`; the server
// then calculates the request with the view and level **of this role** — a real preview, not
// replicated: the same routes, the same derivations (`sichtbareSeiten`, `requireRole`,
// `${user.APP_ROLES}`), only with another role.
//
// Three promises, all in one place (`requireAuth`):
// 1. **Read only.** Every writing request of the app is rejected before a route sees it —
//    fail-closed: what is not GET and not in `VORSCHAU_LESEND` counts as writing.
// 2. **Narrow only.** The request loses the admin flags; the role queries answer with the
//    level of the role. Whoever sends the header without permission gets 403 — otherwise everyone could pick
//    the role `meister`.
// 3. **This app only.** The header acts on paths of the same app; elsewhere it is ignored.

import { appRoleSchema, type AppRole } from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { VORSCHAU_LESEND } from './routen-inventar.js';

export const ANSICHT_HEADER = 'x-ansicht-als';

/** The preview of a request — never in the token, calculated and checked per request from the header. */
export interface Ansicht {
  appId: number;
  rolle: string;
  stufe: AppRole;
  /**
   * “Ansehen als Person” (ADR 0629): a member of the role whose own rows the preview shows — the
   * pages and the level stay those of the role.
   */
  person?: string;
}

/**
 * `447:geselle` → `{ appId, rolle }`, `447:geselle@anna` → `{ appId, rolle, person }`; everything else
 * → `null`. Role and person are URL-encoded each — an `@` in a login arrives as `%40`.
 */
export function leseAnsichtKopf(
  wert: unknown
): { appId: number; rolle: string; person?: string } | null {
  if (typeof wert !== 'string') return null;
  const m = /^(\d+):([^@]+)(?:@(.+))?$/.exec(wert.trim());
  if (!m) return null;
  let rolle: string;
  let person: string | undefined;
  try {
    rolle = decodeURIComponent(m[2]!).trim();
    person = m[3] !== undefined ? decodeURIComponent(m[3]).trim() : undefined;
  } catch {
    return null;
  }
  if (!rolle || person === '') return null;
  return { appId: Number(m[1]), rolle, ...(person ? { person } : {}) };
}

/**
 * The app a path belongs to — only the paths that an app page needs in the browser: everything under
 * `/api/apps/:appId`, the page help and the start call with `?appId=`.
 */
export function appDesPfads(pfad: string, query: Record<string, unknown>): number | null {
  const app = /^\/api\/apps\/(\d+)(?:\/|$)/.exec(pfad) ?? /^\/api\/help\/pages\/(\d+)$/.exec(pfad);
  if (app) return Number(app[1]);
  if (pfad === '/api/bootstrap' && typeof query['appId'] === 'string') {
    const id = Number(query['appId']);
    return Number.isInteger(id) ? id : null;
  }
  return null;
}

/** Inventory pattern (`/api/apps/:appId/query`) as an expression — built once. */
const LESEND = [...VORSCHAU_LESEND].map((schluessel) => {
  const [methode, muster] = schluessel.split(' ') as [string, string];
  const quelle = muster.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z]+/g, '[^/]+');
  return { methode, ausdruck: new RegExp(`^${quelle}$`) };
});

/** Does the request only read? GET/HEAD always, otherwise only what `VORSCHAU_LESEND` explicitly names. */
export function liestNur(methode: string, pfad: string): boolean {
  const m = methode.toUpperCase();
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return true;
  const ohneSchraegstrich = pfad.length > 1 ? pfad.replace(/\/+$/, '') : pfad;
  return LESEND.some((l) => l.methode === m && l.ausdruck.test(ohneSchraegstrich));
}

/**
 * May this person view the app as `rolle`? Global admins and app managers (a role of the
 * level `admin`) — the same boundary as the permissions overview (ADR 0333). The role must exist in the
 * app; its level comes along.
 */
export async function pruefeAnsicht(
  appId: number,
  rolle: string,
  echt: { isAdmin: boolean; username: string },
  person?: string
): Promise<Ansicht> {
  const r = await pool.query<{ ziel: string | null; verwalter: boolean }>(
    `SELECT (SELECT level FROM app.app_role WHERE app_id = $1 AND name = $2) AS ziel,
            EXISTS (SELECT 1 FROM app.app_role v
                      JOIN app.app_role_member m ON m.role_id = v.id
                     WHERE v.app_id = $1 AND v.level = 'admin'
                       AND m.kind = 'person' AND m.principal = $3) AS verwalter`,
    [appId, rolle, echt.username]
  );
  const zeile = r.rows[0];
  if (!echt.isAdmin && !zeile?.verwalter) {
    throw new AppError(
      403,
      'VORSCHAU_VERBOTEN',
      '"View as role" is only allowed for app managers and administrators'
    ).withMessageKey('serverErrors.ansicht.viewAsNotAllowed');
  }
  const stufe = appRoleSchema.safeParse(zeile?.ziel).data;
  if (!stufe) {
    throw new AppError(
      400,
      'VORSCHAU_ROLLE_UNBEKANNT',
      `Role "${rolle}" does not exist in this app`
    ).withMessageKey('serverErrors.ansicht.roleNotFound', { role: rolle });
  }
  if (person !== undefined) {
    // Only a member of the role: the preview shows what this person sees, not anybody's rows.
    const mitglied = await pool.query(
      `SELECT 1 FROM app.app_role r JOIN app.app_role_member m ON m.role_id = r.id
        WHERE r.app_id = $1 AND r.name = $2 AND m.kind = 'person' AND m.principal = $3`,
      [appId, rolle, person]
    );
    if (mitglied.rowCount === 0) {
      throw new AppError(
        400,
        'VORSCHAU_PERSON_UNBEKANNT',
        `"${person}" is not a member of the role "${rolle}"`
      ).withMessageKey('serverErrors.ansicht.personNotInRole', { person, role: rolle });
    }
    return { appId, rolle, stufe, person };
  }
  return { appId, rolle, stufe };
}

export function nurLesenFehler(): AppError {
  return new AppError(
    403,
    'VORSCHAU_NUR_LESEN',
    'Nothing is saved or executed in the "View as role" preview'
  ).withMessageKey('serverErrors.ansicht.readOnly');
}

/** The preview of this request for exactly this app — otherwise `undefined`. */
export function ansichtFuer(
  auth: { ansicht?: Ansicht | undefined } | undefined,
  appId: number
): Ansicht | undefined {
  return auth?.ansicht?.appId === appId ? auth.ansicht : undefined;
}
