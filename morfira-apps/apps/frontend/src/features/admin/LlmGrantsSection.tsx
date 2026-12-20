import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../lib/format-locale.js';

import { api } from '../../lib/api-client.js';
import { EditGloballyLink } from './connections/section-parts.js';
import { verbindungsName } from './connections/verbindungs-name.js';

interface LlmGrant {
  id: number;
  /** `null` = all models of the connection. */
  model: string | null;
  erteiltVon: string | null;
  erteiltAm: string | null;
}

interface LlmGrantConnection {
  slug: string;
  name: string;
  isActive: boolean;
  isStandard: boolean;
  grants: LlmGrant[];
}

interface LlmGrantsData {
  standard: { connectionSlug: string | null; models: string[] };
  connections: LlmGrantConnection[];
}

/**
 * Section “Globale KI-Verbindungen” (global AI connections) in the “Datenzugriff” tab —
 * **read-only** (ADR 0468): what AI this app may use is decided by the operator in the matrix
 * “KI & Wissen › KI-Modelle › Freigaben”; here is shown what applies, and the way there. The
 * instance's default AI is used by every app without a grant (ADR 0223); every further model of an
 * instance-wide AI connection — also a Core setup — only after the grant, otherwise the
 * runtime rejects the call and the editors' model selection does not offer it.
 */
export function LlmGrantsSection({ appId }: { appId: number }) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const { data } = useQuery({
    queryKey: ['llm-grants', appId],
    queryFn: () => api.get<{ data: LlmGrantsData }>(`/api/admin/apps/${appId}/llm-grants`),
    select: (r) => r.data,
  });

  const erteilt = (g: LlmGrant) =>
    `${g.erteiltVon ?? '—'} · ${g.erteiltAm ? new Date(g.erteiltAm).toLocaleString(locale) : ''}`;
  const connections = data?.connections ?? [];
  const standardModels = data?.standard.models ?? [];

  return (
    <section className="mt-8" data-testid="llm-grants-lesend">
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-content">{t('llmGrants.title')}</h2>
        <EditGloballyLink
          tab="llm-grants"
          testid="llm-grants-matrix"
          label={t('llmGrants.editInMatrix')}
        />
      </div>
      <p className="text-xs text-content-faint mb-2">{t('llmGrants.intro')}</p>
      <p className="text-xs text-content-muted mb-3">
        {t('llmGrants.standard')}{' '}
        <span className="font-mono">
          {[
            ...(data?.standard.connectionSlug
              ? [t('llmGrants.standardConnection', { slug: data.standard.connectionSlug })]
              : []),
            ...standardModels,
          ].join(' · ') || '—'}
        </span>
      </p>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-content-muted border-b border-edge">
            <th className="py-1.5">{t('llmGrants.connection')}</th>
            <th className="py-1.5">{t('llmGrants.scope')}</th>
            <th className="py-1.5">{t('schemaGrants.grantedBy')}</th>
          </tr>
        </thead>
        <tbody>
          {connections.length === 0 && (
            <tr>
              <td colSpan={3} className="py-3 text-content-faint">
                {t('llmGrants.none')}
              </td>
            </tr>
          )}
          {connections.map((c) => {
            const alle = c.grants.find((g) => g.model === null);
            const einzeln = c.grants.filter((g) => g.model !== null);
            return (
              <tr key={c.slug} className="border-b border-edge align-top">
                <td className="py-1.5">
                  {verbindungsName(t, c.name)}{' '}
                  <span className="text-xs font-mono text-content-faint">@{c.slug}</span>
                  {c.isStandard && (
                    <span className="ml-2 text-xs text-emerald-700 dark:text-emerald-400">
                      {t('llmGrants.standardBadge')}
                    </span>
                  )}
                  {!c.isActive && (
                    <span className="ml-2 text-xs text-content-faint">{t('common.inactive')}</span>
                  )}
                </td>
                <td className="py-1.5">
                  {alle ? (
                    <p>{t('llmGrants.allModels')}</p>
                  ) : einzeln.length === 0 ? (
                    <p className="text-content-faint">
                      {c.isStandard ? t('llmGrants.onlyStandard') : t('schemaGrants.notGranted')}
                    </p>
                  ) : null}
                  {einzeln.map((g) => (
                    <p key={g.id} className="font-mono text-xs">
                      {g.model}
                    </p>
                  ))}
                </td>
                <td className="py-1.5 text-content-muted text-xs">
                  {alle && <p>{erteilt(alle)}</p>}
                  {einzeln.map((g) => (
                    <p key={g.id}>{erteilt(g)}</p>
                  ))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
