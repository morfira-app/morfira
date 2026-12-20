import type { ConnectorType, ConnectorConfig } from '@morfira/zod-schemas';

/** A connector row loaded from the DB, enriched with the resolved password (never persisted). */
export interface ConnectorRecord {
  id: number;
  /** Owning app — `null` means "global", i.e. usable by every app (migration 107). */
  appId: number | null;
  type: ConnectorType;
  config: ConnectorConfig;
  /** Resolved from the connector's `secret_ref` via the secrets provider at query time. */
  password?: string;
}

/**
 * A driver executes a parameterized read query against one external DB type. Drivers are
 * registered in the driver-registry (Plugin-Architektur) — a new DB type is a new driver,
 * never a `switch` in the connector service.
 */
export interface ConnectorDriver {
  query(connector: ConnectorRecord, sqlText: string, values: unknown[]): Promise<unknown[]>;
}
