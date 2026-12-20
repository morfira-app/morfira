/** Options passed to a secret provider — `appId` scopes DB-backed (app-local) secrets. */
export interface SecretResolveOpts {
  appId?: number;
}

/**
 * A secret provider resolves a logical `key` to its plaintext value at runtime. Providers are
 * registered in the provider-registry (Plugin-Architektur, analog Connector-Treiber): a new
 * secret source is a new provider, never a `switch` in the consuming service.
 */
export interface SecretProvider {
  resolve(key: string, opts: SecretResolveOpts): Promise<string | undefined>;
}
