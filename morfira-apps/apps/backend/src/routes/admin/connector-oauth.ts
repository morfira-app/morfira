import { Router } from 'express';
import { connectorOAuthCompleteSchema } from '@morfira/zod-schemas';
import type { ConnectorOAuthCompleteInput } from '@morfira/zod-schemas';

import { validateBody, parseId } from './shared.js';
import {
  completeConnect,
  connectionStatus,
  disconnect,
  startConnect,
  vorschauConnect,
} from '../../services/http-connectors/oauth2-user-verbinden.js';

/**
 * Connect an account to an HTTP connector (`auth.kind = 'oauth2_user'`, ADR 0442). A router of its
 * own next to `connectors.ts`, behind the same barrier (`requireAuth` + `requireAdmin`) and the
 * same audit trail; every route logs for itself (start, completion, failure, disconnect).
 *
 * Deliberately **no** unauthenticated callback route: the provider sends the browser to a page of the
 * UI (`/oauth/connector-callback`), and that passes `state` and `code` on here with the admin's
 * session — so only whoever started can complete (ADR 0442, section “Rückruf” (callback)).
 */
export const connectorOAuthRouter = Router();

// GET /api/admin/http-connectors/:id/oauth — state of the connection + callback address
connectorOAuthRouter.get('/http-connectors/:id/oauth', async (req, res) => {
  const id = parseId(req.params['id']);
  res.json({ data: await connectionStatus(id, req.auth!.username) });
});

// GET /api/admin/http-connectors/:id/oauth/vorschau — what the confirmation shows, without `state`
connectorOAuthRouter.get('/http-connectors/:id/oauth/vorschau', async (req, res) => {
  const id = parseId(req.params['id']);
  res.json({ data: await vorschauConnect(id, req.auth!.username) });
});

// POST /api/admin/http-connectors/:id/oauth/start — Verbinden beginnen: Autorisierungs-Adresse
connectorOAuthRouter.post('/http-connectors/:id/oauth/start', async (req, res) => {
  const id = parseId(req.params['id']);
  res.json({ data: await startConnect(id, req.auth!.username) });
});

// POST /api/admin/http-connectors/oauth/complete — completion from the callback page (signed in)
connectorOAuthRouter.post(
  '/http-connectors/oauth/complete',
  validateBody(connectorOAuthCompleteSchema),
  async (req, res) => {
    const input = req.body as ConnectorOAuthCompleteInput;
    res.json({ data: await completeConnect(input, req.auth!.username) });
  }
);

// DELETE /api/admin/http-connectors/:id/oauth — disconnect (revocation at the provider, if declared)
connectorOAuthRouter.delete('/http-connectors/:id/oauth', async (req, res) => {
  const id = parseId(req.params['id']);
  res.json({ data: await disconnect(id, req.auth!.username) });
});
