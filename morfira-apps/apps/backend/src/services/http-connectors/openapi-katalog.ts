import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { connectorOperationSchema, type ConnectorOperation } from '@morfira/zod-schemas';
import { pfadAnBasis } from '@morfira/builder-shared';

import { AppError } from '../../middleware/error-handler.js';
import { logger } from '../../logger.js';
import { guardedFetch, readBodyBytes } from '../http-fetch.js';
import { descriptorFromOpenApi, type ScaffoldResult } from './openapi.js';
import type {
  IndexEintrag,
  IndexKopf,
  ScaffoldAuszug,
  VorschlagLuecke,
  WerkstattAuftrag,
  WerkstattErgebnis,
  WerkstattGrund,
  WerkstattMessung,
} from './openapi-werkstatt.js';

/**
 * **Index for large API descriptions** (ADR 0444).
 *
 * A description never travels through the browser or a language model (Jira 2.5 MB, Graph 44.8 MB): the
 * **server** fetches it itself via the one retrieval path (`guardedFetch`, ADR 0170) or takes an
 * uploaded file, parses it in a **worker thread with a memory limit** and keeps only a
 * slim index (method, path, `operationId`, `summary`, tags), the excerpt for the scaffolder and
 * the description packed — bounded in number, size and time, in memory only. Searching happens here in the
 * index; only what a human or the assistant chooses is resolved (`$ref`), again in the worker.
 *
 * **Limits** (measured, ADR 0444): at most {@link MAX_BESCHREIBUNG_BYTES} bytes, at most
 * {@link MAX_OPERATIONEN} operations, {@link WERKSTATT_ZEIT_MS} ms per job, heap of the thread
 * {@link WERKSTATT_HEAP_MB} MB, one job at a time (at most {@link MAX_WARTENDE} wait), at most
 * {@link MAX_JE_BENUTZER} indexes per user and {@link MAX_EINTRAEGE} in total for
 * {@link INDEX_TTL_MS} ms. Microsoft Graph (44.8 MB YAML, 18,004 operations) is above both
 * first limits and is rejected with a clear message — templates are intended for that (phase 5).
 */

/** Largest description (retrieval and upload). */
export const MAX_BESCHREIBUNG_BYTES = 16 * 1024 * 1024;
/** Most operations of a description. */
export const MAX_OPERATIONEN = 5_000;
/** Time for a job in the thread (parsing including index or suggestion). */
export const WERKSTATT_ZEIT_MS = 20_000;
/** Heap limit of the thread (old generation). */
export const WERKSTATT_HEAP_MB = 256;
/** Time for retrieving a description. */
export const ABRUF_ZEIT_MS = 30_000;
/** This many indexes the store holds; the oldest yields. */
export const MAX_EINTRAEGE = 8;
/** This many indexes a user holds; their oldest yields (acceptance A-M6: before, 4 for all). */
export const MAX_JE_BENUTZER = 2;
/** At most this many jobs wait for the thread, this long per job (A-M6, reviewer K4). */
export const MAX_WARTENDE = 3;
export const WARTEN_MS = 25_000;
/** An index stays this long after last use. */
export const INDEX_TTL_MS = 15 * 60_000;
/** Most hits of a search. */
export const MAX_TREFFER = 20;

/** A rejected index job — `details.grund` (reason) names the kind (UI: `connectorOps.import.reason.<grund>`). */
export function abgelehnt(
  grund: WerkstattGrund,
  message: string,
  extra: Record<string, unknown> = {}
) {
  const status = grund === 'busy' ? 429 : grund === 'expired' || grund === 'not_found' ? 404 : 400;
  return new AppError(status, 'API_DESCRIPTION_REJECTED', message, { grund, ...extra });
}

// ── The thread ─────────────────────────────────────────────────────────────────────────────────

/** The workshop file next to this one — `.ts` in development and tests (type stripping), `.js` after `tsc`. */
function werkstattUrl(): URL {
  return new URL(
    import.meta.url.endsWith('.ts') ? './openapi-werkstatt.ts' : './openapi-werkstatt.js',
    import.meta.url
  );
}

let belegt = false;
/** Who waits for the thread — in order of arrival, with user (fairness, reviewer N6). */
const wartende: Array<{ wer: string; weiter: () => void }> = [];

/**
 * Occupy the thread: immediately, otherwise in a small queue (at most {@link MAX_WARTENDE},
 * each at most {@link WARTEN_MS} ms). A job takes at most {@link WERKSTATT_ZEIT_MS} ms —
 * whoever waits behind it thus never waits longer than a good job duration; only a full queue
 * rejects (`busy`). **Fair** (second round, reviewer N6): every user has at most one place in
 * the queue — whoever starts four retrievals at once blocks only themselves, not everyone else. An
 * abort (`abbruch`) clears the place immediately.
 */
async function belegen(wer: string, abbruch?: AbortSignal): Promise<void> {
  if (abbruch?.aborted) throw abgelehnt('cancelled', 'Loading the description was cancelled');
  if (!belegt) {
    belegt = true;
    return;
  }
  if (wartende.some((w) => w.wer === wer)) {
    throw abgelehnt(
      'busy',
      'You are already waiting for another API description — wait for it or cancel it'
    );
  }
  if (wartende.length >= MAX_WARTENDE) {
    throw abgelehnt('busy', 'Several API descriptions are being read — try again in a moment');
  }
  await new Promise<void>((resolve, reject) => {
    const raus = () => {
      clearTimeout(uhr);
      abbruch?.removeEventListener('abort', abgebrochen);
      const i = wartende.indexOf(eintrag);
      if (i >= 0) wartende.splice(i, 1);
    };
    const eintrag = {
      wer,
      weiter: () => {
        raus();
        resolve();
      },
    };
    const abgebrochen = () => {
      raus();
      reject(abgelehnt('cancelled', 'Loading the description was cancelled'));
    };
    const uhr = setTimeout(() => {
      raus();
      reject(abgelehnt('busy', 'Another API description is being read — try again in a moment'));
    }, WARTEN_MS);
    abbruch?.addEventListener('abort', abgebrochen, { once: true });
    wartende.push(eintrag);
  });
}

/** Release the thread — pass it on to the next waiter, otherwise free. */
function freigeben(): void {
  const naechster = wartende[0];
  if (naechster) naechster.weiter();
  else belegt = false;
}

/** For tests only: how many are waiting right now, and is the thread occupied? */
export function werkstattStand(): { belegt: boolean; wartende: number } {
  return { belegt, wartende: wartende.length };
}

/**
 * Execute a job in the thread — one at a time (two large runs side by side would be the
 * double peak); others wait briefly (`belegen`). Time limit and memory limit
 * end the thread; the main process learns only the kind. An abort (the admin closes the
 * request) ends the thread immediately and releases it (reviewer N6).
 */
export async function inWerkstatt(
  auftrag: WerkstattAuftrag,
  {
    zeitMs = WERKSTATT_ZEIT_MS,
    heapMb = WERKSTATT_HEAP_MB,
    wer = '',
    abbruch,
  }: { zeitMs?: number; heapMb?: number; wer?: string; abbruch?: AbortSignal | undefined } = {}
): Promise<WerkstattErgebnis> {
  await belegen(wer, abbruch);
  try {
    return await new Promise<WerkstattErgebnis>((resolve) => {
      let fertig = false;
      const ende = (e: WerkstattErgebnis) => {
        if (fertig) return;
        fertig = true;
        clearTimeout(uhr);
        abbruch?.removeEventListener('abort', abgebrochen);
        void worker.terminate();
        resolve(e);
      };
      const abgebrochen = () => ende({ ok: false, grund: 'cancelled' });
      const worker = new Worker(werkstattUrl(), {
        workerData: { openapiWerkstatt: true },
        // The thread inherits neither environment nor start arguments (secrets, loaders are in there).
        env: {},
        argv: [],
        execArgv: [],
        resourceLimits: { maxOldGenerationSizeMb: heapMb, maxYoungGenerationSizeMb: 32 },
      });
      const uhr = setTimeout(() => ende({ ok: false, grund: 'timeout' }), zeitMs);
      abbruch?.addEventListener('abort', abgebrochen, { once: true });
      if (abbruch?.aborted) abgebrochen();
      worker.on('message', (e: WerkstattErgebnis) => ende(e));
      worker.on('error', (err: Error & { code?: string }) =>
        ende({
          ok: false,
          grund: err.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'memory' : 'crashed',
          detail: err.message.slice(0, 300),
        })
      );
      worker.on('exit', (code) => ende({ ok: false, grund: 'crashed', detail: `exit ${code}` }));
      const transfer = auftrag.art === 'index' ? auftrag.bytes : auftrag.gz;
      worker.postMessage(auftrag, [transfer.buffer as ArrayBuffer]);
    });
  } finally {
    freigeben();
  }
}

// ── The store ──────────────────────────────────────────────────────────────────────────────────

interface IndexEintragImSpeicher {
  username: string;
  quelle: string;
  kopf: IndexKopf;
  eintraege: IndexEintrag[];
  auszug: ScaffoldAuszug;
  gz: Uint8Array;
  zuletzt: number;
}

const speicher = new Map<string, IndexEintragImSpeicher>();

function aufraeumen(jetzt = Date.now()): void {
  for (const [k, v] of speicher) if (jetzt - v.zuletzt > INDEX_TTL_MS) speicher.delete(k);
  // At most MAX_JE_BENUTZER per user — whoever loads a lot displaces their own, not those of others.
  const jeBenutzer = new Map<string, Array<[string, IndexEintragImSpeicher]>>();
  for (const e of speicher)
    jeBenutzer.set(e[1].username, [...(jeBenutzer.get(e[1].username) ?? []), e]);
  for (const liste of jeBenutzer.values()) {
    liste.sort((a, b) => a[1].zuletzt - b[1].zuletzt);
    while (liste.length > MAX_JE_BENUTZER) speicher.delete(liste.shift()![0]);
  }
  while (speicher.size > MAX_EINTRAEGE) {
    const aeltester = [...speicher.entries()].sort((a, b) => a[1].zuletzt - b[1].zuletzt)[0];
    if (!aeltester) break;
    speicher.delete(aeltester[0]);
  }
}

/** For tests only: clear the store. */
export function resetOpenApiKatalog(): void {
  speicher.clear();
  belegt = false;
  wartende.length = 0;
}

function ausSpeicher(id: string, username: string): IndexEintragImSpeicher {
  aufraeumen();
  const e = speicher.get(id);
  // An index belongs to whoever created it — the ID is unguessable, but not shared.
  if (!e || e.username !== username) {
    throw abgelehnt(
      'expired',
      'This API description index no longer exists (expired after 15 minutes, replaced by a newer one, or the server restarted) — load the description again'
    );
  }
  e.zuletzt = Date.now();
  return e;
}

// ── Fetching and creating ──────────────────────────────────────────────────────────────────────

/**
 * How a source is named: only its origin — neither path nor query (a key can be in either,
 * e.g. `/v1/<token>/openapi.json`), never user/password (acceptance K5).
 */
export function quellAnzeige(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '(invalid address)';
  }
}

/**
 * How an uploaded file is named: only its name without directory, only harmless
 * characters, at most 80 — the name comes from the browser and ends up in responses and logs (K5).
 */
export function dateiAnzeige(name: unknown): string {
  const roh = typeof name === 'string' ? name : '';
  const basis = roh.split(/[\\/]/).pop() ?? '';
  const sauber = basis
    .replace(/[^\p{L}\p{N} ._()-]/gu, '_')
    .trim()
    .slice(0, 80);
  // Without a prefix in any language — the UI shows the name as a title substitute.
  return sauber || 'upload';
}

/**
 * Fetch a description via the one retrieval path (ADR 0170): protection against internal targets per hop,
 * own size limit for exactly this path, time limit. `allowHosts` only from a connector.
 */
export async function holeBeschreibung(
  url: string,
  {
    allowHosts,
    abbruch,
    zeitMs = ABRUF_ZEIT_MS,
  }: {
    allowHosts?: string[] | undefined;
    /** The admin aborted (connection closed) — the retrieval ends immediately. */
    abbruch?: AbortSignal | undefined;
    /** Time limit of the retrieval — only tests set it shorter. */
    zeitMs?: number;
  } = {}
): Promise<Uint8Array> {
  if (!/^https?:\/\//i.test(url)) {
    throw abgelehnt('fetch', 'The address of an API description must be absolute http(s)');
  }
  const uhr = AbortSignal.timeout(zeitMs);
  const signal = abbruch ? AbortSignal.any([uhr, abbruch]) : uhr;
  try {
    const { response, url: zuletzt } = await guardedFetch(
      url,
      {
        method: 'GET',
        headers: { Accept: 'application/json, application/yaml, text/yaml, text/plain, */*' },
        signal,
      },
      { kind: 'public', ...(allowHosts && allowHosts.length > 0 ? { allowHosts } : {}) }
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw abgelehnt('fetch', `The description could not be loaded (HTTP ${response.status})`, {
        status: response.status,
      });
    }
    const bytes = await readBodyBytes(response, zuletzt, MAX_BESCHREIBUNG_BYTES);
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  } catch (err) {
    if (err instanceof AppError && err.code === 'API_DESCRIPTION_REJECTED') throw err;
    // Retrieval, not reading (acceptance: a hanging retrieval was reported as "Lesen dauerte zu lange" (reading took too long)).
    if (abbruch?.aborted) throw abgelehnt('cancelled', 'Loading the description was cancelled');
    if (uhr.aborted) {
      throw abgelehnt(
        'fetch_timeout',
        `Downloading the description took longer than ${Math.round(zeitMs / 1000)} s`
      );
    }
    const message = err instanceof Error ? err.message : String(err);
    if (/too large|exceeded/.test(message)) {
      throw abgelehnt('too_large', zuGrossSatz(), { maxBytes: MAX_BESCHREIBUNG_BYTES });
    }
    throw abgelehnt('fetch', `The description could not be loaded: ${message.slice(0, 200)}`);
  }
}

function zuGrossSatz(bytes?: number): string {
  const mb = (n: number) => (n / (1024 * 1024)).toFixed(1);
  return (
    `The description is too large${bytes !== undefined ? ` (${mb(bytes)} MB)` : ''} — the limit is ` +
    `${mb(MAX_BESCHREIBUNG_BYTES)} MB or ${MAX_OPERATIONEN} operations. Very large services such as ` +
    'Microsoft Graph are meant to come as maintained templates.'
  );
}

/** What a created index gives outward — without the description itself. */
export interface IndexAntwort {
  id: string;
  quelle: string;
  kopf: IndexKopf;
  /** The draft of a connector from the description (base address, sign-in, test path). */
  scaffold: ScaffoldResult;
  messung: WerkstattMessung;
}

/**
 * Create the index of a description — from bytes (upload) or after the retrieval. Returns an
 * ID under which searching and suggesting happen.
 */
export async function indexAnlegen(
  bytes: Uint8Array,
  {
    username,
    quelle,
    abbruch,
  }: {
    username: string;
    quelle: string;
    /** The admin aborted — waiting place and thread are cleared, no index arises (N6). */
    abbruch?: AbortSignal | undefined;
  }
): Promise<IndexAntwort> {
  if (bytes.byteLength === 0) throw abgelehnt('parse', 'The description is empty');
  if (bytes.byteLength > MAX_BESCHREIBUNG_BYTES) {
    throw abgelehnt('too_large', zuGrossSatz(bytes.byteLength), {
      bytes: bytes.byteLength,
      maxBytes: MAX_BESCHREIBUNG_BYTES,
    });
  }
  // A copy of its own goes into the thread (transferred, not copied) — the caller keeps theirs.
  const kopie = new Uint8Array(bytes);
  const e = await inWerkstatt(
    { art: 'index', bytes: kopie, maxOperationen: MAX_OPERATIONEN },
    { wer: username, abbruch }
  );
  if (!e.ok) throw ablehnungAus(e.grund, e.detail);
  // Aborted while the thread finished: no index that nobody wants anymore.
  if (abbruch?.aborted) throw abgelehnt('cancelled', 'Loading the description was cancelled');
  if (e.art !== 'index') throw abgelehnt('crashed', 'unexpected result from the index worker');
  logger.info(
    {
      quelle,
      bytes: bytes.byteLength,
      operationen: e.kopf.operationen,
      parseMs: e.messung.parseMs,
      gesamtMs: e.messung.gesamtMs,
      heapMb: e.messung.heapMb,
    },
    'openapi index built'
  );
  const id = randomUUID();
  speicher.set(id, {
    username,
    quelle,
    kopf: e.kopf,
    eintraege: e.eintraege,
    auszug: e.auszug,
    gz: e.gz,
    zuletzt: Date.now(),
  });
  aufraeumen();
  return {
    id,
    quelle,
    kopf: e.kopf,
    scaffold: descriptorFromOpenApi(e.auszug),
    messung: e.messung,
  };
}

function ablehnungAus(grund: WerkstattGrund, detail?: string): AppError {
  switch (grund) {
    case 'too_many_operations':
      return abgelehnt(grund, zuGrossSatz(), { maxOperationen: MAX_OPERATIONEN });
    case 'not_openapi':
      return abgelehnt(grund, 'This is not an OpenAPI 3 or Swagger 2.0 description');
    case 'parse':
      return abgelehnt(
        grund,
        `The description cannot be read as JSON or YAML${detail ? `: ${detail}` : ''}`
      );
    case 'timeout':
      return abgelehnt(
        grund,
        `Reading the description took longer than ${WERKSTATT_ZEIT_MS / 1000} s`
      );
    case 'memory':
      return abgelehnt(grund, `Reading the description needed more than ${WERKSTATT_HEAP_MB} MB`);
    case 'not_found':
      return abgelehnt(grund, 'The description has no such operation');
    case 'cancelled':
      return abgelehnt(grund, 'Loading the description was cancelled');
    default:
      return abgelehnt(grund, `Reading the description failed${detail ? `: ${detail}` : ''}`);
  }
}

/** The head of an existing index (for tools that pass an ID along). */
export function indexKopf(
  id: string,
  username: string
): { quelle: string; kopf: IndexKopf; scaffold: ScaffoldResult } {
  const e = ausSpeicher(id, username);
  return { quelle: e.quelle, kopf: e.kopf, scaffold: descriptorFromOpenApi(e.auszug) };
}

// ── Searching ──────────────────────────────────────────────────────────────────────────────────

/** Words of a text: lowercase, split at non-letters and internal capitals. */
export function woerter(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9äöüß]+/)
    .filter((w) => w.length > 0);
}

export interface Treffer extends IndexEintrag {
  score: number;
}

/** The words of an entry for the search — with repetition (it counts in BM25). */
function eintragWoerter(e: IndexEintrag): string[] {
  return [
    ...woerter((e.operationId ?? '').replace(/\./g, ' ')),
    ...woerter(e.summary ?? ''),
    ...e.tags.flatMap((t) => woerter(t)),
    ...woerter(e.path.replace(/[{}]/g, ' ')),
  ];
}

/**
 * Keyword search in the index (spike V5 § 2.5): BM25 over `operationId` (split at dots and internal
 * capitals), `summary`, tags and path — **without** `description`, it worsens the hits. Deprecated
 * ones drop out (unless one wants them), `prefix` filters the path (Graph: `/users/{user-id}/` instead of
 * the mirror image `/me/`), `method` the method.
 */
export function sucheImIndex(
  eintraege: IndexEintrag[],
  query: string,
  {
    prefix,
    method,
    mitVeralteten = false,
    limit = MAX_TREFFER,
  }: { prefix?: string; method?: string; mitVeralteten?: boolean; limit?: number } = {}
): Treffer[] {
  const anfrage = [...new Set(woerter(query))];
  const kandidaten = eintraege.filter(
    (e) =>
      (mitVeralteten || !e.deprecated) &&
      (!prefix || e.path.startsWith(prefix)) &&
      (!method || e.method === method.toUpperCase())
  );
  const docs = kandidaten.map((e) => {
    const w = eintragWoerter(e);
    const tf = new Map<string, number>();
    for (const x of w) tf.set(x, (tf.get(x) ?? 0) + 1);
    return { e, tf, laenge: w.length };
  });
  const n = Math.max(1, docs.length);
  const mittel = docs.reduce((s, d) => s + d.laenge, 0) / n || 1;
  const idf = new Map<string, number>();
  for (const w of anfrage) {
    const df = docs.filter((d) => d.tf.has(w)).length;
    idf.set(w, Math.log(1 + (n - df + 0.5) / (df + 0.5)));
  }
  const K1 = 1.2;
  const B = 0.75;
  const treffer: Treffer[] = [];
  for (const d of docs) {
    let score = anfrage.length === 0 ? 0.0001 : 0; // without a search word: the first ones in order
    for (const w of anfrage) {
      const f = d.tf.get(w) ?? 0;
      if (f === 0) continue;
      score += (idf.get(w) ?? 0) * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * d.laenge) / mittel)));
    }
    if (score > 0) treffer.push({ ...d.e, score: Math.round(score * 100) / 100 });
  }
  // On a tie the shorter path (the original before its variants).
  treffer.sort((a, b) => b.score - a.score || a.path.length - b.path.length);
  return treffer.slice(0, Math.min(limit, MAX_TREFFER));
}

export function sucheIn(
  id: string,
  username: string,
  query: string,
  opts: { prefix?: string; method?: string; mitVeralteten?: boolean; limit?: number } = {}
): { quelle: string; kopf: IndexKopf; treffer: Treffer[] } {
  const e = ausSpeicher(id, username);
  return { quelle: e.quelle, kopf: e.kopf, treffer: sucheImIndex(e.eintraege, query, opts) };
}

// ── Suggestion ─────────────────────────────────────────────────────────────────────────────────

/** A finding of the schema on the suggestion — code and parts as in the operations editor. */
export interface VorschlagBefund {
  field: string;
  code: string;
  params: Record<string, unknown>;
  message: string;
}

export interface VorschlagAntwort {
  /** The operation as the editor takes it over (not yet saved). */
  operation: Record<string, unknown>;
  /** Does it pass the schema rules (ADR 0439)? Otherwise `befunde` (findings) names what is missing. */
  gueltig: boolean;
  befunde: VorschlagBefund[];
  /** What the description does not (reliably) say — the human fills it in. */
  luecken: VorschlagLuecke[];
  /** The checked operation, if valid. */
  geprueft?: ConnectorOperation;
}

/**
 * A suggestion for the operation `method path` — `$ref` resolved only for this chosen one, in the thread.
 * Afterwards checked against the same schema that the editor and server use on saving.
 */
/**
 * Place the suggested path on the **base address of the connector** (acceptance A-M5): the path of the
 * description applies against its server (`servers[0]`); the connector has its own base, which often
 * already carries part of it (Keycloak: base `…/admin/realms/abn`, path
 * `/admin/realms/{realm}/users` → otherwise `…/abn/admin/realms/abn/users`). The common start is
 * removed — also where the base carries a fixed value and the description has a path parameter
 * (the parameter drops out, the base fixes it). If the start matches only partly, the
 * path stays and a gap says so. Pure, without network.
 */
export function anBasisAnlegen(
  operation: Record<string, unknown>,
  serverUrl: string | undefined,
  basisUrl: string | undefined
): { operation: Record<string, unknown>; luecke?: VorschlagLuecke } {
  // One rule for suggestion and test path of the form (builder-shared `pfadAnBasis`, N5).
  const r = pfadAnBasis(String(operation['path'] ?? ''), serverUrl, basisUrl);
  if (r.passtNicht)
    return { operation, luecke: { code: 'basePathMismatch', teile: { ...r.passtNicht } } };
  const params = Array.isArray(operation['params'])
    ? (operation['params'] as Array<Record<string, unknown>>).filter(
        (p) => !(p['in'] === 'path' && r.fest.includes(String(p['key'])))
      )
    : operation['params'];
  return {
    operation: {
      ...operation,
      path: r.pfad,
      ...(params !== undefined ? { params } : {}),
    },
  };
}

export async function vorschlagFuer(
  id: string,
  username: string,
  method: string,
  path: string,
  { basisUrl }: { basisUrl?: string | undefined } = {}
): Promise<VorschlagAntwort> {
  const e = ausSpeicher(id, username);
  if (!e.eintraege.some((x) => x.method === method.toUpperCase() && x.path === path)) {
    throw abgelehnt(
      'not_found',
      `The description has no operation ${method.toUpperCase()} ${path}`
    );
  }
  const ergebnis = await inWerkstatt(
    {
      art: 'vorschlag',
      gz: new Uint8Array(e.gz),
      method,
      path,
    },
    { wer: username }
  );
  if (!ergebnis.ok) throw ablehnungAus(ergebnis.grund, ergebnis.detail);
  if (ergebnis.art !== 'vorschlag') throw abgelehnt('crashed', 'unexpected result');
  const angelegt = anBasisAnlegen(ergebnis.vorschlag.operation, e.auszug.servers[0]?.url, basisUrl);
  const operation = angelegt.operation;
  const luecken = angelegt.luecke
    ? [...ergebnis.vorschlag.luecken, angelegt.luecke]
    : ergebnis.vorschlag.luecken;
  const parsed = connectorOperationSchema.safeParse(operation);
  if (parsed.success)
    return { operation, gueltig: true, befunde: [], luecken, geprueft: parsed.data };
  return {
    operation,
    gueltig: false,
    befunde: parsed.error.issues.slice(0, 30).map((i) => {
      const params = ((i as { params?: Record<string, unknown> }).params ?? {}) as Record<
        string,
        unknown
      >;
      return {
        field: i.path.join('.'),
        code: typeof params['code'] === 'string' ? params['code'] : i.code,
        params,
        message: i.message,
      };
    }),
    luecken,
  };
}

/** A gap as an English sentence — for assistant tools (the UI translates the code). */
export function lueckeSatz(l: VorschlagLuecke): string {
  const t = l.teile ?? {};
  switch (l.code) {
    case 'effectProposed':
      return `effect "${t['effect']}" is derived from method ${t['method']} — a proposal; confirm what the call really does`;
    case 'deprecated':
      return 'the description marks this operation as deprecated';
    case 'externalRef':
      return `an external $ref (${t['ref']}) was not followed — that part is missing`;
    case 'refCycle':
      return `a $ref cycle (${t['ref']}) was cut — nested parts are missing`;
    case 'refMissing':
      return `$ref ${t['ref']} points nowhere in the description`;
    case 'cookieParam':
      return `cookie parameter "${t['name']}" is not supported and was left out`;
    case 'methodOverride':
      return `"${t['name']}" would let the service run another method than the one sent — left out`;
    case 'reservedHeader':
      return `header "${t['name']}" belongs to the connector (authentication/transport) and was left out`;
    case 'tooManyParams':
      return `more than ${t['max']} parameters — the rest was left out`;
    case 'bodyNotJson':
      return `the body is ${t['contentType']}, not JSON — use http_request for that`;
    case 'bodyShape':
      return 'the body is not an object with fields — write the body template by hand';
    case 'bodyRequiredNotTaken':
      return `the description marks body fields as required (${t['names']}) — not taken over unchecked (descriptions err here); set "required" where the service really needs them`;
    case 'pagingUnknown':
      return 'the response looks paged, but the description does not say how — set paginate by hand';
    case 'pathParamUndeclared':
      return `path placeholder "${t['name']}" has no declared parameter — added as required text`;
    case 'basePathMismatch':
      return `the connector base path ${t['basis']} only partly matches ${t['pfad']} — check the path`;
    case 'verify':
      return 'check headers the service requires, status codes and key casing against its documentation';
    default:
      return l.code;
  }
}
