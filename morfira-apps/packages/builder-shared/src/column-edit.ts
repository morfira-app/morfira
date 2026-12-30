/**
 * The edit rule of a table column (`columns[].edit`) — the one description that browser and server
 * read (ADR 0641).
 *
 * It lived in the browser until then, with a second copy of the mapping data model field → input
 * type in the server's column derivation. Both ends have to agree on three questions: which columns
 * the create form asks for, which field a column **writes**, and how a field of the data model is
 * entered. The create check, the window itself, the page generator and `check_app` now ask here.
 *
 * Pure and without dependencies.
 */

/**
 * When an editable column permits input. Creating and changing are not the same operation:
 * a document number is set on create and never again, an edit note the
 * other way around. Without this distinction you had to decide on one of the two.
 *
 * `preset` (ADR 0258) means: **no** input, neither on create nor on change — on create
 * the prefill silently travels along (`${user.USERNAME}`, `${sys.TODAY}`). Until then a
 * prefill on a non-editable column counted as capture in the create check, but was never sent
 * at runtime: the check was green, and every create failed anyway.
 */
export type EditScope = 'always' | 'create' | 'update' | 'preset';

/**
 * Input types of a column. `reference` (ADR 0641) offers the records of the target table by their
 * display field and stores the key — the target is in the data model, never in the column.
 */
export const EDIT_INPUT_TYPES = [
  'text',
  'number',
  'date',
  'datetime',
  'select',
  'autocomplete',
  'reference',
  'checkbox',
  'textarea',
] as const;
export type EditInputType = (typeof EDIT_INPUT_TYPES)[number];

export interface OptionsSourceDef {
  /** Ref name of the element whose value (row array) supplies the options. */
  ref: string;
  /** Row field used as the option value. */
  valueField: string;
  /** Row field used as the option label; falls back to the value. */
  labelField?: string;
}

export interface EditConfigDef {
  editable?: boolean;
  inputType?: EditInputType;
  required?: boolean;
  min?: number;
  max?: number;
  /** Regex the (string) value must fully match. */
  pattern?: string;
  /** select only: static option values (label = value). */
  options?: string[];
  /**
   * select only (T4): dynamic options sourced from another page element's value
   * (its resolved rows). Reactive — options follow the source element's reloads.
   */
  optionsSource?: OptionsSourceDef;
  /** Prefill on create; token-capable (`${user.NAME}`, `${sys.TODAY}`). Never on change. */
  defaultValue?: string;
  /** Hint in the empty input field. */
  placeholder?: string;
  /** Where the column permits input (default: everywhere). */
  scope?: EditScope;
}

// Deliberately **no** type predicate (`edit is EditConfigDef`), although it would have freed the call sites from a
// `!`: the statement holds only in one direction. A `false` does not mean “no
// EditConfigDef” — it means “one that has no business here” (`scope: 'update'`). TypeScript
// would derive `undefined` from it in the else branch and silently let wrong code through; exactly that
// was noticed while building the create check. Whoever needs the narrowing checks `edit &&` before it.

/** Does this column allow changing an existing row? */
export function isCellEditable(edit: EditConfigDef | undefined): boolean {
  return edit?.editable === true && edit.scope !== 'create' && edit.scope !== 'preset';
}

/** Does this column belong in the create form (window, draft row)? */
export function isCreateField(edit: EditConfigDef | undefined): boolean {
  return edit?.editable === true && edit.scope !== 'update' && edit.scope !== 'preset';
}

/** Does this column silently set its prefill on create, without anyone entering anything? */
export function isPresetField(edit: EditConfigDef | undefined): boolean {
  return edit?.editable === true && edit.scope === 'preset';
}

/** A field of the data model, as far as editing and creating need it (`RecordField` fits in). */
export interface SchemaFieldRef {
  name: string;
  label?: string | undefined;
  required?: boolean | undefined;
  unique?: boolean | undefined;
  /** Default of the data model — it makes a mandatory field without input uncritical. */
  default?: unknown;
  /** Auto value (ADR 0259): the database assigns it on create — the field is thereby captured. */
  auto?: unknown;
  /** Allowed values of a choice field — the choice column without its own takes them (ADR 0265). */
  options?: string[] | undefined;
  /** Field type, unit and value meanings — the format derivation in the column editor reads them (ADR 0477). */
  type?: string | undefined;
  unit?: string | undefined;
  valueMeanings?: Record<string, string> | undefined;
  /** Target table and display field of a relation. */
  reference?: { collection?: string | undefined; display?: string | undefined } | undefined;
}

/**
 * Suffix under which a data source delivers the display value of a relation: `kunde` holds the key,
 * `kunde_label` the name (`resolveReferences`). The server's lookups write it, the column derivation
 * and {@link writtenField} read it.
 */
export const REFERENCE_LABEL_SUFFIX = '_label';

/** Does the column of this field show the resolved label (`<field>_label`) instead of the key? */
export function showsReferenceLabel(field: Pick<SchemaFieldRef, 'type' | 'reference'>): boolean {
  return (
    field.type === 'reference' && Boolean(field.reference?.collection && field.reference.display)
  );
}

/** The column a field of the data model appears in: its own name, for a relation its label. */
export function columnFieldOf(field: Pick<SchemaFieldRef, 'name' | 'type' | 'reference'>): string {
  return showsReferenceLabel(field) ? `${field.name}${REFERENCE_LABEL_SUFFIX}` : field.name;
}

/**
 * The field a column **writes**. Almost always its own — a relation shows its label and writes the
 * key: the column `kunde_label` with the input type `reference` fills `kunde`.
 *
 * With the data model at hand its names decide: a field that is really called `…_label` stays
 * itself. Without it the suffix alone counts.
 */
export function writtenField(
  column: { field: string; edit?: EditConfigDef | undefined },
  fields?: readonly Pick<SchemaFieldRef, 'name'>[]
): string {
  const { field, edit } = column;
  if (edit?.inputType !== 'reference' || !field.endsWith(REFERENCE_LABEL_SUFFIX)) return field;
  if (fields?.some((f) => f.name === field)) return field;
  return field.slice(0, -REFERENCE_LABEL_SUFFIX.length) || field;
}

/** What {@link editFromField} derives — always editable, always with an input type. */
export interface DerivedEdit extends EditConfigDef {
  editable: true;
  inputType: EditInputType;
}

/** A default of the model that can be prefilled as text — objects and lists cannot. */
function presetOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value === '' ? undefined : value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return undefined;
}

/**
 * How a field of the data model is entered — **in the shape the table reads**.
 *
 * Until 2026-10 the derivation wrote `{ type: 'number' }`, and the CRUD generator put `editable` on
 * the column instead of in `edit`: the runtime read neither, inline edit of a generated page never
 * worked (ADR 0200). Since ADR 0641 the rule stands here, because the create window applies it to
 * the fields a table did not configure — a second mapping would get a new field type only by luck.
 *
 * `undefined` means: nothing to enter — an auto value is assigned by the database (ADR 0259), a
 * relation without a target table is unfinished in the model.
 */
export function editFromField(
  field: SchemaFieldRef,
  ctx: { keyField?: string | undefined } = {}
): DerivedEdit | undefined {
  // An auto value is assigned by the database (ADR 0259): no input on creation, and a number once
  // assigned is not changed in the cell.
  if (field.auto) return undefined;
  let inputType: EditInputType;
  switch (field.type) {
    case 'number':
      inputType = 'number';
      break;
    case 'boolean':
      inputType = 'checkbox';
      break;
    case 'date':
      inputType = 'date';
      break;
    case 'datetime':
      // Own input type: edited via `date`, the point in time would silently lose its time of day.
      inputType = 'datetime';
      break;
    case 'select':
      // A choice field without values is incomplete in the model — free text instead of an empty list.
      inputType = (field.options ?? []).length > 0 ? 'select' : 'text';
      break;
    case 'reference':
      if (!field.reference?.collection) return undefined;
      inputType = 'reference';
      break;
    default:
      inputType = 'text';
  }
  const preset = presetOf(field.default);
  return {
    editable: true,
    inputType,
    // A checkbox is never “empty” — required there would only produce an error message with no way out.
    ...(field.required && field.type !== 'boolean' ? { required: true as const } : {}),
    ...(inputType === 'select' ? { options: [...(field.options ?? [])] } : {}),
    ...(ctx.keyField !== undefined && ctx.keyField === field.name
      ? { scope: 'create' as const }
      : {}),
    ...(preset !== undefined ? { defaultValue: preset } : {}),
  };
}
