import type { ConnectorType } from '@morfira/zod-schemas';
import type { ConnectorDriver } from './types.js';

/**
 * Driver registry (plugin architecture, like the element and action step registries). A new
 * external DB type is data: enum value (`@morfira/zod-schemas` `connectorTypeSchema`) +
 * driver registered here — **no** special case in the connector service.
 */
const drivers = new Map<ConnectorType, ConnectorDriver>();

export function registerDriver(type: ConnectorType, driver: ConnectorDriver): void {
  drivers.set(type, driver);
}

export function getDriver(type: ConnectorType): ConnectorDriver | undefined {
  return drivers.get(type);
}
