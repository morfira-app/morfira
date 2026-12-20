import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { HttpConnectorConfig } from '@morfira/zod-schemas';

import { api } from '../../lib/api-client.js';

/**
 * The sentence for the follow-up question **before** restoring an app version (ADR 0442): if the
 * app has REST APIs with a connected account, restoring can end the connection. Empty if there is
 * none. Inherited global connectors do not count — restoring does not touch them.
 */
export function useKontoRueckfrage(appId: number | null): string {
  const { t } = useTranslation();
  const { data } = useQuery({
    queryKey: ['admin-http-connectors', appId, 'konto-rueckfrage'],
    queryFn: () =>
      api.get<{ data: Array<{ name: string; config: HttpConnectorConfig; is_global?: boolean }> }>(
        `/api/admin/apps/${appId}/http-connectors`
      ),
    select: (r) =>
      r.data
        .filter((c) => !c.is_global && c.config?.auth?.kind === 'oauth2_user')
        .map((c) => c.name),
    enabled: appId !== null,
  });
  return data && data.length > 0 ? t('restoreOAuth.vorher', { names: data.join(', ') }) : '';
}
