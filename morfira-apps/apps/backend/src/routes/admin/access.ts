import { Router } from 'express';
import type { AppRole } from '@morfira/zod-schemas';
import {
  validateBody,
  AppError,
  pool,
  resolveAccessRequestSchema,
  sendToUser,
  audit,
  parseId,
} from './shared.js';
import type {
  ResolveAccessRequestInput,
} from './shared.js';
import { revokeUserSessions } from '../../services/auth/revoked-tokens.js';
import { gibGrundrolle } from '../../services/fachrollen.js';

export const accessRouter = Router();

// The roles of an app (formerly `/api/admin/apps/:appId/roles`) have been managed since ADR 0329 by the
// router `routes/app-rollen.ts` under `/api/apps/:appId/rollen` — also for app managers (E8b).

// POST /api/admin/users/:username/revoke-sessions — end all sessions of a user (ADR 0171)
//
// Instance-wide: the session JWT belongs to no app. Whoever withdrew a user's role or reported a
// lost device previously had no way to end the running sign-in — it lasted
// until it expired. `appId` in the body is optional and only determines in which app log the
// entry appears (the UI triggers this from the roles tab of an app, and the
// audit log is read per app).
accessRouter.post('/users/:username/revoke-sessions', async (req, res) => {
  const raw = req.params['username'];
  const username = (Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '')).trim();
  if (!username || username.length > 255) {
    throw new AppError(400, 'BAD_REQUEST', 'username required');
  }
  const bodyAppId = (req.body as { appId?: unknown } | undefined)?.appId;
  if (bodyAppId !== undefined && (typeof bodyAppId !== 'number' || !Number.isInteger(bodyAppId))) {
    throw new AppError(400, 'BAD_REQUEST', 'appId must be an integer');
  }
  // Check beforehand, not afterwards: an unknown app would make the audit entry fail on the foreign key
  // — the revocation would have happened but be recorded nowhere.
  if (bodyAppId !== undefined) {
    const app = await pool.query('SELECT 1 FROM app.application WHERE id = $1', [bodyAppId]);
    if (app.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Application not found');
  }

  const { revokedBefore, revokedBeforeMs, closedStreams } = await revokeUserSessions(
    username,
    req.auth!.username
  );
  await audit({
    appId: bodyAppId ?? null,
    username: req.auth!.username,
    action: 'revoke_sessions',
    objectType: 'user_session',
    objectId: username,
    after: { revokedBefore: new Date(revokedBeforeMs).toISOString(), closedStreams },
  });
  res.json({ data: { username, revokedBefore, closedStreams } });
});

// ── Access requests (R6): RBAC self-service ───────────────────────────────────

// GET /api/admin/apps/:appId/access-requests — list requests (pending first)
accessRouter.get('/apps/:appId/access-requests', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const result = await pool.query(
    `SELECT id, username, requested_role, status, message, resolved_by, resolved_at, created_at
     FROM app.application_access_request WHERE app_id = $1
     ORDER BY (status = 'pending') DESC, created_at DESC`,
    [appId]
  );
  res.json({ data: result.rows });
});

// POST /api/admin/apps/:appId/access-requests/:id/resolve — approve (grants role) or deny.
accessRouter.post(
  '/apps/:appId/access-requests/:id/resolve',
  validateBody(resolveAccessRequestSchema),
  async (req, res) => {
    const appId = parseId(req.params['appId']);
    const id = parseId(req.params['id']);
    const { approve, role } = req.body as ResolveAccessRequestInput;

    const found = await pool.query<{ username: string; requested_role: string; status: string }>(
      'SELECT username, requested_role, status FROM app.application_access_request WHERE id = $1 AND app_id = $2',
      [id, appId]
    );
    const reqRow = found.rows[0];
    if (!reqRow) throw new AppError(404, 'NOT_FOUND', 'Access request not found');
    if (reqRow.status !== 'pending')
      throw new AppError(409, 'ALREADY_RESOLVED', 'Request already resolved');

    const grantedRole = (role ?? reqRow.requested_role) as AppRole;
    const status = approve ? 'approved' : 'denied';

    if (approve) {
      // The base role of the level is added; roles the person already has stay.
      await gibGrundrolle(appId, reqRow.username, grantedRole, req.auth!);
    }
    await pool.query(
      'UPDATE app.application_access_request SET status = $1, resolved_by = $2, resolved_at = NOW() WHERE id = $3',
      [status, req.auth!.username, id]
    );

    // Persist + push a notification to the requester so they learn the outcome.
    const title = approve ? 'Zugriff gewährt' : 'Zugriff abgelehnt';
    const body = approve ? `Rolle: ${grantedRole}` : undefined;
    const note = await pool.query<{ id: number; created_at: Date }>(
      `INSERT INTO app.application_notification (app_id, recipient, level, title, body)
       VALUES ($1, $2, $3, $4, $5) RETURNING id, created_at`,
      [appId, reqRow.username, approve ? 'success' : 'warning', title, body ?? null]
    );
    sendToUser(reqRow.username, 'notification', {
      id: note.rows[0]!.id,
      appId,
      level: approve ? 'success' : 'warning',
      title,
      createdAt: new Date(note.rows[0]!.created_at).toISOString(),
      ...(body !== undefined ? { body } : {}),
    });

    await audit({
      appId,
      username: req.auth!.username,
      action: approve ? 'approve_access' : 'deny_access',
      objectType: 'application_access_request',
      objectId: id,
      after: { username: reqRow.username, role: approve ? grantedRole : undefined },
    });
    res.json({ data: { id, status } });
  }
);

// ── Template library (R9) ─────────────────────────────────────────────────────
// A template is a serialized app export bundle (Phase 15) + metadata; instantiation reuses the
// same exportApp/importApp + remap machinery (no parallel implementation).

