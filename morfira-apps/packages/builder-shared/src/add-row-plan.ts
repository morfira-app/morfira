import {
  columnFieldOf,
  editFromField,
  isCreateField,
  isPresetField,
  writtenField,
  type EditConfigDef,
  type SchemaFieldRef,
} from './column-edit.js';

/**
 * What the create form of a table really asks for (ADR 0641).
 *
 * The configuration names columns, the data model names what a record needs — and the server
 * enforces the model (`validateAndCoerce`). As long as the window asked only for the columns, a
 * required field nobody had configured made **every** create fail: in the five example apps ten
 * ways to create something could never save. The generator, the assistant and a person at the
 * editor all produce such a gap, so the gap is closed where all of them meet: the window asks for
 * what the configuration leaves out.
 *
 * It only ever **adds** what the server would otherwise reject. A window that can save today keeps
 * exactly its fields; a table without any create column stays without a button.
 *
 * One calculation for the running table and for the check in the editor (`collectAddRowIssues`) —
 * the check says what the window does, not what it once did.
 */

export type AddRowMode = 'dialog' | 'inline' | 'page';

export interface CollectionSchemaRef {
  fields: SchemaFieldRef[];
  /** Domain key field of the collection. */
  keyField?: string;
  /** Who sees and changes which rows — it names the fields the server fills ({@link writerFields}). */
  rowAccess?: RowPersonRule | undefined;
}

/** The part of a row rule that names a person per row (ADR 0625/0628). */
export interface RowPersonRule {
  see?: { own?: { field: string } | undefined } | undefined;
  change?: { own?: { field: string } | undefined } | undefined;
}

/** A column, as far as the plan and the check need it. */
export interface CheckedColumn {
  field: string;
  title?: string;
  visible?: boolean;
  edit?: EditConfigDef;
}

/** The readable name of a field: column title, otherwise schema label, otherwise the field name. */
export function createFieldLabel(
  name: string,
  columns: readonly CheckedColumn[],
  schema: CollectionSchemaRef | undefined
): string {
  const column = columnOf(name, columns, schema);
  if (column?.title) return column.title;
  const declared = schema?.fields.find((f) => f.name === name);
  return declared?.label ?? name;
}

/**
 * The column a field stands in — for a relation that shows its label also `<field>_label`, even if
 * that column is not editable (then it still gives the title and the place in the window).
 */
function columnOf(
  name: string,
  columns: readonly CheckedColumn[],
  schema: CollectionSchemaRef | undefined
): CheckedColumn | undefined {
  const declared = schema?.fields.find((f) => f.name === name);
  const shownAs = declared ? columnFieldOf(declared) : name;
  return (
    columns.find((c) => writtenField(c, schema?.fields) === name) ??
    columns.find((c) => c.field === shownAs)
  );
}

export function hasPreset(edit: EditConfigDef | undefined): boolean {
  return typeof edit?.defaultValue === 'string' && edit.defaultValue !== '';
}

/**
 * Does this configuration capture the field on create? Two ways count: a create column (the
 * human types) and a silent prefill (`scope: 'preset'` with a value). **Only** these two —
 * a prefill on a non-editable column is a remembered setting from earlier
 * and does not travel along at runtime (ADR 0258); counting it here would report “all fine”
 * while every create failed.
 */
export function isCaptured(
  field: string,
  columns: readonly CheckedColumn[],
  schema: CollectionSchemaRef | undefined
): boolean {
  return columns.some(
    (c) =>
      writtenField(c, schema?.fields) === field &&
      (isCreateField(c.edit) || (isPresetField(c.edit) && hasPreset(c.edit)))
  );
}

/** Does the data model fill the field itself — with a default or an auto value (ADR 0259)? */
export function filledByModel(field: SchemaFieldRef | undefined): boolean {
  return !!field && (field.default !== undefined || !!field.auto);
}

/**
 * The fields that name the person of a row. A new row that leaves them empty gets whoever writes it
 * (ADR 0627) — the server reads the same list (`personenfeldEintragen`).
 */
export function writerFields(rowAccess: RowPersonRule | undefined): string[] {
  const named = [rowAccess?.see?.own?.field, rowAccess?.change?.own?.field];
  return [...new Set(named.filter((f): f is string => typeof f === 'string'))];
}

/**
 * Is a record rejected if nobody enters this field? Not if the model fills it, and not if the server
 * enters the writer: a window without that field saves today, and must not ask people for themselves.
 */
export function demandedOnCreate(
  field: SchemaFieldRef,
  rowAccess: RowPersonRule | undefined
): boolean {
  return !!field.required && !filledByModel(field) && !writerFields(rowAccess).includes(field.name);
}

/** The required fields of the data model that nobody captures — the server rejects without them. */
export function uncapturedRequiredFields(
  columns: readonly CheckedColumn[],
  schema: CollectionSchemaRef
): SchemaFieldRef[] {
  return schema.fields.filter(
    (f) => demandedOnCreate(f, schema.rowAccess) && !isCaptured(f.name, columns, schema)
  );
}

export interface AddRowPlan {
  /**
   * The way the capture really opens. A draft row (`inline`) has only the cells of the visible
   * columns; if a required field has none, the window opens instead.
   */
  mode: AddRowMode;
  /** Does the window complete itself from the data model? Only through the standard action. */
  completes: boolean;
  /** Required fields the configuration leaves out — the window asks for them as well. */
  added: SchemaFieldRef[];
  /** `inline` only: required fields the draft row has no cell for — the reason for the window. */
  outsideRow: SchemaFieldRef[];
}

/**
 * Plans the capture. Completed is only the way through the standard action (`builtin`): it writes
 * exactly the entered fields into the table, so the data model says what is missing. What an own
 * action needs, only the action knows.
 */
export function planAddRow(input: {
  columns: readonly CheckedColumn[];
  mode: AddRowMode;
  builtin?: string | undefined;
  schema?: CollectionSchemaRef | undefined;
}): AddRowPlan {
  const { columns, mode, builtin, schema } = input;
  const completes =
    mode !== 'page' && !!builtin && !!schema && columns.some((c) => isCreateField(c.edit));
  if (!completes || !schema) return { mode, completes: false, added: [], outsideRow: [] };

  const added = uncapturedRequiredFields(columns, schema);
  if (mode === 'dialog') return { mode, completes, added, outsideRow: [] };

  // Silent prefills need no cell: they are resolved on submitting, from the whole column list.
  const inRow = columns.filter((c) => c.visible !== false || isPresetField(c.edit));
  const outsideRow = uncapturedRequiredFields(inRow, schema);
  return outsideRow.length > 0
    ? { mode: 'dialog', completes, added, outsideRow }
    : { mode, completes, added: [], outsideRow: [] };
}

/** One input of the create form. */
export interface AddRowInput {
  /** The field it writes — also the name of its value and of a finding from the server. */
  field: string;
  /** The column it stands in; missing for a field that only the data model asks for. */
  column?: string;
  title: string;
  edit: EditConfigDef;
}

/**
 * The inputs of the create form, in the order of the columns. An added field takes the place of its
 * column if the table shows one (a generated page shows `Kunde`, it just did not ask for it),
 * otherwise it stands at the end.
 *
 * What the data model requires is marked as required, also on a column that does not say so: the
 * server rejects the record without it, and nobody should have to find that out by saving.
 */
export function addRowInputs(
  columns: readonly CheckedColumn[],
  plan: AddRowPlan,
  schema: CollectionSchemaRef | undefined
): AddRowInput[] {
  const out: AddRowInput[] = [];
  const taken = new Set<string>();
  const open = new Map(plan.added.map((f) => [f.name, f]));
  // Not for a yes/no field — a checkbox is never “empty” (`editFromField`, `impliedAddRowValues`).
  const demanded = new Set(
    (plan.completes ? (schema?.fields ?? []) : [])
      .filter((f) => demandedOnCreate(f, schema?.rowAccess) && f.type !== 'boolean')
      .map((f) => f.name)
  );
  const push = (input: AddRowInput) => {
    if (taken.has(input.field)) return;
    taken.add(input.field);
    out.push(input);
  };
  const pushAdded = (f: SchemaFieldRef) => {
    open.delete(f.name);
    const edit = editFromField(f);
    if (edit) push({ field: f.name, title: createFieldLabel(f.name, columns, schema), edit });
  };

  for (const c of columns) {
    if (c.edit && isCreateField(c.edit)) {
      const field = writtenField(c, schema?.fields);
      const edit =
        demanded.has(field) && c.edit.required !== true ? { ...c.edit, required: true } : c.edit;
      push({ field, column: c.field, title: c.title || c.field, edit });
      continue;
    }
    for (const f of [...open.values()]) {
      if (c.field === f.name || c.field === columnFieldOf(f)) pushAdded(f);
    }
  }
  for (const f of [...open.values()]) pushAdded(f);
  return out;
}

/**
 * Values nobody has to enter because the form already shows them: an untouched checkbox reads as
 * “no”. For a required yes/no field the server wants to have that said — otherwise you had to tick
 * the box and untick it again.
 */
export function impliedAddRowValues(
  inputs: readonly AddRowInput[],
  schema: CollectionSchemaRef | undefined
): Record<string, string> {
  const required = new Set(
    (schema?.fields ?? []).filter((f) => f.required && !filledByModel(f)).map((f) => f.name)
  );
  return Object.fromEntries(
    inputs
      .filter((i) => i.edit.inputType === 'checkbox' && required.has(i.field))
      .map((i) => [i.field, 'false'])
  );
}
