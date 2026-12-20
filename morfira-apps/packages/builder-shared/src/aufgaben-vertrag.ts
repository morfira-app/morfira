import {
  checkInteractionCell,
  coerceInteractionValue,
  sanitizeInteractionReturn,
  unmarkInteractionRows,
  markInteractionRows,
  type InteractionCellError,
  type InteractionColumnRule,
  type InteractionInputType,
  type InteractionReturnIssue,
  type InteractionRow,
} from './interaktion-rueckgabe.js';

/**
 * The task contract of a `user_interaction` step.
 *
 * The **step** determines what a human sees (`show`), what they may change (`edit`) and what they
 * fill in (`fill`) — with type, required flag and limits. The page is only the presentation: the
 * server delivers only the fields of the contract and checks the return against it. If the contract
 * lived in the page, nobody could check the return (ADR 0413, B2).
 *
 * The previous grid (`inputKey` + `columns`) is a field of type `rows` — `taskFieldsOf` turns a step
 * without `fields` into exactly this one field, so that both forms take one path.
 */

export type TaskFieldMode = 'show' | 'edit' | 'fill';
export type TaskFieldType = InteractionInputType | 'file' | 'rows';

/** Column of a `rows` field — the same shape as the columns of the previous grid. */
export interface TaskRowsColumn {
  key: string;
  label?: string;
  editable?: boolean;
  additional?: boolean;
  inputType?: InteractionInputType;
  required?: boolean;
  options?: string[];
  min?: number;
  max?: number;
  pattern?: string;
}

export interface TaskField {
  key: string;
  label?: string;
  mode: TaskFieldMode;
  type?: TaskFieldType;
  /** Dot path into the run variables from which the value comes (default for show/edit: `key`). */
  from?: string;
  help?: string;
  required?: boolean;
  options?: string[];
  min?: number;
  max?: number;
  pattern?: string;
  /** `rows`: the columns of the grid. */
  columns?: TaskRowsColumn[];
  allowAddRows?: boolean;
  allowDeleteRows?: boolean;
}

/** The part of a step that the contract reads. */
export interface TaskNode {
  fields?: TaskField[];
  inputKey?: string;
  columns?: TaskRowsColumn[];
  allowAddRows?: boolean;
  allowDeleteRows?: boolean;
}

/** Field key of the grid of a step without `fields` (previous form). */
export const LEGACY_ROWS_FIELD = 'rows';

/** The fields of a step — without `fields` the previous grid as one `rows` field. */
export function taskFieldsOf(node: TaskNode): TaskField[] {
  if (Array.isArray(node.fields) && node.fields.length > 0) return node.fields;
  const legacy: TaskField = { key: LEGACY_ROWS_FIELD, mode: 'edit', type: 'rows' };
  if (node.inputKey) legacy.from = node.inputKey;
  if (node.columns) legacy.columns = node.columns;
  if (node.allowAddRows !== undefined) legacy.allowAddRows = node.allowAddRows;
  if (node.allowDeleteRows !== undefined) legacy.allowDeleteRows = node.allowDeleteRows;
  return [legacy];
}

/** Does the step have an explicit contract (`fields`) — or the previous grid form? */
export function hasTaskContract(node: TaskNode): boolean {
  return Array.isArray(node.fields) && node.fields.length > 0;
}

const SICHER = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** Value under a dot path (`angebot.kunde`) — own properties only, never prototypes. */
export function readVarPath(vars: Record<string, unknown>, path: string): unknown {
  let cur: unknown = vars;
  for (const teil of path.split('.')) {
    if (!SICHER.test(teil) && !/^\d+$/.test(teil)) return undefined;
    if (cur === null || typeof cur !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(cur, teil)) return undefined;
    cur = (cur as Record<string, unknown>)[teil];
  }
  return cur;
}

/** A reference to a file in the run storage — this is how a file appears in the saved state. */
export interface TaskFileRef {
  fileRef: string;
  filename: string | null;
  mimeType: string | null;
  size: number;
}

export function isTaskFileRef(v: unknown): v is TaskFileRef {
  return (
    !!v &&
    typeof v === 'object' &&
    typeof (v as Record<string, unknown>)['fileRef'] === 'string' &&
    !('base64' in (v as Record<string, unknown>))
  );
}

/** The column rules of a `rows` field from its input rows and the configuration. */
export function taskRowsColumns(
  rows: InteractionRow[],
  configColumns: TaskRowsColumn[] | undefined
): Array<InteractionColumnRule & { label: string; additional: boolean }> {
  const cfg = new Map((configColumns ?? []).map((c) => [c.key, c]));
  const seen = new Set<string>();
  const out: Array<InteractionColumnRule & { label: string; additional: boolean }> = [];
  const col = (key: string, c: TaskRowsColumn | undefined, forceAdditional: boolean) => {
    const additional = forceAdditional || !!c?.additional;
    const rule: InteractionColumnRule & { label: string; additional: boolean } = {
      key,
      label: c?.label ?? key,
      editable: c?.editable ?? additional,
      additional,
      inputType: c?.inputType ?? 'text',
      required: c?.required ?? false,
    };
    if (c?.options) rule.options = c.options;
    if (c?.min !== undefined) rule.min = c.min;
    if (c?.max !== undefined) rule.max = c.max;
    if (c?.pattern !== undefined) rule.pattern = c.pattern;
    return rule;
  };
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(col(key, cfg.get(key), false));
    }
  }
  for (const c of configColumns ?? []) {
    if (seen.has(c.key)) continue;
    seen.add(c.key);
    out.push(col(c.key, c, true));
  }
  return out;
}

function asRows(v: unknown): InteractionRow[] {
  return (Array.isArray(v) ? v : []).filter(
    (r): r is InteractionRow => !!r && typeof r === 'object' && !Array.isArray(r)
  );
}

/** The starting value of a field from the run variables. `fill` without `from` starts empty. */
export function taskFieldValue(field: TaskField, vars: Record<string, unknown>): unknown {
  const path = field.from ?? (field.mode === 'fill' ? undefined : field.key);
  const raw = path ? readVarPath(vars, path) : undefined;
  if (field.type === 'rows') return asRows(raw);
  if (field.type === 'file') return raw ?? null;
  if (raw === undefined) return field.type === 'checkbox' ? false : null;
  return raw;
}

/** The input rows of a `rows` field. */
export function taskRowsInput(field: TaskField, vars: Record<string, unknown>): InteractionRow[] {
  return asRows(taskFieldValue({ ...field, type: 'rows' }, vars));
}

/** Pseudo column, to check a simple field value with the cell rule. */
function asColumn(field: TaskField): InteractionColumnRule {
  const c: InteractionColumnRule = {
    key: field.key,
    editable: true,
    inputType: (field.type ?? 'text') as InteractionInputType,
    required: field.required ?? false,
  };
  if (field.options) c.options = field.options;
  if (field.min !== undefined) c.min = field.min;
  if (field.max !== undefined) c.max = field.max;
  if (field.pattern !== undefined) c.pattern = field.pattern;
  return c;
}

export type TaskReturnIssue =
  | { code: 'not_object' }
  | { code: 'field'; key: string; error: InteractionCellError | 'file' }
  | { code: 'rows'; key: string; issue: InteractionReturnIssue };

export interface TaskReturnOptions {
  /** Check cells and required fields (continue) or only clean up (save as draft). */
  checkCells: boolean;
  /** Does this reference belong to the run storage of **this** run? */
  knownFile: (ref: string) => boolean;
  /**
   * Require required fields (default yes). Not when **returning**: whoever rejects does not have to
   * fill in the form completely — then the only requirement is the reason (ADR 0416). What they
   * enter is still checked for type and limits (demo finding EA4, Elektro app).
   */
  pflichtfelder?: boolean;
}

/** A rule without a required flag — for the return, see `TaskReturnOptions.pflichtfelder`. */
export function ohnePflicht<T extends { required?: boolean }>(regel: T): T {
  return { ...regel, required: false };
}

export interface TaskReturnResult {
  /** Cleaned values of the `edit`/`fill` fields — `rows` with origin marker. */
  values: Record<string, unknown>;
  issues: TaskReturnIssue[];
}

/**
 * Checks the return of a human against the contract. Only `edit` and `fill` fields get through;
 * `show` fields and unknown ones are dropped. A file field accepts only a reference to a file of
 * this run — never content, never the reference of a foreign run.
 */
export function sanitizeTaskReturn(
  fields: TaskField[],
  vars: Record<string, unknown>,
  submitted: unknown,
  opts: TaskReturnOptions
): TaskReturnResult {
  if (!submitted || typeof submitted !== 'object' || Array.isArray(submitted)) {
    return { values: {}, issues: [{ code: 'not_object' }] };
  }
  const input = submitted as Record<string, unknown>;
  const values: Record<string, unknown> = {};
  const issues: TaskReturnIssue[] = [];
  const pflicht = opts.pflichtfelder !== false;

  for (const field of fields) {
    if (field.mode === 'show') continue;
    const given = Object.prototype.hasOwnProperty.call(input, field.key);
    const raw = given ? input[field.key] : taskFieldValue(field, vars);

    if (field.type === 'rows') {
      const rowsInput = taskRowsInput(field, vars);
      const alle = taskRowsColumns(rowsInput, field.columns);
      const columns = pflicht ? alle : alle.map(ohnePflicht);
      const res = sanitizeInteractionReturn(
        rowsInput,
        given ? raw : markInteractionRows(rowsInput),
        columns,
        {
          allowAddRows: field.allowAddRows !== false,
          allowDeleteRows: field.allowDeleteRows !== false,
          checkCells: opts.checkCells,
        }
      );
      for (const issue of res.issues) issues.push({ code: 'rows', key: field.key, issue });
      values[field.key] = res.rows;
      continue;
    }

    if (field.type === 'file') {
      if (raw === null || raw === undefined || raw === '') {
        if (opts.checkCells && pflicht && field.required) {
          issues.push({ code: 'field', key: field.key, error: 'required' });
        }
        values[field.key] = null;
      } else if (isTaskFileRef(raw) && opts.knownFile(raw.fileRef)) {
        values[field.key] = {
          fileRef: raw.fileRef,
          filename: raw.filename,
          mimeType: raw.mimeType,
          size: raw.size,
        } satisfies TaskFileRef;
      } else {
        issues.push({ code: 'field', key: field.key, error: 'file' });
      }
      continue;
    }

    const col = pflicht ? asColumn(field) : ohnePflicht(asColumn(field));
    const value = coerceInteractionValue(col, raw);
    if (opts.checkCells) {
      const error = checkInteractionCell(col, value);
      if (error) issues.push({ code: 'field', key: field.key, error });
    }
    values[field.key] = value;
  }
  return { values, issues };
}

/** Values as follow-up steps read them: grid without origin marker. */
export function taskOutputValues(
  fields: TaskField[],
  values: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    if (!(field.key in values)) continue;
    const v = values[field.key];
    out[field.key] = field.type === 'rows' ? unmarkInteractionRows(asRows(v)) : v;
  }
  return out;
}

/** All file references in a value (for checking whether a file belongs to the task). */
export function collectFileRefs(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) {
    for (const v of value) collectFileRefs(v, out);
  } else if (value && typeof value === 'object') {
    if (isTaskFileRef(value)) out.add(value.fileRef);
    else for (const v of Object.values(value)) collectFileRefs(v, out);
  }
  return out;
}
