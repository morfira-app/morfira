import { useTranslation } from 'react-i18next';
import type { Application } from '@morfira/types';

import { ERROR_MODES } from './action-steps.js';
import type { EditableWorkflowStep } from './workflow-steps.js';
import { ModelSelect } from './ModelSelect.js';
import { workflowStepFieldRegistry } from './workflow-step-fields/index.js';
import { Field, inputCls } from './workflow-step-fields/shared.js';

/** Workflow AI steps with per-function model choice (empty ⇒ instance-wide default model). */
const AI_WF_STEP_TYPES = [
  'ai_completion',
  'ai_condition',
  'ai_classify',
  'ai_extract',
  'ai_summarize',
  'ai_vision_extract',
  'council',
];

interface Props {
  step: EditableWorkflowStep;
  apps: Application[];
  update: (patch: Partial<EditableWorkflowStep>) => void;
}

/**
 * Right-panel property editor for a single workflow step: common name field, the type-specific
 * fields resolved from the workflow-step-fields registry (one component per step type — no
 * type branch left in this file), and the shared model/onError footer. The step type is fixed
 * at palette-add time, so no type switcher is rendered.
 */
export function WorkflowStepFields({ step, apps, update }: Props) {
  const { t } = useTranslation();
  const TypeFields = workflowStepFieldRegistry[step.type];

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

      {TypeFields && <TypeFields step={step} apps={apps} update={update} />}

      {/* Log line for users (ADR 0416) — every step can have one. */}
      <Field label={t('workflows.step.logText')}>
        <input
          type="text"
          value={step.logText}
          onChange={(e) => update({ logText: e.target.value })}
          placeholder={t('workflows.step.logTextPlaceholder')}
          className={inputCls}
        />
      </Field>

      {AI_WF_STEP_TYPES.includes(step.type) && (
        <Field label={t('ai.stepModel')}>
          <ModelSelect value={step.model} onChange={(v) => update({ model: v })} />
        </Field>
      )}

      <div className="flex gap-2 pt-1 border-t border-gray-100 dark:border-gray-700">
        <Field label={t('actions.step.onError')} className="flex-1">
          <select
            value={step.onError}
            onChange={(e) => update({ onError: e.target.value as EditableWorkflowStep['onError'] })}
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
