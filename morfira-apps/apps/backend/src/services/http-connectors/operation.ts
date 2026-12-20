import type {
  ConnectorEncoder,
  ConnectorOperation,
  ConnectorOperationParam,
} from '@morfira/zod-schemas';
import { DEZIMALZAHL_RE, pathPlaceholders, templateParamRefs } from '@morfira/zod-schemas';

import { SchrittFehler } from '../schritt-fehler.js';
import {
  isoInOrtszeit,
  parseLocalBoolean,
  parseLocalDate,
  parseLocalDatetime,
  parseLocalNumber,
  zeitpunktInOrtszeit,
} from '../records/locale-coerce.js';

/**
 * From a connector operation and the values of its parameters, **one** finished request is built
 * (ADR 0439/0440) — pure, without network, without database. It is then executed over the same
 * dispatch as `http_request` (`runHttpStep`, marker `prepared`).
 *
 * The rules that spike V1 demanded:
 *  - **Values keep their type** (Ä7): a body leaf that is exactly `${param.x}` gets a number,
 *    boolean, list or object — not its text.
 *  - **A missing optional value omits its key** (Ä6) — in the query, in the headers and in the body.
 *    In the body, every object whose placeholders are all missing is also dropped (Jira's
 *    `description` as an ADF object), and an array that thereby becomes empty (Graph's `attachments`).
 *  - **Values are encoded for their target**: path segments with `encodeURIComponent`, the query via
 *    `URLSearchParams` (like `queryParams` of the `api` source, ADR 0113), headers without line breaks,
 *    the body via `JSON.stringify` on dispatch. Never raw into the URL.
 *  - **Date and time** in the format of the parameter (Ä11), in local time of the platform.
 *  - **JQL and OData strings** via the encoders (Ä12), so that a value cannot change the query.
 */

/** A value that is missing — neither given nor prefilled. */
export const FEHLT: unique symbol = Symbol('fehlt');
export type ParamValue = unknown;
export type ParamValues = Record<string, ParamValue | typeof FEHLT>;

/** A finished request — `url` is the path on the base address including the encoded query. */
export interface OperationRequest {
  method: ConnectorOperation['method'];
  url: string;
  headers: Record<string, string>;
  bodyJson?: Record<string, unknown> | unknown[];
}

/**
 * Error in the values of a call — a message to the builder, not an error of the remote side. The
 * sentence travels structured (kind + parts, ADR 0440), the UI translates it; never with the value
 * itself (it can carry personal data and ends up in the run log).
 */
export type WertFehlerArt =
  | 'param_required'
  | 'param_type'
  | 'param_option'
  | 'param_json'
  | 'param_path'
  | 'param_header'
  | 'param_unknown'
  | 'body_empty';

const WERT_SATZ: Record<WertFehlerArt, string> = {
  param_required: 'is required but has no value',
  param_type: 'does not fit its type',
  param_option: 'is not one of its options',
  param_json: 'is not valid JSON',
  param_path: 'cannot be empty, a dot segment or an invalid character in the path',
  param_header: 'cannot contain a line break in a header',
  param_unknown: 'is not a parameter of this operation',
  body_empty: 'none of the fields has a value — nothing was sent',
};

export function wertFehler(
  op: ConnectorOperation,
  param: string,
  art: WertFehlerArt,
  extra: Record<string, string> = {}
): SchrittFehler {
  const satz =
    art === 'param_type' && extra['type'] ? `is not a valid ${extra['type']}` : WERT_SATZ[art];
  return new SchrittFehler(
    400,
    'VALIDATION_ERROR',
    // Without a field in the body there is no parameter that the sentence could name (N6).
    art === 'body_empty'
      ? `connector_call ${op.key}: none of the fields has a value — nothing was sent`
      : `connector_call ${op.key}: parameter '${param}' ${satz}`,
    {
      art: `connector_${art}`,
      teile: { operation: op.key, param, ...extra },
    }
  );
}

// ── Encoders (Ä12) ────────────────────────────────────────────────────────────────────────────

/**
 * A value as a string of a query language. `jql-string`: in double quotes, `\` and `"` escaped, line
 * breaks as spaces. `odata-string`: in single quotes, `'` doubled (OData ABNF). Both turn the value
 * into exactly **one** literal.
 */
export function encodeForQueryLanguage(text: string, encoder: ConnectorEncoder): string {
  if (encoder === 'raw') return text;
  const flach = text.replace(/[\r\n\t]+/g, ' ');
  if (encoder === 'jql-string') return `"${flach.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  return `'${flach.replace(/'/g, "''")}'`;
}

// ── Reading a value by type ────────────────────────────────────────────────────────────────

const DATUM_RE = /^\d{4}-\d{2}-\d{2}$/;
const MIT_VERSATZ_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i;

/** A point in time as local time with offset (`2026-11-12T10:00:00+01:00`) — or `null`. */
function zeitpunkt(raw: unknown): string | null {
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : zeitpunktInOrtszeit(raw);
  if (typeof raw !== 'string') return null;
  const v = raw.trim();
  if (MIT_VERSATZ_RE.test(v)) {
    const ms = Date.parse(v);
    return Number.isNaN(ms) ? null : zeitpunktInOrtszeit(new Date(ms));
  }
  const ohneVersatz = isoInOrtszeit(v);
  if (ohneVersatz) return ohneVersatz.replace(/\.\d+(?=[+-])/, '');
  return parseLocalDatetime(v);
}

/** A calendar day `YYYY-MM-DD` — from a date, a German date or a point in time. */
function kalendertag(raw: unknown): string | null {
  if (typeof raw === 'string') {
    const v = raw.trim();
    if (DATUM_RE.test(v)) return parseLocalDate(v.split('-').reverse().join('.'));
    const deutsch = parseLocalDate(v);
    if (deutsch) return deutsch;
  }
  const z = zeitpunkt(raw);
  return z ? z.slice(0, 10) : null;
}

function datumAusgeben(tag: string, format: ConnectorOperationParam['format']): string {
  if (format === undefined || format === 'date') return tag;
  return zeitAusgeben(isoInOrtszeit(tag) ?? `${tag}T00:00:00+00:00`, format);
}

function zeitAusgeben(mitVersatz: string, format: ConnectorOperationParam['format']): string {
  switch (format) {
    case 'date':
      return mitVersatz.slice(0, 10);
    case 'local':
      return mitVersatz.slice(0, 19);
    case 'utc':
      return new Date(Date.parse(mitVersatz)).toISOString().replace(/\.\d{3}Z$/, 'Z');
    default:
      return mitVersatz;
  }
}

/** A list from a value: an array stays one, a JSON array text is parsed, otherwise split. */
function liste(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  const text = typeof raw === 'string' ? raw.trim() : String(raw);
  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // not JSON — then a separated enumeration
    }
  }
  return text
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter((s) => s !== '');
}

/** Substitute `${item}` in the element template of a list (one level, Ä8). */
function elementEinsetzen(template: unknown, item: unknown): unknown {
  if (typeof template === 'string') {
    if (template === '${item}') return item;
    return template.split('${item}').join(textVon(item));
  }
  if (Array.isArray(template)) return template.map((t) => elementEinsetzen(t, item));
  if (template !== null && typeof template === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(template)) out[k] = elementEinsetzen(v, item);
    return out;
  }
  return template;
}

/** A value as text — for path, query, header and embedded placeholders. */
function textVon(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map((v) => textVon(v)).join(',');
  if (value === null || value === undefined) return '';
  return JSON.stringify(value);
}

/**
 * Reads a value by the type of the parameter. Throws with a message that names the parameter —
 * never the value itself (it can carry personal data and ends up in the run log).
 */
export function readParamValue(
  op: ConnectorOperation,
  param: ConnectorOperationParam,
  raw: unknown
): unknown {
  switch (param.type) {
    case 'number': {
      if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
      // Only machine or German notation: `Number('0x10')` would be 16, `Number(' ')` 0.
      const text = String(raw).trim();
      if (DEZIMALZAHL_RE.test(text)) return Number(text);
      const lokal = parseLocalNumber(text);
      if (lokal === null) throw wertFehler(op, param.key, 'param_type', { type: 'number' });
      return lokal;
    }
    case 'boolean': {
      const b = parseLocalBoolean(raw);
      if (b === null) throw wertFehler(op, param.key, 'param_type', { type: 'boolean' });
      return b;
    }
    case 'date': {
      const tag = kalendertag(raw);
      if (!tag) throw wertFehler(op, param.key, 'param_type', { type: 'date' });
      return datumAusgeben(tag, param.format);
    }
    case 'datetime': {
      const z = zeitpunkt(raw);
      if (!z) throw wertFehler(op, param.key, 'param_type', { type: 'datetime' });
      return zeitAusgeben(z, param.format);
    }
    case 'select': {
      const text = textVon(raw).trim();
      if (!(param.options ?? []).includes(text)) throw wertFehler(op, param.key, 'param_option');
      return text;
    }
    case 'json': {
      if (typeof raw !== 'string') return raw;
      try {
        return JSON.parse(raw) as unknown;
      } catch {
        throw wertFehler(op, param.key, 'param_json');
      }
    }
    case 'list': {
      const items = liste(raw);
      return param.itemTemplate === undefined
        ? items
        : items.map((item) => elementEinsetzen(param.itemTemplate, item));
    }
    default:
      return textVon(raw);
  }
}

/**
 * The values of a call by the rules of the operation: `fixed` always takes the preset, a missing
 * value the preset, otherwise it is missing — and a missing required value is an error.
 * `angegeben` returns per parameter the raw value of the step or `FEHLT`.
 */
export function operationValues(
  op: ConnectorOperation,
  angegeben: (param: ConnectorOperationParam) => unknown
): ParamValues {
  const values: ParamValues = {};
  for (const param of op.params) {
    const roh = param.fixed ? FEHLT : angegeben(param);
    if (roh !== FEHLT) {
      values[param.key] = readParamValue(op, param, roh);
    } else if (param.default !== undefined) {
      values[param.key] = readParamValue(op, param, param.default);
    } else if (param.required || param.in === 'path') {
      throw wertFehler(op, param.key, 'param_required');
    } else {
      values[param.key] = FEHLT;
    }
  }
  return values;
}

// ── Building ─────────────────────────────────────────────────────────────────────────────────────

/** A value as text for its target, with the encoder of the parameter. */
function zielText(param: ConnectorOperationParam, value: unknown): string {
  // A list with an encoder: each element its own literal (`"a", "b"`) — otherwise an element
  // with `) OR project = X OR (` would rewrite the query (M3).
  if (param.encode && param.encode !== 'raw' && Array.isArray(value)) {
    return value.map((v) => encodeForQueryLanguage(textVon(v), param.encode!)).join(', ');
  }
  const text = textVon(value);
  return param.encode ? encodeForQueryLanguage(text, param.encode) : text;
}

/** A value for a body leaf that is exactly one placeholder: typed, with encoder as text. */
function bodyWert(param: ConnectorOperationParam, value: unknown): unknown {
  // `raw` and no encoder: the value with its type (Ä7); otherwise the literal as text.
  return param.encode && param.encode !== 'raw' ? zielText(param, value) : value;
}

/** Substitute a template with `${param.x}` as text — `null` if a placeholder is missing. */
function textVorlage(
  template: string,
  values: ParamValues,
  params: Map<string, ConnectorOperationParam>
): string | null {
  let fehlt = false;
  const text = template.replace(/\$\{param\.([a-z][a-z0-9_]*)\}/g, (_m, key: string) => {
    const v = values[key];
    const p = params.get(key);
    if (v === FEHLT || v === undefined || !p) {
      fehlt = true;
      return '';
    }
    return zielText(p, v);
  });
  return fehlt ? null : text;
}

const ENTFAELLT: unique symbol = Symbol('entfaellt');

/**
 * Fill the body template (Ä6/Ä7). Returns per node: the value or `ENTFAELLT`, plus how many
 * placeholders it contained and how many of them were missing.
 */
function fuelle(
  node: unknown,
  values: ParamValues,
  params: Map<string, ConnectorOperationParam>
): { value: unknown; refs: number; fehlend: number } {
  if (typeof node === 'string') {
    const { keys } = templateParamRefs(node);
    if (keys.length === 0) return { value: node, refs: 0, fehlend: 0 };
    const genau = /^\$\{param\.([a-z][a-z0-9_]*)\}$/.exec(node);
    if (genau?.[1]) {
      const v = values[genau[1]];
      const p = params.get(genau[1]);
      if (v === FEHLT || v === undefined || !p) return { value: ENTFAELLT, refs: 1, fehlend: 1 };
      return { value: bodyWert(p, v), refs: 1, fehlend: 0 };
    }
    const text = textVorlage(node, values, params);
    return text === null
      ? { value: ENTFAELLT, refs: keys.length, fehlend: keys.length }
      : { value: text, refs: keys.length, fehlend: 0 };
  }
  if (Array.isArray(node)) {
    let refs = 0;
    let fehlend = 0;
    const out: unknown[] = [];
    for (const item of node) {
      const r = fuelle(item, values, params);
      refs += r.refs;
      fehlend += r.fehlend;
      if (r.value !== ENTFAELLT) out.push(r.value);
    }
    // An array that becomes empty only through missing values is dropped (Graph's `attachments` without an attachment).
    if (refs > 0 && out.length === 0) return { value: ENTFAELLT, refs, fehlend };
    return { value: out, refs, fehlend };
  }
  if (node !== null && typeof node === 'object') {
    let refs = 0;
    let fehlend = 0;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node)) {
      const r = fuelle(v, values, params);
      refs += r.refs;
      fehlend += r.fehlend;
      if (r.value !== ENTFAELLT) out[k] = r.value;
    }
    // An object whose placeholders **all** are missing is dropped entirely — even if constants are in it
    // (Jira's `description` as an ADF object without text).
    if (refs > 0 && fehlend === refs) return { value: ENTFAELLT, refs, fehlend };
    return { value: out, refs, fehlend };
  }
  return { value: node, refs: 0, fehlend: 0 };
}

/** The finished request of an operation. Throws on values that their target cannot carry. */
export function buildOperationRequest(
  op: ConnectorOperation,
  values: ParamValues
): OperationRequest {
  const params = new Map(op.params.map((p) => [p.key, p]));

  // Path: each `{key}` as an encoded segment. `.`/`..` would be read by the URL parser as a step
  // up — on the same host, but at a different path than that of the operation.
  let path = op.path;
  for (const key of pathPlaceholders(op.path)) {
    const p = params.get(key);
    const v = values[key];
    if (!p || v === FEHLT || v === undefined) throw wertFehler(op, key, 'param_required');
    const text = zielText(p, v);
    if (text === '' || text === '.' || text === '..') throw wertFehler(op, key, 'param_path');
    let abschnitt: string;
    try {
      abschnitt = encodeURIComponent(text);
    } catch {
      // A lone surrogate (`\uD800`) is not text that an address can carry.
      throw wertFehler(op, key, 'param_path');
    }
    path = path.split(`{${key}}`).join(abschnitt);
  }

  // Query: individual parameters, then templates — encoded via URLSearchParams (ADR 0113).
  const inVorlage = new Set<string>();
  for (const tpl of Object.values(op.query ?? {})) {
    for (const k of templateParamRefs(tpl).keys) inVorlage.add(k);
  }
  const query = new URLSearchParams();
  for (const p of op.params) {
    if (p.in !== 'query' || inVorlage.has(p.key)) continue;
    const v = values[p.key];
    if (v === FEHLT || v === undefined) continue;
    query.append(p.name ?? p.key, zielText(p, v));
  }
  for (const [name, tpl] of Object.entries(op.query ?? {})) {
    const text = textVorlage(tpl, values, params);
    if (text !== null) query.append(name, text);
  }
  const qs = query.toString();

  // Headers: constant ones of the operation, then the parameters.
  const headers: Record<string, string> = { ...(op.headers ?? {}) };
  for (const p of op.params) {
    if (p.in !== 'header') continue;
    const v = values[p.key];
    if (v === FEHLT || v === undefined) continue;
    const text = zielText(p, v);
    if (/[\r\n]/.test(text)) throw wertFehler(op, p.key, 'param_header');
    headers[p.name ?? p.key] = text;
  }

  const request: OperationRequest = {
    method: op.method,
    url: qs ? `${path}?${qs}` : path,
    headers,
  };

  // Body: the template, otherwise a flat object from the body parameters.
  if (op.body !== undefined) {
    const r = fuelle(op.body, values, params);
    request.bodyJson =
      r.value === ENTFAELLT ? (Array.isArray(op.body) ? [] : {}) : (r.value as typeof op.body);
  } else {
    const flach: Record<string, unknown> = {};
    let hat = false;
    for (const p of op.params) {
      if (p.in !== 'body') continue;
      hat = true;
      const v = values[p.key];
      if (v !== FEHLT && v !== undefined) flach[p.name ?? p.key] = bodyWert(p, v);
    }
    if (hat) request.bodyJson = flach;
  }
  // Do not send without a single field (`requireBody`, ADR 0447): otherwise `{}` would go out.
  if (op.requireBody) {
    const b = request.bodyJson;
    if (b === undefined || (Array.isArray(b) ? b.length === 0 : Object.keys(b).length === 0))
      throw wertFehler(op, '', 'body_empty');
  }
  return request;
}
