import { useTranslation } from 'react-i18next';
import { Field, inputCls, monoCls, type WorkflowStepFieldsProps } from './shared.js';
import TaskFieldsEditor from './TaskFieldsEditor.js';
import WartepunktFields from './WartepunktFields.js';

/** Fields of the `user_interaction` workflow step (extracted from WorkflowStepFields.tsx). */
export default function UserInteractionFields(props: WorkflowStepFieldsProps) {
  const { step, update } = props;
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('workflows.step.interactionMessage')}>
        <textarea
          value={step.message}
          onChange={(e) => update({ message: e.target.value })}
          rows={2}
          placeholder={t('workflows.step.interactionMessagePlaceholder')}
          className={`${inputCls} resize-y`}
        />
      </Field>
      <div className="flex gap-2">
        <Field label={t('workflows.step.assignToKind')} className="w-32">
          <select
            value={step.assignToKind}
            onChange={(e) => update({ assignToKind: e.target.value as 'user' | 'group' })}
            className={inputCls}
          >
            <option value="user">{t('workflows.step.assignUser')}</option>
            <option value="group">{t('workflows.step.assignGroup')}</option>
          </select>
        </Field>
        <Field label={t('workflows.step.assignToValue')} className="flex-1">
          <input
            type="text"
            value={step.assignToValue}
            onChange={(e) => update({ assignToValue: e.target.value })}
            placeholder={t('workflows.step.assignPlaceholder')}
            className={inputCls}
          />
        </Field>
      </div>
      <TaskFieldsEditor value={step.fields} onChange={(fields) => update({ fields })} />
      {step.fields.trim() ? (
        <Field label={t('workflows.step.interactionOutputKey')}>
          <input
            type="text"
            value={step.outputKey}
            onChange={(e) => update({ outputKey: e.target.value })}
            placeholder="interactionResult"
            className={monoCls}
          />
        </Field>
      ) : (
        <>
          <p className="text-xs text-gray-400 dark:text-gray-500">
            {t('workflows.step.taskLegacyHint')}
          </p>
          <div className="flex gap-2">
            <Field label={t('workflows.step.interactionInputKey')} className="flex-1">
              <input
                type="text"
                value={step.inputKey}
                onChange={(e) => update({ inputKey: e.target.value })}
                placeholder="rows"
                className={monoCls}
              />
            </Field>
            <Field label={t('workflows.step.interactionOutputKey')} className="flex-1">
              <input
                type="text"
                value={step.outputKey}
                onChange={(e) => update({ outputKey: e.target.value })}
                placeholder={t('workflows.step.interactionOutputPlaceholder')}
                className={monoCls}
              />
            </Field>
          </div>
          <Field label={t('workflows.step.interactionColumns')}>
            <textarea
              value={step.columns}
              onChange={(e) => update({ columns: e.target.value })}
              rows={5}
              placeholder={
                '[\n  { "key": "name", "editable": true },\n  { "key": "kommentar", "label": "Kommentar", "additional": true, "inputType": "textarea" }\n]'
              }
              className={`${monoCls} resize-y`}
              spellCheck={false}
            />
          </Field>
          <div className="flex gap-4">
            <label className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300">
              <input
                type="checkbox"
                checked={step.allowAddRows}
                onChange={(e) => update({ allowAddRows: e.target.checked })}
                className="h-3.5 w-3.5 accent-blue-600"
              />
              {t('workflows.step.allowAddRows')}
            </label>
            <label className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300">
              <input
                type="checkbox"
                checked={step.allowDeleteRows}
                onChange={(e) => update({ allowDeleteRows: e.target.checked })}
                className="h-3.5 w-3.5 accent-blue-600"
              />
              {t('workflows.step.allowDeleteRows')}
            </label>
          </div>
        </>
      )}
      <WartepunktFields {...props} />
      <p className="text-xs text-gray-400 dark:text-gray-500">
        {t('workflows.step.interactionHint')}
      </p>
    </>
  );
}
