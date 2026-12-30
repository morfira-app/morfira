import type { BuilderProblem, PageProblemElement } from './builder-problems.js';
import type { CheckedColumn, CollectionSchemaRef } from './add-row-plan.js';
import { isCreateField, isPresetField, writtenField } from './column-edit.js';
import { formFieldIsOpen, formFieldName } from './form-fields.js';

/**
 * Ways to create or change a record that can never work (ADR 0641).
 *
 * The check in the editor (`collectAddRowIssues`) knew them, but only for the element whose
 * settings somebody had open. `check_app`, the self-repair and the “Problems” panel said nothing —
 * ten windows of the example apps went through every check and failed on the first save.
 *
 * What the running page repairs itself is not reported: a required field the window or the form
 * asks for on its own (`planAddRow`, `missingFormFields`) is no problem. Here is only what
 * **stays** broken — the server rejects it on every attempt, or the button never appears.
 */

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** The data model per table of the app. A table that is missing here is not checked. */
export type CollectionModels = ReadonlyMap<string, CollectionSchemaRef>;

/**
 * The stored data models as {@link CollectionModels}: rows of `application_record_schema`
 * (`key_field`) and answers of the editor route (`keyField`) alike. A table without declared
 * fields has no model — nobody knows there what a field is called.
 */
export function collectionModels(
  rows: ReadonlyArray<{
    collection: string;
    fields?: unknown;
    keyField?: string | null | undefined;
    key_field?: string | null | undefined;
  }>
): CollectionModels {
  const out = new Map<string, CollectionSchemaRef>();
  for (const row of rows) {
    const fields = (Array.isArray(row.fields) ? row.fields : []).filter(
      (f): f is CollectionSchemaRef['fields'][number] => isRecord(f) && text(f['name']) !== ''
    );
    if (fields.length === 0) continue;
    const keyField = row.keyField ?? row.key_field;
    out.set(row.collection, { fields, ...(keyField ? { keyField } : {}) });
  }
  return out;
}

/** The finding, addressed to its element. */
function problem(
  el: PageProblemElement,
  key: string,
  severity: BuilderProblem['severity'],
  params: Record<string, string | number> = {},
  suffix = ''
): BuilderProblem {
  return {
    id: `create:${key}:${el.id}${suffix ? `:${suffix}` : ''}`,
    severity,
    messageKey: `problems.${key}`,
    messageParams: { element: el.ref_name ?? el.type, ...params },
    targetId: el.id,
  };
}

/** The columns of a table that name a field. */
function columnsOf(config: Record<string, unknown>): CheckedColumn[] {
  const columns = config['columns'];
  return (Array.isArray(columns) ? columns : []).filter(
    (c): c is CheckedColumn => isRecord(c) && text(c['field']) !== ''
  );
}

function tableProblems(el: PageProblemElement, models: CollectionModels): BuilderProblem[] {
  const config = isRecord(el.config) ? el.config : {};
  const options = isRecord(config['options']) ? config['options'] : {};
  const editing = isRecord(options['editing']) ? options['editing'] : null;
  if (!editing) return [];
  const out: BuilderProblem[] = [];
  const columns = columnsOf(config);
  const addRow = isRecord(editing['addRow']) ? editing['addRow'] : null;

  // The same target as at runtime (`tableWriteCollection`, ADR 0228).
  const source = isRecord(el.dataSource) ? el.dataSource : {};
  const collection =
    source['type'] === 'record' ? text(source['collection']) : text(editing['targetCollection']);

  // ── “New row” that never appears ──
  const createBuiltin = text(addRow?.['builtin']) !== '';
  if (addRow && addRow['mode'] === 'page') {
    if (text(addRow['url']) === '') out.push(problem(el, 'addRowNoUrl', 'error'));
  } else if (addRow) {
    const action = addRow['actionId'];
    if (!createBuiltin && !(typeof action === 'number' && action > 0)) {
      out.push(problem(el, 'addRowNoTarget', 'error'));
    } else if (createBuiltin && collection === '') {
      out.push(problem(el, 'addRowNoCollection', 'error'));
    } else if (!columns.some((c) => isCreateField(c.edit))) {
      out.push(problem(el, 'addRowNoFields', 'error'));
    }
  }

  // ── A column that writes a field the table does not have ──
  // Only through the standard actions: they write the field by its name, and the record store
  // rejects an unknown one. An own action gets it as a parameter and decides itself.
  const model = models.get(collection);
  if (!model) return out;
  const saves = text(editing['saveBuiltin']) !== '';
  const creates = createBuiltin && addRow?.['mode'] !== 'page';
  const known = new Set(model.fields.map((f) => f.name));
  for (const c of columns) {
    if (c.edit?.editable !== true) continue;
    const onCreate = isCreateField(c.edit) || isPresetField(c.edit);
    const onChange = c.edit.scope !== 'create' && c.edit.scope !== 'preset';
    if (!((creates && onCreate) || (saves && onChange))) continue;
    const field = writtenField(c, model.fields);
    if (known.has(field)) continue;
    out.push(
      problem(
        el,
        'editFieldUnknown',
        'error',
        { column: c.title || c.field, field, collection },
        field
      )
    );
  }
  return out;
}

function formProblems(el: PageProblemElement, models: CollectionModels): BuilderProblem[] {
  const config = isRecord(el.config) ? el.config : {};
  const entries = config['fields'];
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const out: BuilderProblem[] = [];

  const nameless = entries.filter((e) => formFieldName(e) === '').length;
  if (nameless > 0) out.push(problem(el, 'formFieldNameless', 'error', { count: nameless }));
  // A form that only shows never saves — a field of its source need not exist in the table.
  if (config['readOnly'] === true) return out;

  const ownAction = Boolean(config['submitActionId']);
  const collection = text(config['collection']);
  const model = models.get(collection);
  // Without a model nobody knows whether the name is right — except for an own action without a
  // table: there it is certain that nothing describes the field.
  if (!model && !(ownAction && collection === '')) return out;
  const known = new Set((model?.fields ?? []).map((f) => f.name));

  entries.forEach((entry, i) => {
    const field = formFieldName(entry);
    if (field === '' || known.has(field)) return;
    if (!ownAction && model) {
      out.push(problem(el, 'formFieldUnknown', 'error', { field, collection }, field));
      return;
    }
    // An own action may well want a field no table knows. A bare name then stays a text box under
    // its technical name — whoever fills in the form has to guess what is meant.
    if (formFieldIsOpen(entry) && !(isRecord(entry) && text(entry['label']))) {
      out.push(problem(el, 'formFieldUndescribed', 'warning', { field }, `${i}`));
    }
  });
  return out;
}

/** The finding for one page: tables and forms that write into the tables of the app. */
export function collectCreateProblems(
  elements: readonly PageProblemElement[],
  models: CollectionModels
): BuilderProblem[] {
  return elements.flatMap((el) => {
    if (el.type === 'table') return tableProblems(el, models);
    if (el.type === 'record-form') return formProblems(el, models);
    return [];
  });
}
