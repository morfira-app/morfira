import { adresseMitMethodenParameter, methodenUeberschreiberIn } from '@morfira/zod-schemas';

import type { BuilderProblem, FlowProblemConfig } from './builder-problems.js';

/**
 * `connector_call` steps that point at something that does not exist (ADR 0440): no connector, an
 * operation that the connector does not (any longer) have, a required parameter without a value, a
 * parameter that the operation does not know or fixes (all errors) — and a switched-off connector
 * (warning).
 *
 * **One source, three places it is shown** (ADR 0087): the “Problems” panel of both flow editors,
 * `check_app` and the server's save check, which rejects saving on an error (`severity: 'error'`) —
 * a missing operation is not a silent run but is noticed while building.
 *
 * If the caller does not know a connector (`lookup` returns `undefined`, for instance because the
 * list is still loading or the target app of a workflow step is a different one), nothing is
 * reported; `null`, by contrast, means “does not exist, or not for this app”.
 */

/** What the linter needs to know about a parameter. */
export interface ConnectorCallParamInfo {
  key: string;
  required?: boolean | undefined;
  default?: unknown;
  fixed?: boolean | undefined;
  in?: string | undefined;
}

/** What the linter needs to know about a connector. */
export interface ConnectorCallConnectorInfo {
  name: string;
  /**
   * `effect`/`method` is only needed by the check of the data sources (ADR 0443: only reading
   * operations); the `connector_call` step may have any effect.
   */
  operations: Array<{
    key: string;
    params: ConnectorCallParamInfo[];
    effect?: string | undefined;
    method?: string | undefined;
    /** A human confirmed that this `POST` only reads (ADR 0444). */
    readConfirmed?: boolean | undefined;
    /**
     * Does a call act outward (ADR 0446)? `null`: only reads — after the one decision
     * `stufenGrund` (`@morfira/zod-schemas`) that the caller applies. Text: why it counts as an
     * external effect (`write`, `delete`, `read_not_get`, `method_override`, `inactive`). If the
     * field is missing, it is unknown — then the general hint applies.
     */
    aussenwirkung?: string | null | undefined;
  }>;
  /**
   * Switched off? Then no run loads it — a **named** finding (warning), not an “unknown
   * connector”: a draft of the assistant is inactive until a human switches it on, and the
   * step may be built beforehand.
   */
  isActive?: boolean | undefined;
  /**
   * The descriptor does not pass the schema — the fields it fails on. The effect is then called
   * `invalid`, and the hint names the fields (follow-up acceptance to ADR 0446).
   */
  ungueltig?: string | undefined;
}

/** `undefined` = unknown (report nothing), `null` = does not exist. */
export type ConnectorCallLookup = (
  connectorId: number,
  node: Record<string, unknown>
) => ConnectorCallConnectorInfo | null | undefined;

type FlowNode = FlowProblemConfig['nodes'][number] & Record<string, unknown>;

/** Does the parameter need a value from the step? Path parameters always, unless they are prefilled. */
function brauchtWert(p: ConnectorCallParamInfo): boolean {
  if (p.fixed || p.default !== undefined) return false;
  return p.required === true || p.in === 'path';
}

/** A finding on the values for an operation — shared by step and data source. */
export interface ParamBefund {
  art: 'missing' | 'unknown' | 'fixed';
  param: string;
}

/**
 * A caller's values against the parameters of an operation (ADR 0440, ADR 0443): a required
 * parameter without a value, a value for a parameter that the operation does not (any longer) know
 * or fixes — the value would silently be lost. One rule for step and data source.
 */
export function operationParamBefunde(
  op: { params: ConnectorCallParamInfo[] },
  werte: Record<string, unknown>
): ParamBefund[] {
  const out: ParamBefund[] = [];
  for (const p of op.params) {
    const v = werte[p.key];
    if (brauchtWert(p) && (typeof v !== 'string' || v.trim() === ''))
      out.push({ art: 'missing', param: p.key });
  }
  const bekannt = new Map(op.params.map((p) => [p.key, p]));
  for (const key of Object.keys(werte)) {
    const p = bekannt.get(key);
    if (!p) out.push({ art: 'unknown', param: key });
    else if (p.fixed) out.push({ art: 'fixed', param: key });
  }
  return out;
}

/** The values of a node or a source (`params`) — otherwise none. */
function werteVon(holder: Record<string, unknown>): Record<string, unknown> {
  const roh = holder['params'];
  return roh && typeof roh === 'object' && !Array.isArray(roh)
    ? (roh as Record<string, unknown>)
    : {};
}

export function collectConnectorCallProblems(
  config: FlowProblemConfig,
  lookup: ConnectorCallLookup
): BuilderProblem[] {
  const problems: BuilderProblem[] = [];
  for (const node of config.nodes as FlowNode[]) {
    if (node.type !== 'connector_call') continue;
    const name = node.name || node.type;
    const id = node['httpConnectorId'];
    const operation = typeof node['operation'] === 'string' ? node['operation'] : '';
    if (typeof id !== 'number') {
      problems.push({
        id: `connector-call-no-connector:${node.id}`,
        severity: 'error',
        messageKey: 'problems.connectorCallNoConnector',
        messageParams: { name },
        targetId: node.id,
      });
      continue;
    }
    const connector = lookup(id, node);
    if (connector === undefined) continue;
    if (connector === null) {
      problems.push({
        id: `connector-call-unknown-connector:${node.id}`,
        severity: 'error',
        messageKey: 'problems.connectorCallUnknownConnector',
        messageParams: { name, connector: id },
        targetId: node.id,
      });
      continue;
    }
    if (connector.isActive === false) {
      problems.push({
        id: `connector-call-inactive:${node.id}`,
        severity: 'warning',
        messageKey: 'problems.connectorCallInactive',
        messageParams: { name, connector: connector.name },
        targetId: node.id,
      });
    }
    const op = connector.operations.find((o) => o.key === operation);
    if (!op) {
      problems.push({
        id: `connector-call-missing-operation:${node.id}`,
        severity: 'error',
        messageKey: 'problems.connectorCallMissingOperation',
        messageParams: { name, connector: connector.name, operation },
        targetId: node.id,
      });
      continue;
    }
    // A value for a parameter that the operation does not (any longer) know or fixes would be
    // silently lost — an error, as at runtime (review M4).
    for (const b of operationParamBefunde(op, werteVon(node))) {
      problems.push({
        id:
          b.art === 'missing'
            ? `connector-call-missing-param:${node.id}:${b.param}`
            : `connector-call-unknown-param:${node.id}:${b.param}`,
        severity: 'error',
        messageKey:
          b.art === 'missing'
            ? 'problems.connectorCallMissingParam'
            : b.art === 'fixed'
              ? 'problems.connectorCallFixedParam'
              : 'problems.connectorCallUnknownParam',
        messageParams: { name, operation, param: b.param },
        targetId: node.id,
      });
    }
  }
  return problems;
}

// ── Data sources on operations (ADR 0443) ──────────────────────────────────────────────────

/** An `api` source with an operation, found in an element (page, fragment, report). */
export interface OperationSourceEntry {
  /** Name of the place found in the message (ref name or type of the element). */
  name: string;
  /** Jump target in the editor (element identifier). */
  targetId?: number | string;
  /** Distinguishes several sources of the same place in the finding key. */
  index?: number;
  dataSource: Record<string, unknown>;
}

const istObjekt = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Is this an `api` source that names an operation? */
export function isOperationSource(v: unknown): v is Record<string, unknown> {
  return istObjekt(v) && v['type'] === 'api' && typeof v['operation'] === 'string';
}

/**
 * All `api` sources with an operation in a JSON value — the data source of an element and every
 * nested one (context sources, report tables, fragment elements). Depth and amount limited: it is
 * stored configuration, not foreign text, but a loop must never arise.
 */
export function findOperationSources(value: unknown, max = 200): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const gehe = (v: unknown, tiefe: number) => {
    if (out.length >= max || tiefe > 30) return;
    if (Array.isArray(v)) {
      for (const x of v) gehe(x, tiefe + 1);
      return;
    }
    if (!istObjekt(v)) return;
    if (isOperationSource(v)) out.push(v);
    for (const x of Object.values(v)) gehe(x, tiefe + 1);
  };
  gehe(value, 0);
  return out;
}

/** Is this a **free** `api` source (path, method, headers by hand — without an operation)? */
export function isFreeApiSource(v: unknown): v is Record<string, unknown> {
  return istObjekt(v) && v['type'] === 'api' && typeof v['operation'] !== 'string';
}

/**
 * All `api` sources of a JSON value — with an operation **and** free ones (ADR 0443, second round N2/N4):
 * the save check and the Problems panel both see them; the rules per kind are in
 * {@link collectOperationSourceProblems}.
 */
export function findApiSources(value: unknown, max = 200): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const gehe = (v: unknown, tiefe: number) => {
    if (out.length >= max || tiefe > 30) return;
    if (Array.isArray(v)) {
      for (const x of v) gehe(x, tiefe + 1);
      return;
    }
    if (!istObjekt(v)) return;
    if (isOperationSource(v) || isFreeApiSource(v)) out.push(v);
    for (const x of Object.values(v)) gehe(x, tiefe + 1);
  };
  gehe(value, 0);
  return out;
}

/** The method overriders of a free `api` source (headers, query pairs, `?_method=` in the address, body). */
export function ueberschreiberDerFreienQuelle(ds: Record<string, unknown>): string[] {
  const funde = methodenUeberschreiberIn({
    headers: ds['headers'],
    query: ds['queryParams'],
    body: ds['body'],
  });
  const endpoint = typeof ds['endpoint'] === 'string' ? ds['endpoint'] : '';
  // Also encoded (`%5Fmethod`, final round R2); the resolved address is checked by the runtime.
  if (adresseMitMethodenParameter(endpoint)) funde.push('_method');
  return funde;
}

/**
 * Free `api` sources (second round, N2 and N4): a method overrider is an **error** (a reading call
 * would become a delete at the recipient); a `POST` is a **hint** — the source sends on every page
 * load without a human having confirmed that it only reads (only an operation can do that, ADR 0443
 * § 3). Existing data stays runnable.
 */
function freieQuellBefunde(e: OperationSourceEntry): BuilderProblem[] {
  const ds = e.dataSource;
  const ort = `${e.targetId ?? e.name}:${e.index ?? 0}`;
  const ziel = e.targetId !== undefined ? { targetId: e.targetId } : {};
  const out: BuilderProblem[] = [];
  const funde = ueberschreiberDerFreienQuelle(ds);
  if (funde.length > 0)
    out.push({
      id: `free-source-method-override:${ort}`,
      severity: 'error',
      messageKey: 'problems.freeSourceMethodOverride',
      messageParams: { name: e.name, override: funde.join(', ') },
      ...ziel,
    });
  if (ds['method'] === 'POST')
    out.push({
      id: `free-source-post:${ort}`,
      severity: 'warning',
      messageKey: 'problems.freeSourcePost',
      messageParams: { name: e.name },
      ...ziel,
    });
  return out;
}

/**
 * `http_request` steps with a method overrider (second round, N2) — as a **warning** in the panel:
 * an existing step keeps running (it names its method itself anyway); a new or changed one is
 * rejected by saving (`neueHttpUeberschreiber`). Searched at any depth (steps in
 * `for_each`/`parallel`).
 */
export function collectHttpRequestOverrideProblems(config: unknown, max = 500): BuilderProblem[] {
  return httpRequestSchritteMitUeberschreiber(config, max).map(({ schritt, funde }, i) => ({
    id: `http-request-method-override:${String(schritt['id'] ?? i)}`,
    severity: 'warning' as const,
    messageKey: 'problems.httpRequestMethodOverride',
    messageParams: { name: String(schritt['name'] ?? 'http_request'), override: funde.join(', ') },
    ...(typeof schritt['id'] === 'string' || typeof schritt['id'] === 'number'
      ? { targetId: schritt['id'] }
      : {}),
  }));
}

/** The `http_request` steps of a configuration that carry a method overrider. */
export function httpRequestSchritteMitUeberschreiber(
  config: unknown,
  max = 500
): Array<{ schritt: Record<string, unknown>; funde: string[] }> {
  const out: Array<{ schritt: Record<string, unknown>; funde: string[] }> = [];
  let besucht = 0;
  const gehe = (v: unknown, tiefe: number) => {
    if (besucht++ > max * 20 || tiefe > 30) return;
    if (Array.isArray(v)) {
      for (const x of v) gehe(x, tiefe + 1);
      return;
    }
    if (!istObjekt(v)) return;
    if (v['type'] === 'http_request') {
      const funde = methodenUeberschreiberIn({
        headers: v['headers'],
        body: v['bodyJson'] ?? v['body'],
      });
      const url = typeof v['url'] === 'string' ? v['url'] : '';
      if (adresseMitMethodenParameter(url)) funde.push('_method');
      if (funde.length > 0 && out.length < max) out.push({ schritt: v, funde });
    }
    for (const x of Object.values(v)) gehe(x, tiefe + 1);
  };
  gehe(config, 0);
  return out;
}

/**
 * Data sources that point at an operation that does not exist or that **does not only read**
 * (ADR 0443). The same checks as for the step — connector, operation, values — plus the one that
 * applies only here: a data source runs without confirmation on every page load, so only
 * `effect: read`. A linter for the Problems panel of the page editor, `check_app` and the
 * server's save check; the runtime additionally checks the effect on every call.
 */
export function collectOperationSourceProblems(
  entries: OperationSourceEntry[],
  lookup: (
    connectorId: number,
    source: Record<string, unknown>
  ) => ConnectorCallConnectorInfo | null | undefined
): BuilderProblem[] {
  const problems: BuilderProblem[] = [];
  for (const e of entries) {
    const ds = e.dataSource;
    if (isFreeApiSource(ds)) {
      problems.push(...freieQuellBefunde(e));
      continue;
    }
    const name = e.name;
    const ort = `${e.targetId ?? name}:${e.index ?? 0}`;
    const operation = typeof ds['operation'] === 'string' ? ds['operation'] : '';
    const ziel = e.targetId !== undefined ? { targetId: e.targetId } : {};
    const id = ds['httpConnectorId'];
    if (typeof id !== 'number') {
      problems.push({
        id: `operation-source-no-connector:${ort}`,
        severity: 'error',
        messageKey: 'problems.operationSourceNoConnector',
        messageParams: { name, operation },
        ...ziel,
      });
      continue;
    }
    const connector = lookup(id, ds);
    if (connector === undefined) continue;
    if (connector === null) {
      problems.push({
        id: `operation-source-unknown-connector:${ort}`,
        severity: 'error',
        messageKey: 'problems.operationSourceUnknownConnector',
        messageParams: { name, connector: id },
        ...ziel,
      });
      continue;
    }
    if (connector.isActive === false) {
      problems.push({
        id: `operation-source-inactive:${ort}`,
        severity: 'warning',
        messageKey: 'problems.operationSourceInactive',
        messageParams: { name, connector: connector.name },
        ...ziel,
      });
    }
    const op = connector.operations.find((o) => o.key === operation);
    if (!op) {
      problems.push({
        id: `operation-source-missing-operation:${ort}`,
        severity: 'error',
        messageKey: 'problems.operationSourceMissingOperation',
        messageParams: { name, connector: connector.name, operation },
        ...ziel,
      });
      continue;
    }
    // Only reading (ADR 0109): also an operation that was later changed to “writes”.
    const liest =
      op.effect === 'read' &&
      (op.method === undefined || op.method === 'GET' || op.method === 'POST');
    if (!liest) {
      problems.push({
        id: `operation-source-not-read:${ort}`,
        severity: 'error',
        messageKey: 'problems.operationSourceNotRead',
        messageParams: { name, operation, effect: String(op.effect ?? '?') },
        ...ziel,
      });
    } else if (op.method === 'POST' && op.readConfirmed !== true) {
      // A `POST` that “reads” sends on every page load — only if a human confirmed that
      // on the operation (ADR 0444, correction M1).
      problems.push({
        id: `operation-source-post-unconfirmed:${ort}`,
        severity: 'error',
        messageKey: 'problems.operationSourcePostUnconfirmed',
        messageParams: { name, operation },
        ...ziel,
      });
    }
    for (const b of operationParamBefunde(op, werteVon(ds))) {
      problems.push({
        id: `operation-source-${b.art}-param:${ort}:${b.param}`,
        severity: 'error',
        messageKey:
          b.art === 'missing'
            ? 'problems.operationSourceMissingParam'
            : b.art === 'fixed'
              ? 'problems.operationSourceFixedParam'
              : 'problems.operationSourceUnknownParam',
        messageParams: { name, operation, param: b.param },
        ...ziel,
      });
    }
  }
  return problems;
}
