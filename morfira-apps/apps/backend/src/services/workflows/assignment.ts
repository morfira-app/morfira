import type { WorkflowAssignTo } from '@morfira/zod-schemas';

/** The acting user as carried in the session JWT (`req.auth`). */
export interface ActingUser {
  username: string;
  roles: string[];
  isAdmin: boolean;
}

/**
 * Whether the given user may act on an interaction step with this (optional) assignment — drives the
 * workflow-status matrix' "jump to the interaction page" affordance. Pure + unit-tested.
 *
 * - admin: always (can act on anything).
 * - no assignment: anyone with access (the read endpoint is RBAC-gated; resume stays editor-gated).
 * - `user`: the assigned value matches the login name.
 * - `group`: the assigned value is one of the user's roles/groups (`req.auth.roles`).
 */
export function canActOnStep(
  assignTo: WorkflowAssignTo | undefined | null,
  user: ActingUser,
  /**
   * Four-eyes rule (ADR 0417): with `notStarter`, who started the run does not decide —
   * **not even an admin**; otherwise the rule would be void for exactly the person it is aimed at.
   */
  regel?: { notStarter?: boolean | undefined; startedBy?: string | null | undefined }
): boolean {
  if (regel?.notStarter && regel.startedBy && regel.startedBy === user.username) return false;
  if (user.isAdmin) return true;
  if (!assignTo) return true;
  if (assignTo.kind === 'user') return assignTo.value === user.username;
  return user.roles.includes(assignTo.value);
}
