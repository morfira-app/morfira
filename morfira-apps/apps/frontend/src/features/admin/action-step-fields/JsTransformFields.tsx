import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../../lib/api-client.js';
import { Field, Hint, monoCls, type ActionStepFieldsProps } from './shared.js';

interface JsFunctionSummary {
  name: string;
  description: string | null;
  is_active: boolean;
}

/**
 * Fields of the `js_transform` step (ADR 0068). The function is **selected**, not typed: it
 * is a stored, checked artifact (administration under “Bausteine → Rechenvorschriften”),
 * and a selection prevents the typo that would otherwise only be noticed at runtime.
 *
 * Deliberately **no** code field here. The code lives in the administration, where it can be tested —
 * an inline field in the step would be the path that audit finding S-01 describes (unchecked code
 * freshly generated on every run).
 */
export default function JsTransformFields({ step, appId, update }: ActionStepFieldsProps) {
  const { t } = useTranslation();

  // `appId` comes from the props contract of the step fields — the builder already knows its app.
  // Its own slug resolution would be a second truth about the same question.
  const { data: functions = [] } = useQuery({
    queryKey: ['js-functions', appId],
    queryFn: () => api.get<{ data: JsFunctionSummary[] }>(`/api/admin/apps/${appId}/js-functions`),
    select: (r) => r.data,
  });

  const known = functions.some((f) => f.name === step.fn);

  return (
    <>
      <Field label={t('actions.step.jsFn')}>
        <select
          value={step.fn}
          onChange={(e) => update({ fn: e.target.value })}
          className={monoCls}
        >
          <option value="">{t('actions.step.jsFnPlaceholder')}</option>
          {/* An already set but unknown name stays visible — otherwise it would silently vanish
              from the form and the step would be broken on the next save. */}
          {step.fn && !known && (
            <option value={step.fn}>{t('actions.step.jsFnUnknown', { name: step.fn })}</option>
          )}
          {functions.map((f) => (
            <option key={f.name} value={f.name}>
              {f.name}
              {f.is_active ? '' : ` (${t('actions.step.jsFnInactive')})`}
            </option>
          ))}
        </select>
        <Hint>{t('actions.step.jsFnHint')}</Hint>
      </Field>

      <Field label={t('actions.step.jsInput')}>
        <input
          type="text"
          value={step.jsInput}
          onChange={(e) => update({ jsInput: e.target.value })}
          placeholder="${vars.zeile}"
          className={monoCls}
        />
        <Hint>{t('actions.step.jsInputHint')}</Hint>
      </Field>

      <Field label={t('actions.step.resultKey')}>
        <input
          type="text"
          value={step.resultKey}
          onChange={(e) => update({ resultKey: e.target.value })}
          className={monoCls}
        />
        <Hint>{t('actions.step.jsResultHint')}</Hint>
      </Field>

      <Field label={t('actions.step.jsFailOnError')}>
        <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
          <input
            type="checkbox"
            checked={step.jsFailOnError}
            onChange={(e) => update({ jsFailOnError: e.target.checked })}
            className="rounded border-gray-300 dark:border-gray-600 text-blue-600 focus:ring-blue-400"
          />
          {t('actions.step.jsFailOnErrorLabel')}
        </label>
        <Hint>{t('actions.step.jsFailOnErrorHint')}</Hint>
      </Field>
    </>
  );
}
