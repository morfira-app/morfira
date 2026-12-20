import { useTranslation } from 'react-i18next';
import { Field, inputCls, monoCls, type WorkflowStepFieldsProps } from './shared.js';

/**
 * What approval and task have in common (ADR 0416): the page on
 * which a human handles them, whether they must give a reason, and where it is written to.
 */
export default function WartepunktFields({ step, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-2 pt-2 border-t border-gray-100 dark:border-gray-700">
      <Field label={t('workflows.step.pageSlug')}>
        <input
          type="text"
          value={step.pageSlug}
          onChange={(e) => update({ pageSlug: e.target.value })}
          placeholder={t('workflows.step.pageSlugPlaceholder')}
          className={monoCls}
        />
      </Field>
      <div className="flex gap-2">
        <Field label={t('workflows.step.requireComment')} className="flex-1">
          <select
            value={step.requireComment}
            onChange={(e) =>
              update({ requireComment: e.target.value as 'never' | 'reject' | 'always' })
            }
            className={inputCls}
          >
            <option value="never">{t('workflows.step.requireCommentNever')}</option>
            <option value="reject">{t('workflows.step.requireCommentReject')}</option>
            <option value="always">{t('workflows.step.requireCommentAlways')}</option>
          </select>
        </Field>
        <Field label={t('workflows.step.commentKey')} className="flex-1">
          <input
            type="text"
            value={step.commentKey}
            onChange={(e) => update({ commentKey: e.target.value })}
            placeholder="begruendung"
            className={monoCls}
          />
        </Field>
      </div>
      <div className="flex items-end gap-2">
        <Field label={t('workflows.step.dueHours')} className="w-32">
          <input
            type="number"
            min={0}
            step={0.5}
            value={step.dueHours}
            onChange={(e) => update({ dueHours: e.target.value })}
            placeholder="48"
            className={inputCls}
          />
        </Field>
        <label className="flex items-center gap-1.5 pb-1.5 text-xs text-gray-600 dark:text-gray-300">
          <input
            type="checkbox"
            checked={step.notStarter}
            onChange={(e) => update({ notStarter: e.target.checked })}
            className="h-3.5 w-3.5 accent-blue-600"
          />
          {t('workflows.step.notStarter')}
        </label>
      </div>
      {Number(step.dueHours) > 0 && (
        <p className="text-xs text-gray-400 dark:text-gray-500">{t('workflows.step.dueHint')}</p>
      )}
    </div>
  );
}
