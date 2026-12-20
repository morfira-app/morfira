import express, { Router, type Request, type RequestHandler } from 'express';

import { pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';
import { runAction } from '../services/actions/engine.js';
import { hashWebhookToken } from '../services/actions/webhook-token.js';
import {
  erkenneHandshake,
  pruefeWebhookSignatur,
  type WebhookRejectReason,
} from '../services/actions/webhook-signatur.js';
import {
  ereignisKoerper,
  formularKoerper,
  hatKoerper,
  leseWebhookDeklaration,
  protokolliereAblehnung,
  protokolliereHandshake,
  webhookGeheimnis,
  weitergereichteKopfzeilen,
} from '../services/actions/webhook-eingang.js';
import { buildSystemContextTree } from '../services/context.js';
import { emitWorkflowEvent } from '../services/workflows/event-bus.js';
import { runWithCostBearer } from '../services/ai/cost-bearer.js';
import { betreiber } from '../services/instance-settings.js';

/**
 * Inbound webhook (phase 17). An action with a webhook token set can be triggered server-side
 * via `POST /api/hooks/:token` — the token IS the secret (no auth header). The
 * body is passed to the action as `vars` (`${vars.X}`). No special path: exactly
 * `runAction` runs, as with the button, only with a system context instead of a request context.
 *
 * With `config.webhook` (ADR 0441) additionally: signature verification over the raw body **before** anything
 * else, a confirmation handshake that never starts a run, and the body together with
 * selected headers on the `webhook:received` event.
 */
export const hooksRouter = Router();

/** The raw bytes — `undefined` if a body was there but is not available raw. */
function rohKoerper(req: Request): Buffer | undefined {
  if (req.rawBody) return req.rawBody;
  if (Buffer.isBuffer(req.body)) return req.body;
  return hatKoerper(req.headers) ? undefined : Buffer.alloc(0);
}

/** The body as action and workflow see it: JSON or form, otherwise `undefined`. */
function geparsterKoerper(req: Request, roh: Buffer | undefined): unknown {
  if (req.body !== undefined && !Buffer.isBuffer(req.body)) return req.body as unknown;
  if (roh && roh.length > 0 && req.is('application/x-www-form-urlencoded')) {
    return formularKoerper(roh) ?? undefined;
  }
  return undefined;
}

interface HookAktion {
  id: number;
  app_id: number;
  verantwortlich?: string | null;
  config?: unknown;
}

/**
 * Token first, then the body (ADR 0441, addendum K4): an unknown token reads no body
 * that has not already been read by the application's JSON parser.
 */
const aktionZumToken: RequestHandler = async (req, res, next) => {
  const raw = req.params['token'];
  const token = Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
  if (!token) throw new AppError(400, 'BAD_REQUEST', 'Missing token');

  // The lookup is by hash (ADR 0179): only the hash is stored. A constant-time comparison
  // gains nothing here — the database compares hashes, and how long it takes for the hash of a
  // guessed token reveals nothing about the token behind it.
  const found = await pool.query<HookAktion>(
    'SELECT id, app_id, verantwortlich, config FROM app.application_action WHERE webhook_token_hash = $1 AND is_active = true',
    [hashWebhookToken(token)]
  );
  const action = found.rows[0];
  if (!action) throw new AppError(404, 'HOOK_NOT_FOUND', 'No active action for this token');
  res.locals['hookAktion'] = action;
  next();
};

// Read bodies that the JSON parser does not read (form, text …) raw — with the same limit,
// only after the token. A body that has already been read (JSON) is skipped; its bytes are kept by
// `rohKoerperFuerHooks`. An unknown `Content-Encoding` is answered by the error handler with 415.
const rohParser = express.raw({ type: () => true, limit: '1mb' });

hooksRouter.post('/:token', aktionZumToken, rohParser, async (req, res) => {
  const action = res.locals['hookAktion'] as HookAktion;
  const appId = action.app_id;
  const actionId = action.id;

  // A rejection never tells the sender what was wrong — missing, wrong, stale and a
  // secret that could not be resolved all look the same. The admin reads the reason in the
  // log (`webhook:rejected`) and in the action's webhook section.
  const ablehnen = async (reason: WebhookRejectReason): Promise<never> => {
    await protokolliereAblehnung(appId, actionId, reason);
    throw new AppError(401, 'UNAUTHORIZED', 'Webhook rejected');
  };

  const decl = leseWebhookDeklaration(action.config);
  if (!decl.ok) return ablehnen('declaration_invalid');
  const webhook = decl.value;

  const roh = rohKoerper(req);
  if (webhook.signature) {
    if (!roh) return ablehnen('body_unavailable');
    const pruefung = pruefeWebhookSignatur(webhook.signature, {
      rawBody: roh,
      headers: req.headers,
      secret: await webhookGeheimnis(webhook.signature.secretRef, appId),
      nowSeconds: Math.floor(Date.now() / 1000),
    });
    if (!pruefung.ok) return ablehnen(pruefung.reason);
  }
  // Only the body is signed — forwarded headers are not (ADR 0441, addendum K1).
  const bodyVerified = webhook.signature !== undefined;

  const koerper = geparsterKoerper(req, roh);

  // The handshake comes **after** the signature: where the provider signs it (Slack), it does not bypass
  // the check; where it does not sign it, the action carries no signature declaration.
  if (webhook.handshake) {
    const hs = erkenneHandshake(
      webhook.handshake,
      koerper,
      req.query as unknown as Record<string, unknown>
    );
    if (hs.kind === 'invalid') {
      await protokolliereAblehnung(appId, actionId, 'handshake_invalid');
      throw new AppError(400, 'BAD_REQUEST', 'Webhook rejected');
    }
    if (hs.kind === 'answer') {
      await protokolliereHandshake(appId, actionId, bodyVerified);
      // Deliberately no `{ data }` envelope: the provider expects exactly the challenge (text) or an
      // object containing it — otherwise the address counts as not confirmed.
      if (hs.respond === 'json') {
        res.status(200).json({ [hs.key]: hs.challenge });
      } else {
        res.status(200).type('text/plain').send(hs.challenge);
      }
      return;
    }
  }

  const vars =
    koerper && typeof koerper === 'object' && !Array.isArray(koerper)
      ? (koerper as Record<string, unknown>)
      : {};

  // Idea 8: the inbound webhook is itself a workflow event (distinct from `action:completed`,
  // which the engine fires for every action run). Workflows can thus react specifically to inbound
  // webhooks — fire-and-forget, before the action run. Since ADR 0441 with body and
  // selected headers; the body goes to the workflows, not into the event log.
  // A webhook has no signed-in human. Whoever last saved or activated the action
  // stands in for it, otherwise the operator of the instance (ADR 0420, E8).
  const nachweis = {
    bearer: 'webhook',
    verantwortlich: action.verantwortlich?.trim() || (await betreiber()),
    ausfuehrend: 'system' as const,
  };
  const ereignis = {
    appId,
    actionId,
    bodyVerified,
    ...ereignisKoerper(koerper, roh?.length ?? 0),
    headers: weitergereichteKopfzeilen(req.headers, webhook),
  };
  const result = await runWithCostBearer(nachweis, () => {
    emitWorkflowEvent('webhook:received', ereignis, { unprotokolliert: ['body'] });
    return runAction(appId, actionId, {
      context: buildSystemContextTree({ appId, username: 'webhook' }),
      isAdmin: false,
      username: 'webhook',
      input: { vars },
    });
  });

  // A business rejection (ADR 0387) is not an error of the remote side: 422 instead of 502.
  const httpStatus = result.status === 'success' ? 200 : result.status === 'rejected' ? 422 : 502;
  res.status(httpStatus).json({
    data: {
      runId: result.runId,
      status: result.status,
      ...(result.error ? { error: result.error } : {}),
    },
  });
});
