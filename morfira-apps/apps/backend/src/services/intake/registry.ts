import type { IntakeType } from '@morfira/zod-schemas';
import type { IntakeProvider } from './types.js';

/**
 * Intake provider registry (plugin architecture, like the connector/storage/auth registry). A new
 * input channel is data: enum value (`intakeTypeSchema`) + provider registered here — **no**
 * `switch` in the poller/service. Shipped: `imap`, `filesystem`, `webdav`.
 */
const providers = new Map<IntakeType, IntakeProvider>();

export function registerIntakeProvider(type: IntakeType, provider: IntakeProvider): void {
  providers.set(type, provider);
}

export function getIntakeProvider(type: IntakeType): IntakeProvider | undefined {
  return providers.get(type);
}
