import express, { Router, type Response } from 'express';
import { z } from 'zod';

import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import { audit } from '../services/audit-service.js';
import {
  anfragePruefen,
  dcrAn,
  entscheiden,
  letzterEntzug,
  OAuthFehler,
  registrieren,
  ressourcenMetadaten,
  serverMetadaten,
  token,
  type Anfrage,
} from '../services/oauth.js';
import { PERSOENLICH_HOECHSTENS_TAGE } from '@morfira/zod-schemas';
import { bauenErlaubt } from '../services/instance-settings.js';
import { bauFreigabePruefen } from '../services/mcp-bau.js';

/**
 * OAuth for third-party agents (ADR 0426). Two routers, because the addresses belong to two worlds:
 *
 * - `wellKnownRouter` under `/.well-known` — the discovery that the specification requires at the root of the
 *   instance (RFC 9728, RFC 8414). Without sign-in: it only describes where to go.
 * - `oauthRouter` under `/api/oauth` — registration and token (without a person: the client speaks),
 *   plus checking and deciding the consent (with a person: the session's bearer, like every route of the
 *   UI). The consent page itself is a page of the SPA under `/oauth/authorize` — a
 *   page request carries no bearer token, the server learns the person only through the API.
 *
 * Errors at the token and registration endpoints answer in the form of RFC 6749/7591
 * (`{ error, error_description }`), not in the error format of the rest of the API: that is exactly what the clients read.
 */

export const wellKnownRouter = Router();

// At the root and with the resource's path appended — clients try both (RFC 9728 §3.1).
wellKnownRouter.get('/oauth-protected-resource', (_req, res) => {
  res.json(ressourcenMetadaten());
});
wellKnownRouter.get('/oauth-protected-resource/mcp', (_req, res) => {
  res.json(ressourcenMetadaten());
});

wellKnownRouter.get('/oauth-authorization-server', async (_req, res) => {
  res.json(serverMetadaten(await dcrAn()));
});

export const oauthRouter = Router();

function oauthFehler(res: Response, err: unknown): void {
  if (err instanceof OAuthFehler) {
    res.status(400).json({ error: err.code, error_description: err.message });
    return;
  }
  throw err;
}

// POST /api/oauth/register — dynamische Registrierung (RFC 7591), abschaltbar (E26).
oauthRouter.post('/register', async (req, res) => {
  try {
    res.status(201).json(await registrieren((req.body ?? {}) as Record<string, unknown>));
  } catch (err) {
    oauthFehler(res, err);
  }
});

// POST /api/oauth/token — `authorization_code` (PKCE) and `refresh_token` (rotating). Clients send
// the form as `application/x-www-form-urlencoded` (RFC 6749); the app parser already accepts JSON.
oauthRouter.post(
  '/token',
  express.urlencoded({ extended: false, limit: '16kb' }),
  async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      res.json(await token((req.body ?? {}) as Record<string, unknown>));
    } catch (err) {
      oauthFehler(res, err);
    }
  }
);

/** There is no consent on the shared device — like creating an access (ADR 0423). */
function person(req: express.Request): string {
  if (req.auth!.dev || req.auth!.geraet) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Agent access is not granted on the shared device'
    ).withMessageKey('serverErrors.oauth.sharedDevice');
  }
  return req.auth!.username;
}

const ANFRAGE_FELDER = [
  'client_id',
  'redirect_uri',
  'response_type',
  'code_challenge',
  'code_challenge_method',
  'state',
  'resource',
] as const;

function anfrageAus(quelle: Record<string, unknown>): Anfrage {
  const a: Record<string, unknown> = {};
  for (const k of ANFRAGE_FELDER) if (quelle[k] !== undefined) a[k] = quelle[k];
  return a as Anfrage;
}

// GET /api/oauth/anfrage?… — checks an authorization request for the consent page: who is asking,
// where does it return to? An error is **shown**, not redirected (the redirect is
// not verified then).
oauthRouter.get('/anfrage', requireAuth, async (req, res) => {
  const wer = person(req);
  try {
    const g = await anfragePruefen(anfrageAus(req.query as Record<string, unknown>));
    const entzogen = await letzterEntzug(wer, g.client.clientId);
    res.json({
      data: {
        clientId: g.client.clientId,
        clientName: g.client.name,
        art: g.client.art,
        redirectHost: new URL(g.redirectUri).host,
        localhost: g.localhost,
        hoechstensTage: PERSOENLICH_HOECHSTENS_TAGE,
        // Building from outside (ADR 0427): offered only to an instance admin, only with the switch.
        bauenMoeglich: req.auth!.isAdmin === true && (await bauenErlaubt()),
        // This client's access was recently revoked (B13): the page says so and requires
        // an explicit confirmation (`trotzEntzug`).
        entzogenAm: entzogen?.toISOString() ?? null,
      },
    });
  } catch (err) {
    if (err instanceof OAuthFehler) throw new AppError(400, 'BAD_REQUEST', err.message);
    throw err;
  }
});

const entscheidungSchema = z.object({
  erlaubt: z.boolean(),
  tage: z.number().int().min(1).max(PERSOENLICH_HOECHSTENS_TAGE).default(30),
  bauen: z.boolean().default(false),
  /** Allow again after a revocation (B13) — without it the service refuses. */
  trotzEntzug: z.boolean().default(false),
});

// POST /api/oauth/entscheidung { …Anfrage, erlaubt, tage } — the person consents or declines. Consenting
// creates their personal access (ADR 0423); the response names the redirect with the code.
oauthRouter.post('/entscheidung', requireAuth, async (req, res) => {
  const wer = person(req);
  const body = (req.body ?? {}) as Record<string, unknown>;
  const wahl = entscheidungSchema.safeParse(body);
  if (!wahl.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Check erlaubt and tage (1–90)').withMessageKey(
      'serverErrors.oauth.decisionInvalid'
    );
  }
  // Only an instance admin sets the build grant, established in this session (ADR 0427, P5).
  if (wahl.data.erlaubt && wahl.data.bauen) await bauFreigabePruefen(req.auth!);
  try {
    const ergebnis = await entscheiden(wer, anfrageAus(body), wahl.data);
    await audit({
      username: wer,
      action: wahl.data.erlaubt ? 'oauth_grant' : 'oauth_deny',
      objectType: 'oauth_client',
      objectId: String(body['client_id'] ?? ''),
      after: {
        tage: wahl.data.tage,
        bauen: wahl.data.erlaubt && wahl.data.bauen,
        ...(wahl.data.trotzEntzug ? { trotzEntzug: true } : {}),
      },
    });
    res.json({ data: ergebnis });
  } catch (err) {
    if (err instanceof OAuthFehler) {
      throw new AppError(err.code === 'access_denied' ? 403 : 400, 'BAD_REQUEST', err.message);
    }
    throw err;
  }
});
