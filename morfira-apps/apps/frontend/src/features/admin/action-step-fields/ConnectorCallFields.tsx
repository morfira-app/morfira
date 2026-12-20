import ConnectorCallForm from '../ConnectorCallForm.js';
import type { ActionStepFieldsProps } from './shared.js';

/**
 * Fields of the `connector_call` step (backend: `steps-io.ts`, ADR 0440) — the app's connectors
 * and the instance-wide ones that are granted for it.
 */
export default function ConnectorCallFields({ step, appId, update }: ActionStepFieldsProps) {
  return (
    <ConnectorCallForm
      appId={appId}
      value={{
        httpConnectorId: step.httpConnectorId,
        operation: step.operation,
        operationParams: step.operationParams,
        resultKey: step.resultKey,
      }}
      onChange={update}
    />
  );
}
