import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { config } from '../config.js';
import { getConnectionStats } from '../services/sse-manager.js';
import { codeStand } from '../services/ops/code-stand.js';

export const sessionInfoRouter = Router();

/**
 * GET /api/session-info — server-side facts for the session-diagnostics panel (ADR 0061).
 * Every authenticated user gets version/serverTime/requestId (the support bundle needs a
 * server reference point); admins additionally get runtime transparency (uptime, live SSE
 * connections). Deliberately thin: the panel merges this with client-side session state and
 * builds the redacted bundle on the client — no per-user data leaves here.
 */
sessionInfoRouter.get('/', requireAuth, (req, res) => {
  const base = {
    version: config.suiteVersion,
    serverTime: new Date().toISOString(),
    requestId: req.requestId ?? null,
  };
  if (!req.auth?.isAdmin) {
    res.json({ data: base });
    return;
  }
  const sse = getConnectionStats();
  res.json({
    data: {
      ...base,
      uptimeSec: Math.round(process.uptime()),
      sseUsers: sse.users,
      sseConnections: sse.connections,
      // Which code is running (ADR 0492) — the test bench keeps runs of different states apart.
      codeStand: codeStand(),
    },
  });
});
