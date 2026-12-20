import { z } from 'zod';

/**
 * External connectors (phase 9). Connection metadata of an external data source.
 * **No password** in the schema/in the DB — it is resolved at runtime via `secretRef` (secrets provider
 * seam, G1): a scheme-prefixed ref `env:KEY` | `db:KEY` (no prefix = `env`,
 * backward compatible with the earlier `secretEnvKey`). New DB types are data (enum + registered
 * driver), not a special case.
 *
 * `remote` (Agentic Low Code, stage C / AL6 — connector variant of the `remote_call` step) is the
 * out-of-process driver: instead of addressing a DB directly, it delegates the (checked read-only)
 * SQL via a stable HTTP contract to an operator-provided service. `config.host`/
 * `port`/`ssl` (https↔http) yield the service base URL, `config.options.path` (default `/query`)
 * the endpoint; `database`/`user` travel structured in the request body, the bearer token via
 * `secretRef` (secrets seam). Process boundary = security boundary (`assertPluginUrl` SSRF guard).
 */

export const connectorTypeSchema = z.enum([
  'postgres',
  'mssql',
  'mysql',
  'mariadb',
  // Postgres wire-compatible — share the postgres driver (like mariadb the mysql driver):
  // own enum value only so that SQL dialect/UI treat them as a deliberate choice, no new dependency.
  'cockroachdb',
  'redshift',
  'yugabytedb',
  'timescaledb',
  'remote',
]);
export type ConnectorType = z.infer<typeof connectorTypeSchema>;

export const connectorConfigSchema = z.object({
  host: z.string().min(1),
  port: z.number().int().positive().max(65535).optional(),
  database: z.string().min(1),
  user: z.string().optional(),
  ssl: z.boolean().optional(),
  /** Verify server certificate (default true) — `false` is an explicit, deliberate opt-out. */
  sslRejectUnauthorized: z.boolean().optional(),
  /** Optional CA certificate (PEM) for private CAs — public part, not a secret. */
  sslCaCert: z.string().optional(),
  /**
   * SQL dialect behind a `remote` connector (ADR 0205). For all other types it follows from the
   * type; any database can stand behind a service — without a value Postgres applies.
   */
  dialect: z.enum(['postgres', 'mysql', 'mssql']).optional(),
  options: z.record(z.unknown()).optional(),
});
export type ConnectorConfig = z.infer<typeof connectorConfigSchema>;

export const createConnectorSchema = z.object({
  name: z.string().min(1).max(100),
  type: connectorTypeSchema,
  config: connectorConfigSchema,
  secretRef: z.string().optional(),
});
export type CreateConnectorInput = z.infer<typeof createConnectorSchema>;

export const updateConnectorSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  type: connectorTypeSchema.optional(),
  config: connectorConfigSchema.optional(),
  secretRef: z.string().optional(),
  isActive: z.boolean().optional(),
});
export type UpdateConnectorInput = z.infer<typeof updateConnectorSchema>;
