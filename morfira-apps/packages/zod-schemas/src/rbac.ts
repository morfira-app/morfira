import { z } from 'zod';

/**
 * RBAC (phase 14). The *levels* are a fixed hierarchy (viewer < editor < admin). Since ADR 0329
 * every app has **roles** (name + level); a person can have several, and their level in the
 * app is the highest of them. Whoever has no role in an app cannot get in — an app without
 * members is seen only by global admins (ADR 0299). A global `isAdmin` always gets in.
 */
export const appRoleSchema = z.enum(['viewer', 'editor', 'admin']);
export type AppRole = z.infer<typeof appRoleSchema>;

export const ROLE_RANK: Record<AppRole, number> = { viewer: 1, editor: 2, admin: 3 };

/** Access-request self-service (R6): a user requests access; an admin approves → role assignment. */
export const createAccessRequestSchema = z.object({
  requestedRole: appRoleSchema.default('viewer'),
  message: z.string().max(1000).optional(),
});
export type CreateAccessRequestInput = z.infer<typeof createAccessRequestSchema>;

export const resolveAccessRequestSchema = z.object({
  approve: z.boolean(),
  role: appRoleSchema.optional(), // overrides the requested role on approval
});
export type ResolveAccessRequestInput = z.infer<typeof resolveAccessRequestSchema>;

/**
 * Roles per app (ADR 0329). Three **base roles** are named like
 * their level and exist in every app; custom roles (`meister`, `geselle`) carry a freely
 * chosen level. The name is the key — UI rules (`role_is`) and `${user.APP_ROLES}` refer to
 * it — so it is fixed after creation; the label can be changed.
 */
export const FACHROLLE_NAME_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;
export const GRUNDROLLEN: readonly AppRole[] = ['viewer', 'editor', 'admin'];

export const fachrolleNameSchema = z
  .string()
  .trim()
  .regex(
    FACHROLLE_NAME_PATTERN,
    'name: Kleinbuchstaben, Ziffern, _ und -, beginnt mit einem Buchstaben'
  )
  .refine((n) => !(GRUNDROLLEN as readonly string[]).includes(n), {
    message: 'viewer, editor und admin sind die Grundrollen jeder App',
  });

/**
 * The page with which a role opens the app (ADR 0330) — a page abbreviation like
 * the app's `meta.startPage`. `null` removes it.
 */
const fachrolleStartseiteSchema = z.string().trim().min(1).max(200).nullable();

export const createFachrolleSchema = z.object({
  name: fachrolleNameSchema,
  label: z.string().trim().max(200).optional(),
  level: appRoleSchema,
  startPage: fachrolleStartseiteSchema.optional(),
});
export type CreateFachrolleInput = z.infer<typeof createFachrolleSchema>;

/** Label, level and start page; for a base role the level is fixed. */
export const updateFachrolleSchema = z
  .object({
    label: z.string().trim().max(200).nullable().optional(),
    level: appRoleSchema.optional(),
    startPage: fachrolleStartseiteSchema.optional(),
  })
  .refine((v) => v.label !== undefined || v.level !== undefined || v.startPage !== undefined, {
    message: 'label, level oder startPage angeben',
  });
export type UpdateFachrolleInput = z.infer<typeof updateFachrolleSchema>;

/** The roles of a person in an app — the complete list, replaces the previous one. */
export const setzePersonRollenSchema = z.object({
  rollen: z.array(z.string().trim().min(1).max(64)).max(50),
});
export type SetzePersonRollenInput = z.infer<typeof setzePersonRollenSchema>;

/**
 * The page permission of a page (ADR 0333): the roles that see it — the complete list;
 * empty removes its own setting, then the parent page applies (ADR 0330).
 */
/**
 * Set page permission (ADR 0333): `roles` = who sees, `writeRoles` = who writes (ADR 0335) —
 * each the complete list, empty removes its own setting. At least one of the two.
 */
export const setzeSeitenRechtSchema = z
  .object({
    roles: z.array(z.string().trim().regex(FACHROLLE_NAME_PATTERN)).max(50).optional(),
    writeRoles: z.array(z.string().trim().regex(FACHROLLE_NAME_PATTERN)).max(50).optional(),
  })
  .refine((v) => v.roles !== undefined || v.writeRoles !== undefined, {
    message: 'roles oder writeRoles angeben',
  });
export type SetzeSeitenRechtInput = z.infer<typeof setzeSeitenRechtSchema>;
