import type { AuthProvider } from './types.js';

/**
 * Auth provider registry (G3, plugin architecture analogous to the connector/secrets/LLM registry).
 * A new identity source is data: `registerAuthProvider(type, provider)` + env selection
 * via `AUTH_PROVIDER` — no `if (provider === …)` in the router or in `requireAuth`.
 *
 * **Several providers at once:** `AUTH_PROVIDER` is a **comma-separated list** (e.g.
 * `local,oidc` or `ldap,oidc`) — so an instance can offer, say, a local admin fallback **plus**
 * SSO. A single value (the normal case) remains a list of length 1.
 */
const providers = new Map<string, AuthProvider>();

export function registerAuthProvider(type: string, provider: AuthProvider): void {
  providers.set(type, provider);
}

export function getAuthProvider(type: string): AuthProvider | undefined {
  return providers.get(type);
}

/** Active provider types in order — data/env, default `['local']` (dev login, never in production). */
export function activeAuthProviderTypes(): string[] {
  const raw = process.env['AUTH_PROVIDER'];
  if (!raw) return ['local'];
  const types = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return types.length > 0 ? types : ['local'];
}

/** Active, **registered** providers (unknown types are skipped). */
export function getActiveAuthProviders(): Array<{ type: string; provider: AuthProvider }> {
  return activeAuthProviderTypes()
    .map((type) => ({ type, provider: providers.get(type) }))
    .filter((e): e is { type: string; provider: AuthProvider } => e.provider !== undefined);
}

/** First active provider type (backward compatibility for single-provider callers). */
export function activeAuthProviderType(): string {
  return activeAuthProviderTypes()[0] ?? 'local';
}

export function getActiveAuthProvider(): AuthProvider | undefined {
  return providers.get(activeAuthProviderType());
}
