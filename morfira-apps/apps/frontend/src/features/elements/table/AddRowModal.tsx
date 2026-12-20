import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { saveFailureLine } from './cell-save-problem.js';
import { validateEditValue, type EditConfigDef, type SaveOutcome } from './table-edit.js';
import EditInput from './EditInput.js';
import { useAkzent } from '../akzent.js';

export interface AddRowField {
  field: string;
  title: string;
  edit: EditConfigDef;
}

/**
 * “Neue Zeile” (new row) as a window (capture mode `dialog`, the default): one field per create column,
 * one below the other. Submitting writes via the configured target (own action or standard action).
 */
export default function AddRowModal({
  title,
  fields,
  initialValues,
  onSubmit,
  onClose,
}: {
  title: string;
  fields: AddRowField[];
  /** Prefill from the `defaultValue`s of the columns (already token-resolved). */
  initialValues?: Record<string, string>;
  /** Persists the new row; the outcome carries the error when it failed (ADR 0266). */
  onSubmit: (values: Record<string, string>) => Promise<SaveOutcome>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const akzent = useAkzent();
  const [values, setValues] = useState<Record<string, string>>(initialValues ?? {});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const setValue = (field: string, value: string) =>
    setValues((prev) => ({ ...prev, [field]: value }));

  const handleSubmit = async () => {
    const nextErrors: Record<string, string> = {};
    for (const f of fields) {
      const validation = validateEditValue(f.edit, values[f.field] ?? '');
      if (validation) nextErrors[f.field] = t(`table.edit.${validation}`);
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setSaving(true);
    setSubmitError(null);
    const outcome = await onSubmit(values);
    setSaving(false);
    if (outcome.ok) onClose();
    else setSubmitError(saveFailureLine(outcome.error, t));
  };

  const inputCls = (field: string) =>
    `w-full px-2 py-1 border rounded text-xs focus:outline-none focus:ring-1 ${
      errors[field]
        ? 'border-red-400 focus:ring-red-400'
        : `border-gray-200 dark:border-gray-700 ${akzent('fokusFilter')}`
    }`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-2xl p-6 max-w-md w-full mx-4 max-h-[80vh] overflow-y-auto">
        <h3 className="text-base font-semibold text-gray-900 dark:text-gray-100 mb-4">{title}</h3>

        <div className="space-y-3">
          {fields.map((f) => (
            <div key={f.field}>
              <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-0.5">
                {f.title}
                {f.edit.required && <span className="text-red-500 dark:text-red-400"> *</span>}
              </label>
              <EditInput
                edit={f.edit}
                value={values[f.field] ?? ''}
                onChange={(v) => setValue(f.field, v)}
                className={
                  f.edit.inputType === 'select' || f.edit.inputType === 'autocomplete'
                    ? `${inputCls(f.field)} bg-white dark:bg-gray-800`
                    : inputCls(f.field)
                }
                rows={3}
                {...(f.edit.placeholder !== undefined ? { placeholder: f.edit.placeholder } : {})}
              />
              {errors[f.field] && (
                <p className="text-[10px] text-red-600 dark:text-red-400 mt-0.5">
                  {errors[f.field]}
                </p>
              )}
            </div>
          ))}
        </div>

        {submitError && (
          <p role="alert" className="text-xs text-red-600 dark:text-red-400 mt-3">
            {submitError}
          </p>
        )}

        <div className="flex justify-end gap-3 mt-5">
          <button
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2 text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors"
          >
            {t('common.cancel')}
          </button>
          <button
            onClick={() => void handleSubmit()}
            disabled={saving}
            className={`px-4 py-2 text-sm ${akzent('knopf')} rounded-lg transition-colors disabled:opacity-50`}
          >
            {saving ? t('common.saving') : t('common.save')}
          </button>
        </div>
      </div>
    </div>
  );
}
