import { useTranslation } from 'react-i18next';
import { solverEngines } from '@morfira/zod-schemas';

import { Field, Hint, inputCls, monoCls, type ActionStepFieldsProps } from './shared.js';
import SolverPromptBox from '../solver/SolverPromptBox.js';

/**
 * Fields of the `solve` step in the action (ADR 0148).
 *
 * Without a target app: an action runs in the context of its own app, and the model belongs there.
 *
 * **The engine selection shows all planned methods**, even those that run as a job. Hiding
 * them here would be more convenient and misleading: the builder should see that they exist —
 * and on saving get the sentence that points to the workflow. An action cannot
 * wait (no `waiting`/`resume` in the action engine), a workflow can.
 */
export default function SolveFields({ step, appId, update }: ActionStepFieldsProps) {
  const { t } = useTranslation();

  return (
    <>
      <div className="flex gap-2">
        <Field label={t('solve.model')} className="flex-1">
          <input
            type="text"
            value={step.solverModel}
            onChange={(e) => update({ solverModel: e.target.value })}
            placeholder="schichtplan"
            className={monoCls}
          />
        </Field>
        <Field label={t('solve.engine')} className="flex-1">
          <select
            value={step.solverEngine}
            onChange={(e) => update({ solverEngine: e.target.value })}
            className={inputCls}
          >
            <option value="">{t('solve.engineDefault')}</option>
            {solverEngines.map((e) => (
              <option key={e} value={e}>
                {e}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('actions.step.resultKey')} className="flex-1">
          <input
            type="text"
            value={step.resultKey}
            onChange={(e) => update({ resultKey: e.target.value })}
            placeholder="plan"
            className={monoCls}
          />
        </Field>
      </div>

      <Field label={t('solve.values')}>
        <input
          type="text"
          value={step.solverValues}
          onChange={(e) => update({ solverValues: e.target.value })}
          placeholder="${vars.problem}"
          className={monoCls}
        />
      </Field>
      <Hint>{t('solve.valuesHint')}</Hint>

      <div className="flex gap-2">
        <Field label={t('solve.timeBudget')} className="flex-1">
          <input
            type="number"
            value={step.solverTimeBudget}
            onChange={(e) => update({ solverTimeBudget: e.target.value })}
            className={inputCls}
          />
        </Field>
        <Field label={t('solve.seed')} className="flex-1">
          <input
            type="number"
            value={step.solverSeed}
            onChange={(e) => update({ solverSeed: e.target.value })}
            className={inputCls}
          />
        </Field>
      </div>

      <SolverPromptBox appId={appId} model={step.solverModel} />

      <Field label={t('solve.inheritFrom')}>
        <input
          type="text"
          value={step.solverInheritFrom}
          onChange={(e) => update({ solverInheritFrom: e.target.value })}
          placeholder="${vars.stufe1}"
          className={monoCls}
        />
      </Field>

      {step.solverInheritFrom !== '' && (
        <div className="flex gap-2">
          <Field label={t('solve.inheritMode')} className="flex-1">
            <select
              value={step.solverInheritMode}
              onChange={(e) => update({ solverInheritMode: e.target.value })}
              className={inputCls}
            >
              <option value="warmstart">{t('solve.inherit.warmstart')}</option>
              <option value="lexicographic">{t('solve.inherit.lexicographic')}</option>
              <option value="fix">{t('solve.inherit.fix')}</option>
            </select>
          </Field>
          {step.solverInheritMode === 'lexicographic' && (
            <Field label={t('solve.inheritTolerance')} className="flex-1">
              <input
                type="number"
                step="0.01"
                min="0"
                max="1"
                value={step.solverInheritTolerance}
                onChange={(e) => update({ solverInheritTolerance: e.target.value })}
                placeholder="0.98"
                className={inputCls}
              />
            </Field>
          )}
        </div>
      )}

      <Field label={t('solve.onInfeasible')}>
        <select
          value={step.solverOnInfeasible}
          onChange={(e) => update({ solverOnInfeasible: e.target.value })}
          className={inputCls}
        >
          <option value="abort">{t('solve.infeasible.abort')}</option>
          <option value="explain">{t('solve.infeasible.explain')}</option>
          <option value="continue">{t('solve.infeasible.continue')}</option>
        </select>
      </Field>

      <label className="flex items-center gap-1.5 text-xs text-content-muted">
        <input
          type="checkbox"
          checked={step.solverFailOnInvalidValues}
          onChange={(e) => update({ solverFailOnInvalidValues: e.target.checked })}
        />
        {t('solve.failOnInvalidValues')}
      </label>
    </>
  );
}
