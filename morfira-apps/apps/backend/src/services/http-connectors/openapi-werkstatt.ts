import { getHeapStatistics } from 'node:v8';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { gunzipSync, gzipSync } from 'node:zlib';
import { JSON_SCHEMA, load } from 'js-yaml';

/**
 * **The workshop of the index** for API descriptions (ADR 0444).
 *
 * Runs in its **own worker thread** with a memory limit (`openapi-katalog.ts` starts it): parsing a
 * description costs a multiple of its size (Graph: 44.8 MB YAML → 341 MB heap), and an error or a YAML
 * bomb may only hit this thread, never the main process. Only lean data comes back from the thread: the
 * **index** (method, path, `operationId`, `summary`, tags — no `description`, it worsens the search and
 * bloats), an **excerpt** for the scaffolder (servers, auth kinds, reading paths), the description
 * **packed** (for the later proposal) and, for each chosen entry, a **proposal** for an operation
 * (ADR 0439) together with its gaps.
 *
 * **Shape:** this file has **no relative imports** and only erasable TypeScript syntax — Node loads it
 * directly in the worker (`.ts` with type stripping in development and tests, `.js` after `tsc`).
 * Everything the thread needs is therefore here; the main process imports the same pure functions for
 * its tests.
 *
 * **Never unbounded:** every walk through the description has a budget of nodes and a depth — YAML
 * anchors turn a tree into a graph with shared nodes, and a walk without a budget would be exponential
 * (Billion Laughs). `$ref` is resolved only within the description (`#/…`), never over the network, and
 * only for what was chosen; a cycle is detected and named.
 */

// ── Shapes ────────────────────────────────────────────────────────────────────────────────────

/** An entry of the index — one operation of the description. */
export interface IndexEintrag {
  method: string;
  path: string;
  operationId?: string;
  summary?: string;
  tags: string[];
  deprecated?: boolean;
}

/** What the index knows about the description as a whole. */
export interface IndexKopf {
  title?: string;
  version?: string;
  /** `3.0.4`, `3.1.0` or `2.0` (Swagger). */
  format: string;
  /** Operations in total, deprecated ones included. */
  operationen: number;
  veraltet: number;
  /** Does the description carry auth kinds (`securitySchemes`)? Graph does not. */
  anmeldearten: number;
}

/**
 * An excerpt of the description for the scaffolder (`descriptorFromOpenApi`): servers, auth kinds,
 * global `security` and the reading paths with what the choice of the test path needs. Small — the
 * whole scaffolder then runs in the main process on this excerpt.
 */
export interface ScaffoldAuszug {
  openapi?: string;
  servers: Array<{ url: string; variables?: Record<string, { default?: string }> }>;
  components?: { securitySchemes: Record<string, unknown> };
  /** Swagger 2.0: the auth kinds in their old form — the scaffolder converts them to the new one. */
  securityDefinitions?: Record<string, unknown>;
  security?: unknown;
  paths: Record<
    string,
    {
      get: {
        operationId?: string;
        summary?: string;
        deprecated?: boolean;
        parameters: Array<{ in: string; required?: boolean }>;
      };
    }
  >;
}

/** A gap of a proposal — code plus parts; the UI translates `connectorOps.import.gap.<code>`. */
export interface VorschlagLuecke {
  code: string;
  teile?: Record<string, string | number>;
}

/** A proposal for an operation — the input shape from ADR 0439, not yet validated. */
export interface OperationsVorschlag {
  operation: Record<string, unknown>;
  luecken: VorschlagLuecke[];
}

export type WerkstattAuftrag =
  | { art: 'index'; bytes: Uint8Array; maxOperationen: number }
  | { art: 'vorschlag'; gz: Uint8Array; method: string; path: string };

export type WerkstattErgebnis =
  | {
      ok: true;
      art: 'index';
      kopf: IndexKopf;
      eintraege: IndexEintrag[];
      auszug: ScaffoldAuszug;
      gz: Uint8Array;
      messung: WerkstattMessung;
    }
  | { ok: true; art: 'vorschlag'; vorschlag: OperationsVorschlag; messung: WerkstattMessung }
  | { ok: false; grund: WerkstattGrund; detail?: string; messung?: WerkstattMessung };

/** Why a description was rejected — the UI translates `connectorOps.import.reason.<grund>`. */
export type WerkstattGrund =
  | 'parse'
  | 'not_openapi'
  | 'too_many_operations'
  | 'not_found'
  | 'too_large'
  | 'timeout'
  | 'memory'
  | 'crashed'
  | 'busy'
  | 'fetch'
  | 'fetch_timeout'
  | 'cancelled'
  | 'empty'
  | 'expired';

/** What the thread measures — for the limits in the ADR and the log. */
export interface WerkstattMessung {
  parseMs: number;
  gesamtMs: number;
  /** Heap used by the thread after parsing (MB). */
  heapMb: number;
}

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────

const METHODEN = ['get', 'post', 'put', 'patch', 'delete'] as const;

type Obj = Record<string, unknown>;
const istObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** An own property — never via the prototype (`__proto__`, `constructor` from foreign text). */
function eigen(o: unknown, key: string): unknown {
  if (!istObj(o) && !Array.isArray(o)) return undefined;
  return Object.prototype.hasOwnProperty.call(o, key) ? (o as Obj)[key] : undefined;
}

function text(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.replace(/\s+/g, ' ').trim();
  if (t === '') return undefined;
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/**
 * Read the text of a description: JSON if it starts with `{`, otherwise YAML — only with the types of
 * JSON (no timestamps, no custom tags that could produce code).
 */
export function parseBeschreibung(quelle: string): unknown {
  const anfang = quelle.replace(/^\uFEFF/, '').trimStart();
  if (anfang.startsWith('{')) return JSON.parse(anfang);
  return load(anfang, { schema: JSON_SCHEMA, json: true });
}

/** Is this an OpenAPI (3.x) or Swagger description (2.0)? Returns the format. */
export function formatVon(doc: unknown): string | null {
  const o = eigen(doc, 'openapi');
  if (typeof o === 'string' && /^3\./.test(o)) return o;
  const s = eigen(doc, 'swagger');
  if (s === '2.0' || s === 2) return '2.0';
  return null;
}

export class ZuVieleOperationen extends Error {
  // No parameter property (`constructor(readonly …)`): type stripping in the thread does not know it.
  readonly gezaehlt: number;
  constructor(gezaehlt: number) {
    super(`more than ${gezaehlt} operations`);
    this.gezaehlt = gezaehlt;
  }
}

/**
 * The index: per operation method, path, `operationId`, `summary`, at most three tags. Without
 * `description` (spike V5 § 2.5: it worsens the hits). More than `maxOperationen` ⇒ abort.
 */
export function baueIndex(
  doc: unknown,
  maxOperationen: number
): { kopf: Omit<IndexKopf, 'format'>; eintraege: IndexEintrag[] } {
  const pfade = eigen(doc, 'paths');
  const eintraege: IndexEintrag[] = [];
  let veraltet = 0;
  if (istObj(pfade)) {
    for (const pfad of Object.keys(pfade)) {
      const item = eigen(pfade, pfad);
      if (!istObj(item)) continue;
      for (const m of METHODEN) {
        const op = eigen(item, m);
        if (!istObj(op)) continue;
        if (eintraege.length >= maxOperationen) throw new ZuVieleOperationen(maxOperationen);
        const tags = eigen(op, 'tags');
        const e: IndexEintrag = {
          method: m.toUpperCase(),
          path: pfad.slice(0, 2000),
          tags: Array.isArray(tags)
            ? tags
                .slice(0, 3)
                .map((t) => text(t, 60))
                .filter((t): t is string => !!t)
            : [],
        };
        const id = text(eigen(op, 'operationId'), 200);
        if (id) e.operationId = id;
        const summary = text(eigen(op, 'summary'), 200);
        if (summary) e.summary = summary;
        if (eigen(op, 'deprecated') === true) {
          e.deprecated = true;
          veraltet += 1;
        }
        eintraege.push(e);
      }
    }
  }
  const info = eigen(doc, 'info');
  const kopf: Omit<IndexKopf, 'format'> = {
    operationen: eintraege.length,
    veraltet,
    anmeldearten: Object.keys(securitySchemesVon(doc)).length,
  };
  const title = text(eigen(info, 'title'), 200);
  if (title) kopf.title = title;
  const version = text(eigen(info, 'version'), 60);
  if (version) kopf.version = version;
  return { kopf, eintraege };
}

function securitySchemesVon(doc: unknown): Obj {
  const oa3 = eigen(eigen(doc, 'components'), 'securitySchemes');
  if (istObj(oa3)) return oa3;
  const sw2 = eigen(doc, 'securityDefinitions');
  return istObj(sw2) ? sw2 : {};
}

/**
 * A copy with a budget: at most `knoten` nodes, depth `tiefe` — for parts of the description that are
 * passed on as a whole (auth kinds). Shared nodes (YAML anchors) count on every visit.
 */
export function kopieMitBudget(wert: unknown, budget = { knoten: 5000 }, tiefe = 12): unknown {
  if (budget.knoten-- <= 0 || tiefe < 0) return undefined;
  if (typeof wert === 'string') return wert.length > 2000 ? wert.slice(0, 2000) : wert;
  if (typeof wert !== 'object' || wert === null) return wert;
  if (Array.isArray(wert))
    return wert.slice(0, 200).map((v) => kopieMitBudget(v, budget, tiefe - 1));
  const out: Obj = {};
  for (const k of Object.keys(wert).slice(0, 300)) {
    if (k === '__proto__') continue;
    out[k] = kopieMitBudget((wert as Obj)[k], budget, tiefe - 1);
  }
  return out;
}

/** The excerpt for the scaffolder (see `ScaffoldAuszug`). */
export function baueAuszug(doc: unknown, maxPfade: number): ScaffoldAuszug {
  const servers: ScaffoldAuszug['servers'] = [];
  const sv = eigen(doc, 'servers');
  if (Array.isArray(sv)) {
    for (const s of sv.slice(0, 5)) {
      const url = text(eigen(s, 'url'), 2000);
      if (!url) continue;
      const vars = eigen(s, 'variables');
      servers.push({
        url,
        ...(istObj(vars)
          ? {
              variables: kopieMitBudget(vars, { knoten: 200 }, 3) as Record<
                string,
                { default?: string }
              >,
            }
          : {}),
      });
    }
  } else {
    // Swagger 2.0: `schemes`, `host`, `basePath`.
    const host = text(eigen(doc, 'host'), 500);
    if (host) {
      const schemes = eigen(doc, 'schemes');
      const schema = Array.isArray(schemes) && schemes.includes('https') ? 'https' : 'http';
      servers.push({ url: `${schema}://${host}${text(eigen(doc, 'basePath'), 500) ?? ''}` });
    }
  }
  const auszug: ScaffoldAuszug = { servers, paths: {} };
  const format = formatVon(doc);
  if (format && format !== '2.0') auszug.openapi = format;
  const schemes = securitySchemesVon(doc);
  if (Object.keys(schemes).length > 0) {
    const kopie = kopieMitBudget(schemes) as Obj;
    if (format === '2.0') auszug.securityDefinitions = kopie;
    else auszug.components = { securitySchemes: kopie };
  }
  const security = eigen(doc, 'security');
  if (Array.isArray(security)) auszug.security = kopieMitBudget(security, { knoten: 200 }, 4);
  const pfade = eigen(doc, 'paths');
  let n = 0;
  if (istObj(pfade)) {
    for (const pfad of Object.keys(pfade)) {
      if (n >= maxPfade) break;
      const item = eigen(pfade, pfad);
      const get = eigen(item, 'get');
      if (!istObj(get)) continue;
      n += 1;
      // Parameters of the path **and** of the operation, `$ref` resolved one level (acceptance: a Swagger
      // test path with a required parameter that was declared only on the path or via `$ref`).
      const roh = [eigen(item, 'parameters'), eigen(get, 'parameters')].flatMap((x) =>
        Array.isArray(x) ? x.slice(0, 50) : []
      );
      const params = roh.slice(0, 50).map((p) => {
        const ref = eigen(p, '$ref');
        return typeof ref === 'string' ? (zeiger(doc, ref) ?? p) : p;
      });
      auszug.paths[pfad] = {
        get: {
          parameters: params.map((p) => ({
            in: String(eigen(p, 'in') ?? (eigen(p, '$ref') !== undefined ? 'ref' : '')),
            ...(eigen(p, 'required') === true ? { required: true } : {}),
          })),
          ...(text(eigen(get, 'operationId'), 200)
            ? { operationId: text(eigen(get, 'operationId'), 200)! }
            : {}),
          ...(text(eigen(get, 'summary'), 200)
            ? { summary: text(eigen(get, 'summary'), 200)! }
            : {}),
          ...(eigen(get, 'deprecated') === true ? { deprecated: true } : {}),
        },
      };
    }
  }
  return auszug;
}

// ── Proposal ─────────────────────────────────────────────────────────────────────────────────

/** Resolve a `$ref` within the description (`#/components/schemas/X`) — otherwise `undefined`. */
export function zeiger(doc: unknown, ref: string): unknown {
  if (!ref.startsWith('#/')) return undefined;
  let cur: unknown = doc;
  for (const roh of ref.slice(2).split('/')) {
    let teil: string;
    try {
      teil = decodeURIComponent(roh);
    } catch {
      teil = roh;
    }
    teil = teil.replace(/~1/g, '/').replace(/~0/g, '~');
    cur = eigen(cur, teil);
    if (cur === undefined) return undefined;
  }
  return cur;
}

/** Resolves `$ref` step by step — with cycle detection, at most `max` hops. */
function aufgeloest(doc: unknown, wert: unknown, luecken: VorschlagLuecke[], max = 8): unknown {
  let cur = wert;
  const gesehen = new Set<string>();
  for (let i = 0; i < max; i++) {
    const ref = eigen(cur, '$ref');
    if (typeof ref !== 'string') return cur;
    if (!ref.startsWith('#/')) {
      lueckeEinmal(luecken, { code: 'externalRef', teile: { ref: ref.slice(0, 200) } });
      return undefined;
    }
    if (gesehen.has(ref)) {
      lueckeEinmal(luecken, { code: 'refCycle', teile: { ref: ref.slice(0, 200) } });
      return undefined;
    }
    gesehen.add(ref);
    cur = zeiger(doc, ref);
    if (cur === undefined) {
      lueckeEinmal(luecken, { code: 'refMissing', teile: { ref: ref.slice(0, 200) } });
      return undefined;
    }
  }
  lueckeEinmal(luecken, { code: 'refCycle', teile: { ref: '…' } });
  return undefined;
}

function lueckeEinmal(luecken: VorschlagLuecke[], l: VorschlagLuecke): void {
  const k = JSON.stringify(l);
  if (!luecken.some((x) => JSON.stringify(x) === k)) luecken.push(l);
}

/** A name as a key per ADR 0439 (`snake_case`, starting with a letter, ≤ 60). */
export function zuSchluessel(name: string, vorgabe = 'param'): string {
  const s = name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .toLowerCase()
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  const k = s === '' ? vorgabe : /^[a-z]/.test(s) ? s : `p_${s}`;
  return k.slice(0, 60).replace(/_+$/, '') || vorgabe;
}

const RESERVIERTE_KOPFZEILEN = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'content-type',
  'accept',
  // Method overriders (correction M1): a GET that “reads” would become a DELETE at the receiver.
  'x-http-method-override',
  'x-http-method',
  'x-method-override',
]);

interface ParamVorschlag {
  key: string;
  in: 'path' | 'query' | 'header' | 'body';
  name?: string;
  label?: string;
  description?: string;
  type: string;
  required?: boolean;
  default?: unknown;
  options?: string[];
  format?: string;
}

/** Type, options and format of a schema per ADR 0439 — one level of `$ref`. */
function typVon(
  doc: unknown,
  schemaRoh: unknown,
  ort: ParamVorschlag['in'],
  luecken: VorschlagLuecke[]
): Pick<ParamVorschlag, 'type' | 'options' | 'format' | 'default'> {
  let schema = aufgeloest(doc, schemaRoh, luecken, 3);
  // `allOf`/`oneOf`/`anyOf` with exactly one part (Jira: `{ allOf: [{ $ref }], description }`): that part.
  for (const k of ['allOf', 'oneOf', 'anyOf']) {
    const teile = eigen(schema, k);
    if (Array.isArray(teile) && teile.length === 1 && eigen(schema, 'type') === undefined)
      schema = aufgeloest(doc, teile[0], luecken, 3);
    else if (Array.isArray(teile) && teile.length > 1 && eigen(schema, 'type') === undefined)
      return ort === 'body' ? { type: 'json' } : { type: 'text' };
  }
  const typ = eigen(schema, 'type');
  const format = eigen(schema, 'format');
  const enumWerte = eigen(schema, 'enum');
  const def = eigen(schema, 'default');
  let out: Pick<ParamVorschlag, 'type' | 'options' | 'format' | 'default'>;
  if (
    Array.isArray(enumWerte) &&
    enumWerte.length > 0 &&
    enumWerte.length <= 100 &&
    enumWerte.every((v) => typeof v === 'string' && v !== '' && v.length <= 200)
  ) {
    out = { type: 'select', options: enumWerte as string[] };
    if (typeof def === 'string' && (enumWerte as string[]).includes(def)) out.default = def;
  } else if (typ === 'integer' || typ === 'number') {
    out = { type: 'number' };
    if (typeof def === 'number' && Number.isFinite(def)) out.default = def;
  } else if (typ === 'boolean') {
    out = { type: 'boolean' };
    if (typeof def === 'boolean') out.default = def;
  } else if (typ === 'string' && format === 'date') {
    out = { type: 'date' };
  } else if (typ === 'string' && format === 'date-time') {
    out = { type: 'datetime' };
  } else if (typ === 'array') {
    out = { type: 'list' };
  } else if (typ === 'object' || (typ === undefined && istObj(eigen(schema, 'properties')))) {
    out = { type: 'json' };
  } else {
    out = { type: 'text' };
    if (typeof def === 'string' && def.length <= 4000) out.default = def;
  }
  // What the target cannot carry (ADR 0439): path never list/JSON, header never JSON.
  if (ort === 'path' && (out.type === 'list' || out.type === 'json')) out = { type: 'text' };
  if (ort === 'header' && out.type === 'json') out = { type: 'text' };
  return out;
}

/** The parameters of an operation together with those of the path; the operation's win (OpenAPI 3.0 § 4.7.10). */
function parameterVon(doc: unknown, item: unknown, op: unknown, luecken: VorschlagLuecke[]): Obj[] {
  const nachName = new Map<string, Obj>();
  for (const quelle of [eigen(item, 'parameters'), eigen(op, 'parameters')]) {
    if (!Array.isArray(quelle)) continue;
    for (const roh of quelle.slice(0, 200)) {
      const p = aufgeloest(doc, roh, luecken, 3);
      if (!istObj(p)) continue;
      const name = eigen(p, 'name');
      const ort = eigen(p, 'in');
      if (typeof name !== 'string' || typeof ort !== 'string') continue;
      nachName.set(`${ort}:${name}`, p);
    }
  }
  return [...nachName.values()];
}

/** The JSON content of a body (`application/json` or `…+json`) — otherwise the kind it has. */
function jsonInhalt(content: unknown): { schema?: unknown; art?: string } {
  if (!istObj(content)) return {};
  const arten = Object.keys(content);
  const json = arten.find((a) => /^application\/(.+\+)?json\b/i.test(a));
  if (json) return { schema: eigen(eigen(content, json), 'schema') };
  return arten[0] ? { art: arten[0] } : {};
}

/** The top level of an object schema: properties and required fields (one level of `$ref`). */
function objektEbene(
  doc: unknown,
  schemaRoh: unknown,
  luecken: VorschlagLuecke[]
): { props: Array<[string, unknown]>; pflicht: string[]; istArray: boolean } | null {
  const schema = aufgeloest(doc, schemaRoh, luecken, 4);
  if (!istObj(schema)) return null;
  if (eigen(schema, 'type') === 'array') return { props: [], pflicht: [], istArray: true };
  const props = eigen(schema, 'properties');
  // `allOf` with an object (common: extension of a base) — the properties of the parts, one level.
  const teile: unknown[] = Array.isArray(eigen(schema, 'allOf'))
    ? (eigen(schema, 'allOf') as unknown[]).slice(0, 10)
    : [];
  const alle: Array<[string, unknown]> = istObj(props)
    ? Object.keys(props)
        .filter((k) => k !== '__proto__')
        .map((k) => [k, props[k]])
    : [];
  const pflicht = Array.isArray(eigen(schema, 'required'))
    ? (eigen(schema, 'required') as unknown[]).filter((x): x is string => typeof x === 'string')
    : [];
  for (const t of teile) {
    const ts = aufgeloest(doc, t, luecken, 4);
    const tp = eigen(ts, 'properties');
    if (istObj(tp)) for (const k of Object.keys(tp)) if (k !== '__proto__') alle.push([k, tp[k]]);
    const tr = eigen(ts, 'required');
    if (Array.isArray(tr)) pflicht.push(...tr.filter((x): x is string => typeof x === 'string'));
  }
  if (alle.length === 0) return null;
  return { props: alle, pflicht, istArray: false };
}

/** Fields by which one recognizes the envelope of a page (paging, counting). */
const HUELLEN_FELDER = [
  'nextPageToken',
  'nextLink',
  '@odata.nextLink',
  'next',
  'cursor',
  'isLast',
  'startAt',
  'maxResults',
  'total',
  'totalCount',
  'count',
  'offset',
  'limit',
  'page',
  'size',
];
/** Names under which lists usually live. */
const LISTEN_NAMEN = [
  'values',
  'items',
  'results',
  'data',
  'issues',
  'records',
  'entries',
  'elements',
];

/**
 * Paging via a continuation value, where the description states it machine-readably: the response has
 * a field like `nextPageToken`, and the request a query parameter of the **same name** (Jira
 * `search/jql`). Then paging takes over the parameter — it no longer stands on its own.
 */
function cursorBlaettern(
  antwortFelder: string[],
  params: ParamVorschlag[]
): { key: string; paginate: { nextPath: string; cursorParam: string } } | null {
  for (const feld of antwortFelder) {
    if (!/(next.*(token|cursor))|^cursor$/i.test(feld)) continue;
    const p = params.find((x) => x.in === 'query' && (x.name ?? x.key) === feld);
    if (p) return { key: p.key, paginate: { nextPath: feld, cursorParam: feld } };
  }
  return null;
}

/** The success response (200, 201, 2XX, default) as a schema — or `undefined`. */
function erfolgsSchema(doc: unknown, op: unknown, luecken: VorschlagLuecke[]): unknown {
  const antworten = eigen(op, 'responses');
  if (!istObj(antworten)) return undefined;
  for (const code of ['200', '201', '2XX', '2xx', '206']) {
    const a = aufgeloest(doc, eigen(antworten, code), luecken, 3);
    if (!istObj(a)) continue;
    const swagger2 = eigen(a, 'schema');
    if (swagger2 !== undefined) return swagger2;
    const { schema } = jsonInhalt(eigen(a, 'content'));
    if (schema !== undefined) return schema;
  }
  return undefined;
}

/**
 * The fields of a row as paths (acceptance A-M7): a leaf (text, number, yes/no, list) under its name,
 * an object with properties one level deeper as a dotted path (`start.dateTime`,
 * `from.emailAddress.address`) — up to depth {@link FELD_TIEFE}, at most {@link MAX_FELDER}.
 * An object without described properties (Jira's `fields`) stays as a whole; its paths
 * (`fields.summary`) are added by the human.
 */
const FELD_TIEFE = 3;
/** Like `MAX_FELD_TEILE` in the operation schema — the thread imports nothing. */
const MAX_FELD_TEILE = 8;
const MAX_FELDER = 40;
function feldPfade(doc: unknown, schemaRoh: unknown): string[] {
  const out: string[] = [];
  const budget = { knoten: 500 };
  const gehe = (schema: unknown, praefix: string, tiefe: number) => {
    const ebene = objektEbene(doc, schema, []);
    if (!ebene || ebene.istArray) return;
    for (const [name, roh] of ebene.props) {
      if (out.length >= MAX_FELDER || budget.knoten-- <= 0) return;
      // A name with a dot is unambiguous only at the top level (`@odata.etag` — there the source finds it
      // as a whole name); deeper it would be ambiguous as a path, and more than 8 parts would exceed the
      // schema's limit (second round, reviewer N2). Never empty or very long names.
      const mitPunkt = name.includes('.');
      if (name === '' || name.length > 100) continue;
      if (mitPunkt && (praefix !== '' || name.split('.').length > MAX_FELD_TEILE)) continue;
      const pfad = `${praefix}${name}`;
      const kind = aufgeloest(doc, roh, [], 3);
      const innen = tiefe < FELD_TIEFE && !mitPunkt ? objektEbene(doc, kind, []) : null;
      if (innen && !innen.istArray && eigen(kind, 'type') !== 'array')
        gehe(kind, `${pfad}.`, tiefe + 1);
      else out.push(pfad);
    }
  };
  gehe(schemaRoh, '', 1);
  return out;
}

/** Where the remote side puts its error message — recognized by the two common shapes (Ä3). */
function fehlerPfade(doc: unknown, op: unknown, luecken: VorschlagLuecke[]): string[] | undefined {
  const antworten = eigen(op, 'responses');
  if (!istObj(antworten)) return undefined;
  for (const code of Object.keys(antworten)) {
    if (!/^(4|5|default)/i.test(code)) continue;
    const a = aufgeloest(doc, eigen(antworten, code), luecken, 3);
    const roh = eigen(a, 'schema') ?? jsonInhalt(eigen(a, 'content')).schema;
    const ebene = objektEbene(doc, roh, []);
    if (!ebene) continue;
    const namen = ebene.props.map(([k]) => k);
    if (namen.includes('errorMessages') && namen.includes('errors'))
      return ['errorMessages', 'errors'];
    if (namen.includes('error')) {
      const inner = objektEbene(doc, ebene.props.find(([k]) => k === 'error')?.[1], []);
      if (inner?.props.some(([k]) => k === 'message')) return ['error.message'];
    }
    if (namen.includes('message')) return ['message'];
  }
  return undefined;
}

/**
 * A **proposal** for an operation from an entry of the description (ADR 0444): parameters with
 * location and type, body as flat body parameters (top level), result path, paging (only where the
 * description states it machine-readably), error paths, fields. `effect` follows the method — as a
 * proposal that a human confirms. Not taken over is what the description can state wrongly according to
 * spike V5 § 2.7: `required` in the body (Graph artifact `@odata.type`), required headers, status
 * codes. What is missing is listed next to it as a gap.
 */
export function baueVorschlag(
  doc: unknown,
  method: string,
  path: string
): OperationsVorschlag | null {
  const pfade = eigen(doc, 'paths');
  const item = eigen(pfade, path);
  const m = method.toLowerCase();
  const op = eigen(item, m);
  if (!istObj(op) || !(METHODEN as readonly string[]).includes(m)) return null;
  const luecken: VorschlagLuecke[] = [];
  const M = m.toUpperCase();

  const operationId = text(eigen(op, 'operationId'), 200);
  const summary = text(eigen(op, 'summary'), 120);
  const key = zuSchluessel(operationId ?? `${m}_${path}`, 'operation');
  const effect = M === 'GET' ? 'read' : M === 'DELETE' ? 'delete' : 'write';
  luecken.push({ code: 'effectProposed', teile: { effect, method: M } });
  if (eigen(op, 'deprecated') === true) luecken.push({ code: 'deprecated' });

  // Parameters — keys unique, path placeholders rewritten to the keys.
  const params: ParamVorschlag[] = [];
  const schluessel = new Set<string>();
  const eindeutig = (k: string) => {
    let s = k;
    for (let i = 2; schluessel.has(s); i++) s = `${k.slice(0, 56)}_${i}`;
    schluessel.add(s);
    return s;
  };
  let neuerPfad = path;
  const swaggerBody: Obj[] = [];
  for (const p of parameterVon(doc, item, op, luecken)) {
    const name = String(eigen(p, 'name'));
    const ort = String(eigen(p, 'in'));
    if (ort === 'cookie') {
      luecken.push({ code: 'cookieParam', teile: { name: name.slice(0, 100) } });
      continue;
    }
    if (ort === 'body') {
      swaggerBody.push(p);
      continue;
    }
    if (ort === 'formData') {
      lueckeEinmal(luecken, { code: 'bodyNotJson', teile: { contentType: 'multipart/form-data' } });
      continue;
    }
    if (ort !== 'path' && ort !== 'query' && ort !== 'header') continue;
    if (ort === 'query' && name.toLowerCase() === '_method') {
      luecken.push({ code: 'methodOverride', teile: { name: name.slice(0, 100) } });
      continue;
    }
    if (ort === 'header' && RESERVIERTE_KOPFZEILEN.has(name.toLowerCase())) {
      luecken.push({ code: 'reservedHeader', teile: { name: name.slice(0, 100) } });
      continue;
    }
    if (params.length >= 50) {
      lueckeEinmal(luecken, { code: 'tooManyParams', teile: { max: 50 } });
      continue;
    }
    const k = eindeutig(zuSchluessel(name));
    const schemaRoh = eigen(p, 'schema') ?? p; // Swagger 2: the type is on the parameter
    const typ = typVon(doc, schemaRoh, ort, luecken);
    const beschreibung = text(eigen(p, 'description'), 200);
    const v: ParamVorschlag = {
      key: k,
      in: ort,
      ...(ort !== 'path' && k !== name ? { name } : {}),
      label: name.slice(0, 120),
      ...(beschreibung ? { description: beschreibung } : {}),
      ...typ,
      ...(ort === 'path' || eigen(p, 'required') === true ? { required: true } : {}),
    };
    if (ort === 'path') neuerPfad = neuerPfad.split(`{${name}}`).join(`{${k}}`);
    params.push(v);
  }
  // Placeholder in the path without a declared parameter — the description is incomplete.
  for (const m2 of [...neuerPfad.matchAll(/\{([^}]*)\}/g)]) {
    const name = m2[1] ?? '';
    if (params.some((p) => p.in === 'path' && p.key === name)) continue;
    const k = eindeutig(zuSchluessel(name));
    neuerPfad = neuerPfad.split(`{${name}}`).join(`{${k}}`);
    params.push({ key: k, in: 'path', label: name.slice(0, 120), type: 'text', required: true });
    lueckeEinmal(luecken, { code: 'pathParamUndeclared', teile: { name: name.slice(0, 100) } });
  }

  // Body (not for GET): the top level as flat body parameters.
  let koerperSchema: unknown;
  if (M !== 'GET') {
    const rb = aufgeloest(doc, eigen(op, 'requestBody'), luecken, 3);
    if (istObj(rb)) {
      const inhalt = jsonInhalt(eigen(rb, 'content'));
      if (inhalt.art)
        lueckeEinmal(luecken, {
          code: 'bodyNotJson',
          teile: { contentType: inhalt.art.slice(0, 100) },
        });
      koerperSchema = inhalt.schema;
    } else if (swaggerBody[0]) {
      koerperSchema = eigen(swaggerBody[0], 'schema');
    }
  }
  if (koerperSchema !== undefined) {
    const ebene = objektEbene(doc, koerperSchema, luecken);
    if (!ebene || ebene.istArray) {
      luecken.push({ code: 'bodyShape' });
    } else {
      const nichtUebernommen: string[] = [];
      for (const [name, schemaRoh] of ebene.props) {
        if (name.toLowerCase() === '_method') {
          luecken.push({ code: 'methodOverride', teile: { name } });
          continue;
        }
        if (params.length >= 50) {
          lueckeEinmal(luecken, { code: 'tooManyParams', teile: { max: 50 } });
          break;
        }
        const k = eindeutig(zuSchluessel(name));
        const prop = aufgeloest(doc, schemaRoh, luecken, 3);
        const beschreibung = text(eigen(prop, 'description'), 200);
        params.push({
          key: k,
          in: 'body',
          ...(k !== name ? { name } : {}),
          label: name.slice(0, 120),
          ...(beschreibung ? { description: beschreibung } : {}),
          ...typVon(doc, schemaRoh, 'body', luecken),
        });
        if (ebene.pflicht.includes(name)) nichtUebernommen.push(name);
      }
      if (nichtUebernommen.length > 0)
        luecken.push({
          code: 'bodyRequiredNotTaken',
          teile: { names: nichtUebernommen.slice(0, 20).join(', ') },
        });
    }
  }

  // Response: result path, fields, paging.
  const operation: Obj = {
    key,
    label: summary ?? operationId?.slice(0, 120) ?? `${M} ${path}`.slice(0, 120),
    effect,
    method: M,
    path: neuerPfad,
    params: params.map((p) => {
      const out: Obj = { ...p };
      for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
      return out;
    }),
  };
  const antwort = erfolgsSchema(doc, op, luecken);
  const ebene = antwort !== undefined ? objektEbene(doc, antwort, luecken) : null;
  let zeilenSchema: unknown;
  if (ebene && !ebene.istArray) {
    const listen = ebene.props.filter(
      ([, s]) => eigen(aufgeloest(doc, s, [], 3), 'type') === 'array'
    );
    const pageable = eigen(op, 'x-ms-pageable');
    const itemName = text(eigen(pageable, 'itemName'), 200);
    const namen = ebene.props.map(([k]) => k);
    // An envelope around a list (page of a search) is recognized by paging or count fields next to it;
    // a single object with a list in it (Jira issue with `transitions`) is not one.
    const huelle = namen.some((n) => HUELLEN_FELDER.includes(n));
    const wahl =
      listen.find(([k]) => k === itemName) ??
      listen.find(([k]) => k === 'value') ??
      listen.find(([k]) => LISTEN_NAMEN.includes(k)) ??
      (listen.length === 1 && huelle ? listen[0] : undefined);
    if (wahl) {
      operation['resultPath'] = wahl[0];
      zeilenSchema = eigen(aufgeloest(doc, wahl[1], [], 3), 'items');
      const cursor = cursorBlaettern(namen, params);
      if (istObj(pageable)) {
        const next = text(eigen(pageable, 'nextLinkName'), 200) ?? '@odata.nextLink';
        operation['paginate'] = { mode: 'nextUrl', nextPath: next, maxPages: 20 };
      } else if (cursor) {
        // Continuation value in the response, same-named query parameter in the request: machine-readable.
        operation['paginate'] = { mode: 'cursor', ...cursor.paginate, maxPages: 20 };
        operation['params'] = (operation['params'] as Obj[]).filter((p) => p['key'] !== cursor.key);
      } else if (huelle) {
        luecken.push({ code: 'pagingUnknown' });
      }
    } else {
      zeilenSchema = antwort;
    }
  } else if (ebene?.istArray) {
    zeilenSchema = eigen(aufgeloest(doc, antwort, [], 3), 'items');
  }
  if (zeilenSchema !== undefined) {
    const felder = feldPfade(doc, zeilenSchema);
    if (felder.length > 0) operation['fields'] = felder;
  }
  const fehler = fehlerPfade(doc, op, luecken);
  if (fehler) operation['errorPaths'] = fehler;
  luecken.push({ code: 'verify' });
  return { operation, luecken };
}

// ── The thread ─────────────────────────────────────────────────────────────────────────────────

function heapMb(): number {
  return Math.round(getHeapStatistics().used_heap_size / (1024 * 1024));
}

/** Run a job — in the thread, or directly in tests. */
export function fuehreAus(auftrag: WerkstattAuftrag): WerkstattErgebnis {
  const start = Date.now();
  const bytes = auftrag.art === 'index' ? auftrag.bytes : gunzipSync(auftrag.gz);
  let doc: unknown;
  try {
    doc = parseBeschreibung(Buffer.from(bytes).toString('utf8'));
  } catch (err) {
    return {
      ok: false,
      grund: 'parse',
      detail: (err instanceof Error ? err.message : String(err)).slice(0, 300),
    };
  }
  const parseMs = Date.now() - start;
  const format = formatVon(doc);
  if (!format) return { ok: false, grund: 'not_openapi' };
  const messung = (): WerkstattMessung => ({
    parseMs,
    gesamtMs: Date.now() - start,
    heapMb: heapMb(),
  });
  if (auftrag.art === 'index') {
    try {
      const { kopf, eintraege } = baueIndex(doc, auftrag.maxOperationen);
      const auszug = baueAuszug(doc, auftrag.maxOperationen);
      const gz = gzipSync(bytes, { level: 6 });
      return {
        ok: true,
        art: 'index',
        kopf: { ...kopf, format },
        eintraege,
        auszug,
        gz: new Uint8Array(gz.buffer, gz.byteOffset, gz.byteLength),
        messung: messung(),
      };
    } catch (err) {
      if (err instanceof ZuVieleOperationen)
        return {
          ok: false,
          grund: 'too_many_operations',
          detail: String(err.gezaehlt),
          messung: messung(),
        };
      throw err;
    }
  }
  const vorschlag = baueVorschlag(doc, auftrag.method, auftrag.path);
  if (!vorschlag) return { ok: false, grund: 'not_found', messung: messung() };
  return { ok: true, art: 'vorschlag', vorschlag, messung: messung() };
}

if (
  !isMainThread &&
  parentPort &&
  (workerData as { openapiWerkstatt?: boolean } | null)?.openapiWerkstatt
) {
  const port = parentPort;
  port.once('message', (auftrag: WerkstattAuftrag) => {
    let ergebnis: WerkstattErgebnis;
    try {
      ergebnis = fuehreAus(auftrag);
    } catch (err) {
      ergebnis = {
        ok: false,
        grund: 'crashed',
        detail: (err instanceof Error ? err.message : String(err)).slice(0, 300),
      };
    }
    port.postMessage(ergebnis);
  });
}
