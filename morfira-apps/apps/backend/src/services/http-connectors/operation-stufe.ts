import type { ConnectorCallLookup } from '@morfira/builder-shared';
import {
  deskriptorFundstellen,
  httpConnectorConfigSchema,
  stufenGrund,
  type ConnectorOperation,
  type ConnectorOperationLookup,
} from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';

/**
 * Connector and operation for the **risk level** of an action and the “without approval” note
 * (ADR 0446) — as a run of the app would load them **now**: the app's own connectors and the
 * instance-wide ones with a grant for it (without app: all instance-wide ones; the same view as
 * `loadHttpConnector` + `assertConnectorUsable`).
 *
 * It is read on every evaluation, not when the action is saved: an operation may afterwards have been
 * changed from `read` to `write`, a connector may have been disabled. The **whole** descriptor is
 * checked as on loading (`httpConnectorConfigSchema`): one that fails the schema — for example with a
 * method overrider in the default headers (ADR 0444 § 10) — cannot be determined for the level and is
 * therefore strict (review M1 on ADR 0446); a run does not load it anyway.
 */

interface SichtbarerConnector {
  name: string;
  isActive: boolean;
  operations: ConnectorOperation[];
  defaultHeaders?: Record<string, string> | undefined;
  baseUrl: string;
  /** The descriptor fails the schema: the fields (follow-up acceptance for ADR 0446) — otherwise absent. */
  ungueltig?: string;
}

/** The connectors that a run of the app would load — together with validated operations. */
export async function sichtbareConnectoren(
  appId: number | null
): Promise<Map<number, SichtbarerConnector>> {
  const { rows } = await pool.query<{
    id: number;
    app_id: number | null;
    name: string;
    config: unknown;
    is_active: boolean;
    freigegeben: boolean;
  }>(
    `SELECT c.id, c.app_id, c.name, c.config, c.is_active,
            ($1::int IS NULL OR EXISTS (
               SELECT 1 FROM app.application_connector_grant g
                WHERE g.app_id = $1 AND g.http_connector_id = c.id)) AS freigegeben
       FROM app.application_http_connector c
      WHERE c.app_id = $1 OR c.app_id IS NULL`,
    [appId]
  );
  const sichtbar = new Map<number, SichtbarerConnector>();
  for (const r of rows ?? []) {
    if (r.app_id === null && r.freigegeben !== true) continue;
    if (r.app_id !== null && r.app_id !== appId) continue;
    const parsed = httpConnectorConfigSchema.safeParse(r.config);
    // Invalid: included, but without operations and with the fields on which the schema fails —
    // the level is then called `invalid` and names them (strict as before, but with a reason).
    if (!parsed.success) {
      sichtbar.set(r.id, {
        name: r.name,
        isActive: r.is_active,
        operations: [],
        baseUrl: '',
        ungueltig: deskriptorFundstellen(parsed.error.issues),
      });
      continue;
    }
    sichtbar.set(r.id, {
      name: r.name,
      isActive: r.is_active,
      operations: parsed.data.operations ?? [],
      defaultHeaders: parsed.data.defaultHeaders,
      baseUrl: parsed.data.baseUrl,
    });
  }
  return sichtbar;
}

/** Lookup for `deriveActionRisk` (ADR 0446). */
export async function operationenFuerStufe(
  appId: number | null
): Promise<ConnectorOperationLookup> {
  const sichtbar = await sichtbareConnectoren(appId);
  return (id, key) => {
    const c = sichtbar.get(id);
    if (!c) return undefined;
    return {
      isActive: c.isActive,
      operation: c.operations.find((o) => o.key === key),
      defaultHeaders: c.defaultHeaders,
      baseUrl: c.baseUrl,
      ...(c.ungueltig !== undefined ? { ungueltig: c.ungueltig } : {}),
    };
  };
}

/**
 * Lookup for the “without approval” note in `check_app` (ADR 0446) — the same shape as in the
 * Problems panel: per operation `aussenwirkung` to `stufenGrund`.
 */
export async function connectorCallLookupFuerApp(
  appId: number | null
): Promise<ConnectorCallLookup> {
  const sichtbar = await sichtbareConnectoren(appId);
  return (id) => {
    const c = sichtbar.get(id);
    // An invalid descriptor: not loadable as before — the panel reports it as missing.
    if (!c || c.ungueltig !== undefined) return null;
    return {
      name: c.name,
      isActive: c.isActive,
      operations: c.operations.map((o) => ({
        ...o,
        aussenwirkung: stufenGrund({
          isActive: c.isActive,
          operation: o,
          defaultHeaders: c.defaultHeaders,
          baseUrl: c.baseUrl,
        }),
      })),
    };
  };
}
