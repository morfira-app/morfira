import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../../lib/api-client.js';
import GegenstueckVerweis from '../../verwaltung/GegenstueckVerweis.js';
import type { CorePrivacyResult, CorePrivacySetup } from './types.js';
import { verbindungsName } from '../connections/verbindungs-name.js';

const LAGE_KLASSE: Record<CorePrivacySetup['lage'], string> = {
  local: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
  protected: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
  unprotected: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
  unknown: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
};

/**
 * “Über Morfira Core” (about Morfira Core) in the “KI-Verbrauch” tab (Core ADR-052): Apps
 * classifies Core as local — what Core passes on to a cloud model, Core protects
 * itself. Here, per setup, it shows whether it leaves the house and how it is protected; an unprotected
 * one or one with allowed files stands out. Settings only, never contents.
 */
export default function AiCorePrivacy() {
  const { t } = useTranslation();
  const { data, isLoading } = useQuery({
    queryKey: ['admin-ai-usage-core-privacy'],
    queryFn: () =>
      api.get<{ data: CorePrivacyResult }>('/api/admin/operations/ai-usage/core-privacy'),
    select: (r) => r.data,
    refetchInterval: 300_000,
  });

  return (
    <section
      className="space-y-3 rounded-lg border border-edge bg-surface p-4"
      data-testid="ai-core-privacy"
    >
      <h3 className="text-sm font-semibold text-content">{t('aiUsage.corePrivacy.title')}</h3>
      <p className="text-sm text-content-muted">{t('aiUsage.corePrivacy.intro')}</p>
      {/* The classification is set on the model in Core — here it is only shown. */}
      {data?.kind !== 'no-core' && <GegenstueckVerweis paar="datenschutz" von="instanz" />}
      {isLoading || !data ? (
        <p className="text-sm text-content-faint">{t('common.loading')}</p>
      ) : data.kind === 'no-core' ? (
        <p className="text-sm text-content-muted">{t('aiUsage.corePrivacy.noCore')}</p>
      ) : data.kind === 'unreachable' ? (
        <p role="status" className="text-sm text-amber-700 dark:text-amber-300">
          {t('aiUsage.corePrivacy.unreachable', {
            connection: verbindungsName(t, data.connection),
            reason: data.reason,
          })}
        </p>
      ) : data.kind === 'outdated' ? (
        <p role="status" className="text-sm text-amber-700 dark:text-amber-300">
          {t('aiUsage.corePrivacy.outdated', { connection: verbindungsName(t, data.connection) })}
        </p>
      ) : data.kind !== 'ok' || !Array.isArray(data.setups) ? (
        // A response this view does not know does not topple the tab — and claims nothing.
        <p className="text-sm text-content-faint">{t('aiUsage.corePrivacy.unknownAnswer')}</p>
      ) : data.setups.length === 0 ? (
        <p className="text-sm text-content-muted">{t('aiUsage.corePrivacy.noSetups')}</p>
      ) : (
        <>
          {data.setups.some((s) => s.lage === 'unprotected') && (
            <p
              role="alert"
              className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900 dark:border-red-800 dark:bg-red-950/30 dark:text-red-200"
            >
              {t('aiUsage.corePrivacy.unprotectedAlert')}
            </p>
          )}
          <ul className="divide-y divide-edge">
            {data.setups.map((s) => (
              <li
                key={s.slug}
                className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-sm"
                data-testid="ai-core-privacy-setup"
              >
                <span className="text-content-strong">
                  {s.slug}{' '}
                  <span className="text-xs text-content-faint">
                    {t('aiUsage.corePrivacy.models', {
                      list: s.models.join(', ') || '—',
                    })}
                    {s.partial ? ` · ${t('aiUsage.corePrivacy.partial')}` : ''}
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-1">
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${LAGE_KLASSE[s.lage]}`}
                  >
                    {t(`aiUsage.corePrivacy.lage_${s.lage}`)}
                  </span>
                  {s.filesAllowed && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                      {t('aiUsage.corePrivacy.filesAllowed')}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-content-faint">
            {t('aiUsage.corePrivacy.modelsLine', {
              list: data.models
                .map(
                  (m) =>
                    `${m.name}: ${t(`aiUsage.corePrivacy.where_${m.dataLocation}`)}${
                      m.dataLocation === 'external'
                        ? `, ${t(`aiUsage.corePrivacy.action_${m.piiAction}`)}, ${t(`aiUsage.corePrivacy.files_${m.fileAction}`)}`
                        : ''
                    }`
                )
                .join(' · '),
            })}
          </p>
          <p className="text-xs text-content-faint">{t('aiUsage.corePrivacy.where')}</p>
        </>
      )}
    </section>
  );
}
