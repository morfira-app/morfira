import { pool } from '../../db/pool.js';
import { getConnectedUsers, sendToUser } from '../sse-manager.js';

/**
 * Access-scoped fan-out for broadcast-flagged `emit_event`s (ADR 0057): delivers an
 * `app:event` SSE message to every **connected** user who may access the app. The scoping
 * mirrors `requireAppAccess` (ADR 0018/0299): global admins always pass; everyone else needs an
 * assigned role (≥ viewer) — an app without any assignment reaches only admins. One query per event — events are rare compared to connections.
 *
 * Failure-tolerant by design: it runs after COMMIT, so a delivery problem must never fail
 * the action/workflow run that produced the event.
 */
export async function broadcastAppEvent(
  appId: number,
  name: string,
  payload: unknown,
  source: 'action' | 'workflow'
): Promise<void> {
  const users = getConnectedUsers();
  if (users.length === 0) return;

  // Global admins skip the DB check; everyone else is matched against the app's assignments.
  let allowed = new Set<string>();
  const nonAdmins = users.filter((u) => !u.isAdmin).map((u) => u.username);
  if (nonAdmins.length > 0) {
    try {
      const res = await pool.query<{ username: string }>(
        'SELECT username FROM app.application_user_role WHERE app_id = $1 AND username = ANY($2)',
        [appId, nonAdmins]
      );
      allowed = new Set(res.rows.map((r) => r.username));
    } catch (err) {
      console.warn(`broadcastAppEvent '${name}' (app ${appId}): access query failed —`, err);
      // Fail closed for non-admins: without the access answer only admins receive the event.
      allowed = new Set();
    }
  }

  const data = { appId, name, ...(payload !== undefined ? { payload } : {}), source };
  for (const u of users) {
    if (u.isAdmin || allowed.has(u.username)) {
      sendToUser(u.username, 'app:event', data);
    }
  }
}
