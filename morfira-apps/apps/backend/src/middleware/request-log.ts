import type { Request, Response, NextFunction } from 'express';
import { maskSecretPaths } from '@morfira/builder-shared';
import { logger } from '../logger.js';

/**
 * One line per request — **also in production** (B4, ADR 0140).
 *
 * `morgan('dev')` ran only outside production; a production instance thus wrote no
 * request log. Replacing it is not a question of format: the line carries the request ID, and only
 * then does the thread from ADR 0061 get its second end.
 *
 * On the `finish` event of the response, not before: only then are status and duration known. The
 * body is not logged — neither request nor response; what happened functionally is in the
 * audit, runs and events, and a log that writes payload data is a privacy risk
 * with no counter-value.
 *
 * The route is logged as a **pattern** (`req.route`/`baseUrl`, otherwise the path), so that similar
 * requests collapse and an identifier in the path does not make every line unique.
 */
export function requestLog(req: Request, res: Response, next: NextFunction): void {
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const durationMs = Number((process.hrtime.bigint() - started) / 1_000_000n);
    const fields = {
      requestId: req.requestId,
      method: req.method,
      route: routePattern(req),
      status: res.statusCode,
      durationMs,
      ...(req.auth?.username ? { username: req.auth.username } : {}),
    };
    // A 5xx is worth a warning: whoever raises the level to get peace and quiet should still
    // see the failures.
    if (res.statusCode >= 500) logger.warn(fields, 'request failed');
    else logger.info(fields, 'request');
  });
  next();
}

/**
 * The route pattern of a request. Express knows it only after matching — so in the `finish` hook.
 * Kept pure (takes only the three fields read), so that the composition can be tested.
 */
export function routePattern(
  req: Pick<Request, 'originalUrl'> & { baseUrl?: string; route?: { path?: string } }
): string {
  const base = req.baseUrl ?? '';
  const path = req.route?.path;
  if (path) return `${base}${path === '/' ? '' : path}` || '/';
  // Without a match (404, middleware abort) the raw path stays — without query, because that is where
  // user input sits, and with masked secret segments: a `GET` on a webhook address
  // hits no route and would otherwise write the token into the log (ADR 0184).
  return maskSecretPaths((req.originalUrl ?? '').split('?')[0] ?? '/');
}
