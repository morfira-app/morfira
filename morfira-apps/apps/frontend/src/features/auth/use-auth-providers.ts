import { useQuery } from '@tanstack/react-query';
import { applyLocalePreferences } from '../../lib/locale-preferences.js';

export interface AuthProviderInfo {
  type: string;
  label: string;
  passwordLogin: boolean;
  redirectLogin: boolean;
}

/**
 * The active sign-in methods (G3 multi-provider): one entry per provider from `AUTH_PROVIDER`. The
 * sign-in page renders from it, the account administration uses it to check whether account
 * sign-in is switched on at all (ADR 0280).
 *
 * A public endpoint, queried **before** sign-in — hence a plain `fetch` instead of
 * the `api` client, which brings session headers and 401 sign-out with it.
 */
export function useAuthProviders() {
  return useQuery<AuthProviderInfo[]>({
    queryKey: ['auth-providers'],
    queryFn: async () => {
      const res = await fetch('/api/auth/providers');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as {
        data: { providers: AuthProviderInfo[]; defaultLocale?: string };
      };
      // The instance default language (ADR 0589) — known before anyone signs in; it applies only
      // if neither this browser's choice nor its language is supported.
      if (body.data.defaultLocale) applyLocalePreferences({ default: body.data.defaultLocale });
      return body.data.providers;
    },
    staleTime: Infinity,
    retry: false,
  });
}

/**
 * Which password method is preselected as long as nobody chooses: local accounts before the dev login
 * (ADR 0280). In typical dev operation `local,konten` everyone would otherwise sign in by accident with the
 * shared dev password instead of their own account.
 */
export function preferredCredentialProvider(providers: AuthProviderInfo[]): string {
  const credential = providers.filter((p) => p.passwordLogin);
  return (credential.find((p) => p.type === 'konten') ?? credential[0])?.type ?? '';
}
