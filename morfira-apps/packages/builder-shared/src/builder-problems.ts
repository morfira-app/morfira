import type { ZodTypeAny } from 'zod';
import type { ConfigSchemaField } from '@morfira/types';
import type { ConnectorCallLookup } from './connector-call-problems.js';
import { collectConfigFieldIssues } from './config-field-rules.js';
import { collectCalendarProblems } from './calendar-problems.js';
import { collectCreateProblems, type CollectionModels } from './create-problems.js';
import { collectRowFormatProblems } from './zeilen-format.js';
import { collectInvoiceProblems } from './invoice-problems.js';
import { huellenPfadeKorrigieren } from './http-huelle.js';

/**
 * “Problems” panel of the builders (live linter, addendum to ADR 0041): pure collectors that check
 * the current draft state for the errors that would otherwise only show up at runtime —
 * dead `${page.elements.<ref>}` references, broken graph edges, unreachable steps,
 * schema-invalid configurations. Messages are i18n keys (`problems.*`) + parameters;
 * the shells translate and interpret `targetId` (element/node/block selection).
 *
 * Deliberately WITHOUT Zod validation on raw draft states: the flow shells first serialize through
 * the same `flowToConfig` path as the save — so the linter reports exactly what saving would also
 * reject (no false alarms on half-typed fields).
 */

export interface BuilderProblem {
  id: string;
  /**
   * `error` blocks, `warning` advises, `info` is a hint without a count (surface linter, ADR 0486):
   * the panel shows it but does not count it as a problem.
   */
  severity: 'error' | 'warning' | 'info';
  messageKey: string;
  messageParams?: Record<string, string | number>;
  /** Sprungziel: Element-ID (Page), Node-ID (Flow), Block-ID (Report). */
  targetId?: number | string;
}

// ── Page-Builder ────────────────────────────────────────────────────────────────

const ELEMENT_REF_RE = /\$\{page\.elements\.([A-Za-z0-9_-]+)/g;

export interface PageProblemElement {
  id: number;
  type: string;
  ref_name: string | null;
  config: unknown;
  dataSource?: unknown;
}

/** A collection of the app with its **declared** fields (empty = no typed schema). */
export interface KnownCollection {
  collection: string;
  fields: string[];
}

/**
 * Dead element references + duplicate refs of the open page. `collections` (from the token catalog,
 * ADR 0054) additionally enables the schema check — omitted while the catalog is loading, so that
 * no false alarm arises on still-unknown existing data.
 */
export function collectPageProblems(
  elements: PageProblemElement[],
  collections?: KnownCollection[],
  schemaByType?: Record<string, ConfigSchemaField[]>,
  /** The UI rules of the page — they can receive events (calendar click, ADR 0308). */
  uiRules?: unknown,
  /** The data model per table — without it nobody can say what the server will reject (ADR 0641). */
  models?: CollectionModels
): BuilderProblem[] {
  const problems: BuilderProblem[] = [];

  // Interactions declared in the `config_schema` (ADR 0072). Silent without loaded schemas —
  // no false alarm should arise while the catalog is loading.
  for (const el of elements) {
    for (const issue of collectConfigFieldIssues(el.config, schemaByType?.[el.type] ?? [])) {
      problems.push({
        id: `field-issue:${el.id}:${issue.fieldKey}:${issue.otherKey}`,
        severity: 'warning',
        messageKey: issue.kind === 'conflict' ? 'problems.fieldConflict' : 'problems.fieldRequires',
        messageParams: { element: el.type, field: issue.fieldKey, other: issue.otherKey },
        targetId: el.id,
      });
    }
  }
  const refs = new Set(elements.map((e) => e.ref_name).filter((r): r is string => !!r));

  const seen = new Map<string, number>();
  for (const el of elements) {
    if (el.ref_name) seen.set(el.ref_name, (seen.get(el.ref_name) ?? 0) + 1);
  }
  for (const [ref, count] of seen) {
    if (count > 1) {
      problems.push({
        id: `dup-ref:${ref}`,
        severity: 'warning',
        messageKey: 'problems.duplicateRef',
        messageParams: { ref, count },
      });
    }
  }

  for (const el of elements) {
    const haystack = JSON.stringify([el.config, el.dataSource]);
    const dead = new Set<string>();
    for (const match of haystack.matchAll(ELEMENT_REF_RE)) {
      const ref = match[1]!;
      if (!refs.has(ref)) dead.add(ref);
    }
    for (const ref of dead) {
      problems.push({
        id: `dead-ref:${el.id}:${ref}`,
        severity: 'error',
        messageKey: 'problems.deadRef',
        messageParams: { ref, element: el.ref_name ?? el.type },
        targetId: el.id,
      });
    }
  }

  // References in fields that carry an element name (`submitRef`, `clearRefs`, `reloadRefs`,
  // `resultMappings` …). The search above only sees `${page.elements.<ref>}` — on the page “Bücher”
  // `submitRef` pointed at “daten_laden”, the button was called “button_11”, and Enter while scanning
  // silently did nothing. `check_app` reported “clean”.
  const verweise = elements.map((el) => ({ el, liste: refFeldVerweise(el.config) }));
  // A name that an action describes is a valid read target — and conversely a name that someone
  // reads (field or `${page.elements.<name>}`) is a valid write target.
  const beschrieben = new Set(
    verweise.flatMap((v) => v.liste.filter((r) => r.art === 'schreiben').map((r) => r.ref))
  );
  const gelesen = new Set(
    verweise.flatMap((v) => v.liste.filter((r) => r.art === 'lesen').map((r) => r.ref))
  );
  for (const el of elements) {
    for (const m of JSON.stringify([el.config, el.dataSource]).matchAll(ELEMENT_REF_RE)) {
      gelesen.add(m[1]!);
    }
  }
  for (const { el, liste } of verweise) {
    const gemeldet = new Set<string>();
    for (const { feld, ref, art } of liste) {
      if (refs.has(ref)) continue;
      if (art === 'lesen' && beschrieben.has(ref)) continue;
      if (art === 'schreiben' && gelesen.has(ref)) continue;
      if (gemeldet.has(`${feld}:${ref}`)) continue;
      gemeldet.add(`${feld}:${ref}`);
      problems.push({
        id: `dead-ref-field:${el.id}:${feld}:${ref}`,
        severity: 'error',
        messageKey: 'problems.deadRefField',
        messageParams: { ref, field: feld, element: el.ref_name ?? el.type },
        targetId: el.id,
      });
    }
  }

  problems.push(...collectRowValueAsScalar(elements));
  // Calendars whose setting silently has no effect (ADR 0308).
  problems.push(...collectCalendarProblems(elements, uiRules));
  problems.push(...collectRowFormatProblems(elements));
  problems.push(...collectRedundantReloads(elements, uiRules));
  if (collections) problems.push(...collectSchemalessWrites(elements, collections));
  // Windows and forms whose save can never succeed (ADR 0641).
  if (models) problems.push(...collectCreateProblems(elements, models));
  return problems;
}

/**
 * Elements that report a **single** value (inputs) — their `.value` is the value itself. Everything
 * else with a data source reports its rows (`ElementWrapper`, ADR 0117: `{ value: first row, rows }`),
 * table and calendar their selected row.
 */
const SKALAR_TYPEN = new Set([
  'input',
  'number-input',
  'datepicker',
  'date-range',
  'dropdown',
  'multiselect',
  'toggle',
  'json-field',
  'note-editor',
  'file-upload',
  'transfer-list',
  'solver-input',
  'computed',
  'search',
  'form',
]);
const IMMER_ZEILE = new Set(['table', 'calendar']);
const WERT_OHNE_SPALTE_RE = /\$\{page\.elements\.([A-Za-z0-9_-]+)\.value\s*(?=[}|])/g;

/**
 * `${page.elements.<x>.value}` without a column, where `x` yields **rows** (demo finding A10, ADR 0395).
 *
 * In the Architekturbüro two hidden KPI tiles held “deadline = in 14 days” and “me”; the form read
 * `${page.elements.frist_vorgabe.value}`. That is the whole first row (`{ value: "2026-11-18" }`),
 * not the date — the field stayed empty for two days, and `check_app` reported “clean”. What was
 * meant is `.value.<column>` — or directly `${sys.TODAY+14}` / `${user.RECORD}` (ADR 0393).
 */
export function collectRowValueAsScalar(elements: PageProblemElement[]): BuilderProblem[] {
  const zeilen = new Map<string, PageProblemElement>();
  for (const el of elements) {
    if (!el.ref_name) continue;
    if (IMMER_ZEILE.has(el.type) || (el.dataSource && !SKALAR_TYPEN.has(el.type))) {
      zeilen.set(el.ref_name, el);
    }
  }
  if (zeilen.size === 0) return [];
  const out: BuilderProblem[] = [];
  for (const el of elements) {
    const gemeldet = new Set<string>();
    for (const m of JSON.stringify([el.config, el.dataSource]).matchAll(WERT_OHNE_SPALTE_RE)) {
      const ref = m[1]!;
      const quelle = zeilen.get(ref);
      if (!quelle || gemeldet.has(ref)) continue;
      gemeldet.add(ref);
      out.push({
        id: `row-value-scalar:${el.id}:${ref}`,
        severity: 'warning',
        messageKey: 'problems.rowValueAsScalar',
        messageParams: { ref, element: el.ref_name ?? el.type, type: quelle.type },
        targetId: el.id,
      });
    }
  }
  return out;
}

/** Fields whose value must be an **element** — a button to trigger, a field as payload, a field for the cursor. */
const ELEMENT_REF_FELDER = new Set(['submitRef', 'payloadRef', 'focusRef']);
/** Fields with a list of elements — as an array or separated by commas. */
const REF_LISTEN_FELDER = new Set(['clearRefs', 'reloadRefs', 'targetRefs']);
/**
 * Fields that read a registered **value** (`valueRef`, `beforeRef`, `afterRef` …). They may also
 * point at a name that only `resultMappings` describes (ADR 0117: the result of an action lands in
 * a name that a json/diff element displays) — there is no element there.
 */
const LESE_REF_FELDER = new Set(['valueRef', 'beforeRef', 'afterRef']);

interface RefVerweis {
  feld: string;
  ref: string;
  art: 'element' | 'lesen' | 'schreiben';
}

/**
 * All names that a config mentions in reference fields — recursively, so that
 * `action.resultMappings` and row actions of a table count too. Values with `${…}` are left out:
 * they only come into being at runtime.
 */
function refFeldVerweise(config: unknown): RefVerweis[] {
  const out: RefVerweis[] = [];
  const namen = (v: unknown): string[] =>
    (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [])
      .filter((x): x is string => typeof x === 'string')
      // A path (`karte.status`) names the element first.
      .map((x) => x.trim().split('.')[0]!)
      .filter((x) => x !== '' && !x.includes('${'));
  const gehe = (v: unknown): void => {
    if (Array.isArray(v)) {
      v.forEach(gehe);
      return;
    }
    if (!v || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (ELEMENT_REF_FELDER.has(k) && typeof x === 'string') {
        for (const ref of namen(x)) out.push({ feld: k, ref, art: 'element' });
      } else if (REF_LISTEN_FELDER.has(k)) {
        for (const ref of namen(x)) out.push({ feld: k, ref, art: 'element' });
      } else if (k === 'resultMappings' && x && typeof x === 'object' && !Array.isArray(x)) {
        for (const ref of namen(Object.values(x as Record<string, unknown>))) {
          out.push({ feld: k, ref, art: 'schreiben' });
        }
      } else if (LESE_REF_FELDER.has(k) && typeof x === 'string') {
        for (const ref of namen(x)) out.push({ feld: k, ref, art: 'lesen' });
      } else {
        gehe(x);
      }
    }
  };
  gehe(config);
  return out;
}

/** Element types that write **into** the record store (the path that a schema protects). */
const RECORD_WRITING_ELEMENTS = new Set(['record-form']);

/** Read `collection` from an element config (config is `unknown` — narrowing instead of a cast). */
function configCollection(config: unknown): string {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return '';
  const value = (config as Record<string, unknown>)['collection'];
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Writing element on a collection **without a typed schema** (ADR 0030) — **advisory**.
 *
 * Without a stored schema the record store is free: `writeRecord` passes the values through
 * unchecked, `required`/`unique`/types do not apply, and the `record-form` has to take its fields
 * from the element config instead of the data model — two truths that drift apart. The hint appears
 * where things are built; it would be wrong to block, because the schemaless collection remains a
 * deliberately permitted state (backward compatible since migration 038).
 */
export function collectSchemalessWrites(
  elements: PageProblemElement[],
  collections: KnownCollection[]
): BuilderProblem[] {
  const typed = new Set(collections.filter((c) => c.fields.length > 0).map((c) => c.collection));
  return elements
    .filter((el) => RECORD_WRITING_ELEMENTS.has(el.type))
    .map((el) => ({ el, collection: configCollection(el.config) }))
    .filter(({ collection }) => collection.length > 0 && !typed.has(collection))
    .map(({ el, collection }) => ({
      id: `schemaless-collection:${el.id}:${collection}`,
      severity: 'warning' as const,
      messageKey: 'problems.collectionWithoutSchema',
      messageParams: { collection, element: el.ref_name ?? el.type },
      targetId: el.id,
    }));
}

// ── Flow-Builder (Aktionen + Workflows, geteilte Graph-Semantik) ────────────────

/**
 * UI rules that reload an element that **already** depends on the trigger through its tokens
 * (ADR 0388). The dependency graph already reloads it itself on every change of the trigger
 * (ADR 0009/0138); the rule loads it a second time — and together with published values and form
 * prefills this produced, on an AI-built page, a storm of 217 `/resolve` calls in 1.7 s until the
 * server braked with 429 (demo finding A5). `check_app` reported 0 problems.
 */
export function collectRedundantReloads(
  elements: PageProblemElement[],
  uiRules: unknown
): BuilderProblem[] {
  if (!Array.isArray(uiRules)) return [];
  const out: BuilderProblem[] = [];
  const haengtAb = (el: PageProblemElement, ref: string): boolean => {
    const text = JSON.stringify([el.config ?? null, el.dataSource ?? null]);
    return text.includes(`page.elements.${ref}.`) || text.includes(`page.elements.${ref}}`);
  };
  for (const raw of uiRules) {
    const rule = (raw ?? {}) as {
      name?: string;
      trigger?: { type?: string; sourceRef?: string };
      actions?: Array<{ type?: string; targetRef?: string; targetRefs?: string }>;
    };
    const quelle = rule.trigger?.sourceRef;
    if (rule.trigger?.type !== 'value_change' || !quelle) continue;
    for (const action of rule.actions ?? []) {
      if (action.type !== 'reload_data') continue;
      const ziele = [action.targetRef ?? '', ...(action.targetRefs ?? '').split(',')]
        .map((r) => r.trim())
        .filter(Boolean);
      for (const ziel of ziele) {
        const el = elements.find((e) => e.ref_name === ziel);
        if (!el || !haengtAb(el, quelle)) continue;
        out.push({
          id: `reload-redundant:${rule.name ?? quelle}:${ziel}`,
          severity: 'warning',
          messageKey: 'problems.reloadRedundant',
          messageParams: { rule: rule.name ?? '', target: ziel, source: quelle },
          targetId: el.id,
        });
      }
    }
  }
  return out;
}

/**
 * Does this SQL statement abort on purpose by converting a text with words into a number
 * (`SELECT 'Keine Buchung: …'::integer`, also in parentheses)? A token or a digit sequence before
 * the cast, by contrast, is a real conversion.
 */
export function isCastAbort(sql: string): boolean {
  return /'(?:[^']|'')*\p{L}{3,}(?:[^']|'')*'\s*\)?\s*::\s*(?:integer|int[248]?|bigint|smallint|numeric)\b/iu.test(
    sql
  );
}

export interface FlowProblemConfig {
  /** Serialized graph form (`flowToConfig`): step nodes + the synthetic `start` node. */
  nodes: Array<{ id: string; type: string; name?: string }>;
  /** React-Flow-Kantenform (`FlowEdge`): `source`/`target`. */
  edges: Array<{ source: string; target: string; sourceHandle?: string }>;
}

/**
 * Graph checks + optional schema check per serialized node. `nodeSchema` is the respective
 * **node** union (`actionNodeSchema`/`workflowNodeSchema` — incl. `start` node and `id`/`position`,
 * exactly the save path) — injected, so that the collector stays schema-agnostic and purely testable.
 */
export function collectFlowProblems(
  config: FlowProblemConfig,
  nodeSchema?: ZodTypeAny,
  /**
   * Connectors for the “without approval” hint on `connector_call` (ADR 0446): a reading operation
   * has no external effect, a writing or deleting one names its effect. Without a lookup the
   * general hint remains.
   */
  connectorLookup?: ConnectorCallLookup
): BuilderProblem[] {
  const problems: BuilderProblem[] = [];
  const nodeIds = new Set(config.nodes.map((n) => n.id));
  const label = (id: string) => {
    const node = config.nodes.find((n) => n.id === id);
    return node?.name || node?.type || id;
  };

  for (const edge of config.edges) {
    for (const end of [edge.source, edge.target]) {
      if (!nodeIds.has(end)) {
        problems.push({
          id: `edge-missing:${edge.source}->${edge.target}:${end}`,
          severity: 'error',
          messageKey: 'problems.edgeMissingNode',
          messageParams: { node: end },
        });
      }
    }
  }

  // Reachability: the engines traverse from the `start` node (fallback: nodes without an
  // incoming edge) — what is not reachable from there never runs.
  if (config.nodes.length > 0) {
    const hasIncoming = new Set(config.edges.map((e) => e.target));
    const startNodes = config.nodes.filter((n) => n.type === 'start');
    const roots =
      startNodes.length > 0 ? startNodes : config.nodes.filter((n) => !hasIncoming.has(n.id));
    if (roots.length === 0) {
      problems.push({ id: 'no-start', severity: 'warning', messageKey: 'problems.noStart' });
    } else {
      const reachable = new Set<string>();
      const queue = roots.map((r) => r.id);
      while (queue.length > 0) {
        const current = queue.pop()!;
        if (reachable.has(current)) continue;
        reachable.add(current);
        for (const edge of config.edges) {
          if (edge.source === current && nodeIds.has(edge.target)) queue.push(edge.target);
        }
      }
      for (const node of config.nodes) {
        if (!reachable.has(node.id)) {
          problems.push({
            id: `unreachable:${node.id}`,
            severity: 'warning',
            messageKey: 'problems.unreachableNode',
            messageParams: { name: label(node.id) },
            targetId: node.id,
          });
        }
      }
    }
  }

  problems.push(...collectUnapprovedWrites(config, connectorLookup));
  problems.push(...collectDeadBranchEdges(config));
  // Paths that bypass the response envelope of a call (`${vars.lookup.totalItems}` instead of
  // `….body.totalItems`) — they never find anything, a condition on them is silently wrong.
  const gemeldet = new Set<string>();
  for (const fund of huellenPfadeKorrigieren(config.nodes).funde) {
    const id = `http-envelope:${fund.nodeId}:${fund.vorher}`;
    if (gemeldet.has(id)) continue; // the same path start twice in the step is a finding
    gemeldet.add(id);
    problems.push({
      id,
      severity: 'error',
      messageKey: 'problems.httpEnvelopePath',
      messageParams: { name: label(fund.nodeId), vorher: fund.vorher, nachher: fund.nachher },
      targetId: fund.nodeId,
    });
  }
  // E-invoice in the flow: visual part missing, dispatch without storage with a retention period (ADR 0322).
  problems.push(...collectInvoiceProblems(config));
  // A “no” via a cast that fails on purpose — the workaround of two build assistants while the
  // `reject` step did not exist (ADR 0387). The user reads “invalid input syntax for type
  // integer: …”, and the run counts as an error.
  for (const node of config.nodes) {
    const sql = (node as { query?: unknown }).query;
    if (
      (node.type === 'query' || node.type === 'write') &&
      typeof sql === 'string' &&
      isCastAbort(sql)
    ) {
      problems.push({
        id: `cast-abort:${node.id}`,
        severity: 'warning',
        messageKey: 'problems.castAbort',
        messageParams: { name: label(node.id) },
        targetId: node.id,
      });
    }
  }

  if (nodeSchema) {
    for (const node of config.nodes) {
      const parsed = nodeSchema.safeParse(node);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        problems.push({
          id: `invalid-step:${node.id}`,
          severity: 'error',
          messageKey: 'problems.invalidStep',
          messageParams: {
            name: label(node.id),
            detail: issue ? `${issue.path.join('.') || 'config'}: ${issue.message}` : 'invalid',
          },
          targetId: node.id,
        });
      }
    }
  }

  return problems;
}

/**
 * Step types that **write outward** — e-mail dispatch and outgoing HTTP calls. Exported because the
 * import preview shows the same set (ADR 0174): two lists would drift apart.
 */
export const WRITING_STEPS: ReadonlySet<string> = new Set([
  'send_email',
  'http_request',
  // Can write outward (ADR 0440). Whether it does is only told by the operation on the connector: the
  // “without approval” hint is dropped for a reading one (ADR 0446, `collectUnapprovedWrites`); the
  // import preview keeps listing it, because there the connector is not switched on yet.
  'connector_call',
  'remote_call',
]);

/** Node types that force a human decision (only present in the workflow graph). */
const APPROVING_NODES = new Set(['approval', 'user_interaction']);

/**
 * Write steps without a preceding approval (audit S-08) — **advisory**, not blocking.
 *
 * Core enforces approval technically for actions that write externally (ToolBinder → approval
 * gateway). Morfira has no such enforcement: the action engine has no `approval` step, only
 * workflows have one — and only if the builder places it. That is a deliberate product decision
 * (the app creator decides), but it must not be invisible: the hint appears where things are built.
 *
 * Advisory and not blocking, because a hard check would make every existing action with `send_email`
 * unsaveable on the next save — a gate that breaks existing work gets bypassed rather than followed.
 */
/**
 * Steps that branch over named outputs — the same set as `BRANCHING_TYPES` of the engines
 * (`graph-run.ts`). At them the engine only follows the output of the decision.
 */
const VERZWEIGENDE_SCHRITTE = new Set([
  'condition',
  'ai_condition',
  'council',
  'agent',
  'switch',
  'approval',
  'user_interaction',
  'try',
]);

/**
 * An `out` edge on a branching step never leads on (ADR 0418): the engine only follows
 * `true`/`false`, `approved`/`rejected`, `released`/`rejected` … there. The editor cannot draw such
 * an edge; the assistant built it until 2026-11-07 after every condition or task without
 * `then`/`else` — the run silently ended there.
 */
export function collectDeadBranchEdges(config: FlowProblemConfig): BuilderProblem[] {
  const typ = new Map(config.nodes.map((n) => [n.id, n]));
  const out: BuilderProblem[] = [];
  for (const edge of config.edges) {
    const quelle = typ.get(edge.source);
    if (!quelle || !VERZWEIGENDE_SCHRITTE.has(quelle.type)) continue;
    if ((edge.sourceHandle ?? 'out') !== 'out') continue;
    out.push({
      id: `dead-branch-edge:${edge.source}->${edge.target}`,
      severity: 'error',
      messageKey: 'problems.deadBranchEdge',
      messageParams: { name: quelle.name || quelle.type },
      targetId: edge.source,
    });
  }
  return out;
}

/** A `connector_call` as the “without approval” hint sees it (ADR 0446). */
function connectorWirkung(
  node: FlowProblemConfig['nodes'][number],
  lookup: ConnectorCallLookup | undefined
): { lesend: true } | { grund: string; operation: string; felder?: string } | null {
  if (!lookup) return null;
  const n = node as unknown as Record<string, unknown>;
  const id = n['httpConnectorId'];
  const key = typeof n['operation'] === 'string' ? n['operation'] : '';
  if (typeof id !== 'number') return null;
  const c = lookup(id, n);
  const op = c?.operations.find((o) => o.key === key);
  if (!op || op.aussenwirkung === undefined) return null;
  if (op.aussenwirkung === null) return { lesend: true };
  return {
    grund: op.aussenwirkung,
    operation: key,
    ...(op.aussenwirkung === 'invalid' && c?.ungueltig ? { felder: c.ungueltig } : {}),
  };
}

export function collectUnapprovedWrites(
  config: FlowProblemConfig,
  connectorLookup?: ConnectorCallLookup
): BuilderProblem[] {
  const byId = new Map(config.nodes.map((n) => [n.id, n]));
  const incoming = new Map<string, string[]>();
  for (const edge of config.edges) {
    incoming.set(edge.target, [...(incoming.get(edge.target) ?? []), edge.source]);
  }

  /** Is there an approval on **any** path to this node? */
  const approvedBefore = (id: string): boolean => {
    const seen = new Set<string>();
    const queue = [...(incoming.get(id) ?? [])];
    while (queue.length > 0) {
      const current = queue.pop()!;
      if (seen.has(current)) continue;
      seen.add(current);
      if (APPROVING_NODES.has(byId.get(current)?.type ?? '')) return true;
      queue.push(...(incoming.get(current) ?? []));
    }
    return false;
  };

  const out: BuilderProblem[] = [];
  for (const node of config.nodes) {
    if (!WRITING_STEPS.has(node.type) || approvedBefore(node.id)) continue;
    const name = node.name || node.type;
    const wirkung = node.type === 'connector_call' ? connectorWirkung(node, connectorLookup) : null;
    // An operation that demonstrably only reads has no external effect — no hint.
    if (wirkung && 'lesend' in wirkung) continue;
    out.push(
      wirkung
        ? {
            id: `write-without-approval:${node.id}`,
            severity: 'warning',
            messageKey: `problems.connectorWithoutApproval.${wirkung.grund}`,
            messageParams: {
              name,
              operation: wirkung.operation,
              ...('felder' in wirkung && wirkung.felder ? { felder: wirkung.felder } : {}),
            },
            targetId: node.id,
          }
        : {
            id: `write-without-approval:${node.id}`,
            severity: 'warning',
            messageKey: 'problems.writeWithoutApproval',
            messageParams: { name, type: node.type },
            targetId: node.id,
          }
    );
  }
  return out;
}

/** Serialization failed (e.g. broken JSON in a payload field) — a collective problem. */
export function serializationProblem(detail: string): BuilderProblem[] {
  return [
    {
      id: 'serialize',
      severity: 'error',
      messageKey: 'problems.serializeFailed',
      messageParams: { detail },
    },
  ];
}

// ── Report-Builder ──────────────────────────────────────────────────────────────

/** Schema check per top-level block (the block union also validates nesting recursively). */
export function collectReportProblems(
  blocks: Array<Record<string, unknown>>,
  blockSchema: ZodTypeAny
): BuilderProblem[] {
  const problems: BuilderProblem[] = [];
  blocks.forEach((block, index) => {
    const parsed = blockSchema.safeParse(block);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const blockId = typeof block['id'] === 'string' ? block['id'] : undefined;
      problems.push({
        id: `invalid-block:${blockId ?? index}`,
        severity: 'error',
        messageKey: 'problems.invalidBlock',
        messageParams: {
          block: typeof block['type'] === 'string' ? block['type'] : `#${index + 1}`,
          detail: issue ? `${issue.path.join('.') || 'config'}: ${issue.message}` : 'invalid',
        },
        ...(blockId !== undefined ? { targetId: blockId } : {}),
      });
    }
  });
  return problems;
}

/** Sorting for the panel: errors before warnings, then stable by message. */
/** Rank of the levels in the list: errors first, hints last. */
const STUFEN_RANG: Record<BuilderProblem['severity'], number> = { error: 0, warning: 1, info: 2 };

export function sortProblems(problems: BuilderProblem[]): BuilderProblem[] {
  return [...problems].sort((a, b) =>
    a.severity === b.severity
      ? a.messageKey.localeCompare(b.messageKey)
      : STUFEN_RANG[a.severity] - STUFEN_RANG[b.severity]
  );
}

/** Tables that a composed SQL writes to (`UPDATE`, `INSERT INTO`, `DELETE FROM`) — without schema. */
export function sqlSchreibziele(sql: string): string[] {
  const ohneKommentar = sql.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');
  const ziele = new Set<string>();
  const muster =
    /\b(?:UPDATE\s+(?:ONLY\s+)?|INSERT\s+INTO\s+|DELETE\s+FROM\s+(?:ONLY\s+)?)((?:"[^"]+"|[A-Za-z_][\w$]*)(?:\s*\.\s*(?:"[^"]+"|[A-Za-z_][\w$]*))?)/gi;
  for (const m of ohneKommentar.matchAll(muster)) {
    const teile = m[1]!.split('.').map((t) => t.trim());
    const name = teile[teile.length - 1]!;
    ziele.add(name.startsWith('"') ? name.slice(1, -1) : name.toLowerCase());
  }
  return [...ziele];
}

/** Platform steps that write a record over the run connection. */
const DATENSATZ_SCHRITTE = new Set(['upsert_record', 'delete_record']);

/**
 * Composed SQL (`write`) and a record step (`upsert_record`, `delete_record`) write to the
 * **same table** (GL5, ADR 0501). With roles per app, both run in different connections of the
 * same run (ADR 0218): if it hits the same row, the second waits for the first, which only releases
 * at the end of the run — “Rechnung stellen” (issue invoice) of the GaLaBau demo hung for 30 s this way. The
 * test run does not execute write steps and cannot see it; that is why it appears here, where
 * things are built.
 *
 * A warning, not an error: different rows of the same table do not lock each other, and whether it
 * is the same row is only told by the run. Only for actions — workflows do not know the own
 * connection of the composed SQL.
 */
export function collectSelfLockingWrites(config: FlowProblemConfig): BuilderProblem[] {
  const label = (n: { id: string; type: string; name?: string }) => n.name || n.type || n.id;
  const schreibende = new Map<string, { id: string; type: string; name?: string }>();
  for (const node of config.nodes) {
    const sql = (node as { query?: unknown }).query;
    if (node.type !== 'write' || typeof sql !== 'string') continue;
    for (const ziel of sqlSchreibziele(sql))
      if (!schreibende.has(ziel)) schreibende.set(ziel, node);
  }
  if (schreibende.size === 0) return [];
  const aus: BuilderProblem[] = [];
  for (const node of config.nodes) {
    if (!DATENSATZ_SCHRITTE.has(node.type)) continue;
    const tabelle = (node as { collection?: unknown }).collection;
    if (typeof tabelle !== 'string') continue;
    const write = schreibende.get(tabelle) ?? schreibende.get(tabelle.toLowerCase());
    if (!write) continue;
    aus.push({
      id: `self-locking-write:${write.id}:${node.id}`,
      severity: 'warning',
      messageKey: 'problems.selfLockingWrite',
      messageParams: { write: label(write), step: label(node), table: tabelle },
      targetId: node.id,
    });
  }
  return aus;
}
