import type { IncomingMessage, ServerResponse } from 'node:http';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /**
       * The raw bytes of the body — only for incoming webhooks (`/api/hooks/…`), whose signature
       * is verified over exactly these bytes (ADR 0441). Not set otherwise.
       */
      rawBody?: Buffer;
    }
  }
}

/** Prefix of the webhook entry points — compared in lowercase, Express routes case-insensitively. */
export const HOOKS_PRAEFIX = '/api/hooks/';
/** Prefix of the Leitstand entry point (ADR 0517) — there too the signature covers the raw bytes. */
export const LEITSTAND_PRAEFIX = '/api/leitstand/eingang/';

/**
 * The path of a request target — also in absolute form (`POST http://host/api/hooks/…`, RFC 9112
 * 3.2.2), which Express routes just the same (ADR 0441, addendum K5). Without a path: empty.
 */
export function pfadDerAnfrage(url: string | undefined): string {
  if (!url) return '';
  if (url.startsWith('/')) return url.split('?')[0] ?? '';
  try {
    return new URL(url).pathname;
  } catch {
    return '';
  }
}

/**
 * `verify` callback of the JSON parser (ADR 0441): it receives the bytes **before** they become JSON,
 * and holds on to them on the request for the webhook entry points. A second parser in front would have
 * reordered the middleware chain; the limit (1 MB) stays the same because it is the same parser.
 * For all other paths it does nothing — no second reference to every body of the instance.
 */
export function rohKoerperFuerHooks(req: IncomingMessage, _res: ServerResponse, buf: Buffer): void {
  const pfad = pfadDerAnfrage(req.url).toLowerCase();
  if (pfad.startsWith(HOOKS_PRAEFIX) || pfad.startsWith(LEITSTAND_PRAEFIX)) {
    (req as IncomingMessage & { rawBody?: Buffer }).rawBody = buf;
  }
}
