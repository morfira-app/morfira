import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../lib/api-client.js';
import AdminPageShell from './AdminPageShell.js';
import AiCostSettings from './ai-usage/AiCostSettings.js';
import type { AiUsageOverview } from './ai-usage/types.js';

/**
 * “Preise” (prices) tab in “KI & Wissen › KI-Modelle” (ADR 0462):
 * instance currency, exchange rates and the price list per connection and model (`ai_price`, ADR 0182)
 * — next to the connections and models whose prices they are. Until ADR 0462 a section in
 * “Betrieb › KI-Verbrauch”.
 *
 * Separable, because the upkeep of usage only reads two hints: which currencies accumulate without a
 * rate and which models run without a price. Both come from the same view
 * (`/api/admin/operations/ai-usage`, the same cache entry as the “KI-Verbrauch” tab); the usage
 * page itself points here.
 *
 * The prices in Core (per model, per 1k tokens) are on the model under “Modelle im Core” — two
 * price lists remain until phase 3 merges the costs (E3 b).
 */
export default function AdminKiPreise() {
  const { t } = useTranslation();
  const { data } = useQuery({
    queryKey: ['admin-ai-usage'],
    queryFn: () => api.get<{ data: AiUsageOverview }>('/api/admin/operations/ai-usage'),
    select: (r) => r.data,
  });
  return (
    <AdminPageShell scope="instance" intro={t('kiModelle.preiseIntro')}>
      <AiCostSettings
        missingRates={data?.missingRates ?? []}
        modelSuggestions={modellVorschlaege(data)}
      />
    </AdminPageShell>
  );
}

/**
 * Model identifiers for the price form: first those that still run without a price today — a price
 * is needed for exactly those. Only ones with a connection (`@…`); an existing name without a prefix
 * would not be a valid reference.
 */
export function modellVorschlaege(data: AiUsageOverview | undefined): string[] {
  const modelle = [...(data?.byModel ?? [])].sort(
    (a, b) => b.sourceTokens.none - a.sourceTokens.none
  );
  return modelle.map((b) => b.key).filter((k) => k.startsWith('@'));
}
