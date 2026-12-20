import {
  GRUNDROLLEN,
  appRoleSchema,
  type AppBundle,
  type AppRole,
  type CreateFachrolleInput,
  type UpdateFachrolleInput,
} from '@morfira/zod-schemas';

import { pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';

/**
 * Roles per app (ADR 0329). A role has a name and a level; a person can have several. **Their level
 * in the app is the highest one** — the view `app.application_user_role` (migration 215) computes
 * that, and every place that checks the level reads it there. This service is the only write path.
 *
 * The three base roles (`viewer`/`editor`/`admin`) exist in every app; they cannot be deleted, and
 * their level is fixed. The app creator, approved access requests and the carry-over from the time
 * before roles land there.
 */

export interface Fachrolle {
  id: number;
  name: string;
  label: string | null;
  level: AppRole;
  builtin: boolean;
  /** Page shortcut the app opens with for this role (ADR 0330) — or `null`. */
  startPage: string | null;
  /** People with this role, alphabetical. */
  members: string[];
}

/** A person with their roles in an app and the level that follows from them. */
export interface PersonRollen {
  username: string;
  roles: string[];
  level: AppRole;
}

interface Handelnder {
  username: string;
}

const RANG: Record<AppRole, number> = { viewer: 1, editor: 2, admin: 3 };

/** Base roles first (by level), then the custom ones by name. */
function reihenfolge(a: Fachrolle, b: Fachrolle): number {
  if (a.builtin !== b.builtin) return a.builtin ? -1 : 1;
  if (a.builtin) return RANG[a.level] - RANG[b.level];
  return a.name.localeCompare(b.name);
}

export async function listeFachrollen(appId: number): Promise<Fachrolle[]> {
  const r = await pool.query<{
    id: number;
    name: string;
    label: string | null;
    level: string;
    builtin: boolean;
    start_page: string | null;
    members: string[] | null;
  }>(
    `SELECT r.id, r.name, r.label, r.level, r.builtin, r.start_page,
            array_remove(array_agg(m.principal ORDER BY m.principal), NULL) AS members
       FROM app.app_role r
       LEFT JOIN app.app_role_member m ON m.role_id = r.id AND m.kind = 'person'
      WHERE r.app_id = $1
      GROUP BY r.id`,
    [appId]
  );
  return r.rows
    .map((z) => ({
      id: z.id,
      name: z.name,
      label: z.label,
      level: appRoleSchema.parse(z.level),
      builtin: z.builtin,
      startPage: z.start_page,
      members: z.members ?? [],
    }))
    .sort(reihenfolge);
}

/** Every person with at least one role in the app. */
export async function personenMitRollen(appId: number): Promise<PersonRollen[]> {
  const personen = new Map<string, PersonRollen>();
  for (const rolle of await listeFachrollen(appId)) {
    for (const username of rolle.members) {
      const p = personen.get(username) ?? { username, roles: [], level: rolle.level };
      p.roles.push(rolle.name);
      if (RANG[rolle.level] > RANG[p.level]) p.level = rolle.level;
      personen.set(username, p);
    }
  }
  return [...personen.values()].sort((a, b) => a.username.localeCompare(b.username));
}

/** The role names of a person in an app — for `${user.APP_ROLES}` and `role_is`. */
export async function rollenDerPerson(appId: number, username: string): Promise<string[]> {
  const r = await pool.query<{ name: string }>(
    `SELECT r.name FROM app.app_role r
       JOIN app.app_role_member m ON m.role_id = r.id
      WHERE r.app_id = $1 AND m.kind = 'person' AND m.principal = $2
      ORDER BY r.name`,
    [appId, username]
  );
  return r.rows.map((z) => z.name);
}

async function ladeFachrolle(appId: number, roleId: number): Promise<Fachrolle> {
  const rolle = (await listeFachrollen(appId)).find((r) => r.id === roleId);
  if (!rolle)
    throw new AppError(404, 'NOT_FOUND', 'Role not found').withMessageKey(
      'serverErrors.fachrollen.roleNotFound'
    );
  return rolle;
}

/** A start page must be a page of the app — a typo would otherwise only show up on opening. */
async function erwarteSeite(appId: number, slug: string | null | undefined): Promise<void> {
  if (!slug) return;
  const r = await pool.query('SELECT 1 FROM app.application_page WHERE app_id = $1 AND slug = $2', [
    appId,
    slug,
  ]);
  if (!r.rows.length) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `Page "${slug}" does not exist in this app`
    ).withMessageKey('serverErrors.fachrollen.pageNotFound', { slug });
  }
}

export async function legeFachrolleAn(
  appId: number,
  input: CreateFachrolleInput,
  von: Handelnder
): Promise<Fachrolle> {
  await erwarteSeite(appId, input.startPage);
  const r = await pool.query<{ id: number }>(
    `INSERT INTO app.app_role (app_id, name, label, level, start_page, created_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (app_id, name) DO NOTHING
     RETURNING id`,
    [appId, input.name, input.label || null, input.level, input.startPage ?? null, von.username]
  );
  const id = r.rows[0]?.id;
  if (id === undefined) {
    throw new AppError(
      409,
      'CONFLICT',
      `Role "${input.name}" already exists in this app`
    ).withMessageKey('serverErrors.fachrollen.roleExists', { name: input.name });
  }
  return ladeFachrolle(appId, id);
}

export async function aendereFachrolle(
  appId: number,
  roleId: number,
  input: UpdateFachrolleInput
): Promise<{ vorher: Fachrolle; nachher: Fachrolle }> {
  const vorher = await ladeFachrolle(appId, roleId);
  if (vorher.builtin && input.level !== undefined && input.level !== vorher.level) {
    throw new AppError(409, 'BUILTIN_ROLE', 'The level of a built-in role is fixed').withMessageKey(
      'serverErrors.fachrollen.builtinLevelFixed'
    );
  }
  await erwarteSeite(appId, input.startPage);
  await pool.query(
    `UPDATE app.app_role
        SET label = CASE WHEN $3::boolean THEN $4 ELSE label END,
            level = COALESCE($5, level),
            start_page = CASE WHEN $6::boolean THEN $7 ELSE start_page END
      WHERE id = $1 AND app_id = $2`,
    [
      roleId,
      appId,
      input.label !== undefined,
      input.label || null,
      input.level ?? null,
      input.startPage !== undefined,
      input.startPage ?? null,
    ]
  );
  return { vorher, nachher: await ladeFachrolle(appId, roleId) };
}

export async function loescheFachrolle(appId: number, roleId: number): Promise<Fachrolle> {
  const rolle = await ladeFachrolle(appId, roleId);
  if (rolle.builtin) {
    throw new AppError(409, 'BUILTIN_ROLE', 'A built-in role cannot be deleted').withMessageKey(
      'serverErrors.fachrollen.builtinNotDeletable'
    );
  }
  await pool.query('DELETE FROM app.app_role WHERE id = $1 AND app_id = $2', [roleId, appId]);
  return rolle;
}

/** A shared device never works by itself and therefore gets no role (ADR 0328). */
async function erwartePerson(username: string): Promise<void> {
  const r = await pool.query(
    "SELECT 1 FROM app.user_account WHERE lower(login) = lower($1) AND kind = 'geraet'",
    [username]
  );
  if (r.rows.length) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `"${username}" is a device and gets no role`
    ).withMessageKey('serverErrors.fachrollen.deviceNoRole', { username });
  }
}

/**
 * Sets the roles of a person in an app — the complete list; an empty one removes them from the
 * app. Unknown names are an error, not a silent omission.
 */
export async function setzeRollenDerPerson(
  appId: number,
  username: string,
  rollen: string[],
  von: Handelnder
): Promise<{ vorher: string[]; nachher: string[] }> {
  const namen = [...new Set(rollen)];
  if (namen.length) await erwartePerson(username);
  const r = await pool.query<{ id: number; name: string }>(
    'SELECT id, name FROM app.app_role WHERE app_id = $1 AND name = ANY($2::text[])',
    [appId, namen]
  );
  const fehlt = namen.filter((n) => !r.rows.some((z) => z.name === n));
  if (fehlt.length) {
    throw new AppError(400, 'BAD_REQUEST', `Unknown role: ${fehlt.join(', ')}`).withMessageKey(
      'serverErrors.fachrollen.unknownRole',
      { names: fehlt.join(', ') }
    );
  }
  const vorher = await rollenDerPerson(appId, username);
  const ids = r.rows.map((z) => z.id);
  await pool.query(
    `DELETE FROM app.app_role_member m
      USING app.app_role r
      WHERE m.role_id = r.id AND r.app_id = $1 AND m.kind = 'person' AND m.principal = $2
        AND NOT (m.role_id = ANY($3::int[]))`,
    [appId, username, ids]
  );
  if (ids.length) {
    await pool.query(
      `INSERT INTO app.app_role_member (role_id, kind, principal, granted_by)
       SELECT unnest($1::int[]), 'person', $2, $3
       ON CONFLICT DO NOTHING`,
      [ids, username, von.username]
    );
  }
  return { vorher, nachher: await rollenDerPerson(appId, username) };
}

/**
 * Adds the base role of a level to a person (their other roles stay). For the paths that grant a
 * **level** instead of a role: app creator (`grantOwnerRole`) and approved access requests. `db`
 * allows the call inside a running transaction.
 */
export async function gibGrundrolle(
  appId: number,
  username: string,
  level: AppRole,
  von: Handelnder,
  db: { query: (text: string, values: unknown[]) => Promise<unknown> } = pool
): Promise<void> {
  if (!GRUNDROLLEN.includes(level)) {
    throw new AppError(400, 'BAD_REQUEST', 'Unknown level').withMessageKey(
      'serverErrors.fachrollen.unknownLevel'
    );
  }
  await db.query(
    `INSERT INTO app.app_role_member (role_id, kind, principal, granted_by)
     SELECT id, 'person', $2, $4 FROM app.app_role
      WHERE app_id = $1 AND builtin AND name = $3
     ON CONFLICT DO NOTHING`,
    [appId, username, level, von.username]
  );
}

type BuendelRolle = NonNullable<AppBundle['roles']>[number];

/**
 * The roles of an app for export, versions and bundles (ADR 0330) — **without members**: who has
 * which role belongs to the instance. Custom ones always, base roles only with a label or start
 * page (their level is fixed anyway).
 */
export async function fachrollenFuerBuendel(appId: number): Promise<BuendelRolle[]> {
  const r = await pool.query<{
    name: string;
    label: string | null;
    level: AppRole;
    start_page: string | null;
  }>(
    `SELECT name, label, level, start_page FROM app.app_role
      WHERE app_id = $1 AND (NOT builtin OR label IS NOT NULL OR start_page IS NOT NULL)
      ORDER BY builtin DESC, name`,
    [appId]
  );
  return r.rows.map((z) => ({
    name: z.name,
    ...(z.label ? { label: z.label } : {}),
    level: z.level,
    ...(z.start_page ? { startPage: z.start_page } : {}),
  }));
}

/**
 * Import roles from a bundle: create or reconcile, **never delete** — members hang on a role, and
 * they do not travel along. A base role keeps its level; the trigger already creates it. `db` is
 * the transaction of the import.
 */
export async function uebernimmFachrollen(
  db: { query: (text: string, values: unknown[]) => Promise<unknown> },
  appId: number,
  rollen: readonly BuendelRolle[],
  von: Handelnder
): Promise<void> {
  for (const r of rollen) {
    const grundrolle = (GRUNDROLLEN as readonly string[]).includes(r.name);
    await db.query(
      `INSERT INTO app.app_role (app_id, name, label, level, builtin, start_page, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (app_id, name) DO UPDATE
         SET label = EXCLUDED.label,
             start_page = EXCLUDED.start_page,
             level = CASE WHEN app_role.builtin THEN app_role.level ELSE EXCLUDED.level END`,
      [
        appId,
        r.name,
        r.label ?? null,
        grundrolle ? r.name : r.level,
        grundrolle,
        r.startPage ?? null,
        von.username,
      ]
    );
  }
}
