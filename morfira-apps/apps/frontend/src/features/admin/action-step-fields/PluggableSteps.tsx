import { useTranslation } from 'react-i18next';

import { Field, Hint, monoCls, type ActionStepFieldsProps } from './shared.js';

/**
 * Shared fields of the outsourcing steps `wasm_transform`/`remote_call` (backend: `steps-wasm.ts`
 * and `steps-remote.ts` respectively, ADR 0032): both hand `sourceKey` + JSON parameters to a named
 * third-party implementation and store its result under `resultKey` — only the origin of the
 * implementation differs (WASM module in the skill vs. out-of-process HTTP endpoint).
 */
export default function PluggableSteps({ step, update }: ActionStepFieldsProps) {
  const { t } = useTranslation();
  const isWasm = step.type === 'wasm_transform';

  return (
    <>
      <Field label={isWasm ? t('actions.step.wasmFn') : t('actions.step.remoteStep')}>
        <input
          type="text"
          value={isWasm ? step.fn : step.remoteStep}
          onChange={(e) => update(isWasm ? { fn: e.target.value } : { remoteStep: e.target.value })}
          placeholder={isWasm ? 'my-transform' : 'my-remote-step'}
          className={monoCls}
        />
      </Field>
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
            placeholder="result"
            className={monoCls}
          />
        </Field>
      </div>
      <Field label={t('actions.step.wasmParams')}>
        <textarea
          value={step.macroParams}
          onChange={(e) => update({ macroParams: e.target.value })}
          rows={3}
          placeholder={isWasm ? '{\n  "factor": "2"\n}' : '{\n  "address": "${vars.q}"\n}'}
          className={`${monoCls} resize-y`}
        />
      </Field>
      <Hint>{isWasm ? t('actions.step.wasmHint') : t('actions.step.remoteHint')}</Hint>
    </>
  );
}
