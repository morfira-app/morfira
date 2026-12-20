import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';

import { config } from './config.js';
import {
  resolveLimiter,
  appsLimiter,
  authLimiter,
  geraetLimiter,
  hookLimiter,
  mcpLimiter,
} from './middleware/rate-limit.js';
import { healthRouter } from './routes/health.js';
import { authRouter } from './routes/auth.js';
import { geraetRouter } from './routes/geraet.js';
import { bootstrapRouter } from './routes/bootstrap.js';
import { brandingRouter } from './routes/branding.js';
import { appearanceRouter } from './routes/appearance.js';
import { featuresRouter } from './routes/features.js';
import { sessionInfoRouter } from './routes/session-info.js';
import { helpRouter } from './routes/help.js';
import { searchRouter } from './routes/search.js';
import { agentenRouter } from './routes/agenten.js';
import { assistentRouter } from './routes/assistent.js';
import { assistentGedaechtnisRouter } from './routes/assistent-gedaechtnis.js';
import { heuteRouter } from './routes/heute.js';
import { pushRouter } from './routes/push.js';
import { appsRouter } from './routes/apps.js';
import { adminRouter } from './routes/admin.js';
import { streamRouter, notificationsRouter } from './routes/notifications.js';
import { hooksRouter } from './routes/hooks.js';
import { solverRouter } from './routes/solver.js';
import { mcpRouter } from './routes/mcp.js';
import { oauthRouter, wellKnownRouter } from './routes/oauth.js';
import { resourcesRouter } from './routes/resources.js';
import { publicRouter } from './routes/public.js';
import { clientErrorsRouter } from './routes/client-errors.js';
import { metricsRouter } from './routes/metrics.js';
import { betreuungRouter } from './routes/betreuung.js';
import { leitstandRouter } from './routes/leitstand.js';
import { notFoundHandler, errorHandler } from './middleware/error-handler.js';
import { requestId } from './middleware/request-id.js';
import { requestLog } from './middleware/request-log.js';
import { rohKoerperFuerHooks } from './middleware/raw-body.js';

export function createApp() {
  const app = express();

  // Trust exactly as many proxy hops as the deployment form puts in front of the backend (ADR 0177):
  // base Compose 1 (nginx), TLS overlay 2 (Caddy → nginx) — `TRUST_PROXY_HOPS`, set in Compose.
  // Too few ⇒ `req.ip` is a proxy, and the rate limiters keep ONE budget for all clients
  // (a single caller locks login and API for everyone). That was the case under HTTPS as long as
  // `1` was hard-coded here. Too many ⇒ a client chooses its own address via `X-Forwarded-For`.
  // Express counts from the right: what the trusted hops appended counts; everything to the left of
  // it was written by the client and is ignored.
  app.set('trust proxy', config.trustProxyHops);

  // Correlation id first, so every response (incl. errors) carries `X-Request-Id` (ADR 0061).
  app.use(requestId);

  /*
   * Security headers (S-9).
   *
   * **Important regarding scope (ADR 0096):** A CSP applies per *document*. This header is attached
   * to the JSON responses under `/api` and thus does not protect the application — the page itself
   * is served by nginx (or, in dev, the Vite server). The effective policy is therefore in
   * `apps/frontend/nginx.conf`; here it stays as defense in depth for everything delivered directly
   * by the backend.
   *
   * `'unsafe-inline'` has been removed: the production build demonstrably runs without a violation
   * (spike V6). What is no longer needed should not be here — otherwise it migrates back, on the
   * next copy, to where it takes effect.
   */
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
        },
      },
    })
  );

  // CORS
  app.use(
    cors({
      origin: config.corsOrigin,
      credentials: true,
      // Let the browser read the correlation id cross-origin (dev: FE :5173 → BE :3001).
      exposedHeaders: ['X-Request-Id'],
    })
  );

  // Body parsing + cookies. For `/api/hooks/…` the `verify` callback keeps the raw bytes — a
  // webhook's signature applies to them, not to the parsed JSON (ADR 0441).
  app.use(express.json({ limit: '1mb', verify: rohKoerperFuerHooks }));
  app.use(cookieParser(config.cookieSecret));

  // One structured line per request — in **every** environment (B4, ADR 0140). `morgan('dev')`
  // used to sit here behind `NODE_ENV !== 'production'`: of all things a production instance wrote
  // no request log, and the request ID appeared in no log line. `LOG_LEVEL` controls the level.
  app.use(requestLog);

  // Rate-limit groups (V5) — one budget per router family, built via the central factory.
  // Routes
  app.use('/api/health', healthRouter);
  app.use('/metrics', metricsRouter); // Prometheus-Scrape (unauth, intern) — Betriebsmetriken

  // Before `/api/auth`: a device's person picker has its own throttle (ADR 0328).
  app.use('/api/auth/geraet', geraetLimiter(), geraetRouter);
  app.use('/api/auth', authLimiter(), authRouter); // tight: login brute-force
  // OAuth for foreign agents (ADR 0426): registration, token, consent — tightly throttled like
  // login; the discovery at the instance root (RFC 9728/8414) like reloading.
  app.use('/api/oauth', authLimiter(), oauthRouter);
  app.use('/.well-known', resolveLimiter(), wellKnownRouter);
  app.use('/api/bootstrap', resolveLimiter(), bootstrapRouter); // one-shot app-shell aggregate
  app.use('/api/branding', resolveLimiter(), brandingRouter); // instance-wide header branding (auth, all roles)
  app.use('/api/appearance', resolveLimiter(), appearanceRouter); // released stylesheets as text/css (ADR 0095, also anonymous)
  app.use('/api/features', resolveLimiter(), featuresRouter); // instance-wide feature toggles (auth, all roles)
  app.use('/api/session-info', resolveLimiter(), sessionInfoRouter); // session-diagnostics facts (auth; admin extras, ADR 0061)
  app.use('/api/help', resolveLimiter(), helpRouter); // read/search building-block docs (auth, all roles — ADR 0060)
  app.use('/api/search', resolveLimiter(), searchRouter); // quick search of the command palette (RBAC-scoped)
  app.use('/api/apps', appsLimiter(), appsRouter); // reloading and the rest, each its own bucket (ADR 0388)
  app.use('/api/agenten', appsLimiter(), agentenRouter); // agent workplace via the bridge to Core (ADR 0510)
  app.use('/api/assistent/gedaechtnis', appsLimiter(), assistentGedaechtnisRouter); // My memory (ADR 0551)
  app.use('/api/assistent', appsLimiter(), assistentRouter); // Mein Assistent (ADR 0546)
  app.use('/api/heute', appsLimiter(), heuteRouter); // Today: the collector without a model (ADR 0548)
  app.use('/api/push', appsLimiter(), pushRouter); // web push, prototype for spike V6 (ADR 0576)
  app.use('/api/admin', adminRouter);
  app.use('/api/stream', streamRouter); // long-lived SSE: no limiter, per-user cap (ADR 0176)
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/hooks', hookLimiter(), hooksRouter); // token-gated, unauthenticated
  // Callback from the solver service: also token-gated, but once per job (ADR 0151).
  app.use('/api/solver', hookLimiter(), solverRouter);
  // Status report for caretakers (ADR 0514): token-gated with its own caretaker token, throttled like
  // the webhooks — an RMM agent asks every few minutes, not every second.
  app.use('/api/betreuung', hookLimiter(), betreuungRouter);
  // Inbound from the control center (ADR 0517): token-gated, signed, throttled like the webhooks.
  app.use('/api/leitstand', hookLimiter(), leitstandRouter);
  app.use('/mcp', mcpLimiter(), mcpRouter); // MCP (Streamable HTTP) for Core's agents (P6) and foreign accounts — account-gated
  app.use('/api/resources', resolveLimiter(), resourcesRouter); // public static asset serving (R5)
  app.use('/api/public', resolveLimiter(), publicRouter); // anonymous read-only access to public apps (C1)
  // Error reports from the browser (ADR 0144). Own limit group: an error loop in the
  // browser is exactly the case it exists for — the throttle in the router additionally counts per user.
  app.use('/api/client-errors', hookLimiter(), clientErrorsRouter);

  // 404 + global error handler (must be last)
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
