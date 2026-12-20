import { useTranslation } from 'react-i18next';

import ConnectorCallForm from '../ConnectorCallForm.js';
import { Field, inputCls, type WorkflowStepFieldsProps } from './shared.js';

/**
 * Fields of the `connector_call` workflow step (ADR 0440). The target app determines which connectors
 * the step sees — without it only the instance-wide ones, as when executing.
 */
export default function ConnectorCallFields({ step, apps, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('workflows.step.targetApp')}>
        <select
          value={step.targetAppId}
          onChange={(e) =>
            update({ targetAppId: e.target.value, httpConnectorId: '', operation: '' })
          }
          className={inputCls}
        >
          <option value="">{t('actions.step.httpConnectorGlobalOnly')}</option>
          {apps.map((a) => (
            <option key={a.id} value={String(a.id)}>
              {a.name}
            </option>
          ))}
        </select>
      </Field>
      <ConnectorCallForm
        appId={step.targetAppId ? Number(step.targetAppId) : undefined}
        value={{
          httpConnectorId: step.httpConnectorId,
          operation: step.operation,
          operationParams: step.operationParams,
          resultKey: step.resultKey,
        }}
        onChange={update}
      />
    </>
  );
}
