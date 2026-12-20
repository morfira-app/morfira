import { useQuery } from '@tanstack/react-query';

import { api } from '../../lib/api-client.js';

/**
 * The root of the instance's own CA (ADR 0584) — query and shape, shared by the operations check and the notice.
 * Deliberately a separate, lightweight module: the notice pulls in the report renderer for the QR code,
 * and the operations check should not.
 */
export interface WurzelAuskunft {
  adresse: string | null;
  interneCa: boolean;
  ausgeliefert: boolean;
  passtZurKette: boolean;
  fingerabdruck: string | null;
  fingerabdruckSha1: string | null;
  name: string | null;
  gueltigBis: string | null;
  gemerkt: { fingerabdruck: string; seit: string; bestaetigtVon: string | null } | null;
  bestaetigt: boolean;
}

export const WURZEL_KEY = ['betriebs-check', 'wurzelzertifikat'] as const;
export const AUSHANG_PFAD = '/admin/aushang/wurzelzertifikat';

export function useWurzel(enabled = true) {
  return useQuery({
    queryKey: WURZEL_KEY,
    queryFn: () => api.get<{ data: WurzelAuskunft }>('/api/admin/operations/wurzelzertifikat'),
    select: (r) => r.data,
    enabled,
    retry: false,
  });
}
