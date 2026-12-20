import type { PoolClient } from 'pg';
import {
  collectConnectorCallProblems,
  collectOperationSourceProblems,
  findApiSources,
  findOperationSources,
  httpRequestSchritteMitUeberschreiber,
  type BuilderProblem,
  type ConnectorCallConnectorInfo,
  type FlowProblemConfig,
  type OperationSourceEntry,
} from '@morfira/builder-shared';
import { connectorOperationsSchema } from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { pageTitleOrSlugSql } from '../localized-text.js';
import { verwendungsMuster } from './verwendung.js';

/**
 * Whoever points to an operation points to something that must exist (ADR 0440).
 *
 * A `connector_call` names a connector (identifier), an operation (key) and values for its parameters.
 * If any of that is missing, the step would only hit the wall at run time — at 2 a.m. in a workflow.
 * So the server checks on **save** (editor, assistant, import, enabling) with the same linter that
 * the “Problems” panel shows (`collectConnectorCallProblems`), and rejects errors. And whoever removes,
 * renames or newly makes required an operation or a parameter on the connector gets the places where
 * it is used — active **and** disabled ones — instead of a silent break.
 *
 * **One rule in both places** (review K6): what counts as existing is what a run would load — the
 * app's connectors and the instance-wide ones for which the app has a grant (without app: all
 * instance-wide ones). A disabled one is a named finding, not an “unknown connector”.
 */

type Db = Pick<PoolClient, 'query'>;
type FlowNode = Record<string, unknown> & { id?: unknown; type?: unknown; name?: unknown };

/** The step nodes of an action or workflow configuration (`nodes`, older form `steps`). */
export function flowNodes(config: unknown): FlowNode[] {
  const c = (config ?? {}) as { nodes?: unknown; steps?: unknown };
  const raw = Array.isArray(c.nodes) ? c.nodes : Array.isArray(c.steps) ? c.steps : [];
  return (raw as unknown[]).filter((n): n is FlowNode => !!n && typeof n === 'object');
}

/** Does the configuration carry a `connector_call`? Without one there is nothing to check (no query). */
export function hasConnectorCall(config: unknown): boolean {
  return flowNodes(config).some((n) => n['type'] === 'connector_call');
}

/** A finding as an English sentence — for the rejection on save (the UI translates the key). */
export function describeConnectorCallProblem(p: BuilderProblem): string {
  const v = p.messageParams ?? {};
  switch (p.messageKey) {
    case 'problems.connectorCallNoConnector':
      return `Step "${v['name']}": no connector set`;
    case 'problems.connectorCallUnknownConnector':
      return `Step "${v['name']}": connector ${v['connector']} does not exist for this app (or is not granted to it)`;
    case 'problems.connectorCallInactive':
      return `Step "${v['name']}": connector "${v['connector']}" is switched off`;
    case 'problems.connectorCallMissingOperation':
      return `Step "${v['name']}": connector "${v['connector']}" has no operation "${v['operation']}"`;
    case 'problems.connectorCallMissingParam':
      return `Step "${v['name']}": operation "${v['operation']}" needs a value for "${v['param']}"`;
    case 'problems.connectorCallUnknownParam':
      return `Step "${v['name']}": operation "${v['operation']}" has no parameter "${v['param']}"`;
    case 'problems.connectorCallFixedParam':
      return `Step "${v['name']}": parameter "${v['param']}" of operation "${v['operation']}" is fixed — the step cannot set it`;
    default:
      return p.messageKey;
  }
}

/** The operations of a descriptor — invalid ones count as none. */
function operationenVon(config: unknown): ConnectorCallConnectorInfo['operations'] {
  const parsed = connectorOperationsSchema.safeParse(
    (config as { operations?: unknown } | null)?.operations ?? []
  );
  return parsed.success ? parsed.data : [];
}

interface ConnectorZeile {
  id: number;
  app_id: number | null;
  name: string;
  config: unknown;
  is_active: boolean;
}

/** Run the linter on the nodes of a configuration — with given connector rows. */
function befundeMit(
  nodes: FlowNode[],
  appIdOf: (node: FlowNode) => number | null,
  zeilen: Map<number, ConnectorZeile>,
  freigaben: Set<string>,
  freigabenAnnehmen: boolean
): BuilderProblem[] {
  const shape: FlowProblemConfig = {
    nodes: nodes.map((n) => {
      const { name, ...rest } = n;
      return {
        ...rest,
        id: String(n['id'] ?? ''),
        type: 'connector_call',
        ...(typeof name === 'string' ? { name } : {}),
      };
    }),
    edges: [],
  };
  return collectConnectorCallProblems(shape, (id, node) => {
    const row = zeilen.get(id);
    if (!row) return null;
    const app = appIdOf(node);
    // The same view as `loadHttpConnector` + `assertConnectorUsable`.
    if (row.app_id !== null && row.app_id !== app) return null;
    if (row.app_id === null && app !== null && !freigabenAnnehmen && !freigaben.has(`${app}:${id}`))
      return null;
    return { name: row.name, operations: operationenVon(row.config), isActive: row.is_active };
  });
}

/**
 * The `connector_call` findings of a configuration, with the connectors from the database. `appIdOf`
 * names for each node the app whose connectors it sees (action: its app; workflow: `targetAppId`,
 * otherwise only instance-wide). `freigabenAnnehmen`: the import creates the grants for used
 * instance-wide connectors itself (ADR 0222) — there they count as granted.
 */
export async function connectorCallProblems(
  config: unknown,
  appIdOf: (node: FlowNode) => number | null,
  db: Db = pool,
  { freigabenAnnehmen = false }: { freigabenAnnehmen?: boolean } = {}
): Promise<BuilderProblem[]> {
  const nodes = flowNodes(config).filter((n) => n['type'] === 'connector_call');
  if (nodes.length === 0) return [];
  const ids = [
    ...new Set(
      nodes
        .map((n) => n['httpConnectorId'])
        .filter((id): id is number => typeof id === 'number' && Number.isInteger(id))
    ),
  ];
  const apps = [...new Set(nodes.map((n) => appIdOf(n)).filter((a): a is number => a !== null))];
  const [res, grants] =
    ids.length === 0
      ? [{ rows: [] as ConnectorZeile[] }, { rows: [] as Array<{ app_id: number; id: number }> }]
      : await Promise.all([
          db.query<ConnectorZeile>(
            'SELECT id, app_id, name, config, is_active FROM app.application_http_connector WHERE id = ANY($1::int[])',
            [ids]
          ),
          apps.length === 0
            ? Promise.resolve({ rows: [] as Array<{ app_id: number; id: number }> })
            : db.query<{ app_id: number; id: number }>(
                `SELECT app_id, http_connector_id AS id FROM app.application_connector_grant
                  WHERE app_id = ANY($1::int[]) AND http_connector_id = ANY($2::int[])`,
                [apps, ids]
              ),
        ]);
  const zeilen = new Map((res.rows ?? []).map((r) => [r.id, r]));
  const freigaben = new Set((grants.rows ?? []).map((g) => `${g.app_id}:${g.id}`));
  return befundeMit(nodes, appIdOf, zeilen, freigaben, freigabenAnnehmen);
}

/**
 * Rejects the save if a `connector_call` points to a missing connector, a missing operation, a
 * required parameter without a value, or an unknown or fixed parameter. Warnings (disabled connector)
 * do not stop the save — the panel shows them.
 */
export async function assertConnectorCallsResolvable(
  config: unknown,
  appIdOf: (node: FlowNode) => number | null,
  {
    db = pool,
    code = 'VALIDATION_ERROR',
    freigabenAnnehmen = false,
  }: { db?: Db; code?: 'VALIDATION_ERROR' | 'IMPORT_FAILED'; freigabenAnnehmen?: boolean } = {}
): Promise<void> {
  const fehler = (await connectorCallProblems(config, appIdOf, db, { freigabenAnnehmen })).filter(
    (p) => p.severity === 'error'
  );
  if (fehler.length === 0) return;
  throw new AppError(400, code, fehler.map(describeConnectorCallProblem).join('; '), {
    problems: fehler,
  });
}

/** A place of use when changing a connector: where a step or a data source would break. */
export interface OperationUsage {
  /** Step in action/workflow (ADR 0440) or data source in element/fragment/report (ADR 0443). */
  art: 'action' | 'workflow' | 'element' | 'fragment' | 'report';
  name: string;
  /** Disabled actions and workflows count too — enabling makes them live again. */
  active: boolean;
  /** App of the place of use (name) — missing for workflows. */
  app?: string;
  /** Page of an element. */
  seite?: string;
  operation: string;
  /** What no longer fits the new state (`problems.*`, as in the panel). */
  problem: string;
  param?: string;
}

/**
 * Where a step would break with the **new** descriptor of this connector — across all actions and
 * workflows, active and disabled: removed or renamed operation, removed or renamed parameter that a
 * step sets, new required parameter without a default that a step does not set, a parameter that is
 * now fixed. Checked with the same linter.
 */
export async function findOperationUsages(
  connector: { id: number; app_id: number | null; name: string; config: unknown },
  neueOperationen: unknown,
  db: Db = pool
): Promise<OperationUsage[]> {
  const muster = verwendungsMuster(connector.id);
  const [aktionen, workflows] = await Promise.all([
    db.query<{ name: string; config: unknown; is_active: boolean; app: string; app_id: number }>(
      `SELECT x.name, x.config, x.is_active, a.name AS app, x.app_id FROM app.application_action x
         JOIN app.application a ON a.id = x.app_id
        WHERE x.config::text LIKE ANY($1)`,
      [muster]
    ),
    db.query<{ name: string; config: unknown; is_active: boolean }>(
      `SELECT name, config, is_active FROM app.workflow WHERE config::text LIKE ANY($1)`,
      [muster]
    ),
  ]);
  const stand = (config: unknown) =>
    new Map([[connector.id, { ...connector, config, is_active: true } satisfies ConnectorZeile]]);
  const vorher = stand(connector.config);
  const nachher = stand({ operations: neueOperationen });
  const funde: OperationUsage[] = [];
  const pruefe = (
    art: 'action' | 'workflow',
    row: { name: string; config: unknown; is_active: boolean },
    appIdOf: (n: FlowNode) => number | null,
    app?: string
  ) => {
    const nodes = flowNodes(row.config).filter(
      (n) => n['type'] === 'connector_call' && n['httpConnectorId'] === connector.id
    );
    if (nodes.length === 0) return;
    // Grants are not the question here — only what **this change** breaks: findings that already existed
    // with the old state do not stop the connector from being saved.
    const alt = new Set(befundeMit(nodes, appIdOf, vorher, new Set(), true).map((p) => p.id));
    for (const p of befundeMit(nodes, appIdOf, nachher, new Set(), true)) {
      if (p.severity !== 'error' || alt.has(p.id)) continue;
      const node = nodes.find((n) => String(n['id'] ?? '') === String(p.targetId ?? ''));
      funde.push({
        art,
        name: row.name,
        active: row.is_active,
        ...(app ? { app } : {}),
        operation: String(node?.['operation'] ?? ''),
        problem: p.messageKey,
        ...(p.messageParams?.['param'] !== undefined
          ? { param: String(p.messageParams['param']) }
          : {}),
      });
    }
  };
  for (const a of aktionen.rows) pruefe('action', a, () => a.app_id, a.app);
  for (const w of workflows.rows) {
    pruefe('workflow', w, (n) => (typeof n['targetAppId'] === 'number' ? n['targetAppId'] : null));
  }
  return funde;
}

// ── Data sources on operations (ADR 0443) ─────────────────────────────────────────────────

/** What the reference check needs to know about an element with a data source. */
export interface ElementMitQuelle {
  id?: number | string;
  ref_name?: string | null;
  element_type?: string;
  config?: unknown;
  data_source?: unknown;
}

/**
 * The data sources with an operation of an element — its own and every nested one in the
 * configuration (context sources, report tables). Name of the place of use: ref name, otherwise type.
 */
export function quellenDerElemente(
  elemente: ReadonlyArray<ElementMitQuelle>
): OperationSourceEntry[] {
  const out: OperationSourceEntry[] = [];
  for (const el of elemente) {
    const name = el.ref_name || el.element_type || 'element';
    // With operation **and** free `api` sources (second round N2/N4): method overriders and POST.
    findApiSources([el.data_source, el.config]).forEach((dataSource, index) => {
      out.push({ name, index, dataSource, ...(el.id !== undefined ? { targetId: el.id } : {}) });
    });
  }
  return out;
}

/** A finding on a data source as an English sentence — for the rejection on save. */
export function describeOperationSourceProblem(p: BuilderProblem, ort?: string): string {
  const v = p.messageParams ?? {};
  // `ort` names where the place of use lies (page, fragment, report) — on import the name alone is not
  // unambiguous (acceptance: IMPORT_FAILED named only the element).
  const wo = `Data source of "${v['name']}"${ort ? ` (${ort})` : ''}`;
  switch (p.messageKey) {
    case 'problems.operationSourceNoConnector':
      return `${wo}: operation "${v['operation']}" without a connector`;
    case 'problems.operationSourceUnknownConnector':
      return `${wo}: connector ${v['connector']} does not exist for this app (or is not granted to it)`;
    case 'problems.operationSourceInactive':
      return `${wo}: connector "${v['connector']}" is switched off`;
    case 'problems.operationSourceMissingOperation':
      return `${wo}: connector "${v['connector']}" has no operation "${v['operation']}"`;
    case 'problems.operationSourceNotRead':
      return `${wo}: operation "${v['operation']}" is not read-only (effect: ${v['effect']}) — a data source only reads`;
    case 'problems.operationSourcePostUnconfirmed':
      return `${wo}: operation "${v['operation']}" reads via POST, which no human has confirmed (readConfirmed) — a data source sends it on every page view`;
    case 'problems.operationSourceMissingParam':
      return `${wo}: operation "${v['operation']}" needs a value for "${v['param']}"`;
    case 'problems.operationSourceUnknownParam':
      return `${wo}: operation "${v['operation']}" has no parameter "${v['param']}"`;
    case 'problems.freeSourceMethodOverride':
      return `${wo}: "${v['override']}" overrides the method at the receiver — not allowed in a data source`;
    case 'problems.freeSourcePost':
      return `${wo}: sends via POST on every page view — use a connector operation a human confirmed as reading`;
    case 'problems.operationSourceFixedParam':
      return `${wo}: parameter "${v['param']}" of operation "${v['operation']}" is fixed — the data source cannot set it`;
    default:
      return p.messageKey;
  }
}

/** Run the linter on sources — with given connector rows (view like `loadHttpConnector`). */
function quellBefundeMit(
  entries: OperationSourceEntry[],
  appId: number | null,
  zeilen: Map<number, ConnectorZeile>,
  freigaben: Set<string>,
  freigabenAnnehmen: boolean
): BuilderProblem[] {
  return collectOperationSourceProblems(entries, (id) => {
    const row = zeilen.get(id);
    if (!row) return null;
    if (row.app_id !== null && row.app_id !== appId) return null;
    if (
      row.app_id === null &&
      appId !== null &&
      !freigabenAnnehmen &&
      !freigaben.has(`${appId}:${id}`)
    )
      return null;
    return { name: row.name, operations: operationenVon(row.config), isActive: row.is_active };
  });
}

/** The findings of the data sources of an app, with the connectors from the database. */
export async function operationSourceProblems(
  entries: OperationSourceEntry[],
  appId: number | null,
  db: Db = pool,
  { freigabenAnnehmen = false }: { freigabenAnnehmen?: boolean } = {}
): Promise<BuilderProblem[]> {
  if (entries.length === 0) return [];
  const ids = [
    ...new Set(
      entries
        .map((e) => e.dataSource['httpConnectorId'])
        .filter((id): id is number => typeof id === 'number' && Number.isInteger(id))
    ),
  ];
  const [res, grants] =
    ids.length === 0
      ? [{ rows: [] as ConnectorZeile[] }, { rows: [] as Array<{ app_id: number; id: number }> }]
      : await Promise.all([
          db.query<ConnectorZeile>(
            'SELECT id, app_id, name, config, is_active FROM app.application_http_connector WHERE id = ANY($1::int[])',
            [ids]
          ),
          appId === null
            ? Promise.resolve({ rows: [] as Array<{ app_id: number; id: number }> })
            : db.query<{ app_id: number; id: number }>(
                `SELECT app_id, http_connector_id AS id FROM app.application_connector_grant
                  WHERE app_id = $1 AND http_connector_id = ANY($2::int[])`,
                [appId, ids]
              ),
        ]);
  const zeilen = new Map((res.rows ?? []).map((r) => [r.id, r]));
  const freigaben = new Set((grants.rows ?? []).map((g) => `${g.app_id}:${g.id}`));
  return quellBefundeMit(entries, appId, zeilen, freigaben, freigabenAnnehmen);
}

/**
 * Rejects the save if a data source points to a missing connector, a missing or **not read-only**
 * operation, or a required value without a template (ADR 0443). A disabled connector is a warning (a
 * draft of the assistant is enabled only later). Without a data source with an operation the check
 * costs no query.
 */
/** Where a place of use lies — for the message (English) and the UI (translated). */
export interface FundOrt {
  art: 'page' | 'fragment' | 'report';
  name?: string;
}

function ortText(o: FundOrt | undefined): string | undefined {
  if (!o) return undefined;
  return o.art === 'page' ? `page "${o.name ?? ''}"` : o.art;
}

export async function assertOperationSourcesResolvable(
  entries: OperationSourceEntry[],
  appId: number | null,
  {
    db = pool,
    code = 'VALIDATION_ERROR',
    freigabenAnnehmen = false,
    ortVon,
    ausser,
  }: {
    db?: Db;
    code?: 'VALIDATION_ERROR' | 'IMPORT_FAILED';
    freigabenAnnehmen?: boolean;
    /** Where a place of use lies (page, fragment, report) — from its jump target. */
    ortVon?: (targetId: number | string | undefined) => FundOrt | undefined;
    /**
     * Findings that do **not** reject here (second round N1: the import resets `readConfirmed` —
     * a source on a “reading” POST is afterwards a finding in the panel, not a failed import).
     */
    ausser?: readonly string[];
  } = {}
): Promise<void> {
  const fehler = (await operationSourceProblems(entries, appId, db, { freigabenAnnehmen })).filter(
    (p) => p.severity === 'error' && !(ausser ?? []).includes(p.messageKey)
  );
  if (fehler.length === 0) return;
  // A non-reading operation has its own code — the UI names the cause.
  const nichtLesend = fehler.some(
    (p) =>
      p.messageKey === 'problems.operationSourceNotRead' ||
      p.messageKey === 'problems.operationSourcePostUnconfirmed'
  );
  throw new AppError(
    400,
    nichtLesend && code === 'VALIDATION_ERROR' ? 'OPERATION_NOT_READ' : code,
    fehler.map((p) => describeOperationSourceProblem(p, ortText(ortVon?.(p.targetId)))).join('; '),
    // Structured for the UI (acceptance): key, parts and location — it translates the sentence.
    {
      problems: fehler.map((p) => {
        const wo = ortVon?.(p.targetId);
        return wo ? { ...p, wo } : p;
      }),
    }
  );
}

/**
 * Where a **data source** would break with the new descriptor of this connector (ADR 0443) — elements,
 * fragments and reports, like the usage search before deleting (ADR 0354): removed or renamed
 * operation, removed/renamed/fixed parameter, new required parameter without a default — and an
 * operation that **no longer only reads**: a page that read yesterday would otherwise write on every
 * call.
 */
export async function findOperationSourceUsages(
  connector: { id: number; app_id: number | null; name: string; config: unknown },
  neueOperationen: unknown,
  db: Db = pool
): Promise<OperationUsage[]> {
  const muster = verwendungsMuster(connector.id);
  const [elemente, fragmente, berichte] = await Promise.all([
    db.query<{
      id: number;
      ref_name: string | null;
      element_type: string;
      config: unknown;
      data_source: unknown;
      is_active: boolean;
      seite: string;
      app: string;
      app_id: number;
    }>(
      `SELECT e.id, e.ref_name, e.element_type, e.config, e.data_source, e.is_active,
              ${pageTitleOrSlugSql('p')} AS seite,
              a.name AS app, e.app_id
         FROM app.application_page_element e
         JOIN app.application_page p ON p.id = e.page_id
         JOIN app.application a ON a.id = e.app_id
        WHERE e.config::text LIKE ANY($1) OR COALESCE(e.data_source::text, '') LIKE ANY($1)`,
      [muster]
    ),
    db.query<{ name: string; config: unknown; app: string; app_id: number }>(
      `SELECT f.name, f.config, a.name AS app, f.app_id FROM app.application_fragment f
         JOIN app.application a ON a.id = f.app_id
        WHERE f.config::text LIKE ANY($1)`,
      [muster]
    ),
    db.query<{ name: string; config: unknown; is_active: boolean; app: string; app_id: number }>(
      `SELECT r.name, r.config, r.is_active, a.name AS app, r.app_id FROM app.application_report r
         JOIN app.application a ON a.id = r.app_id
        WHERE r.config::text LIKE ANY($1)`,
      [muster]
    ),
  ]);
  const stand = (config: unknown) =>
    new Map([[connector.id, { ...connector, config, is_active: true } satisfies ConnectorZeile]]);
  const vorher = stand(connector.config);
  const nachher = stand({ operations: neueOperationen });
  const funde: OperationUsage[] = [];
  const pruefe = (
    art: OperationUsage['art'],
    name: string,
    active: boolean,
    appId: number,
    wert: unknown,
    extra: { app?: string; seite?: string }
  ) => {
    const entries = findOperationSources(wert)
      .filter((ds) => ds['httpConnectorId'] === connector.id)
      .map((dataSource, index) => ({ name, index, dataSource }));
    if (entries.length === 0) return;
    // Grants are not the question — only what **this change** breaks.
    const alt = new Set(quellBefundeMit(entries, appId, vorher, new Set(), true).map((p) => p.id));
    for (const p of quellBefundeMit(entries, appId, nachher, new Set(), true)) {
      if (p.severity !== 'error' || alt.has(p.id)) continue;
      funde.push({
        art,
        name,
        active,
        ...extra,
        operation: String(p.messageParams?.['operation'] ?? ''),
        problem: p.messageKey,
        ...(p.messageParams?.['param'] !== undefined
          ? { param: String(p.messageParams['param']) }
          : {}),
      });
    }
  };
  for (const e of elemente.rows) {
    pruefe(
      'element',
      e.ref_name || e.element_type,
      e.is_active,
      e.app_id,
      [e.data_source, e.config],
      { app: e.app, seite: e.seite }
    );
  }
  for (const f of fragmente.rows)
    pruefe('fragment', f.name, true, f.app_id, f.config, { app: f.app });
  for (const r of berichte.rows)
    pruefe('report', r.name, r.is_active, r.app_id, r.config, { app: r.app });
  return funde;
}

/** JSON with sorted keys — `jsonb` reorders keys; the same step should look the same. */
function stabil(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stabil).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stabil((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}

/**
 * No **new or changed** `http_request` step with a method overrider (ADR 0444, second round N2). A
 * step that was already saved unchanged stays allowed — the Problems panel shows it as a warning;
 * otherwise an existing action could no longer be saved under the rule without anyone touching it.
 */
export function assertKeineNeuenMethodenUeberschreiber(neu: unknown, alt?: unknown): void {
  // What goes out is compared — not the identifier or position of the node (the assistant rebuilds the
  // graph and assigns new identifiers in the process).
  const anfrage = (s: Record<string, unknown>) =>
    stabil({
      method: s['method'],
      url: s['url'],
      headers: s['headers'],
      body: s['body'],
      bodyJson: s['bodyJson'],
    });
  const bestand = new Set(
    httpRequestSchritteMitUeberschreiber(alt ?? null).map((f) => anfrage(f.schritt))
  );
  const neue = httpRequestSchritteMitUeberschreiber(neu).filter(
    (f) => !bestand.has(anfrage(f.schritt))
  );
  const erster = neue[0];
  if (!erster) return;
  throw new AppError(
    400,
    'VALIDATION_ERROR',
    `http_request "${String(erster.schritt['name'] ?? erster.schritt['id'] ?? 'step')}": "${erster.funde.join(', ')}" overrides the method at the receiver — set the method in the step's method field`,
    { methodOverride: neue.map((f) => ({ step: f.schritt['id'] ?? null, names: f.funde })) }
  );
}
