import type { ActionConfig, ActionParam, ActionStepType } from './action.js';
import { quelleDarfSenden } from './connector-operation.js';
import {
  adresseMitMethodenParameter,
  istMethodenKopfzeile,
  istMethodenParameter,
  methodenUeberschreiberIn,
} from './methoden-ueberschreiber.js';

/**
 * Risk level of an action for invocation by an AI (ADR 0252).
 *
 * **Derived, not configured:** An action may run without a follow-up question only if everything
 * it does can be caught again by the per-run rollback (ADR 0251). That holds for record
 * writes through the record store and for pure computation. It does **not** hold for:
 *
 *  - **Deleting** (`delete_record`, `import_file` replaces the table) — reversible, but the
 *    consequence of a mistake is greatest; the human confirms deleting as with the configuration
 *    (ADR 0169).
 *  - **Side effects** — email, HTTP, notification, event, export, AI step, third-party service:
 *    what has left the house, no rollback brings back (spike V5, conclusion 3). Exception since
 *    ADR 0446: a `connector_call` on an operation that demonstrably only reads (`stufenGrund`) —
 *    decided through the connector as it is at the moment of assessment.
 *  - **Authored SQL** (`write`) — it can hit any table, also one without history.
 *  - **Unknown** — a macro, a sub-action that cannot be found, a step type that this
 *    list does not know yet. The list is an allowlist: a new step type requires
 *    confirmation until someone deliberately enters it as a data step.
 *
 * The admin can only tighten (`requireConfirmation`); nobody can loosen.
 */

export type ActionRiskLevel = 'autonomous' | 'confirm';

export type ActionRiskReasonKind =
  | 'delete'
  | 'side_effect'
  | 'sql'
  | 'unknown_step'
  | 'sub_action'
  | 'admin'
  | 'workflow'
  /** The app asks before every action (`assistantAlwaysConfirm`, ADR 0615). */
  | 'app';

export interface ActionRiskReason {
  kind: ActionRiskReasonKind;
  stepType?: string;
  /** For sub-actions, the action that is called. */
  actionId?: number;
  /** For `connector_call`: the key of the operation, as the step names it (ADR 0446). */
  operation?: string;
  /** For `connector_call`: why the call does not count as reading (ADR 0446). */
  connector?: ConnectorStufenGrund;
  /** For `connector: 'invalid'`: the fields of the descriptor on which the schema fails. */
  ungueltig?: string;
}

export interface ActionRisk {
  level: ActionRiskLevel;
  reasons: ActionRiskReason[];
}

/** Steps whose effect the per-run rollback fully catches — or that write nothing. */
export const DATA_STEP_TYPES: ReadonlySet<string> = new Set<ActionStepType>([
  'query',
  'query_records',
  'upsert_record',
  'condition',
  'switch',
  'set_variable',
  'transform',
  'aggregate',
  'validate',
  // Rejects and rolls back — writes nothing, has no external effect (ADR 0387).
  'reject',
  'log',
  'delay',
  'js_transform',
  'wasm_transform',
  'solve',
  'parse_file',
  'html_extract',
  'load_resource',
  'ocr_extract',
  // Reads a file, at most asks the checking service in the bundle and stores a view as a download —
  // nothing leaves the house, nothing is written (ADR 0319).
  'e_invoice_read',
]);

/** Steps that remove records. */
export const DELETE_STEP_TYPES: ReadonlySet<string> = new Set<ActionStepType>([
  'delete_record',
  'import_file',
]);

/** Steps that execute another action inline — their risk is that of the one called. */
export const SUB_ACTION_STEP_TYPES: ReadonlySet<string> = new Set<ActionStepType>([
  'invoke_action',
  'for_each',
  'try',
]);

/**
 * Steps with an effect outside the records. Only for the justification — everything that is not a data step
 * requires confirmation, even without an entry here.
 */
export const SIDE_EFFECT_STEP_TYPES: ReadonlySet<string> = new Set<ActionStepType>([
  'emit_event',
  'notify',
  'http_request',
  // External effect as long as it is not proven that the operation only reads (ADR 0446): the level
  // checks `connector_call` before this list via `stufenGrund` — a reading `GET` on an
  // enabled connector drops out, everything else stays classified here.
  'connector_call',
  'send_email',
  'excel_export',
  'pdf_export',
  'render_report',
  // Export (download) and request to the checking service (ADR 0315/0316) — what goes out, no rollback brings back.
  'e_invoice',
  'save_resource',
  'ai_classify',
  'ai_extract',
  'ai_summarize',
  'ai_generate',
  // Check run of the content gardener: model calls that cost money (ADR 0347).
  'knowledge_check',
  'ai_vision_extract',
  'remote_call',
  // An agent of Core (ADR 0510): model calls and tools with an effect of their own — what it does
  // outwardly does wait for approval, but the action itself costs and acts in someone else's name.
  'agent',
]);

/** Returns the configuration of a sub-action of the same app; `undefined` = not found. */
export type ActionConfigLookup = (actionId: number) => ActionConfig | null | undefined;

// ── Connector operations: reading or not (ADR 0446) ─────────────────────────────────────────────

/** What the level needs to know about an operation — an excerpt of `ConnectorOperation`. */
export interface OperationFuerStufe {
  effect: string;
  method: string;
  /** A human has confirmed that this `POST` only reads (ADR 0444). */
  readConfirmed?: boolean | undefined;
  headers?: Record<string, string> | undefined;
  query?: Record<string, string> | undefined;
  body?: unknown;
  params?: ReadonlyArray<{ key: string; in?: string | undefined; name?: string | undefined }>;
}

/**
 * The connector as a run would load it **now** (the app's own, instance-wide with release),
 * and the named operation on it. `undefined` means: not determinable (connector missing, not
 * visible, descriptor invalid) — that counts strictly.
 */
export interface ConnectorFuerStufe {
  isActive: boolean;
  /** The operation with the step's key — if it is missing, `undefined`. */
  operation: OperationFuerStufe | undefined;
  /**
   * Default header lines and base address of the connector: they travel with **every** call (review M1
   * on ADR 0446) — an `X-HTTP-Method-Override: DELETE` there turns every reading `GET` into a delete.
   */
  defaultHeaders?: Record<string, string> | undefined;
  baseUrl?: string | undefined;
  /**
   * The descriptor does not pass the schema — here the fields on which it fails
   * (`deskriptorFundstellen`). A run does not load it like that; the level names the reason instead of just
   * saying "not determinable" (follow-up acceptance on ADR 0446).
   */
  ungueltig?: string | undefined;
}

/** The fields of an invalid descriptor, briefly — at most three, without values. */
export function deskriptorFundstellen(
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message?: string }>
): string {
  const stellen = [
    ...new Set(issues.map((i) => i.path.map((t) => String(t)).join('.') || '(Deskriptor)')),
  ];
  return stellen.length > 3
    ? `${stellen.slice(0, 3).join(', ')} … (+${stellen.length - 3})`
    : stellen.join(', ');
}

/** Looks up connector and operation of a `connector_call`; without a hit `undefined`. */
export type ConnectorOperationLookup = (
  httpConnectorId: number,
  operation: string
) => ConnectorFuerStufe | undefined;

/** Why a `connector_call` does not count as reading — for justification and interface. */
export type ConnectorStufenGrund =
  /** The operation writes (`effect: write`). */
  | 'write'
  /** The operation deletes (`effect: delete`). */
  | 'delete'
  /**
   * Reads according to its declaration, but not via `GET` — and no human has confirmed that this `POST`
   * only reads (`readConfirmed`, ADR 0444).
   */
  | 'read_not_get'
  /** A header line, a query/body parameter or the base address overrides the method. */
  | 'method_override'
  /** The connector is switched off — no human has released its statements. */
  | 'inactive'
  /** The connector's descriptor does not pass the schema (`ungueltig` names the fields) — strict. */
  | 'invalid'
  /** Connector, operation or key not determinable — strict. */
  | 'unknown';

/**
 * Does the call carry a method override — on the operation (fixed header line, query or
 * body template, parameter) **or** on the connector (default header lines, `_method` in the base address)?
 * The list and the detection are the one from `methoden-ueberschreiber.ts` (ADR 0444 § 10). The
 * schema rejects such statements on saving; here is the second line of defense for existing data that got into the
 * database past the schema.
 */
export function hatMethodenUeberschreiber(
  op: OperationFuerStufe,
  connector: Pick<ConnectorFuerStufe, 'defaultHeaders' | 'baseUrl'> = {}
): boolean {
  if (methodenUeberschreiberIn({ headers: op.headers, query: op.query, body: op.body }).length > 0)
    return true;
  for (const p of op.params ?? []) {
    const name = p.name ?? p.key;
    if (p.in === 'header' && istMethodenKopfzeile(name)) return true;
    if ((p.in === 'query' || p.in === 'body') && istMethodenParameter(name)) return true;
  }
  if (methodenUeberschreiberIn({ headers: connector.defaultHeaders }).length > 0) return true;
  return typeof connector.baseUrl === 'string' && adresseMitMethodenParameter(connector.baseUrl);
}

/**
 * **The one decision whether a call only reads** (ADR 0446). It applies to the risk level of an
 * action, the boundary at the moment of sending, the hint in the Problems panel and the offer of the
 * read tools (assistant, MCP).
 *
 * A call is reading only if **all** of the following hold:
 *  - the connector is switched on — a human switched it on, and with it the statements
 *    of its operations (whoever sets `effect` carries the statement; a draft of the assistant is off);
 *  - the operation may send according to the rule of the data sources (`quelleDarfSenden`, ADR 0443/0444):
 *    `effect: 'read'` with `GET` — or `POST`, if a **human** has confirmed that it only reads
 *    (`readConfirmed`). The same rule for data source, polling and agents, no second yardstick;
 *  - neither operation nor connector overrides the method (`hatMethodenUeberschreiber`).
 *
 * Everything else — also "not determinable" — is an external effect.
 */
export function stufenGrund(
  connector: ConnectorFuerStufe | undefined
): ConnectorStufenGrund | null {
  if (!connector) return 'unknown';
  if (connector.ungueltig !== undefined) return 'invalid';
  if (!connector.isActive) return 'inactive';
  const op = connector.operation;
  if (!op) return 'unknown';
  if (op.effect === 'delete') return 'delete';
  if (op.effect !== 'read') return 'write';
  if (!quelleDarfSenden(op)) return 'read_not_get';
  if (hatMethodenUeberschreiber(op, connector)) return 'method_override';
  return null;
}

/** Does the call only read? — `stufenGrund(…) === null`, as a boolean for callers without a justification. */
export function liestNur(connector: ConnectorFuerStufe | undefined): boolean {
  return stufenGrund(connector) === null;
}

/** A `connector_call` as the level reads it — identifier and key, nothing else. */
function connectorCallGrund(
  step: { httpConnectorId?: unknown; operation?: unknown },
  lookup: ConnectorOperationLookup | undefined
): { grund: ConnectorStufenGrund | null; ungueltig?: string } {
  const id = step.httpConnectorId;
  const key = step.operation;
  // Without an identifier, with a key that is not fixed text, or without a lookup: strict.
  if (typeof id !== 'number' || typeof key !== 'string' || key.includes('${') || !lookup) {
    return { grund: 'unknown' };
  }
  const c = lookup(id, key);
  const grund = stufenGrund(c);
  return grund === 'invalid' && c?.ungueltig !== undefined
    ? { grund, ungueltig: c.ungueltig }
    : { grund };
}

function stepsOf(config: ActionConfig): Array<{ type: string; actionId?: number }> {
  return (config.nodes ?? [])
    .filter((n) => n.type !== 'start')
    .map((n) => n as unknown as { type: string; actionId?: number });
}

/**
 * Derives the risk level. Sub-actions are resolved via `lookup` (with cycle protection); without
 * `lookup` or without a hit they count as requiring confirmation.
 */
export function deriveActionRisk(
  config: ActionConfig,
  lookup?: ActionConfigLookup,
  seen: ReadonlySet<number> = new Set(),
  /**
   * Connector and operation of a `connector_call` **at the moment of assessment** (ADR 0446). Without
   * a lookup every `connector_call` counts as an external effect — as up to phase 4.
   */
  operationen?: ConnectorOperationLookup
): ActionRisk {
  const reasons: ActionRiskReason[] = [];
  const add = (r: ActionRiskReason) => {
    if (
      !reasons.some(
        (x) =>
          x.kind === r.kind &&
          x.stepType === r.stepType &&
          x.actionId === r.actionId &&
          x.operation === r.operation &&
          x.connector === r.connector
      )
    )
      reasons.push(r);
  };
  if (config.requireConfirmation === true) add({ kind: 'admin' });

  for (const step of stepsOf(config)) {
    const t = step.type;
    // A reading `query` may begin with a writing CTE (`WITH d AS (DELETE …) SELECT`):
    // the check of the first word lets it through, locally it runs without a READ-ONLY transaction
    // (review MCP S-26). Whatever contains a writing keyword is authored SQL.
    if (t === 'query' && schreibtSql((step as { query?: unknown }).query)) {
      add({ kind: 'sql', stepType: t });
      continue;
    }
    if (DATA_STEP_TYPES.has(t)) continue;
    // An operation that demonstrably only reads has no external effect (ADR 0446). Decided
    // through the connector as it is **now** — the operation may have been changed from `read` to `write`
    // after the action was saved.
    if (t === 'connector_call') {
      const s = step as { httpConnectorId?: unknown; operation?: unknown };
      const { grund, ungueltig } = connectorCallGrund(s, operationen);
      if (grund !== null) {
        add({
          kind: 'side_effect',
          stepType: t,
          ...(typeof s.operation === 'string' ? { operation: s.operation } : {}),
          connector: grund,
          ...(ungueltig !== undefined ? { ungueltig } : {}),
        });
      }
      continue;
    }
    if (DELETE_STEP_TYPES.has(t)) add({ kind: 'delete', stepType: t });
    else if (t === 'write') add({ kind: 'sql', stepType: t });
    else if (SUB_ACTION_STEP_TYPES.has(t)) {
      const id = step.actionId;
      const sub = typeof id === 'number' && !seen.has(id) ? lookup?.(id) : undefined;
      if (!sub) {
        // Cycle or not found: a cycle aborts at runtime, but it is no reason to
        // give the all-clear — the same action is already on the path and is assessed there.
        if (typeof id === 'number' && seen.has(id)) continue;
        add({
          kind: 'sub_action',
          stepType: t,
          ...(typeof id === 'number' ? { actionId: id } : {}),
        });
        continue;
      }
      const inner = deriveActionRisk(sub, lookup, new Set([...seen, id as number]), operationen);
      for (const r of inner.reasons) {
        if (r.kind !== 'admin') add({ ...r, actionId: r.actionId ?? (id as number) });
        else add({ kind: 'sub_action', stepType: t, actionId: id as number });
      }
    } else if (SIDE_EFFECT_STEP_TYPES.has(t)) add({ kind: 'side_effect', stepType: t });
    else add({ kind: 'unknown_step', stepType: t });
  }
  return { level: reasons.length === 0 ? 'autonomous' : 'confirm', reasons };
}

/**
 * The parameters that the steps actually read (`${params.<key>}`). For actions without a
 * contract this is the only information on what a caller has to pass along.
 */
export function paramsUsedBy(config: ActionConfig): string[] {
  const text = JSON.stringify(config.nodes ?? []);
  const keys = new Set<string>();
  for (const m of text.matchAll(/\$\{params\.([A-Za-z_][A-Za-z0-9_]*)/g)) keys.add(m[1]!);
  return [...keys].sort();
}

/**
 * What an action reads **from the page** (`${page.elements.<ref>…}`, `${page.PAGE_ID}`, `${flow.<key>}`) — values that
 * only a page element brings along. An assistant cannot supply them (ADR 0253): it calls the
 * action without a page, the steps would find empty values and write them. Such actions stay
 * reserved for the button. Returns the roots read (`page.elements.formular`, `flow.x`).
 */
export function pageStateUsedBy(config: ActionConfig): string[] {
  const text = JSON.stringify(config.nodes ?? []);
  const roots = new Set<string>();
  // Whitespace after `${` and the scope-less `${elements.…}` (resolves via `page`) count too
  // (review MCP S-33) — otherwise a page-reading action would slip through as "operable without a page".
  for (const m of text.matchAll(
    /\$\{\s*(page\.elements\.[A-Za-z0-9_]+|page\.[A-Za-z0-9_]+|flow\.[A-Za-z0-9_]+|elements\.[A-Za-z0-9_]+)/g
  ))
    roots.add(m[1]!);
  return [...roots].sort();
}

/**
 * Does an SQL text contain a writing keyword — also in a CTE? Deliberately coarse (a
 * word search without a grammar): a false alarm costs a follow-up question, a miss a deletion.
 */
export function schreibtSql(sql: unknown): boolean {
  if (typeof sql !== 'string') return false;
  // `into`: `SELECT … INTO neue_tabelle` creates a table (follow-up check S-26).
  return /\b(insert|update|delete|merge|truncate|drop|alter|create|grant|revoke|copy|call|do|into)\b/i.test(
    sql.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ')
  );
}

/**
 * A defect of a call parameter as a finding (ADR 0641) — the same shape and codes as the findings of a
 * record, so that the UI writes the same sentence under the same label. `problems` stays the English
 * list for agents.
 */
export interface ActionParamIssue {
  field: string;
  label?: string;
  code: 'unknown_param' | 'required' | 'not_a_number' | 'not_a_boolean' | 'not_a_date';
  message: string;
}

/**
 * Checks call parameters against the contract and brings them into the engine's form (text). Without a
 * contract the values only become text. Returns the defects as a list — empty means valid.
 *
 * `unknown: 'ignore'` is for the HTTP route (ADR 0253): a page element always sends the
 * parameters of the page along (`?kunde=…` from the address), and they do not belong to the contract
 * of the action. Only the contractual keys are then checked; the others travel along unchanged.
 */
export function checkActionParams(
  contract: ActionParam[] | undefined,
  input: Record<string, unknown>,
  opts: { unknown?: 'reject' | 'ignore' } = {}
): { params: Record<string, string>; problems: string[]; issues: ActionParamIssue[] } {
  const issues: ActionParamIssue[] = [];
  const params: Record<string, string> = {};
  const note = (
    code: ActionParamIssue['code'],
    p: Pick<ActionParam, 'key' | 'label'>,
    message: string
  ): void => {
    issues.push({ field: p.key, ...(p.label ? { label: p.label } : {}), code, message });
  };
  const result = () => ({ params, problems: issues.map((i) => i.message), issues });
  const asText = (v: unknown): string =>
    v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);

  if (!contract || contract.length === 0) {
    for (const [k, v] of Object.entries(input)) params[k] = asText(v);
    return result();
  }
  const known = new Map(contract.map((p) => [p.key, p]));
  for (const [k, v] of Object.entries(input)) {
    if (known.has(k)) continue;
    if (opts.unknown === 'ignore') params[k] = asText(v);
    else {
      const declared = [...known.keys()].join(', ');
      note('unknown_param', { key: k }, `unknown parameter "${k}" (declared: ${declared})`);
    }
  }
  for (const p of contract) {
    const raw = input[p.key];
    const missing = raw === undefined || raw === null || asText(raw).trim() === '';
    if (missing) {
      if (p.required) note('required', p, `parameter "${p.key}" is required`);
      continue;
    }
    const text = asText(raw).trim();
    if (p.type === 'number' && !Number.isFinite(Number(text.replace(',', '.'))))
      note('not_a_number', p, `parameter "${p.key}" must be a number, got "${text}"`);
    if (p.type === 'boolean' && !['true', 'false'].includes(text.toLowerCase()))
      note('not_a_boolean', p, `parameter "${p.key}" must be true or false, got "${text}"`);
    if (p.type === 'date' && !/^\d{4}-\d{2}-\d{2}/.test(text))
      note('not_a_date', p, `parameter "${p.key}" must be a date (YYYY-MM-DD), got "${text}"`);
    params[p.key] = p.type === 'boolean' ? text.toLowerCase() : text;
  }
  return result();
}
