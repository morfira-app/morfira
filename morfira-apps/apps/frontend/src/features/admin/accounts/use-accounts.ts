import { useQuery } from '@tanstack/react-query';

import { api } from '../../../lib/api-client.js';

/** A local user account, as `GET /api/admin/konten` returns it (ADR 0280) — without the hash. */
export interface Account {
  id: number;
  login: string;
  displayName: string | null;
  /** Person or shared device (ADR 0328). */
  kind: 'person' | 'geraet';
  /** Does the person have a PIN for devices? */
  hasPin: boolean;
  /** Is a second factor in force for this account (ADR 0616)? */
  hasTotp?: boolean;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  locked: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  passwordChangedAt: string | null;
  createdBy: string | null;
  createdAt: string;
}

export const ACCOUNTS_QUERY_KEY = ['admin-accounts'] as const;

/**
 * The accounts of the instance. Only global admins may read them — whoever else asks (an app admin in the
 * roles tab) turns the query off with `enabled`, instead of collecting a 403.
 */
export function useAccounts(enabled = true) {
  return useQuery({
    queryKey: ACCOUNTS_QUERY_KEY,
    queryFn: () => api.get<{ data: Account[] }>('/api/admin/konten'),
    select: (r) => r.data,
    enabled,
    retry: false,
  });
}

/** Is this the account of the signed-in user? Upper/lower case does not count for the login name. */
export function isOwnAccount(account: Pick<Account, 'login'>, username: string | undefined) {
  return !!username && account.login.toLowerCase() === username.toLowerCase();
}
