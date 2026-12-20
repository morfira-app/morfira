import { useTranslation } from 'react-i18next';

import { Field, Hint, monoCls, type ActionStepFieldsProps } from './shared.js';

/** Placeholder and hint text per type — the structure (source/target + JSON rules) is identical. */
const VARIANTS = {
  transform: {
    resultKey: 'rows',
    label: 'actions.step.operations',
    rows: 'operations',
    placeholder: '[{ "op": "filter", "field": "status", "operator": "==", "value": "open" }]',
    hint: 'actions.step.transformHint',
  },
  aggregate: {
    resultKey: 'summary',
    label: 'actions.step.operations',
    rows: 'operations',
    placeholder: '[{ "op": "sum", "field": "amount", "resultField": "total" }]',
    hint: 'actions.step.aggregateHint',
  },
  validate: {
    resultKey: 'errors',
    label: 'actions.step.validateRules',
    rows: 'rules',
    placeholder:
      '[{ "field": "email", "check": "regex", "pattern": "^[^@]+@[^@]+$", "message": "Ungültig" }]',
    hint: 'actions.step.validateHint',
  },
} as const;

/**
 * Shared fields of the data shapers `transform`/`aggregate`/`validate` (backend: `steps.ts`):
 * source/target keys plus a JSON rule set — only label, placeholder and the
 * edited field differ, `aggregate` additionally has `groupBy`.
 */
export default function TransformSteps({ step, update }: ActionStepFieldsProps) {
  const { t } = useTranslation();
  const variant = VARIANTS[step.type as keyof typeof VARIANTS] ?? VARIANTS.transform;
  const isAggregate = step.type === 'aggregate';
  const ruleValue = variant.rows === 'rules' ? step.rules : step.operations;
  const setRules = (v: string) =>
    update(variant.rows === 'rules' ? { rules: v } : { operations: v });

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
            placeholder={variant.resultKey}
            className={monoCls}
          />
        </Field>
        {isAggregate && (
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
      <Field label={t(variant.label)}>
        <textarea
          value={ruleValue}
          onChange={(e) => setRules(e.target.value)}
          rows={4}
          placeholder={variant.placeholder}
          className={`${monoCls} resize-y`}
        />
      </Field>
      <Hint>{t(variant.hint)}</Hint>
    </>
  );
}
