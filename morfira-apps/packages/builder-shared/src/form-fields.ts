import { demandedOnCreate, type RowPersonRule } from './add-row-plan.js';
import type { SchemaFieldRef } from './column-edit.js';

/**
 * The field list of a `record-form` (`config.fields`), completed from the data model (ADR 0641).
 *
 * Without a list the form takes every field from the data model. With one it took the entries as
 * they stood — and a list of plain names (`["kunde", "datum"]`, the spelling `detail-card` accepts)
 * became a row of unlabeled text boxes: the relation wanted a key typed in, the date a certain
 * notation, and a required field missing from the list made every create fail. Now an entry says
 * only what it wants to differ; the rest is what the data model says.
 *
 * One rule for four readers: the form, `layout_page` (height), the interface linter and the check
 * in the “Problems” panel.
 */

/** Input types that need more than their name — without it the field shows an empty selection. */
const CHOICE_TYPES = new Set(['select', 'multiselect']);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** The field an entry names — a plain name counts like `{ name }`. `''` without a name. */
export function formFieldName(entry: unknown): string {
  return typeof entry === 'string' ? entry.trim() : isRecord(entry) ? text(entry['name']) : '';
}

/**
 * Does the entry leave open **what** the field is? A plain name, no `type`, a relation without its
 * target or a choice without values. Only such an entry is completed — a described one is the
 * decision of whoever wrote it.
 */
export function formFieldIsOpen(entry: unknown): boolean {
  if (typeof entry === 'string') return true;
  if (!isRecord(entry)) return false;
  const type = text(entry['type']);
  if (type === '') return true;
  if (type === 'reference') {
    const target = isRecord(entry['reference']) ? text(entry['reference']['collection']) : '';
    return target === '';
  }
  if (CHOICE_TYPES.has(type)) {
    const options = entry['options'];
    return !(Array.isArray(options) && options.length > 0) && !isRecord(entry['optionsSource']);
  }
  return false;
}

/** A value that says nothing — left empty, it must not cover what the data model knows. */
function saysNothing(key: string, value: unknown): boolean {
  if (value === undefined || value === null || value === '') return true;
  if (key === 'options') return Array.isArray(value) && value.length === 0;
  return key === 'reference' && !(isRecord(value) && text(value['collection']) !== '');
}

/**
 * The configured entries as the form draws them: open ones filled from the data model (what the
 * entry says itself wins), a name the model does not know as a text field, an entry without a name
 * not at all — it could not be saved.
 */
export function completeFormFields<F extends { name: string; type?: string | undefined }>(
  entries: readonly unknown[],
  modelFields: readonly F[] | undefined
): F[] {
  const model = new Map((modelFields ?? []).map((f) => [f.name, f]));
  return entries.flatMap((entry) => {
    const name = formFieldName(entry);
    if (name === '') return [];
    const own = isRecord(entry) ? { ...entry, name } : { name };
    if (!formFieldIsOpen(entry)) return [own as unknown as F];
    const said = Object.fromEntries(Object.entries(own).filter(([k, v]) => !saysNothing(k, v)));
    return [{ type: 'text', ...model.get(name), ...said } as unknown as F];
  });
}

/** The data model of the table a form writes to, as far as the field list needs it. */
export interface FormModel<F> {
  fields?: readonly F[] | undefined;
  rowAccess?: RowPersonRule | undefined;
}

/**
 * The required fields of the data model that the list leaves out — the form adds them at the end
 * when it creates a record. Without them the server rejects every save; what the model or the server
 * fills itself (default, auto value, the person who writes) is not missing.
 */
export function missingFormFields<F extends SchemaFieldRef>(
  entries: readonly unknown[],
  model: FormModel<F> | undefined
): F[] {
  const listed = new Set(entries.map(formFieldName));
  return (model?.fields ?? []).filter(
    (f) => demandedOnCreate(f, model?.rowAccess) && !listed.has(f.name)
  );
}

/**
 * The fields a form shows when it creates a record — the list completed, what it leaves out added,
 * without auto values (the database assigns them, ADR 0259). For whoever has to know the form
 * without drawing it, such as `layout_page` with its height.
 */
export function formFieldsOnCreate<F extends SchemaFieldRef>(
  config: Record<string, unknown>,
  dataSource: unknown,
  model: FormModel<F> | undefined
): F[] {
  const entries: unknown[] = Array.isArray(config['fields']) ? config['fields'] : [];
  const all =
    entries.length === 0
      ? [...(model?.fields ?? [])]
      : [
          ...completeFormFields<F>(entries, model?.fields),
          ...(formCreatesRecords(config, dataSource) ? missingFormFields(entries, model) : []),
        ];
  return all.filter((f) => !f.auto);
}

/**
 * Does this form create records itself, so that the data model decides what is missing? Not with an
 * own action (only that knows what it needs), not with a data source (the form edits what the
 * source delivers and may be meant for editing only), not read-only.
 */
export function formCreatesRecords(config: unknown, dataSource: unknown): boolean {
  if (!isRecord(config)) return false;
  return (
    !config['submitActionId'] &&
    config['readOnly'] !== true &&
    !isRecord(dataSource) &&
    text(config['collection']) !== ''
  );
}
