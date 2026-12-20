import { isCreateField, isPresetField, type EditConfigDef } from './table-edit.js';

/**
 * Can an entry come into being at all with this configuration?
 *
 * The occasion is a case that was noticed only in the running page and there only as a rejected
 * save attempt: a table had exactly one editable column (the title), while the
 * data model listed the document number as a mandatory and key field. The create form could not
 * capture it — **every** attempt ended server-side in `required`. The builder saw nothing of this in the
 * editor; after all they had filled in everything the editor showed.
 *
 * The check mirrors the asymmetry of the server (`validateAndCoerce`): on **create**
 * mandatory fields are enforced and schema `default`s are set, on **update** only the fields sent along
 * are checked. Creating is thus stricter than updating — and exactly that was not visible in the editor.
 *
 * Pure and data-driven: no network calls, no React dependency. Whoever wants to present the findings
 * differently (live linter, agent feedback) calls the same function.
 *
 * Since ADR 0258 every finding also names the **ways out** (`fixes`): a message that says what
 * is missing, but not where to set it, made even the builder of the platform search. The ways
 * are data — they are executed in the editor (`page-editor/table-config/add-row-fix.ts`).
 */

/** A field of the collection schema, as far as the check needs it. */
export interface SchemaFieldRef {
  name: string;
  label?: string;
  required?: boolean;
  unique?: boolean;
  /** Default of the data model — it makes a mandatory field without input uncritical. */
  default?: unknown;
  /** Auto value (ADR 0259): the database assigns it on create — the field is thereby captured. */
  auto?: unknown;
  /** Allowed values of a choice field — the choice column without its own takes them (ADR 0265). */
  options?: string[];
  /** Field type, unit and value meanings — the format derivation in the column editor reads them (ADR 0477). */
  type?: string;
  unit?: string;
  valueMeanings?: Record<string, string>;
}

export interface CollectionSchemaRef {
  fields: SchemaFieldRef[];
  /** Domain key field of the collection. */
  keyField?: string;
}

/** A column, as far as the check needs it. */
export interface CheckedColumn {
  field: string;
  title?: string;
  visible?: boolean;
  edit?: EditConfigDef;
}

export interface AddRowCheckInput {
  columns: readonly CheckedColumn[];
  mode: 'dialog' | 'inline' | 'page';
  /** Chosen write target. */
  actionId?: number | undefined;
  builtin?: string | undefined;
  /** Address of the capture page (`page`). */
  url?: string | undefined;
  /** Collection of the `record` data source; empty if the table reads elsewhere. */
  collection: string;
  /** Data model of the collection, if one is stored. */
  schema?: CollectionSchemaRef | undefined;
}

/**
 * `error` means: an entry can **never** come into being this way. `warning` means: one comes into being, but
 * it is useless (no key, colliding uniqueness value) or the way there is
 * incomplete. The separation is important because a warning must not stop anyone — tables
 * without a data model are permitted, and there nobody knows what “complete” means.
 */
export interface AddRowIssue {
  level: 'error' | 'warning';
  /** i18n key below `tableEditing.addRowIssue`. */
  code:
    | 'noTarget'
    | 'builtinWithoutCollection'
    | 'noUrl'
    | 'noFields'
    | 'requiredMissing'
    | 'keyMissing'
    | 'uniqueMissing'
    | 'hiddenInline'
    | 'presetEmpty'
    | 'presetConstant';
  /** Affected fields, as readable names (column title or schema label). */
  fields?: string[];
  /** What fixes this finding — in the order in which the editor offers it. */
  fixes?: AddRowFix[];
}

/**
 * Why the data model editor is opened — afterwards it shows the matching next steps.
 * `required`: mandatory field not captured · `key`: key not captured · `unique`: unique
 * field not captured · `constant`: unique field gets the same value on every create.
 */
export type DataModelReason = 'required' | 'key' | 'unique' | 'constant';

/**
 * A way out of a finding. Field-related ways carry the field name (`field`) and its readable
 * name (`label`) — the editor shows one row per field.
 *
 * - `captureOnCreate`: capture the column on create (creates it if it is missing)
 * - `setPreset`: jump to the prefill of the column
 * - `openDataModel`: clarify the field in the data model (`reason` says why)
 * - `showColumn`: show the hidden column (draft row)
 * - `useDialog`: capture as a window instead of in the draft row
 * - `useBuiltinCreate`: take the standard action “Datensatz anlegen” (create record) as the target
 */
export type AddRowFix =
  | { kind: 'captureOnCreate' | 'setPreset' | 'showColumn'; field: string; label: string }
  | { kind: 'openDataModel'; field: string; label: string; reason: DataModelReason }
  | { kind: 'useDialog' | 'useBuiltinCreate' };

/** The readable name of a field: column title, otherwise schema label, otherwise the field name. */
function fieldLabel(
  name: string,
  columns: readonly CheckedColumn[],
  schema: CollectionSchemaRef | undefined
): string {
  const column = columns.find((c) => c.field === name);
  if (column?.title) return column.title;
  const declared = schema?.fields.find((f) => f.name === name);
  return declared?.label ?? name;
}

/**
 * Does this configuration capture the field on create? Two ways count: a create column (the
 * human types) and a silent prefill (`scope: 'preset'` with a value). **Only** these two —
 * a prefill on a non-editable column is a remembered setting from earlier
 * and does not travel along at runtime (ADR 0258); counting it here would report “all fine”
 * while every create failed.
 */
function isCovered(field: string, columns: readonly CheckedColumn[]): boolean {
  const column = columns.find((c) => c.field === field);
  if (!column) return false;
  if (isCreateField(column.edit)) return true;
  return isPresetField(column.edit) && hasPreset(column.edit);
}

function hasPreset(edit: EditConfigDef | undefined): boolean {
  return typeof edit?.defaultValue === 'string' && edit.defaultValue !== '';
}

/** A fixed value without `${…}` — the same on every create. */
function isConstant(template: string): boolean {
  return !template.includes('${');
}

export function collectAddRowIssues(input: AddRowCheckInput): AddRowIssue[] {
  const { columns, mode, schema } = input;
  const issues: AddRowIssue[] = [];
  const label = (name: string) => fieldLabel(name, columns, schema);

  // ── Reachability of the way ──
  if (mode === 'page') {
    if (!input.url || input.url.trim() === '') issues.push({ level: 'error', code: 'noUrl' });
    // The page writes by itself — target, fields and data model are not the table's business here.
    return issues;
  }

  const hasTarget = !!input.builtin || (typeof input.actionId === 'number' && input.actionId > 0);
  if (!hasTarget) {
    // With a table of the data model the ready-made way exists — it is one click away.
    issues.push({
      level: 'error',
      code: 'noTarget',
      ...(input.collection !== '' ? { fixes: [{ kind: 'useBuiltinCreate' as const }] } : {}),
    });
  }
  if (input.builtin && input.collection === '') {
    issues.push({ level: 'error', code: 'builtinWithoutCollection' });
  }

  const createColumns = columns.filter((c) => isCreateField(c.edit));
  if (createColumns.length === 0) issues.push({ level: 'error', code: 'noFields' });

  // The draft row has only the cells of the **visible** columns — a hidden create field
  // is not reachable there. In the window it is, so this is not a property of the column,
  // but of the mode.
  if (mode === 'inline') {
    const hidden = createColumns.filter((c) => c.visible === false);
    if (hidden.length > 0) {
      issues.push({
        level: 'warning',
        code: 'hiddenInline',
        fields: hidden.map((c) => label(c.field)),
        fixes: [
          ...hidden.map((c) => ({
            kind: 'showColumn' as const,
            field: c.field,
            label: label(c.field),
          })),
          { kind: 'useDialog' as const },
        ],
      });
    }
  }

  // A silent prefill without a value sets nothing — the column is then neither input nor value.
  const emptyPresets = columns.filter((c) => isPresetField(c.edit) && !hasPreset(c.edit));

  // ── Reconciliation with the data model ──
  // Without a schema the check ends here: the record store permits collections without a model, and without a
  // model there is no truth about what a complete record is.
  if (!schema) {
    pushEmptyPresets(issues, emptyPresets, label, new Set());
    return issues;
  }

  const keyField = schema.keyField;
  const isKeyOrUnique = (name: string) =>
    name === keyField || schema.fields.some((f) => f.name === name && f.unique);

  // An auto value is assigned by the database itself (ADR 0259) — then neither mandatory field nor key is missing.
  const filledByModel = (f: SchemaFieldRef | undefined) =>
    !!f && (f.default !== undefined || !!f.auto);
  const missingRequired = schema.fields.filter(
    (f) => f.required && !filledByModel(f) && !isCovered(f.name, columns)
  );
  if (missingRequired.length > 0) {
    issues.push({
      level: 'error',
      code: 'requiredMissing',
      fields: missingRequired.map((f) => label(f.name)),
      fixes: missingRequired.flatMap((f) => {
        const named = { field: f.name, label: label(f.name) };
        // A prefill is suitable only for a field that need not be unique — a fixed value
        // would collide with the second entry.
        const unique = isKeyOrUnique(f.name);
        return [
          { kind: 'captureOnCreate' as const, ...named },
          ...(unique ? [] : [{ kind: 'setPreset' as const, ...named }]),
          {
            kind: 'openDataModel' as const,
            ...named,
            reason: f.name === keyField ? ('key' as const) : ('required' as const),
          },
        ];
      }),
    });
  }
  const requiredNames = new Set(missingRequired.map((f) => f.name));

  // The key is not a mandatory field in the sense of the schema, but a record without it can be neither found
  // via the list nor edited — the row comes into being and is lost anyway.
  const keyDecl = keyField ? schema.fields.find((f) => f.name === keyField) : undefined;
  if (keyField && !isCovered(keyField, columns) && !requiredNames.has(keyField) && !keyDecl?.auto) {
    const named = { field: keyField, label: label(keyField) };
    issues.push({
      level: 'warning',
      code: 'keyMissing',
      fields: [named.label],
      fixes: [
        { kind: 'captureOnCreate', ...named },
        { kind: 'openDataModel', ...named, reason: 'key' },
      ],
    });
  }

  const missingUnique = schema.fields.filter(
    (f) =>
      f.unique &&
      f.name !== keyField &&
      !filledByModel(f) &&
      !isCovered(f.name, columns) &&
      !requiredNames.has(f.name)
  );
  if (missingUnique.length > 0) {
    // If the field stays empty, every new record carries the same (empty) value — the second
    // fails on uniqueness, and only in operation.
    issues.push({
      level: 'warning',
      code: 'uniqueMissing',
      fields: missingUnique.map((f) => label(f.name)),
      fixes: missingUnique.flatMap((f) => {
        const named = { field: f.name, label: label(f.name) };
        return [
          { kind: 'captureOnCreate' as const, ...named },
          { kind: 'openDataModel' as const, ...named, reason: 'unique' as const },
        ];
      }),
    });
  }

  // A fixed silent prefill on a unique field: the first entry succeeds, the second
  // carries the same value and fails — as with the empty unique field, only noticed later.
  const constantPresets = columns.filter(
    (c) =>
      isPresetField(c.edit) &&
      hasPreset(c.edit) &&
      isConstant(c.edit?.defaultValue ?? '') &&
      isKeyOrUnique(c.field)
  );
  if (constantPresets.length > 0) {
    issues.push({
      level: 'warning',
      code: 'presetConstant',
      fields: constantPresets.map((c) => label(c.field)),
      fixes: constantPresets.flatMap((c) => {
        const named = { field: c.field, label: label(c.field) };
        return [
          { kind: 'captureOnCreate' as const, ...named },
          { kind: 'openDataModel' as const, ...named, reason: 'constant' as const },
        ];
      }),
    });
  }

  // An empty mandatory field is already reported above — do not report the same cause twice.
  pushEmptyPresets(issues, emptyPresets, label, requiredNames);
  return issues;
}

function pushEmptyPresets(
  issues: AddRowIssue[],
  emptyPresets: readonly CheckedColumn[],
  label: (name: string) => string,
  alreadyReported: ReadonlySet<string>
): void {
  const open = emptyPresets.filter((c) => !alreadyReported.has(c.field));
  if (open.length === 0) return;
  issues.push({
    level: 'warning',
    code: 'presetEmpty',
    fields: open.map((c) => label(c.field)),
    fixes: open.map((c) => ({ kind: 'setPreset' as const, field: c.field, label: label(c.field) })),
  });
}
