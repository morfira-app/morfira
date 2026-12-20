import { FREITEXT_HINWEIS, guardRows, markiereFreitext } from '@morfira/builder-shared';
import type { ContextTree } from '@morfira/types';
import type { RecordFilter } from '@morfira/zod-schemas';
import { runPagedApiQuery } from '../data-source-api-page.js';
import { agentenQuellenSatz, pruefeQuelleFuerAgent } from '../http-connectors/agenten-quellen.js';
import { fuerNichtAdmin } from '../http-connectors/oauth2-error.js';
import { runPagedDataSourceQuery } from '../data-source-page.js';
import { runPagedRecordQuery, runRecordGroups } from '../data-source-record-page.js';
import type { RecordGroup, RecordGroupBy } from '../records/record-page.js';
import type { FormelTyp } from '@morfira/builder-shared';
import { pool } from '../../db/pool.js';
import type { ServerAggregate } from '../data-source-page.js';
import {
  formelTypen,
  KennzahlFehler,
  kennzahlenAus,
  type KennzahlEingabe,
} from '../records/formel-kennzahl.js';
import { loadCollectionSchema } from '../records/record-store.js';
import { LABEL_SUFFIX } from '../records/reference-lookups.js';
import { imWerkzeug } from '../http-connectors/aufruf-protokoll.js';
import { loadReleasedView, type ReleasedViewSource } from './view-registry.js';
import {
  angeglichenHinweis,
  angleichen,
  fehlendeFilterwerte,
  fehlendeWerteHinweis,
  type Angleichung,
  type FehlenderWert,
} from './filter-rueckmeldung.js';
import type { Seitensicht } from '../seitenrecht/sichtbar.js';

/**
 * The `query_view` tool — the user assistant's only way to data.
 *
 * It reads a **released view** through the same paging path that the form also uses,
 * with the `ContextTree` of the asking user. That makes their `${user.*}` filters, the
 * column whitelist and the view's caps apply — parity comes from the path, not from
 * a rule in the prompt.
 *
 * Three requirements from spike V1 live here, because the paging path alone does not meet them:
 *
 *  1. **Fail hard instead of delivering silently.** A filter on a field outside the whitelist is
 *     **silently dropped** there — the answer was then the unfiltered total (measured:
 *     839 rows instead of 43). For a UI that is harmless (it offers only whitelist fields),
 *     for a tool it is the most dangerous form of answer: the model would take the total for
 *     its filtered result. Here it is an error together with a list of the queryable fields.
 *  2. **The caps belong here.** They sit in the HTTP route (`Math.min(500, …)`), and a
 *     direct service call does not inherit them — `limit: 5000` returned all 839 rows. Capping is
 *     reported (`truncated`), so that a subset is not read as the whole.
 *  3. **Error responses of foreign APIs are errors, not data.** The `api` branch passes the
 *     JSON body of an error response through as a row (`{"code":"VALIDATION_ERROR",…}`, `total: -1`).
 *     Unchecked, the tool would otherwise serve error texts as content.
 *
 * Numbers come structured (`total`, `aggregates`) and not from the row text: V5 measured
 * that a model adopts a false claim **in** a row (3/3).
 */

/** Upper limit per call. Deliberately much tighter than the route's 500: every row travels through */
/** the context again in every further turn (V4: the input budget is the cost driver). */
const MAX_ROWS = 50;
const DEFAULT_ROWS = 10;

/** Scopes that a caller may **never** set — otherwise they would defeat the row boundary. */
const PROTECTED_SCOPES = ['user', 'sys', 'app'];

export interface QueryViewArgs {
  view: string;
  filters?: Array<{ field?: unknown; op?: unknown; value?: unknown; values?: unknown }>;
  sort?: { field?: unknown; dir?: unknown };
  /** Over a field (`field`) or a formula over fields of the view (`formel`, `name`) — ADR 0430. */
  aggregates?: KennzahlEingabe[];
  /**
   * Group by a field (ADR 0429): per group a count and metrics, at most 50 groups.
   * `bucket` combines a date field per month, quarter or year.
   */
  groupBy?: { field?: unknown; bucket?: unknown };
  /** Values for the view's required inputs, as token path → value. */
  params?: Record<string, unknown>;
  limit?: unknown;
}

export interface QueryViewResult {
  view: string;
  page: { slug: string; title?: string };
  /** Total number of hits — the number for an answer, not the length of `rows`. */
  total: number;
  rows: Array<Record<string, unknown>>;
  /** Was the set capped? Then `rows` is a sample, not complete. */
  truncated: boolean;
  aggregates?: Record<string, number | null>;
  /** Groups over the filtered total (ADR 0429) — only with `groupBy`. */
  groups?: RecordGroup[];
  /** How many groups there are; more than `groups.length` means: capped. */
  groupCount?: number;
  /** Hint that this source does not filter server-side (`api`) — filters would have no effect. */
  unfiltered?: boolean;
  /** How many cells were flagged as disguised instruction text (ADR 0103). */
  flaggedCells?: number;
  /**
   * A sentence for the model about how to read the result: free text in a row (ADR 0560), a filter
   * value that does not occur in the view (ADR 0602) or one that was adjusted (ADR 0603).
   */
  hinweis?: string;
  /** Filter values that do not occur in the view, with the values that do (ADR 0602) — only at 0 hits. */
  fehlendeWerte?: FehlenderWert[];
  /** Filter values the tool replaced by the existing value meant (ADR 0603) — the result is for those. */
  angeglichen?: Angleichung[];
}

export class QueryViewError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'view-unknown'
      | 'field-unknown'
      | 'param-missing'
      | 'param-forbidden'
      | 'filter-unsupported'
      | 'filter-invalid'
      | 'aggregate-forbidden'
      | 'group-forbidden'
      | 'group-unsupported'
      | 'source-failed'
  ) {
    super(message);
    this.name = 'QueryViewError';
  }
}

/** Sets a token path (`page.elements.kunde.value`) in the context of the current call. */
function setTokenPath(context: ContextTree, path: string, value: string): void {
  const parts = path.split('.');
  let node = context as unknown as Record<string, unknown>;
  for (const part of parts.slice(0, -1)) {
    const next = node[part];
    if (next === undefined || next === null || typeof next !== 'object') node[part] = {};
    node = node[part] as Record<string, unknown>;
  }
  node[parts[parts.length - 1] as string] = value;
}

/**
 * Enters the required inputs into a **copy** of the context. Only the tokens declared in the grant
 * are allowed: if a caller could set arbitrary paths, they could overwrite `${user.USERNAME}`
 * — and thereby undermine exactly the row boundary whose preservation is the point here.
 */
function contextWithParams(
  context: ContextTree,
  source: ReleasedViewSource,
  params: Record<string, unknown> | undefined
): ContextTree {
  const declared = source.view.params.map((p) => p.token);
  const copy = structuredClone(context);
  for (const token of declared) {
    const raw = params?.[token];
    if (raw === undefined || raw === null || String(raw).length === 0) {
      throw new QueryViewError(
        `The view '${source.view.key}' needs a value for '${token}'.`,
        'param-missing'
      );
    }
    setTokenPath(copy, token, String(raw));
  }
  for (const token of Object.keys(params ?? {})) {
    if (declared.includes(token)) continue;
    const scope = token.split('.')[0] ?? '';
    if (PROTECTED_SCOPES.includes(scope) || !declared.includes(token)) {
      throw new QueryViewError(
        `'${token}' is not an input of this view. Expected: ${declared.join(', ') || '(none)'}.`,
        'param-forbidden'
      );
    }
  }
  return copy;
}

/**
 * The comparisons the tool offers, and their counterpart in the read path (ADR 0249).
 *
 * Until then `query_view` knew only “field = value” — and in the read path that even ran as a substring
 * (`ILIKE '%value%'`), as in the table headers. “Net revenue 2026 without cancellations” could therefore not be
 * expressed: the assistant read all invoices and counted the canceled ones (test bench DA2).
 * Period (`gte`/`lte`, `between`) and exclusion (`ne`, `nin`) are the basic form of every
 * evaluation question, not a special case.
 */
const OPERATOREN: Record<string, RecordFilter['op']> = {
  eq: 'eq',
  ne: 'ne',
  gt: 'gt',
  gte: 'gte',
  lt: 'lt',
  lte: 'lte',
  between: 'between',
  in: 'in',
  nin: 'nin',
  contains: 'ilike',
  empty: 'is_null',
  not_empty: 'not_null',
};
export const QUERY_VIEW_OPERATORS = Object.keys(OPERATOREN);

/** Maximum number of values in an `in`/`nin` list — a list is a selection, not a data export. */
const MAX_LIST = 50;

const ZAHL = /^-?\d+(\.\d+)?$/;

/** Number words become numbers, so that `betrag > 1000` compares numerically and not as text. */
function alsWert(v: unknown): string | number {
  const s = String(v).trim();
  return ZAHL.test(s) ? Number(s) : s;
}

/**
 * Translates the model's filters into operator filters. An incomplete specification is an **error**,
 * not a skipped filter: until ADR 0249 a filter without a value silently dropped out — and the answer was
 * the unfiltered set, exactly the dangerous form from requirement 1.
 */
function operatorFilter(args: QueryViewArgs): RecordFilter[] {
  return operatorFilterAus(args.filters);
}

/** The same translation for every caller — also `apps_query_records` (ADR 0429, K4). */
export function operatorFilterAus(filters: QueryViewArgs['filters']): RecordFilter[] {
  return (filters ?? []).map((f) => {
    if (typeof f.field !== 'string' || !f.field) {
      throw new QueryViewError(`Every filter needs a field in 'field'.`, 'filter-invalid');
    }
    const field = f.field;
    const opName = f.op === undefined || f.op === null || f.op === '' ? 'eq' : String(f.op);
    const op = OPERATOREN[opName];
    if (!op) {
      throw new QueryViewError(
        `Unknown comparison '${opName}' for ${field}. Possible: ${QUERY_VIEW_OPERATORS.join(', ')}.`,
        'filter-unsupported'
      );
    }
    if (op === 'is_null' || op === 'not_null') return { field, op };

    const liste = Array.isArray(f.values) ? f.values : Array.isArray(f.value) ? f.value : null;
    if (op === 'in' || op === 'nin' || op === 'between') {
      const werte = (liste ?? []).filter((v) => v !== null && v !== undefined && String(v) !== '');
      if (op === 'between' && werte.length !== 2) {
        throw new QueryViewError(
          `'between' for ${field} needs exactly two values in 'values': [from, to].`,
          'filter-invalid'
        );
      }
      if (werte.length === 0 || werte.length > MAX_LIST) {
        throw new QueryViewError(
          `'${opName}' for ${field} needs 1 to ${MAX_LIST} values in 'values'.`,
          'filter-invalid'
        );
      }
      return {
        field,
        op,
        value: op === 'between' ? werte.map(alsWert) : werte.map((v) => String(v)),
      };
    }

    const wert = liste ? undefined : f.value;
    if (wert === undefined || wert === null || String(wert) === '') {
      throw new QueryViewError(
        `The filter '${opName}' for ${field} needs a value in 'value'.`,
        'filter-invalid'
      );
    }
    if (op === 'ilike') return { field, op, value: `%${String(wert)}%` };
    if (op === 'eq' || op === 'ne') return { field, op, value: String(wert) };
    return { field, op, value: alsWert(wert) };
  });
}

/** Checks every named field against the view's field boundary — requirement 1. */
function assertFields(source: ReleasedViewSource, args: QueryViewArgs): void {
  const erlaubt = source.view.fields;
  const genannt = [
    ...(args.filters ?? []).map((f) => f.field),
    ...(args.aggregates ?? []).filter((a) => !a.formel).map((a) => a.field),
    ...(args.groupBy?.field !== undefined ? [args.groupBy.field] : []),
    ...(args.sort?.field !== undefined ? [args.sort.field] : []),
  ].filter((f): f is string => typeof f === 'string');
  const unbekannt = [...new Set(genannt.filter((f) => !erlaubt.includes(f)))];
  if (unbekannt.length > 0) {
    throw new QueryViewError(
      `Field(s) ${unbekannt.join(', ')} cannot be queried in '${source.view.key}'. ` +
        `Queryable: ${erlaubt.join(', ')}.`,
      'field-unknown'
    );
  }
}

/**
 * Metrics over personal-data fields are blocked (ADR 0103, decision on
 * risk R1). Reading rows stays allowed: information about cases is something different from
 * an evaluation about people — and the latter is subject to co-determination (§ 87 BetrVG).
 */
function assertNoPersonAggregates(source: ReleasedViewSource, args: QueryViewArgs): void {
  const geschuetzt = personenFelder(source);
  if (geschuetzt.length === 0) return;
  const betroffen = [
    ...new Set(
      (args.aggregates ?? [])
        .filter((a) => !a.formel)
        .map((a) => a.field)
        .filter((f): f is string => typeof f === 'string' && geschuetzt.includes(f))
    ),
  ];
  if (betroffen.length > 0) {
    throw new QueryViewError(
      `No metrics are allowed over ${betroffen.join(', ')} in '${source.view.key}' — ` +
        `the field is marked as personal data. You can read individual rows.`,
      'aggregate-forbidden'
    );
  }
  // Grouping by a person is the same evaluation about people (ADR 0429, E37).
  const gruppe = args.groupBy?.field;
  if (typeof gruppe === 'string' && geschuetzt.includes(gruppe)) {
    throw new QueryViewError(gruppeGesperrt(gruppe), 'group-forbidden');
  }
}

/**
 * The personal-data fields of a view, including the label of each (ADR 0601): `mitarbeiter_label`
 * names the same person as `mitarbeiter` — since a label can be filtered, grouped and counted, it must
 * not be the way around the block.
 */
export function personenFelder(source: ReleasedViewSource): string[] {
  const felder = source.view.personFields;
  return [...felder, ...felder.map((f) => `${f}${LABEL_SUFFIX}`)];
}

/** The message when grouping by a personal-data field is requested — the same for every path. */
export function gruppeGesperrt(feld: string): string {
  return (
    `No grouping by ${feld} — the field is marked as personal data, and an evaluation per ` +
    `person requires co-determination (works council). You can read individual rows.`
  );
}

/** Checks `groupBy` and returns the grouping — or `undefined` if not specified. */
export function gruppierungAus(groupBy: QueryViewArgs['groupBy']): RecordGroupBy | undefined {
  if (!groupBy || groupBy.field === undefined) return undefined;
  if (typeof groupBy.field !== 'string' || !groupBy.field) {
    throw new QueryViewError(`groupBy needs a field in 'field'.`, 'filter-invalid');
  }
  const b = groupBy.bucket;
  if (b !== undefined && b !== null && b !== 'month' && b !== 'quarter' && b !== 'year') {
    throw new QueryViewError(`bucket is month, quarter or year.`, 'filter-invalid');
  }
  return { field: groupBy.field, ...(b ? { bucket: b as 'month' | 'quarter' | 'year' } : {}) };
}

/** Recognizes the error response of a foreign API that the `api` branch passes through as a row. */
function looksLikeApiError(rows: unknown[], total: number): boolean {
  if (total >= 0 || rows.length !== 1) return false;
  const row = rows[0];
  if (!row || typeof row !== 'object') return false;
  const keys = Object.keys(row);
  return keys.includes('code') || keys.includes('detail') || keys.includes('error');
}

/** Removes technical columns and restricts every row to the released fields. */
function project(rows: unknown[], fields: string[]): Array<Record<string, unknown>> {
  return rows.map((row) => {
    const source = (row ?? {}) as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const field of fields) if (field in source) out[field] = source[field];
    return out;
  });
}

/**
 * Reads a released view. `context` is the context of the **asking user** — it
 * decides which rows the data source delivers.
 */
export async function queryView(
  appId: number,
  args: QueryViewArgs,
  context: ContextTree,
  sicht: Seitensicht
): Promise<QueryViewResult> {
  const source = await loadReleasedView(appId, args.view, sicht);
  if (!source) {
    throw new QueryViewError(
      `The view '${args.view}' does not exist or is not released.`,
      'view-unknown'
    );
  }
  assertFields(source, args);
  assertNoPersonAggregates(source, args);
  const ctx = contextWithParams(context, source, args.params);

  const limit = Math.min(MAX_ROWS, Math.max(1, Math.floor(Number(args.limit) || DEFAULT_ROWS)));
  const fields = source.view.fields;
  const where = operatorFilter(args);
  // Formula metrics (ADR 0430, E41): only over fields of the view, only in `record` views — a
  // SQL view computes its metrics differently and does not know the formula language.
  const mitFormel = (args.aggregates ?? []).some((a) => typeof a.formel === 'string' && a.formel);
  if (mitFormel && source.dataSource.type !== 'record') {
    throw new QueryViewError(
      `The view '${source.view.key}' does not calculate formulas (source '${source.dataSource.type}').`,
      'filter-unsupported'
    );
  }
  let formelFelder = new Map<string, FormelTyp>();
  if (mitFormel) {
    const collection = (source.dataSource as { collection?: unknown }).collection;
    const schema =
      typeof collection === 'string' ? await loadCollectionSchema(pool, appId, collection) : null;
    formelFelder = formelTypen(
      (schema?.fields ?? []) as Array<{ name?: unknown; type?: unknown }>,
      new Set(fields)
    );
  }
  let aggregates: ServerAggregate[];
  try {
    aggregates = kennzahlenAus(
      // Discard nothing silently (B15): `count` without a field counts rows, any other metric without a field
      // is an error that the agent is meant to read — before, it silently dropped out of the answer.
      args.aggregates ?? [],
      { typen: formelFelder, personal: new Set(personenFelder(source)) }
    );
  } catch (err) {
    throw new QueryViewError(
      err instanceof Error ? err.message : String(err),
      err instanceof KennzahlFehler && /personal data|personenbezogen/.test(err.message)
        ? 'aggregate-forbidden'
        : 'filter-invalid'
    );
  }
  const gruppierung = gruppierungAus(args.groupBy);
  if (gruppierung && source.dataSource.type !== 'record') {
    throw new QueryViewError(
      `The view '${source.view.key}' cannot be grouped (source '${source.dataSource.type}'); ` +
        'use metrics with filters per value.',
      'group-unsupported'
    );
  }
  const sort =
    typeof args.sort?.field === 'string'
      ? {
          field: args.sort.field,
          dir: args.sort.dir === 'desc' ? ('desc' as const) : ('asc' as const),
        }
      : undefined;

  // `api` does not filter server-side (L7). A silently ignored filter would again be the
  // dangerous form of answer — so we say so, instead of pretending we had filtered.
  if (!source.view.filterPushdown && (where.length > 0 || sort || aggregates.length > 0)) {
    throw new QueryViewError(
      `The view '${source.view.key}' cannot be filtered or sorted; it can only be read as a whole.`,
      'filter-unsupported'
    );
  }

  const type = source.dataSource.type;
  const opts = {
    allowedFields: fields,
    limit,
    offset: 0,
    ...(sort ? { sort } : {}),
    where,
    aggregates,
    ...(mitFormel ? { formelFelder } : {}),
  };

  // The paged services take the data source as a raw JSON structure (it comes from a
  // JSONB column); the typed `DataSource` is the same shape with names.
  const ds = source.dataSource as unknown as Record<string, unknown>;
  // A view is read by an agent (user assistant, MCP) — the same rule as every agent tool
  // that runs a source (ADR 0446, check H1): on a connector with operations only via a
  // reading one, freely only via GET without a body and own headers.
  const tor = await pruefeQuelleFuerAgent(ds, appId, 'query_view');
  if (!tor.erlaubt) {
    throw new QueryViewError(
      `An agent cannot read the view '${source.view.key}' (${agentenQuellenSatz(tor.grund)}).`,
      'source-failed'
    );
  }
  // One read of the source — a second one follows only when a filter value was adjusted (ADR 0603).
  const lese = async (
    filter: RecordFilter[]
  ): Promise<{ rows: unknown[]; total: number; aggregates?: Record<string, number | null> }> => {
    const lauf = { ...opts, where: filter };
    const begonnen = Date.now();
    let result: {
      rows: unknown[];
      total: number;
      aggregates?: Record<string, number | null>;
    } | null;
    try {
      // Bundled fetches of an operations source carry the tool (follow-up acceptance of ADR 0446).
      result = await imWerkzeug('query_view', async () =>
        type === 'record'
          ? await runPagedRecordQuery(ds, ctx, false, appId, lauf)
          : type === 'api'
            ? await runPagedApiQuery(ds, ctx, false, { limit, offset: 0 })
            : await runPagedDataSourceQuery(ds, ctx, false, lauf)
      );
    } catch (errRoh) {
      tor.nachher?.({ ok: false, dauerMs: Date.now() - begonnen });
      // User assistant and MCP speak for non-admins: a failed OAuth2 token fetch
      // travels only as a kind, not with the host and message of the authorization server (ADR 0435).
      const err = fuerNichtAdmin(errRoh);
      throw new QueryViewError(
        `The view '${source.view.key}' could not be read: ${
          err instanceof Error ? err.message : String(err)
        }`,
        'source-failed'
      );
    }
    tor.nachher?.({
      ok: !!result,
      dauerMs: Date.now() - begonnen,
      ...(result ? { zeilen: result.rows.length } : {}),
    });
    if (!result) {
      throw new QueryViewError(
        `The view '${source.view.key}' returned no result.`,
        'source-failed'
      );
    }
    if (looksLikeApiError(result.rows, result.total)) {
      throw new QueryViewError(
        `The source of '${source.view.key}' reported an error instead of data.`,
        'source-failed'
      );
    }
    return result;
  };

  let result = await lese(where);
  let total = result.total >= 0 ? result.total : result.rows.length;
  // 0 hits because a filter value does not occur (ADR 0602): say so, instead of letting the model
  // read 0 as “none”. The same source and context as the query — no value beyond the view.
  let fehlend =
    total === 0 && where.length > 0
      ? await fehlendeFilterwerte({
          dataSource: ds,
          type,
          context: ctx,
          appId,
          where,
          allowedFields: fields,
          personal: new Set(personenFelder(source)),
        })
      : [];
  // A value that differs only in case or spacing was meant (ADR 0603, spike V11 F6): query again
  // with it, instead of leaving the model to choose between querying again and answering “none”.
  let filter = where;
  let angeglichen: Angleichung[] = [];
  if (fehlend.some((f) => f.gemeint !== undefined)) {
    const a = angleichen(where, fehlend);
    filter = a.where;
    angeglichen = a.angeglichen;
    result = await lese(filter);
    total = result.total >= 0 ? result.total : result.rows.length;
    // Each remaining missing value finds nothing on its own — so with hits there are none left.
    fehlend = total === 0 ? a.rest : [];
  }

  let gruppen: { groups: RecordGroup[]; groupCount: number } | null = null;
  if (gruppierung) {
    try {
      gruppen = await runRecordGroups(
        ds,
        ctx,
        false,
        appId,
        { ...opts, where: filter },
        gruppierung
      );
    } catch (err) {
      throw new QueryViewError(
        `The view '${source.view.key}' could not be grouped: ${
          err instanceof Error ? err.message : String(err)
        }`,
        'source-failed'
      );
    }
  }

  // Hardening (ADR 0103): cells that disguise themselves as an instruction or system statement are
  // flagged before they reach the model. The prompt alone did not carry that.
  const { rows: geprueft, flagged } = guardRows(project(result.rows, fields));
  // Flag free text as a statement (ADR 0560) — values unchanged, the fields under `_freitext`.
  const { rows, marked } = markiereFreitext(geprueft);
  const hinweis = [
    ...(angeglichen.length > 0 ? [angeglichenHinweis(angeglichen)] : []),
    ...(fehlend.length > 0 ? [fehlendeWerteHinweis(fehlend)] : []),
    ...(marked ? [FREITEXT_HINWEIS] : []),
  ].join(' ');
  return {
    // The hint first (ADR 0560, addendum) — before the rows it explains.
    ...(hinweis ? { hinweis } : {}),
    ...(angeglichen.length > 0 ? { angeglichen } : {}),
    ...(fehlend.length > 0 ? { fehlendeWerte: fehlend } : {}),
    view: source.view.key,
    page: {
      slug: source.view.page.slug,
      ...(source.view.page.title ? { title: source.view.page.title } : {}),
    },
    total,
    rows,
    ...(flagged > 0 ? { flaggedCells: flagged } : {}),
    truncated: total > result.rows.length,
    ...(result.aggregates && Object.keys(result.aggregates).length > 0
      ? { aggregates: result.aggregates }
      : {}),
    ...(gruppen ? gruppenAusgabe(gruppen) : {}),
    ...(source.view.filterPushdown ? {} : { unfiltered: true }),
  };
}

/**
 * Groups for the answer: the group values are data — they go through the same hardening as
 * rows (ADR 0103) before they reach a model.
 */
export function gruppenAusgabe(g: { groups: RecordGroup[]; groupCount: number }): {
  groups: RecordGroup[];
  groupCount: number;
} {
  const { rows } = guardRows(g.groups.map((x) => ({ ...x }) as Record<string, unknown>));
  return { groups: rows as unknown as RecordGroup[], groupCount: g.groupCount };
}
