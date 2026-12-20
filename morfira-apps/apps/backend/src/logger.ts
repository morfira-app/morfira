import {
  pino,
  stdSerializers,
  type DestinationStream,
  type Logger,
  type LoggerOptions,
} from 'pino';
import { maskSecretPaths } from '@morfira/builder-shared';
import { config } from './config.js';

/**
 * The structured logger (building block 5 of the runtime diagnostics, ADR 0140).
 *
 * Before, there was none: 60 free-form `console.*` lines in 38 files, and the HTTP logger `morgan`
 * ran **only outside production** — so a production instance wrote no request log at all.
 * That made the request ID from ADR 0061 a thread with only one end: it was in the response header
 * and in not a single log line. "What does the server know about this request?" meant searching by
 * time of day.
 *
 * Three decisions:
 *
 *  - **JSON to stdout.** Docker collects it; a log viewer is deliberately not part of the product
 *    (the target customer has no monitoring infrastructure, ADR 0047) — the question answered is
 *    that about *one* request, and the thread endpoint answers it from the database.
 *  - **Field names close to OTel** (`requestId`, `route`, `status`, `durationMs`, `username`, `appId`),
 *    so that a later export is a sink and not a rebuild.
 *  - **Level via `LOG_LEVEL`**, default `info`; silent in tests, otherwise every suite would be
 *    written over.
 */

/** What may travel along on the way to a log line — the fields that will later be searched for. */
export interface LogFields {
  requestId?: string;
  username?: string;
  appId?: number;
  route?: string;
  status?: number;
  durationMs?: number;
  pageSlug?: string;
  elementId?: number;
  actionId?: number;
  runId?: number;
  err?: unknown;
  [key: string]: unknown;
}

/**
 * The level: a set `LOG_LEVEL` wins, otherwise `info` — and `silent` in tests, otherwise
 * every suite would write along. Kept pure (values instead of `process.env`, env seam rule), so that the
 * resolution can be tested without a process environment.
 */
export function resolveLogLevel(logLevel: string | undefined, nodeEnv: string): string {
  const explizit = logLevel?.trim();
  if (explizit) return explizit;
  return nodeEnv === 'test' ? 'silent' : 'info';
}

/** The fields of a line that can carry an address — no matter who is writing it right now. */
const PFAD_FELDER = ['route', 'path', 'url', 'originalUrl'] as const;

/**
 * Mask secret paths **before** a line is created (ADR 0184). At the logger instead of at every
 * caller: the raw webhook path came in through the error handler, the next one would come in through a
 * place nobody thinks of today. Pure and exported so that the rule can be tested without a stream.
 */
export function maskLogFields(felder: Record<string, unknown>): Record<string, unknown> {
  let out = felder;
  for (const feld of PFAD_FELDER) {
    const wert = felder[feld];
    if (typeof wert !== 'string') continue;
    const maskiert = maskSecretPaths(wert);
    if (maskiert !== wert) out = { ...out, [feld]: maskiert };
  }
  return out;
}

/**
 * A line's error like pino's default — only with a masked message and stack: an error that
 * quotes its address would otherwise carry the token past `maskLogFields`.
 */
function fehlerSerialisieren(err: Error): Record<string, unknown> {
  const s = stdSerializers.err(err) as unknown as Record<string, unknown>;
  return {
    ...s,
    ...(typeof s['message'] === 'string' ? { message: maskSecretPaths(s['message']) } : {}),
    ...(typeof s['stack'] === 'string' ? { stack: maskSecretPaths(s['stack']) } : {}),
  };
}

/**
 * Build the logger — a factory, so that a test can have it write into its own stream with the
 * **same** configuration (otherwise it would test a replica, not the logger).
 */
export function createLogger(level: string, destination?: DestinationStream): Logger {
  const optionen: LoggerOptions = {
    level,
    base: { service: 'apps-backend' },
    // The time as an ISO string: a human who has to match a message with a log line
    // does not read milliseconds since 1970.
    timestamp: () => `,"time":"${new Date().toISOString()}"`,
    redact: {
      // What never belongs in a line — not even accidentally via a passed-through object.

      paths: ['req.headers.authorization', 'headers.authorization', 'password', 'token', 'secret'],
      censor: '[redacted]',
    },
    formatters: { log: maskLogFields },
    serializers: { err: fehlerSerialisieren },
  };
  return destination ? pino(optionen, destination) : pino(optionen);
}

export const logger: Logger = createLogger(resolveLogLevel(config.logLevel, config.nodeEnv));
