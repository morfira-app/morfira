import { useMemo } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import type { ConnectorCallLookup } from '@morfira/builder-shared';
import {
  connectorOperationsSchema,
  deskriptorFundstellen,
  httpConnectorConfigSchema,
  stufenGrund,
  type ConnectorOperation,
  type ConnectorOperationLookup,
} from '@morfira/zod-schemas';

import { api } from '../../lib/api-client.js';

/**
 * The HTTP connectors that a send step can target: those of the app **and** the
 * instance-wide ones (the route delivers both, global first).
 *
 * Without `appId` — the case of the cross-app workflow — only the instance-wide ones come back. That is
 * the same view the server has when executing: pretending an app membership to show more
 * choice would offer a choice that fails at runtime.
 */
export interface HttpConnectorOption {
  id: number;
  name: string;
  isGlobal: boolean;
  /** Switched on? An `http_request` only offers switched-on ones; the panel names switched-off ones. */
  isActive: boolean;
  /** The connector's operations (ADR 0439) — for `connector_call` and the problems panel. */
  operations: ConnectorOperation[];
  /**
   * What the level needs from the connector itself (ADR 0446, review M1): does the descriptor pass the
   * schema? Default header lines and base URL travel with every call.
   */
  stufe?: {
    gueltig: boolean;
    /** Invalid: the fields on which the schema fails (follow-up acceptance for ADR 0446). */
    ungueltig?: string | undefined;
    defaultHeaders?: Record<string, string> | undefined;
    baseUrl?: string | undefined;
  };
}

interface ConnectorRow {
  id: number;
  name: string;
  is_global?: boolean;
  is_active?: boolean;
  config?: { operations?: unknown } | null;
}

/** The part of the descriptor that the level needs — invalid means “not determinable”. */
export function stufeAus(config: unknown): NonNullable<HttpConnectorOption['stufe']> {
  const parsed = httpConnectorConfigSchema.safeParse(config);
  return parsed.success
    ? { gueltig: true, defaultHeaders: parsed.data.defaultHeaders, baseUrl: parsed.data.baseUrl }
    : { gueltig: false, ungueltig: deskriptorFundstellen(parsed.error.issues) };
}

/** The operations from the saved descriptor — invalid ones count as none. */
export function connectorOperationsOf(config: { operations?: unknown } | null | undefined) {
  const parsed = connectorOperationsSchema.safeParse(config?.operations ?? []);
  return parsed.success ? parsed.data : [];
}

/** Query of an app's connectors (or the instance-wide ones) — shared by hook and linter. */
function httpConnectorsQuery(appId: number | undefined) {
  const scope = appId ? `apps/${appId}` : 'global';
  return {
    queryKey: ['admin-http-connectors', scope],
    queryFn: () => api.get<{ data: ConnectorRow[] }>(`/api/admin/${scope}/http-connectors`),
    select: (res: { data: ConnectorRow[] }): HttpConnectorOption[] =>
      res.data.map((row) => ({
        id: row.id,
        name: row.name,
        isGlobal: row.is_global === true,
        isActive: row.is_active !== false,
        operations: connectorOperationsOf(row.config),
        stufe: stufeAus(row.config),
      })),
    staleTime: 60_000,
  };
}

export function useHttpConnectors(appId?: number | undefined) {
  return useQuery(httpConnectorsQuery(appId));
}

/**
 * For the “Probleme” (problems) panel (ADR 0440): how does a `connector_call` node see its connector?
 * `scopeOf` names per node the app whose connectors it sees (action: its app; workflow: the
 * target app, otherwise only instance-wide). While a list is loading, the connector is unknown
 * (`undefined` — report nothing); loaded and not among them means “does not exist” (`null`).
 */
export function useConnectorCallLookup(
  scopes: Array<number | undefined>,
  scopeOf: (node: Record<string, unknown>) => number | undefined
): ConnectorCallLookup {
  const distinct = [...new Set(scopes.map((s) => s ?? 0))];
  const results = useQueries({ queries: distinct.map((s) => httpConnectorsQuery(s || undefined)) });
  const byScope = new Map(distinct.map((s, i) => [s, results[i]?.data]));
  return (id, node) => {
    const list = byScope.get(scopeOf(node) ?? 0);
    if (!list) return undefined;
    const c = list.find((x) => x.id === id);
    return c
      ? {
          name: c.name,
          // The effect per operation after the one decision (ADR 0446) — the panel distinguishes
          // by whether a step acts outward without approval.
          operations: c.operations.map((o) => ({
            ...o,
            aussenwirkung: c.stufe?.gueltig
              ? stufenGrund({
                  isActive: c.isActive,
                  operation: o,
                  defaultHeaders: c.stufe.defaultHeaders,
                  baseUrl: c.stufe.baseUrl,
                })
              : c.stufe
                ? 'invalid'
                : 'unknown',
          })),
          isActive: c.isActive,
          ...(c.stufe && !c.stufe.gueltig ? { ungueltig: c.stufe.ungueltig } : {}),
        }
      : null;
  };
}

/**
 * Connector and operation of a `connector_call` for the risk level in the action editor (ADR 0446) —
 * the same view as the server (`operationenFuerStufe`): the app's connectors and the
 * shared instance-wide ones. While the list is loading, `undefined` — then every call counts strictly.
 */
export function useOperationenFuerStufe(
  appId: number | undefined
): ConnectorOperationLookup | undefined {
  const { data } = useHttpConnectors(appId);
  return useMemo(() => {
    if (!data) return undefined;
    const byId = new Map(data.map((c) => [c.id, c]));
    return (id, key) => {
      const c = byId.get(id);
      if (!c) return undefined;
      // Invalid: `invalid` with the fields instead of just “not determinable”.
      if (c.stufe && !c.stufe.gueltig) {
        return { isActive: c.isActive, operation: undefined, ungueltig: c.stufe.ungueltig ?? '?' };
      }
      if (!c.stufe) return undefined;
      return {
        isActive: c.isActive,
        operation: c.operations.find((o) => o.key === key),
        defaultHeaders: c.stufe.defaultHeaders,
        baseUrl: c.stufe.baseUrl,
      };
    };
  }, [data]);
}
