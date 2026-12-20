/**
 * Checks the path under which an image is fetched via an HTTP connector (ADR 0118).
 *
 * **This is the place where an image detour would become an open proxy.** Unlike the
 * attachment path of the Knowledge app (where the server forms the path itself), here it necessarily comes
 * from the client: the address of a film poster is in the response of the search (`poster_path`), and the
 * server would have to repeat the whole search to derive it. So the client may name the path
 * — but only a path, and only on the base that the operator set in the connector.
 *
 * What slips through here becomes a tool: `joinUrl` replaces the base for an **absolute** address
 * (that is intended and documented there), and a `..` segment leads to other endpoints
 * of the same host — with a connector with credentials, that is to data that nobody released.
 *
 * Pure and tested so that the rule stays readable instead of disappearing into a route.
 */

/** Upper limit: an image path is short; anything longer is an attempt, nothing real. */
const MAX_LAENGE = 512;

/** Ordinary path characters are allowed — no `?`, no `#`, no control characters. */
const ERLAUBT = /^[A-Za-z0-9._~\-/@:+,()'!$&=]*$/;

export interface PfadPruefung {
  ok: boolean;
  /** Why it was rejected — for the error message; empty on `ok`. */
  grund?: string;
}

export function checkImagePath(roh: unknown): PfadPruefung {
  if (typeof roh !== 'string' || roh.trim() === '') {
    return { ok: false, grund: 'path is required' };
  }
  const pfad = roh.trim();
  if (pfad.length > MAX_LAENGE) return { ok: false, grund: 'path is too long' };

  // An absolute address would **replace** the connector base (`joinUrl`) — exactly that it must not do
  // here. Scheme-relative (`//host/…`) also points to a foreign host.
  if (/^[a-z][a-z0-9+.-]*:/i.test(pfad)) return { ok: false, grund: 'absolute URLs are not allowed' };
  if (pfad.startsWith('//')) return { ok: false, grund: 'absolute URLs are not allowed' };

  // No breaking out of the base, in any spelling. `%2e%2e` is not caught by the character check
  // anyway, because `%` is not allowed at all — the explicit check is here nonetheless,
  // because it names the intent.
  if (pfad.split('/').some((teil) => teil === '..')) {
    return { ok: false, grund: 'path traversal is not allowed' };
  }

  // Query and fragment stay out: they do not belong to an image path, and a parameter from
  // foreign hands next to a connector auth is an attack surface without any return.
  if (!ERLAUBT.test(pfad)) return { ok: false, grund: 'path contains disallowed characters' };

  return { ok: true };
}

/** Only real images are passed through — otherwise it would be a proxy for arbitrary content. */
export function isImageMime(mime: string): boolean {
  const typ = mime.split(';')[0]?.trim().toLowerCase() ?? '';
  return typ.startsWith('image/') && !typ.includes('svg');
}

/**
 * The file name of a download — sanitized, never raw from the request.
 *
 * It ends up in `Content-Disposition`, thus in a **header**: a name with a line break or
 * quote would be a header injection. Only what a file name needs therefore remains allowed;
 * everything else becomes `_`. Without a suggestion it is derived from the last path segment, and
 * if that yields nothing either, the file is called `download`.
 *
 * Deliberately **ASCII-only**: `Content-Disposition` with umlauts requires the `filename*` encoding
 * per RFC 5987, and a half-encoded header is worse than a plain name.
 */
export function dateinameFuerDownload(vorschlag: string, pfad: string): string {
  const ausPfad = (pfad.split('?')[0] ?? '').split('/').filter(Boolean).pop() ?? '';
  const roh = (vorschlag || ausPfad || 'download').normalize('NFKD');
  const sauber = roh
    .replace(/[^\x20-\x7E]/g, '') // everything outside printable ASCII
    .replace(/["\\/:*?<>|\r\n]/g, '_')
    .replace(/^\.+/, '') // no leading dot: no hidden file, no `..`
    .trim()
    .slice(0, 120);
  return sauber || 'download';
}
