import { useTranslation } from 'react-i18next';

import { ERROR_MODES, type EditableStep } from './action-steps.js';
import { actionStepFieldRegistry } from './action-step-fields/index.js';
import { Field, inputCls, type ConnectorOption } from './action-step-fields/shared.js';

export type { ConnectorOption } from './action-step-fields/shared.js';

interface Props {
  step: EditableStep;
  appId: number;
  connectors: ConnectorOption[];
  update: (patch: Partial<EditableStep>) => void;
}

/**
 * Right-panel property editor for a single action step: common name field, the type-specific fields
 * resolved from the action-step-fields registry (one component per step type — kein Typ-Zweig mehr
 * in dieser Datei, Regel 15a) and the on-error handling. The step type itself is fixed at
 * palette-add time (page-builder paradigm), so there is no type switcher.
 */
export function ActionStepFields({ step, appId, connectors, update }: Props) {
  const { t } = useTranslation();
  const TypeFields = actionStepFieldRegistry[step.type];

  return (
    <div className="space-y-3">
      <Field label={t('actions.step.namePlaceholder')}>
        <input
          type="text"
          value={step.name}
          onChange={(e) => update({ name: e.target.value })}
          className={inputCls}
        />
      </Field>

      {TypeFields && (
        <TypeFields step={step} appId={appId} connectors={connectors} update={update} />
      )}

      <div className="flex gap-2 pt-1 border-t border-gray-100 dark:border-gray-700">
        <Field label={t('actions.step.onError')} className="flex-1">
          <select
            value={step.onError}
            onChange={(e) => update({ onError: e.target.value as EditableStep['onError'] })}
            className={inputCls}
          >
            {ERROR_MODES.map((m) => (
              <option key={m} value={m}>
                {t(`actions.errorMode.${m}`)}
              </option>
            ))}
          </select>
        </Field>
        {step.onError === 'retry' && (
          <Field label={t('actions.step.retryMax')} className="w-28">
            <input
              type="number"
              value={step.retryMax}
              onChange={(e) => update({ retryMax: e.target.value })}
              placeholder="3"
              className={inputCls}
            />
          </Field>
        )}
      </div>
    </div>
  );
}
