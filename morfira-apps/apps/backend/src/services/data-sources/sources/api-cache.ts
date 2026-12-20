import { createHash } from 'node:crypto';

/**
 * Cache for the responses of the `api` data source (ADR 0116).
 *
 * `cacheSeconds` had always been in the data source schema **and was read nowhere** — a
 * field name that made a promise nobody kept. For a foreign interface that is the
 * difference between usable and dead after a thousand clicks: OMDb allows 1,000 calls a day, and
 * a page that three people use burns through that in one afternoon.
 *
 * **Only the `api` source.** It is the only one with a foreign quota and unpredictable latency
 * — the same reason why only it carries `deferInitialLoad`. A cache over
 * local sources would trade freshness for nothing.
 *
 * **In-process**, like the token blocklist: one process, one memory. A restart empties it; that
 * is no loss.
 */

interface Eintrag {
  /** The rows — **always handed out as a copy**, see `readApiCache`. */
  rows: unknown[];
  /** Point in time from which the entry no longer applies (ms since epoch). */
  bis: number;
}

const speicher = new Map<string, Eintrag>();

/**
 * Upper limit of entries. Without it the memory grows with every address ever queried — and
 * addresses contain search terms, so potentially infinitely many.
 */
const MAX_EINTRAEGE = 200;

/**
 * The key of a fetch: app, method, address, headers and body — **hashed**.
 *
 * Hashed not out of thrift: the headers contain the resolved secret. It does not belong
 * as plain text in a key that someone will log at some point. The app identifier is
 * deliberately included — two apps that query the same address with different credentials are
 * two different questions.
 */
export function apiCacheKey(input: {
  appId: number | string;
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | undefined;
}): string {
  const kopf = Object.entries(input.headers)
    .map(([k, v]) => `${k.toLowerCase()}:${v}`)
    .sort()
    .join('|');
  return createHash('sha256')
    .update(`${input.appId} ${input.method} ${input.url} ${kopf} ${input.body ?? ''}`)
    .digest('hex');
}

/**
 * The key of an `api` source from its **fully built** request — the one path for the free
 * source and the operation (ADR 0443, correction H1). Until here the operation source formed it from
 * the headers of the **operation**; `X-End-User` (connector with `forwardEndUser`) only came in at
 * dispatch, and Bert got Anna's rows from the cache. Now everything counts that the build
 * adds. Only the request identifier (`X-Request-Id`, new for each request) does not count — it does not determine the
 * response and made every entry unique.
 */
export function quellCacheSchluessel(
  appId: number | string,
  gebaut: {
    method: string;
    url: string;
    headers: Record<string, string>;
    body: string | undefined;
  },
  /**
   * Which connection of an `oauth2_user` connector applies (generation and time, second round
   * reviewer N8): the build is offline and does not know the token — without this part the cache
   * would deliver the old account's rows after another account was connected.
   */
  verbindung?: string | null
): string {
  const headers = Object.fromEntries(
    Object.entries(gebaut.headers).filter(([k]) => k.toLowerCase() !== 'x-request-id')
  );
  return apiCacheKey({
    appId: verbindung ? `${appId}#${verbindung}` : appId,
    method: gebaut.method,
    url: gebaut.url,
    headers,
    body: gebaut.body,
  });
}

/**
 * The cached rows — or `undefined` if nothing is (any longer) there.
 *
 * A **copy** is handed out. The caller passes the rows on to `applyFunctionColumns`,
 * and that writes its computed columns **into the rows** (ADR 0073). Without a
 * copy the second hit would already carry the first one's columns — and by the third they would be
 * computed twice.
 */
export function readApiCache(key: string, jetzt = Date.now()): unknown[] | undefined {
  const eintrag = speicher.get(key);
  if (!eintrag) return undefined;
  if (eintrag.bis <= jetzt) {
    speicher.delete(key);
    return undefined;
  }
  return structuredClone(eintrag.rows);
}

/** Stores the rows for `sekunden`. `sekunden <= 0` means "do not store". */
export function writeApiCache(
  key: string,
  rows: unknown[],
  sekunden: number,
  jetzt = Date.now()
): void {
  if (!(sekunden > 0)) return;
  if (speicher.size >= MAX_EINTRAEGE) raeumen(jetzt);
  speicher.set(key, { rows: structuredClone(rows), bis: jetzt + sekunden * 1000 });
}

/**
 * Make room: first what has expired, and if that is not enough, what expires earliest.
 * No LRU — what expires first is most likely to become worthless anyway, and access statistics would be
 * more bookkeeping than this cache is worth.
 */
function raeumen(jetzt: number): void {
  for (const [key, eintrag] of speicher) {
    if (eintrag.bis <= jetzt) speicher.delete(key);
  }
  if (speicher.size < MAX_EINTRAEGE) return;
  const nachAblauf = [...speicher.entries()].sort((a, b) => a[1].bis - b[1].bis);
  const zuViel = speicher.size - MAX_EINTRAEGE + 1;
  for (const [key] of nachAblauf.slice(0, zuViel)) speicher.delete(key);
}

/** Empties the cache — for tests and for the case that someone wants to discard it at runtime. */
export function clearApiCache(): void {
  speicher.clear();
}

/** Number of stored entries (diagnostics/tests). */
export function apiCacheSize(): number {
  return speicher.size;
}
