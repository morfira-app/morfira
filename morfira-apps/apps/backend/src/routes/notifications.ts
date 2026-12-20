import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';
import { addConnection, removeConnection } from '../services/sse-manager.js';

// ── SSE stream (Phase 10) ───────────────────────────────────────────────────────
// Held-open Server-Sent-Events connection per authenticated user. Consumed by the frontend
// via a fetch-based reader (so the Bearer token travels in the header, not the URL).
export const streamRouter = Router();

streamRouter.get('/', requireAuth, (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // disable proxy buffering (nginx)
  res.flushHeaders?.();

  const { username, isAdmin, jti, iat, iatMs, exp, dev } = req.auth!;
  // The session remembers the connection (ADR 0171): revocation and expiry close the stream,
  // which would otherwise be checked only on setup.
  addConnection(username, res, isAdmin, {
    ...(jti !== undefined ? { jti } : {}),
    ...(iat !== undefined ? { iat } : {}),
    ...(typeof iatMs === 'number' ? { iatMs } : {}),
    ...(exp !== undefined ? { exp } : {}),
    ...(dev ? { dev: dev.login } : {}),
  });
  res.write(': connected\n\n');

  req.on('close', () => removeConnection(username, res));
});

// ── Notifications REST ────────────────────────────────────────────────────────────
export const notificationsRouter = Router();

notificationsRouter.use(requireAuth);

// GET /api/notifications — the 50 most recent notifications for the current user
notificationsRouter.get('/', async (req, res) => {
  const username = req.auth!.username;
  const result = await pool.query(
    `SELECT id, app_id, level, title, body, read_at, created_at, payload->>'url' AS url
     FROM app.application_notification WHERE recipient = $1 ORDER BY created_at DESC LIMIT 50`,
    [username]
  );
  res.json({ data: result.rows });
});

// POST /api/notifications/read-all — mark all of the user's notifications read
notificationsRouter.post('/read-all', async (req, res) => {
  const username = req.auth!.username;
  await pool.query(
    'UPDATE app.application_notification SET read_at = NOW() WHERE recipient = $1 AND read_at IS NULL',
    [username]
  );
  res.json({ data: { ok: true } });
});

// POST /api/notifications/:id/read — mark a single notification read (own only)
notificationsRouter.post('/:id/read', async (req, res) => {
  const username = req.auth!.username;
  const raw = req.params['id'];
  const id = parseInt(Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? ''), 10);
  if (isNaN(id)) throw new AppError(400, 'BAD_REQUEST', 'Invalid notification id');

  const result = await pool.query(
    'UPDATE app.application_notification SET read_at = NOW() WHERE id = $1 AND recipient = $2 RETURNING id',
    [id, username]
  );
  if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Notification not found');
  res.json({ data: { id } });
});
