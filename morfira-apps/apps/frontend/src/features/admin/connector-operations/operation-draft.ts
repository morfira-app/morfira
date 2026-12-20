import type { ZodIssue } from 'zod';
import {
  connectorOperationSchema,
  type ConnectorOperation,
  type ConnectorOperationParam,
} from '@morfira/zod-schemas';

/**
 * The editing form of a connector operation (ADR 0439): everything as text, the way the fields
 * hold it. `draftToOperation` turns it into the operation and checks it with the **same** schema as
 * the server — what passes here is also saved by the server.
 */

export interface ParamDraft {
  key: string;
  label: string;
  description: string;
  in: ConnectorOperationParam['in'];
  name: string;
  type: ConnectorOperationParam['type'];
  required: boolean;
  /** Pre-fill as text — a list is comma-separated. */
  default: string;
  fixed: boolean;
  /** `select`: options, comma-separated. */
  options: string;
  format: string;
  encode: string;
  /** `list`: item template as JSON text. */
  itemTemplate: string;
}

export interface OperationDraft {
  key: string;
  label: string;
  description: string;
  effect: ConnectorOperation['effect'];
  method: ConnectorOperation['method'];
  path: string;
  params: ParamDraft[];
  /** JSON texts. */
  headers: string;
  query: string;
  body: string;
  paginate: string;
  resultPath: string;
  /** Result from a response header line ('' = none). */
  resultHeader: string;
  /** Whole header line ('') or its last path section (`lastSegment`, acceptance N2). */
  resultHeaderPart: string;
  /** A human confirms: this POST only reads (ADR 0444, correction M1). */
  readConfirmed: boolean;
  /** Comma-separated. */
  errorPaths: string;
  fields: string;
  /** Do not send without a field in the body (ADR 0447). */
  requireBody: boolean;
  /** Recommendation for polling on a schedule as JSON text (ADR 0447 K7) — '' = none. */
  pollHint: string;
}

export function emptyParamDraft(): ParamDraft {
  return {
    key: '',
    label: '',
    description: '',
    in: 'query',
    name: '',
    type: 'text',
    required: false,
    default: '',
    fixed: false,
    options: '',
    format: '',
    encode: '',
    itemTemplate: '',
  };
}

export function emptyOperationDraft(): OperationDraft {
  return {
    key: '',
    label: '',
    description: '',
    effect: 'read',
    method: 'GET',
    path: '/',
    params: [],
    headers: '',
    query: '',
    body: '',
    paginate: '',
    resultPath: '',
    resultHeader: '',
    resultHeaderPart: '',
    readConfirmed: false,
    errorPaths: '',
    fields: '',
    requireBody: false,
    pollHint: '',
  };
}

const json = (v: unknown): string => (v === undefined ? '' : JSON.stringify(v, null, 2));
const liste = (v: string): string[] =>
  v
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '');

function paramToDraft(p: ConnectorOperationParam): ParamDraft {
  return {
    key: p.key,
    label: p.label ?? '',
    description: p.description ?? '',
    in: p.in,
    name: p.name ?? '',
    type: p.type,
    required: p.required === true,
    default:
      p.default === undefined
        ? ''
        : Array.isArray(p.default)
          ? p.default.join(', ')
          : String(p.default),
    fixed: p.fixed === true,
    options: (p.options ?? []).join(', '),
    format: p.format ?? '',
    encode: p.encode ?? '',
    itemTemplate: json(p.itemTemplate),
  };
}

export function operationToDraft(op: ConnectorOperation): OperationDraft {
  return {
    key: op.key,
    label: op.label,
    description: op.description ?? '',
    effect: op.effect,
    method: op.method,
    path: op.path,
    params: op.params.map(paramToDraft),
    headers: json(op.headers),
    query: json(op.query),
    body: json(op.body),
    paginate: json(op.paginate),
    resultPath: op.resultPath ?? '',
    resultHeader: op.resultHeader ?? '',
    resultHeaderPart: op.resultHeaderPart === 'lastSegment' ? 'lastSegment' : '',
    readConfirmed: op.readConfirmed === true,
    errorPaths: (op.errorPaths ?? []).join(', '),
    fields: (op.fields ?? []).join(', '),
    requireBody: op.requireBody === true,
    pollHint: json(op.pollHint),
  };
}

/**
 * A finding during conversion: `field` is the path in the operation, `code` the key of the sentence
 * (`connectorOps.issue.<code>`, from the schema or a basic zod check), `params` its parts,
 * `detail` the schema's English message (fallback only).
 */
export interface DraftIssue {
  field: string;
  code: string;
  params: Record<string, string | number>;
  detail: string;
}

/** The code of a zod finding — own findings carry it in `params.code` (schema, ADR 0439). */
function codeVon(i: ZodIssue): { code: string; params: Record<string, string | number> } {
  const letzter = String(i.path[i.path.length - 1] ?? '');
  switch (i.code) {
    case 'custom': {
      const { code, ...rest } = (i.params ?? {}) as Record<string, string | number>;
      return { code: typeof code === 'string' ? code : 'invalid', params: rest };
    }
    case 'unrecognized_keys':
      return { code: 'unknownField', params: { keys: i.keys.join(', ') } };
    case 'invalid_string':
      return { code: letzter === 'key' ? 'keyFormat' : 'invalid', params: {} };
    case 'invalid_enum_value':
      return {
        code: letzter === 'type' && i.received === 'file' ? 'typeFile' : 'invalidChoice',
        params: {},
      };
    case 'too_small':
      return { code: 'required', params: {} };
    case 'too_big':
      return { code: 'tooLong', params: {} };
    default:
      return { code: 'invalid', params: {} };
  }
}

export type DraftResult =
  | { ok: true; operation: ConnectorOperation }
  | { ok: false; issues: DraftIssue[] };

function defaultWert(d: ParamDraft): unknown {
  const v = d.default.trim();
  if (v === '') return undefined;
  if (d.type === 'number') return Number.isFinite(Number(v)) ? Number(v) : v;
  if (d.type === 'boolean') return v === 'true' ? true : v === 'false' ? false : v;
  if (d.type === 'list') return liste(v);
  return d.default;
}

export function draftToOperation(d: OperationDraft): DraftResult {
  const issues: DraftIssue[] = [];
  const parseJson = (text: string, field: string): unknown => {
    if (text.trim() === '') return undefined;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      issues.push({ field, code: 'json', params: {}, detail: 'JSON' });
      return undefined;
    }
  };
  const params = d.params.map((p, i) => {
    const itemTemplate = parseJson(p.itemTemplate, `params.${i}.itemTemplate`);
    const def = defaultWert(p);
    return {
      key: p.key.trim(),
      ...(p.label.trim() ? { label: p.label.trim() } : {}),
      ...(p.description.trim() ? { description: p.description.trim() } : {}),
      in: p.in,
      ...(p.name.trim() && p.in !== 'path' ? { name: p.name.trim() } : {}),
      type: p.type,
      ...(p.required ? { required: true } : {}),
      ...(def !== undefined ? { default: def } : {}),
      ...(p.fixed ? { fixed: true } : {}),
      ...(p.type === 'select' ? { options: liste(p.options) } : {}),
      ...(p.format ? { format: p.format } : {}),
      ...(p.encode ? { encode: p.encode } : {}),
      ...(itemTemplate !== undefined ? { itemTemplate } : {}),
    };
  });
  const headers = parseJson(d.headers, 'headers');
  const query = parseJson(d.query, 'query');
  const body = parseJson(d.body, 'body');
  const paginate = parseJson(d.paginate, 'paginate');
  const pollHint = parseJson(d.pollHint, 'pollHint');
  if (issues.length > 0) return { ok: false, issues };
  const roh = {
    key: d.key.trim(),
    label: d.label.trim(),
    ...(d.description.trim() ? { description: d.description.trim() } : {}),
    effect: d.effect,
    method: d.method,
    path: d.path.trim(),
    params,
    ...(headers !== undefined ? { headers } : {}),
    ...(query !== undefined ? { query } : {}),
    ...(body !== undefined ? { body } : {}),
    ...(paginate !== undefined ? { paginate } : {}),
    ...(d.resultPath.trim() ? { resultPath: d.resultPath.trim() } : {}),
    ...(d.resultHeader ? { resultHeader: d.resultHeader } : {}),
    ...(d.resultHeader && d.resultHeaderPart ? { resultHeaderPart: d.resultHeaderPart } : {}),
    // Only where it applies: a POST that reads — otherwise it would show up as an error when the method changes.
    ...(d.readConfirmed && d.effect === 'read' && d.method === 'POST'
      ? { readConfirmed: true as const }
      : {}),
    ...(liste(d.errorPaths).length > 0 ? { errorPaths: liste(d.errorPaths) } : {}),
    ...(liste(d.fields).length > 0 ? { fields: liste(d.fields) } : {}),
    ...(d.requireBody && d.method !== 'GET' ? { requireBody: true as const } : {}),
    ...(pollHint !== undefined ? { pollHint } : {}),
  };
  const parsed = connectorOperationSchema.safeParse(roh);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((i) => ({
        field: i.path.join('.') || 'operation',
        ...codeVon(i),
        detail: i.message,
      })),
    };
  }
  return { ok: true, operation: parsed.data };
}
