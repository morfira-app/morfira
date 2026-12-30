import {
  isCreateField,
  isPresetField,
  writtenField,
  type AddRowInput,
  type EditConfigDef,
  type OptionsSourceDef,
  type SchemaFieldRef,
} from '@morfira/builder-shared';

/**
 * Inline editing for the `table` element (T4) — pure parts. The table never writes
 * itself: a cell save / new row runs a configured action (write step, transactional,
 * audited, RBAC-gated server-side) with the values below as action params.
 *
 * The edit rule of a column and its scopes live in `@morfira/builder-shared` (ADR 0641): the page
 * generator, the create check and `check_app` read the same one. Here is what only the browser needs.
 */
export {
  isCellEditable,
  isCreateField,
  isPresetField,
  writtenField,
} from '@morfira/builder-shared';
export type { EditConfigDef, OptionsSourceDef } from '@morfira/builder-shared';

/** Target table and display field of a relation. */
export interface ReferenceTarget {
  collection: string;
  display?: string;
}

/**
 * The edit rule as the running table uses it. The target of a relation is never configured on the
 * column — it is in the data model and is added when the table has loaded it
 * ({@link withSchemaReferences}).
 */
export interface RuntimeEdit extends EditConfigDef {
  reference?: ReferenceTarget;
}

/** One input of the create form, ready to be drawn. */
export interface AddRowField extends AddRowInput {
  edit: RuntimeEdit;
}

/**
 * The prefill of a create form: per create column the resolved `defaultValue`.
 * Columns without a default are deliberately missing — an empty string would be an input, not an empty field
 * (for a mandatory field that is the difference between “not filled in” and “filled with ''”).
 */
export function initialCreateValues(
  columns: ReadonlyArray<{ field: string; edit?: EditConfigDef }>,
  resolve: (template: string) => string
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const col of columns) {
    if (!isCreateField(col.edit)) continue;
    const preset = col.edit?.defaultValue;
    if (preset === undefined || preset === '') continue;
    values[col.field] = resolve(preset);
  }
  return values;
}

/**
 * Prefill from the payload of a create event (A7): only fields that the capture knows,
 * as text like every other prefill. No payload, no object or empty values: nothing.
 */
export function ereignisVorbelegung(
  nutzlast: unknown,
  felder: readonly { field: string }[]
): Record<string, string> {
  if (!nutzlast || typeof nutzlast !== 'object' || Array.isArray(nutzlast)) return {};
  const werte = nutzlast as Record<string, unknown>;
  const aus: Record<string, string> = {};
  for (const { field } of felder) {
    const wert = werte[field];
    if (wert === undefined || wert === null || wert === '') continue;
    aus[field] = typeof wert === 'object' ? JSON.stringify(wert) : String(wert);
  }
  return aus;
}

/**
 * The silent prefills on create (`scope: 'preset'`): per column the resolved
 * `defaultValue`, resolved **on submit** — `${sys.NOW}` means the time of saving,
 * not that of opening. An entered value wins; the caller lays it on top. Named by the field the
 * column writes: for a relation that is the key, not the label it shows (ADR 0641).
 */
export function presetCreateValues(
  columns: ReadonlyArray<{ field: string; edit?: EditConfigDef }>,
  resolve: (template: string) => string,
  fields?: readonly SchemaFieldRef[]
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const col of columns) {
    if (!isPresetField(col.edit)) continue;
    const preset = col.edit?.defaultValue;
    if (preset === undefined || preset === '') continue;
    values[writtenField(col, fields)] = resolve(preset);
  }
  return values;
}

/** Is the value chosen from a list? A `<select>` needs a background of its own to stay readable. */
export function isSelectLike(edit: EditConfigDef): boolean {
  return (
    edit.inputType === 'select' ||
    edit.inputType === 'autocomplete' ||
    edit.inputType === 'reference'
  );
}

/**
 * A choice column without its own values and without a value source (ADR 0265). Until now it offered an
 * empty drop-down — even if the data model of the write table knows the allowed values
 * and rejects every other value on saving.
 */
export function lacksOwnOptions(edit: EditConfigDef | undefined): boolean {
  return (
    edit?.editable === true &&
    (edit.inputType === 'select' || edit.inputType === 'autocomplete') &&
    (edit.options ?? []).length === 0 &&
    !edit.optionsSource
  );
}

/**
 * Gives every choice column without its own values the choice values of its field in the data model
 * (ADR 0265). Own values and a value source stay untouched — they are a decision of the
 * builder. Without a data model (or without a matching field) everything stays as it was; the columns come
 * back unchanged then, so that downstream memos do not recalculate on every render.
 */
export function withSchemaOptions<C extends { field: string; edit?: EditConfigDef }>(
  columns: readonly C[],
  schemaFields: ReadonlyArray<{ name?: unknown; options?: unknown }> | undefined
): readonly C[] {
  if (!schemaFields || !columns.some((c) => lacksOwnOptions(c.edit))) return columns;
  const byName = new Map<string, string[]>();
  for (const f of schemaFields) {
    if (typeof f.name !== 'string' || !Array.isArray(f.options)) continue;
    const options = f.options.filter((o): o is string => typeof o === 'string');
    if (options.length > 0) byName.set(f.name, options);
  }
  return columns.map((c) => {
    const options = byName.get(c.field);
    return options && lacksOwnOptions(c.edit) ? { ...c, edit: { ...c.edit, options } } : c;
  });
}

/**
 * Gives every relation its target from the data model (ADR 0641): column configuration and create
 * form only say “this is a relation”. Without a data model the target stays missing — the choice
 * then offers only the value that is there. Unchanged columns come back as they are, so that
 * downstream memos do not recalculate.
 */
export function withSchemaReferences<C extends { field: string; edit?: RuntimeEdit }>(
  columns: readonly C[],
  fields: readonly SchemaFieldRef[] | undefined
): readonly C[] {
  if (!fields || !columns.some((c) => c.edit?.inputType === 'reference')) return columns;
  return columns.map((c) => {
    if (c.edit?.inputType !== 'reference') return c;
    const name = writtenField(c, fields);
    const target = fields.find((f) => f.name === name)?.reference;
    if (!target?.collection) return c;
    const reference: ReferenceTarget = {
      collection: target.collection,
      ...(target.display ? { display: target.display } : {}),
    };
    return { ...c, edit: { ...c.edit, reference } };
  });
}

/** Two digits with a leading zero — for the parts of a local point in time. */
const zwei = (n: number) => String(n).padStart(2, '0');

/**
 * A stored point in time (ISO, mostly UTC) as a value for `<input type="datetime-local">`, i.e.
 * in **local time** and without seconds. Unreadable becomes empty — a field that shows “Invalid Date”
 * helps nobody.
 */
export function toDatetimeLocal(value: string): string {
  if (value.trim() === '') return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  // Year four digits, otherwise the field empties itself while typing the year (see toDateInputValue).
  return `${String(d.getFullYear()).padStart(4, '0')}-${zwei(d.getMonth() + 1)}-${zwei(d.getDate())}T${zwei(d.getHours())}:${zwei(d.getMinutes())}`;
}

/**
 * The input of a `datetime-local` field (local time) as an ISO point in time **with the offset of the
 * browser**: `2026-11-06T10:00` → `2026-11-06T10:00:00+01:00`. Without an offset the database read the
 * time as UTC (ADR 0408); as a UTC value (`…T09:00:00Z`) an action with `::date` or
 * `::timestamp` would read the wrong day or hour. With an offset, point in time, day and clock agree.
 */
export function fromDatetimeLocal(local: string): string {
  if (local.trim() === '') return '';
  const d = new Date(local);
  if (Number.isNaN(d.getTime())) return '';
  const versatz = -d.getTimezoneOffset();
  const abs = Math.abs(versatz);
  return (
    `${String(d.getFullYear()).padStart(4, '0')}-${zwei(d.getMonth() + 1)}-${zwei(d.getDate())}` +
    `T${zwei(d.getHours())}:${zwei(d.getMinutes())}:${zwei(d.getSeconds())}` +
    `${versatz < 0 ? '-' : '+'}${zwei(Math.floor(abs / 60))}:${zwei(abs % 60)}`
  );
}

export interface SelectOption {
  value: string;
  label: string;
}

/**
 * Turns the value of a page element into the choice values of a select.
 *
 * **`rows` is read first**, then `value`, then the value itself. That is the difference
 * between “works” and “does not work”: a table registers under `value` the **selected
 * row** (`TableElement`: `value: selectedRows[0] ?? null`), and the frame of every other
 * element with a data source holds it the same way (ADR 0117: `value` = first row, `rows` = all).
 * Whoever read only `value` got **no** options from a real source — and with a
 * selection the list would have shrunk to the one chosen entry. The option list
 * describes the offer, though, not the choice.
 *
 * Tolerant: unusable → []; rows without the value field are skipped; duplicate values
 * collapse onto the first occurrence.
 */
export function optionsFromValue(value: unknown, src: OptionsSourceDef): SelectOption[] {
  const feld = (name: 'rows' | 'value'): unknown[] | null => {
    if (!value || typeof value !== 'object') return null;
    const v = (value as Record<string, unknown>)[name];
    return Array.isArray(v) ? v : null;
  };
  const rows = Array.isArray(value) ? value : (feld('rows') ?? feld('value') ?? []);
  const seen = new Set<string>();
  const out: SelectOption[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const rec = row as Record<string, unknown>;
    const rawValue = rec[src.valueField];
    if (rawValue === null || rawValue === undefined) continue;
    const optValue = String(rawValue);
    if (seen.has(optValue)) continue;
    seen.add(optValue);
    const rawLabel = src.labelField ? rec[src.labelField] : undefined;
    out.push({
      value: optValue,
      label: rawLabel === null || rawLabel === undefined ? optValue : String(rawLabel),
    });
  }
  return out;
}

/** Case-insensitive substring filter over option labels (searchable select / autocomplete, T6). */
export function filterOptions(options: SelectOption[], query: string): SelectOption[] {
  const q = query.trim().toLowerCase();
  return q === '' ? options : options.filter((o) => o.label.toLowerCase().includes(q));
}

/**
 * Outcome of a write from the table (cell, draft row, create window). The error
 * travels along instead of withering into a `false` — only with it can the interface say **what**
 * did not fit (ADR 0266).
 */
export type SaveOutcome = { ok: true } | { ok: false; error?: unknown };

export type EditValidationError = 'required' | 'min' | 'max' | 'pattern' | 'number';

/** Validates a draft value against the column's edit config; null = valid. */
export function validateEditValue(edit: EditConfigDef, value: string): EditValidationError | null {
  const trimmed = value.trim();
  if (trimmed === '') return edit.required ? 'required' : null;

  if (edit.inputType === 'number') {
    const n = Number(trimmed);
    if (Number.isNaN(n)) return 'number';
    if (edit.min !== undefined && n < edit.min) return 'min';
    if (edit.max !== undefined && n > edit.max) return 'max';
  }

  if (edit.pattern) {
    try {
      if (!new RegExp(`^(?:${edit.pattern})$`).test(trimmed)) return 'pattern';
    } catch {
      // invalid pattern in config — don't block the user on a broken regex
      console.warn(`[table-edit] invalid pattern: ${edit.pattern}`);
    }
  }
  return null;
}

/**
 * The input value in the type of its column — for the **actionless** write path of the standard actions.
 *
 * The action path transports values as token strings (`buildRowParams`), and that stays right:
 * tokens are text. A standard save, however, writes directly into the record store, and there
 * the difference is real — if the collection has a schema, the server converts anyway; if it has
 * none, without this conversion `"42"` instead of `42` would land in the JSONB, and the next sum or
 * sort would calculate on text. Empty input stays an empty string (= field cleared), not 0.
 */
export function typedEditValue(value: string, inputType: EditConfigDef['inputType']): unknown {
  if (inputType === 'checkbox') return value === 'true';
  if (inputType === 'number') {
    const trimmed = value.trim();
    if (trimmed === '') return '';
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : value;
  }
  return value;
}

/**
 * Flattens a row into action params: every field as `row_<field>` (e.g. `${params.row_id}`
 * in the write action's SQL). Objects are JSON-stringified, null/undefined become ''.
 */
export function buildRowParams(row: Record<string, unknown>): Record<string, string> {
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(row)) {
    params[`row_${key}`] =
      value === null || value === undefined
        ? ''
        : typeof value === 'object'
          ? JSON.stringify(value)
          : String(value);
  }
  return params;
}
