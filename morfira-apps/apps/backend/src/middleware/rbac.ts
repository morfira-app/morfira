import type { Request, Response, NextFunction } from 'express';
import { ROLE_RANK, appRoleSchema, nurFuerInstanzAdmins, type AppRole } from '@morfira/zod-schemas';
import { pool } from '../db/pool.js';
import { currentRowScope, runWithRowScope, withApp } from '../db/row-scope.js';
import { AppError } from './error-handler.js';
import { bestandteilVon } from '../services/bestandteile.js';
import { gibGrundrolle } from '../services/fachrollen.js';
import { ansichtFuer, type Ansicht } from '../services/seitenrecht/ansicht.js';
import { appZeilensicht } from '../services/zeilen-sicht.js';

/** Pure rank check — exported for testing. */
export function meetsRole(role: AppRole | null, minRole: AppRole): boolean {
  return role !== null && ROLE_RANK[role] >= ROLE_RANK[minRole];
}

/**
 * **The one role decision** (audit S-06). Every role check of the platform runs through here;
 * two places with the same rule would otherwise drift apart — exactly the pattern the audit names as
 * the root of the most serious findings (“a protection is armed in *one* place”).
 *
 * **Whoever has no role does not get in** — not even read-only, not even into an app without any
 * assignment (ADR 0299). Until then such an app was readable by every signed-in user (S-06), so that
 * a single-user setup would not get stuck on upgrade. Since real accounts exist (ADR 0280), every
 * account without a role thereby also read the Core console — and through its data sources the keys,
 * settings and audit of Core. The single-user setup signs in as global admin and is not
 * affected; new and imported apps get their owner automatically (`grantOwnerRole`).
 */
export function roleAllows(opts: {
  isGlobalAdmin: boolean;
  userRole: AppRole | null;
  minRole: AppRole;
}): boolean {
  return opts.isGlobalAdmin || meetsRole(opts.userRole, opts.minRole);
}

/**
 * B7 — pure per-action gate decision. The run route already floors at `editor`; an action's
 * `minRole` can only *raise* that floor. Dieselbe Regel wie `requireRole` (`roleAllows`).
 */
export function actionRunAllowed(opts: {
  isGlobalAdmin: boolean;
  userRole: AppRole | null;
  minRole: AppRole;
}): boolean {
  return roleAllows(opts);
}

function appIdFromReq(req: Request): number {
  const raw = req.params['appId'];
  const id = parseInt(Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? ''), 10);
  if (isNaN(id)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
  return id;
}

/**
 * **Instance admins only** (ADR 0452): a built-in part with `nurInstanzAdmins` — the Core
 * administration — lets nobody else in, regardless of which role they have on the app and which
 * `minRole` an action carries. Its actions run with the admin key of Core; 65 of the 88 could have
 * been triggered by the `editor` level (spike V4) — the lock was a habit (nobody had the role), not
 * a design.
 *
 * **The one place.** `requireRole` (every runtime route under `/api/apps/:appId`, guard
 * `bestandteil-nur-admins.test.ts`), `assertActionRunnable` and `getUserAppRole` (a
 * person's agent via MCP, `stufeIn`) ask here. Admins check their callers beforehand; without a built-in part on
 * the instance the check costs nothing (in-process flag, `services/bestandteile.ts`).
 */
export async function nurInstanzAdminsSperre(appId: number): Promise<AppError | null> {
  const schluessel = await bestandteilVon(appId);
  if (!schluessel || !nurFuerInstanzAdmins(schluessel)) return null;
  return new AppError(
    403,
    'FORBIDDEN',
    'This part of Morfira is for instance administrators only — a role on the app does not open it',
    { appId, systemKey: schluessel }
  );
}

/**
 * The user's role on an app, or `null` if none assigned. An admin-only Bestandteil (ADR 0452) gives
 * no one a role here — callers that let global admins in check that before.
 */
export async function getUserAppRole(appId: number, username: string): Promise<AppRole | null> {
  if (await nurInstanzAdminsSperre(appId)) return null;
  const res = await pool.query<{ role: string }>(
    'SELECT role FROM app.application_user_role WHERE app_id = $1 AND username = $2',
    [appId, username]
  );
  return (res.rows[0]?.role as AppRole | undefined) ?? null;
}

/**
 * The level of this request in the app: in the “Ansehen als Rolle” (view as role) preview that of the role
 * (ADR 0334), otherwise that of the person. Whoever needs a level for a decision asks here — not
 * `getUserAppRole`, which does not know the preview.
 */
export async function stufeIn(
  appId: number,
  auth: { username: string; ansicht?: Ansicht | undefined }
): Promise<AppRole | null> {
  const ansicht = ansichtFuer(auth, appId);
  return ansicht ? ansicht.stufe : getUserAppRole(appId, auth.username);
}

/**
 * Requires at least `minRole` on the app named by `:appId`. A global `isAdmin` always passes.
 * No access without a role of one's own, not even in an app without any assignment — the rule is in
 * `roleAllows` (ADR 0299).
 */
/**
 * May this person work in the app at level `minRole`? Throws `403` with the reason, otherwise
 * nothing. The check of `requireRole`, callable where the app comes from the body rather than the
 * path — the one bar names it with its scope “this app”.
 */
export async function pruefeAppRolle(
  auth: NonNullable<Request['auth']>,
  appId: number,
  minRole: AppRole
): Promise<void> {
  if (auth.isAdmin) return; // global admin bypass
  const sperre = await nurInstanzAdminsSperre(appId);
  if (sperre) throw sperre;
  const result = await pool.query<{ total: string; role: string | null }>(
    `SELECT (SELECT COUNT(*) FROM app.application_user_role WHERE app_id = $1) AS total,
            (SELECT role FROM app.application_user_role WHERE app_id = $1 AND username = $2) AS role`,
    [appId, auth.username]
  );
  const row = result.rows[0];
  const rbacConfigured = Number(row?.total ?? 0) > 0;
  // In the preview the level of the role decides (ADR 0334), not that of the person.
  const ansicht = ansichtFuer(auth, appId);
  const role = ansicht ? ansicht.stufe : ((row?.role as AppRole | null) ?? null);
  if (roleAllows({ isGlobalAdmin: false, userRole: role, minRole })) return;
  // The message names the reason: without it, after the upgrade a user would see only a 403 on an
  // app that was still readable yesterday.
  throw new AppError(
    403,
    'FORBIDDEN',
    rbacConfigured
      ? `Requires '${minRole}' role on this app`
      : `This app has no role assignments yet — an administrator must grant you '${minRole}'`
  );
}

/** For which app this request already learned who the person is (row rules, ADR 0625). */
const zeilensichtGesetzt = new WeakMap<Request, number>();

export function requireRole(minRole: AppRole) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const auth = req.auth;
      if (!auth) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
      if (auth.isAdmin) return next(); // global admin bypass — sees every row already (`requireAuth`)
      const appId = appIdFromReq(req);
      await pruefeAppRolle(auth, appId, minRole);
      // Who the person is in this app, for its row rules (ADR 0625) — once per request, also when a
      // route asks for two levels.
      if (zeilensichtGesetzt.get(req) === appId) return next();
      const sicht = await appZeilensicht(appId, auth);
      zeilensichtGesetzt.set(req, appId);
      if (!sicht) return next();
      runWithRowScope(withApp(currentRowScope(), appId, sicht), next);
    } catch (err) {
      next(err);
    }
  };
}

/** Viewer-level gate: must be able to access the app at all. */
export const requireAppAccess = requireRole('viewer');

/**
 * B7 — enforce an action's own `config.minRole` at run time (the HTTP security boundary).
 * Called after the route's `requireRole('editor')`, so it only ever tightens access. Throws
 * `403` when the user's app role is below the action's required role; a no-op when the action
 * sets no `minRole` (≤ `editor`). Global admins always pass.
 */
export async function assertActionRunnable(
  appId: number,
  actionId: number,
  auth: { isAdmin: boolean; username: string; ansicht?: Ansicht | undefined }
): Promise<void> {
  if (auth.isAdmin) return; // global admin bypass — no DB round-trip
  const sperre = await nurInstanzAdminsSperre(appId);
  if (sperre) throw sperre;
  const res = await pool.query<{ role: string | null; min_role: string | null }>(
    `SELECT (SELECT role FROM app.application_user_role WHERE app_id = $1 AND username = $2) AS role,
            (SELECT config->>'minRole' FROM app.application_action WHERE id = $3 AND app_id = $1) AS min_role`,
    [appId, auth.username, actionId]
  );
  const row = res.rows[0];
  const parsed = appRoleSchema.safeParse(row?.min_role);
  const minRole: AppRole = parsed.success ? parsed.data : 'editor';
  const ansicht = ansichtFuer(auth, appId);
  const allowed = actionRunAllowed({
    isGlobalAdmin: false,
    userRole: ansicht ? ansicht.stufe : ((row?.role as AppRole | null) ?? null),
    minRole,
  });
  if (!allowed) {
    throw new AppError(403, 'FORBIDDEN', `This action requires '${minRole}' role on this app`);
  }
}

/**
 * The creator becomes `admin` of their app (audit S-06). Without this step every new app would arise
 * without a role assignment — and would be read-only for its own builder under the fail-closed rule.
 * Deliberately here and not in the routes: creating and importing are two paths, the rule is one.
 * Since ADR 0329 this means: member of the base role `admin` (which the trigger creates on creation).
 */
export async function grantOwnerRole(
  appId: number,
  username: string,
  db: { query: (text: string, values: unknown[]) => Promise<unknown> } = pool
): Promise<void> {
  await gibGrundrolle(appId, username, 'admin', { username }, db);
}
