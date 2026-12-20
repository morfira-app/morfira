import type { SecretProviderType } from '@morfira/zod-schemas';
import type { SecretProvider } from './types.js';

/**
 * Provider registry (plugin architecture, analogous to the connector driver and element registry).
 * A new secret source is data: enum value (`secretProviderTypeSchema`) + provider
 * registered here — **no** special case in the calling service (coding rule 15e).
 */
const providers = new Map<SecretProviderType, SecretProvider>();

export function registerSecretProvider(type: SecretProviderType, provider: SecretProvider): void {
  providers.set(type, provider);
}

export function getSecretProvider(type: SecretProviderType): SecretProvider | undefined {
  return providers.get(type);
}
