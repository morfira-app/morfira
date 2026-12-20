import { useTranslation } from 'react-i18next';

import { Field, inputCls, monoCls, type WorkflowStepFieldsProps } from './shared.js';

/**
 * Fields of the extensible steps `remote_call` and `js_transform` in the workflow.
 *
 * Until now they existed only in actions — and `remote_call` is the intended landing place for
 * everything that has to run **outside** the backend process (a browser service, a
 * special library, a third-party system with its own protocol). A workflow, the place for
 * time- and event-driven flows, got there only via a purpose-built intermediate action.
 *
 * The difference in the target app is intended: for `js_transform` it is **required** (the
 * code belongs to an app), for `remote_call` optional (it only resolves the service token with it).
 */
export default function PluggableSteps({ step, apps, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();

  const appPicker = (label: string) => (
    <Field label={label} className="flex-1">
      <select
        value={step.targetAppId}
        onChange={(e) => update({ targetAppId: e.target.value })}
        className={inputCls}
      >
        <option value="">{t('workflows.step.selectApp')}</option>
        {apps.map((a) => (
          <option key={a.id} value={String(a.id)}>
            {a.name}
          </option>
        ))}
      </select>
    </Field>
  );

  if (step.type === 'js_transform') {
    return (
      <>
        <div className="flex gap-2">
          {appPicker(t('workflows.step.targetApp'))}
          <Field label={t('actions.step.jsFn')} className="flex-1">
            <input
              type="text"
              value={step.fn}
              onChange={(e) => update({ fn: e.target.value })}
              placeholder="normalisiere_betraege"
              className={monoCls}
            />
          </Field>
          <Field label={t('actions.step.resultKey')} className="flex-1">
            <input
              type="text"
              value={step.resultKey}
              onChange={(e) => update({ resultKey: e.target.value })}
              placeholder="ergebnis"
              className={monoCls}
            />
          </Field>
        </div>
        <Field label={t('actions.step.jsInput')}>
          <textarea
            value={step.jsInput}
            onChange={(e) => update({ jsInput: e.target.value })}
            rows={2}
            placeholder="${vars.zeilen}"
            className={`${monoCls} resize-y`}
          />
        </Field>
        <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
          <input
            type="checkbox"
            checked={step.jsFailOnError}
            onChange={(e) => update({ jsFailOnError: e.target.checked })}
          />
          {t('actions.step.jsFailOnErrorLabel')}
        </label>
        <p className="text-xs text-gray-400 dark:text-gray-500">{t('actions.step.jsInputHint')}</p>
      </>
    );
  }

  return (
    <>
      <div className="flex gap-2">
        <Field label={t('actions.step.remoteStep')} className="flex-1">
          <input
            type="text"
            value={step.remoteStep}
            onChange={(e) => update({ remoteStep: e.target.value })}
            placeholder="browser_task"
            className={monoCls}
          />
        </Field>
        <Field label={t('actions.step.remoteSourceKey')} className="flex-1">
          <input
            type="text"
            value={step.sourceKey}
            onChange={(e) => update({ sourceKey: e.target.value })}
            className={monoCls}
          />
        </Field>
        <Field label={t('actions.step.resultKey')} className="flex-1">
          <input
            type="text"
            value={step.resultKey}
            onChange={(e) => update({ resultKey: e.target.value })}
            placeholder="ergebnis"
            className={monoCls}
          />
        </Field>
      </div>
      <div className="flex gap-2">
        {appPicker(t('workflows.step.targetAppOptional'))}
        <Field label={t('actions.step.wasmParams')} className="flex-1">
          <textarea
            value={step.macroParams}
            onChange={(e) => update({ macroParams: e.target.value })}
            rows={2}
            placeholder='{ "url": "${vars.seite}" }'
            className={`${monoCls} resize-y`}
          />
        </Field>
      </div>
      <p className="text-xs text-gray-400 dark:text-gray-500">{t('actions.step.remoteHint')}</p>
    </>
  );
}
