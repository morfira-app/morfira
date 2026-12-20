import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../../lib/api-client.js';
import {
  Field,
  Hint,
  inputCls,
  monoCls,
  type ActionStepFieldsProps,
  type NamedOption,
} from './shared.js';

/**
 * Shared fields of the orchestration steps `invoke_action`/`for_each`/`try`
 * (backend: `steps-orchestration.ts`) — all three call a sub-action.
 */
export default function OrchestrationSteps({ step, appId, update }: ActionStepFieldsProps) {
  const { t } = useTranslation();
  const { data: actions } = useQuery({
    queryKey: ['admin-actions', appId],
    queryFn: () => api.get<{ data: NamedOption[] }>(`/api/admin/apps/${appId}/actions`),
    select: (r) => r.data,
  });

  const actionPicker = (
    <Field label={t('actions.step.subAction')}>
      <select
        value={step.actionId}
        onChange={(e) => update({ actionId: e.target.value })}
        className={inputCls}
      >
        <option value="">{t('actions.step.subActionSelect')}</option>
        {(actions ?? []).map((a) => (
          <option key={a.id} value={String(a.id)}>
            {a.name}
          </option>
        ))}
      </select>
    </Field>
  );

  if (step.type === 'try') {
    return (
      <>
        {actionPicker}
        <Field label={t('actions.step.errorKey')}>
          <input
            type="text"
            value={step.errorKey}
            onChange={(e) => update({ errorKey: e.target.value })}
            placeholder="error"
            className={monoCls}
          />
        </Field>
        <Hint>{t('actions.step.tryHint')}</Hint>
      </>
    );
  }

  if (step.type === 'for_each') {
    return (
      <>
        <div className="flex gap-2">
          <Field label={t('actions.step.sourceKey')} className="flex-1">
            <input
              type="text"
              value={step.sourceKey}
              onChange={(e) => update({ sourceKey: e.target.value })}
              placeholder="rows"
              className={monoCls}
            />
          </Field>
          <Field label={t('actions.step.itemVar')} className="flex-1">
            <input
              type="text"
              value={step.itemVar}
              onChange={(e) => update({ itemVar: e.target.value })}
              placeholder="item"
              className={monoCls}
            />
          </Field>
        </div>
        {actionPicker}
        <Field label={t('actions.step.resultKeyOptional')}>
          <input
            type="text"
            value={step.resultKey}
            onChange={(e) => update({ resultKey: e.target.value })}
            className={monoCls}
          />
        </Field>
        <div className="flex gap-2">
          <label className="flex items-end gap-2 pb-1.5 text-sm text-gray-600 dark:text-gray-300">
            <input
              type="checkbox"
              checked={step.onItemError === 'collect'}
              onChange={(e) => update({ onItemError: e.target.checked ? 'collect' : 'abort' })}
            />
            {t('actions.step.collectFailedRows')}
          </label>
          {step.onItemError === 'collect' && (
            <Field label={t('actions.step.failedRowsKey')} className="flex-1">
              <input
                type="text"
                value={step.errorKey}
                onChange={(e) => update({ errorKey: e.target.value })}
                placeholder="failed"
                className={monoCls}
              />
            </Field>
          )}
        </div>
        <Hint>
          {step.onItemError === 'collect'
            ? t('actions.step.collectFailedRowsHint')
            : t('actions.step.forEachHint')}
        </Hint>
      </>
    );
  }

  return (
    <>
      {actionPicker}
      <Field label={t('actions.step.resultKeyOptional')}>
        <input
          type="text"
          value={step.resultKey}
          onChange={(e) => update({ resultKey: e.target.value })}
          className={monoCls}
        />
      </Field>
      <Hint>{t('actions.step.invokeHint')}</Hint>
    </>
  );
}
