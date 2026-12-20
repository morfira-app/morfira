import { useTranslation } from 'react-i18next';
import { Field, monoCls, type WorkflowStepFieldsProps } from './shared.js';

/** Shared fields of the types transform/aggregate/validate (one component, several registry entries). */
export default function TransformSteps({ step, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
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
        <Field label={t('actions.step.resultKey')} className="flex-1">
          <input
            type="text"
            value={step.resultKey}
            onChange={(e) => update({ resultKey: e.target.value })}
            placeholder={step.type === 'validate' ? 'errors' : 'rows'}
            className={monoCls}
          />
        </Field>
        {step.type === 'aggregate' && (
          <Field label={t('actions.step.groupBy')} className="flex-1">
            <input
              type="text"
              value={step.groupBy}
              onChange={(e) => update({ groupBy: e.target.value })}
              placeholder={t('actions.step.groupByPlaceholder')}
              className={monoCls}
            />
          </Field>
        )}
      </div>
      {step.type === 'validate' ? (
        <Field label={t('actions.step.validateRules')}>
          <textarea
            value={step.rules}
            onChange={(e) => update({ rules: e.target.value })}
            rows={4}
            placeholder={'[{ "field": "email", "check": "regex", "pattern": "^[^@]+@[^@]+$" }]'}
            className={`${monoCls} resize-y`}
          />
        </Field>
      ) : (
        <Field label={t('actions.step.operations')}>
          <textarea
            value={step.operations}
            onChange={(e) => update({ operations: e.target.value })}
            rows={4}
            placeholder={
              step.type === 'aggregate'
                ? '[{ "op": "sum", "field": "amount", "resultField": "total" }]'
                : '[{ "op": "filter", "field": "status", "operator": "==", "value": "open" }]'
            }
            className={`${monoCls} resize-y`}
          />
        </Field>
      )}
    </>
  );
}
