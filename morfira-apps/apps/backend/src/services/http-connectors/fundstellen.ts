import { findOperationSourceUsages, findOperationUsages } from './operation-refs.js';
import { findPollTriggerUsages } from '../workflows/abfrage/verweise.js';

/**
 * **All** places that a change to the operations of a connector would break (final round R3):
 * `connector_call` steps (ADR 0440), data sources (ADR 0443) and query triggers (ADR 0445). One
 * function for Administration and the assistant tool — before, `set_connector_operations` did not check
 * the triggers, while Administration did.
 */
export async function alleOperationsFundstellen(
  connector: { id: number; app_id: number | null; name: string; config: unknown },
  neueOperationen: unknown[]
) {
  const [schritte, quellen, trigger] = await Promise.all([
    findOperationUsages(connector, neueOperationen),
    findOperationSourceUsages(connector, neueOperationen),
    findPollTriggerUsages(connector, neueOperationen),
  ]);
  return [...schritte, ...quellen, ...trigger];
}
