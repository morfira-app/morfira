import { useTranslation } from 'react-i18next';

import { ModelSelect } from '../ModelSelect.js';
import { useHttpConnectors } from '../use-http-connectors.js';
import { Field, Hint, inputCls, monoCls, type ActionStepFieldsProps } from './shared.js';

/** Fields of the `knowledge_check` step — the check run of the content gardener (ADR 0347). */
export default function KnowledgeCheckFields({ step, appId, update }: ActionStepFieldsProps) {
  const { t } = useTranslation();
  const { data: alleConnectoren = [] } = useHttpConnectors(appId);
  // Disabled ones are in the list (the problems panel names them), but they are not offered.
  const connectorOptions = alleConnectoren.filter((c) => c.isActive);
  return (
    <>
      <div className="flex gap-2">
        <Field label={t('actions.step.knowledgeConnector')} className="flex-1">
          <select
            value={step.httpConnectorId}
            onChange={(e) => update({ httpConnectorId: e.target.value })}
            className={inputCls}
          >
            <option value="">{t('actions.step.httpConnectorNone')}</option>
            {connectorOptions.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.isGlobal ? `${c.name} (${t('actions.step.httpConnectorGlobal')})` : c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('actions.step.knowledgeCollection')} className="flex-1">
          <input
            type="text"
            value={step.collection}
            onChange={(e) => update({ collection: e.target.value })}
            placeholder="${app.COLLECTION}"
            className={monoCls}
          />
        </Field>
      </div>
      <div className="flex gap-2">
        <Field label={t('actions.step.knowledgeLimit')} className="w-40">
          <input
            type="number"
            min={1}
            max={20}
            value={step.checkLimit}
            onChange={(e) => update({ checkLimit: e.target.value })}
            className={monoCls}
          />
        </Field>
        <Field label={t('actions.step.resultKey')} className="flex-1">
          <input
            type="text"
            value={step.resultKey}
            onChange={(e) => update({ resultKey: e.target.value })}
            placeholder="pruefung"
            className={monoCls}
          />
        </Field>
      </div>
      <Field label={t('ai.stepModel')}>
        <ModelSelect value={step.model} onChange={(v) => update({ model: v })} appId={appId} />
      </Field>
      <Hint>{t('actions.step.knowledgeHint')}</Hint>
    </>
  );
}
