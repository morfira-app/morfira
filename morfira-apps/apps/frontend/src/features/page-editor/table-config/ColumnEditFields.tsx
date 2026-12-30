import { useTranslation } from 'react-i18next';
import { writtenField, type EditConfigDef } from '@morfira/builder-shared';
import { INPUT_CLS, Labeled } from './action-fields.js';
import {
  EDIT_INPUT_TYPES,
  EDIT_SCOPES,
  OPTION_INPUT_TYPES,
  type ColumnEditDraft,
} from './column-draft.js';
import { useCollectionSchema, useHasSaveAction } from './use-table-config.js';

/**
 * The "Bearbeiten" (edit) section of a column: what the user may enter in the running table and
 * what should apply to it.
 *
 * The section does two things explicitly that used to be overlooked. First, it **says when the
 * checkmark has no effect**: the table never writes by itself — without a save action under
 * "Bearbeitung" (editing) an editable column in the running page is simply read-only,
 * and that was not visible anywhere before. Second, it shows only **defaults that
 * fit the input type**: bounds for numbers, a pattern for text, option values for the choice types.
 */
export default function ColumnEditFields({
  field,
  edit,
  onChange,
}: {
  /** Field of the column — for the option values from the data model of the write table (ADR 0265). */
  field: string;
  edit: ColumnEditDraft;
  onChange: (next: ColumnEditDraft) => void;
}) {
  const { t } = useTranslation();
  const hasSaveAction = useHasSaveAction();
  const inputType = edit.inputType ?? 'text';
  // Without own values and without a value source the running table offers the values of the data model
  // — that should be stated here, otherwise an empty field looks like an empty selection.
  const schema = useCollectionSchema();
  const schemaOptions = schema?.fields.find((f) => f.name === field)?.options ?? [];
  const usesSchemaOptions =
    (edit.options ?? []).length === 0 && !edit.optionsSource && schemaOptions.length > 0;
  // The target of a relation is in the data model, not here (ADR 0641) — so it is only said.
  const relation = writtenField({ field, edit: edit as EditConfigDef }, schema?.fields);
  const referenceTarget = schema?.fields.find((f) => f.name === relation)?.reference?.collection;

  // `editable: true` travels with every patch — the section exists only for an active column.
  // An empty value deletes the key instead of storing `undefined` (exactOptionalPropertyTypes).
  const setKey = <K extends keyof ColumnEditDraft>(
    key: K,
    value: ColumnEditDraft[K] | undefined
  ) => {
    const next: ColumnEditDraft = { ...edit, editable: true };
    if (value === undefined) delete next[key];
    else next[key] = value;
    onChange(next);
  };

  const setOptionsSource = (field: 'ref' | 'valueField' | 'labelField', value: string) => {
    const source = { ...(edit.optionsSource ?? {}) };
    if (value.trim() === '') delete source[field];
    else source[field] = value;
    setKey('optionsSource', Object.keys(source).length === 0 ? undefined : source);
  };

  const numberValue = (v: number | undefined) => (v === undefined ? '' : String(v));

  return (
    <section className="space-y-2 rounded border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 px-2 py-2">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
        {t('columnsEditor.editSection')}
      </p>

      {!hasSaveAction && (
        <p className="rounded border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 px-1.5 py-1 text-[10px] leading-relaxed text-amber-800 dark:text-amber-300">
          {t('columnsEditor.editNoSaveAction')}
        </p>
      )}

      <p className="text-[10px] font-medium uppercase tracking-wide text-gray-400 dark:text-gray-500">
        {t('columnsEditor.editDefaults')}
      </p>

      <div className="grid grid-cols-2 gap-1.5">
        <Labeled label={t('columnsEditor.editInputType')}>
          <select
            value={inputType}
            onChange={(e) => setKey('inputType', e.target.value)}
            className={`${INPUT_CLS} bg-white dark:bg-gray-800`}
          >
            {EDIT_INPUT_TYPES.map((it) => (
              <option key={it} value={it}>
                {t(`columnsEditor.editInputTypeKind.${it}`)}
              </option>
            ))}
          </select>
        </Labeled>
        <label className="flex cursor-pointer items-center gap-1.5 self-end pb-1 text-xs text-gray-600 dark:text-gray-300">
          <input
            type="checkbox"
            checked={edit.required === true}
            onChange={(e) => setKey('required', e.target.checked ? true : undefined)}
            className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400"
          />
          {t('columnsEditor.editRequired')}
        </label>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <Labeled label={t('columnsEditor.editScope')}>
          <select
            value={edit.scope ?? 'always'}
            onChange={(e) =>
              setKey('scope', e.target.value === 'always' ? undefined : e.target.value)
            }
            className={`${INPUT_CLS} bg-white dark:bg-gray-800`}
          >
            {EDIT_SCOPES.map((s) => (
              <option key={s} value={s}>
                {t(`columnsEditor.editScopeKind.${s}`)}
              </option>
            ))}
          </select>
        </Labeled>
        <Labeled label={t('columnsEditor.editPlaceholder')}>
          <input
            value={edit.placeholder ?? ''}
            onChange={(e) =>
              setKey('placeholder', e.target.value === '' ? undefined : e.target.value)
            }
            className={INPUT_CLS}
          />
        </Labeled>
      </div>

      {edit.scope !== 'update' && (
        <Labeled label={t('columnsEditor.editDefaultValue')}>
          <input
            value={edit.defaultValue ?? ''}
            onChange={(e) =>
              setKey('defaultValue', e.target.value === '' ? undefined : e.target.value)
            }
            placeholder={t('columnsEditor.editDefaultValuePlaceholder')}
            // Jump target of the creation check ("Vorbelegung setzen", set preset; ADR 0258).
            data-focus="defaultValue"
            className={INPUT_CLS}
          />
          <p className="mt-0.5 text-[10px] leading-relaxed text-gray-400 dark:text-gray-500">
            {edit.scope === 'preset'
              ? t('columnsEditor.editDefaultValuePresetHint')
              : t('columnsEditor.editDefaultValueHint')}
          </p>
        </Labeled>
      )}

      {inputType === 'reference' && schema && (
        <p
          data-testid="column-edit-reference"
          className={`text-[10px] leading-relaxed ${
            referenceTarget
              ? 'text-gray-400 dark:text-gray-500'
              : 'text-amber-800 dark:text-amber-300'
          }`}
        >
          {referenceTarget
            ? t('columnsEditor.editReferenceTarget', { collection: referenceTarget })
            : t('columnsEditor.editReferenceMissing', { field: relation })}
        </p>
      )}

      {inputType === 'number' && (
        <div className="grid grid-cols-2 gap-1.5">
          <Labeled label={t('columnsEditor.param.min')}>
            <input
              type="number"
              value={numberValue(edit.min)}
              onChange={(e) =>
                setKey('min', e.target.value === '' ? undefined : Number(e.target.value))
              }
              className={INPUT_CLS}
            />
          </Labeled>
          <Labeled label={t('columnsEditor.param.max')}>
            <input
              type="number"
              value={numberValue(edit.max)}
              onChange={(e) =>
                setKey('max', e.target.value === '' ? undefined : Number(e.target.value))
              }
              className={INPUT_CLS}
            />
          </Labeled>
        </div>
      )}

      {(inputType === 'text' || inputType === 'textarea') && (
        <Labeled label={t('columnsEditor.editPattern')}>
          <input
            value={edit.pattern ?? ''}
            onChange={(e) => setKey('pattern', e.target.value === '' ? undefined : e.target.value)}
            placeholder={t('columnsEditor.editPatternPlaceholder')}
            className={INPUT_CLS}
          />
        </Labeled>
      )}

      {OPTION_INPUT_TYPES.includes(inputType) && (
        <>
          <p className="text-[10px] font-medium uppercase tracking-wide text-gray-400 dark:text-gray-500">
            {t('columnsEditor.editChoices')}
          </p>
          <Labeled label={t('columnsEditor.editOptions')}>
            <input
              value={(edit.options ?? []).join(', ')}
              onChange={(e) => {
                const options = e.target.value
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean);
                setKey('options', options.length === 0 ? undefined : options);
              }}
              placeholder={
                usesSchemaOptions
                  ? schemaOptions.join(', ')
                  : t('columnsEditor.filterOptionsPlaceholder')
              }
              className={INPUT_CLS}
            />
            {usesSchemaOptions && (
              <p
                data-testid="column-edit-schema-options"
                className="mt-0.5 text-[10px] leading-relaxed text-gray-400 dark:text-gray-500"
              >
                {t('columnsEditor.editOptionsFromSchema', { count: schemaOptions.length })}
              </p>
            )}
          </Labeled>
          <p className="text-[10px] text-gray-400 dark:text-gray-500">
            {t('columnsEditor.editOptionsSourceHint')}
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            <Labeled label={t('columnsEditor.editOptionsSourceRef')}>
              <input
                value={edit.optionsSource?.ref ?? ''}
                onChange={(e) => setOptionsSource('ref', e.target.value)}
                className={INPUT_CLS}
              />
            </Labeled>
            <Labeled label={t('columnsEditor.editOptionsSourceValue')}>
              <input
                value={edit.optionsSource?.valueField ?? ''}
                onChange={(e) => setOptionsSource('valueField', e.target.value)}
                className={INPUT_CLS}
              />
            </Labeled>
            <Labeled label={t('columnsEditor.editOptionsSourceLabel')}>
              <input
                value={edit.optionsSource?.labelField ?? ''}
                onChange={(e) => setOptionsSource('labelField', e.target.value)}
                className={INPUT_CLS}
              />
            </Labeled>
          </div>
        </>
      )}
    </section>
  );
}
