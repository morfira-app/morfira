import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../lib/format-locale.js';

import { api } from '../../lib/api-client.js';
import AdminPageShell from './AdminPageShell.js';
import { AppKiStandards } from './AppKiStandards.js';
import { LlmGrantsSection } from './LlmGrantsSection.js';
import { EditGloballyLink, SectionHeader } from './connections/section-parts.js';
import { useConnectionScope } from './connections/scope.js';

type Status =
  | 'erlaubt'
  | 'standard'
  | 'laufzeit'
  | 'nicht-freigegeben'
  | 'verbindung-fehlt'
  | 'verbindung-inaktiv';

export interface KiUebersicht {
  stellen: Array<{
    ort: 'seite' | 'fragment' | 'aktion' | 'bericht' | 'app-standard';
    ortName: string;
    ortId: number | null;
    ortSlug?: string;
    typ: string;
    modell: string | null;
    wirksam: string | null;
    status: Status;
  }>;
  freigaben: Array<{ connectionSlug: string; model: string | null; genutzt: boolean }>;
  kontingent: Array<{
    id: number;
    scope: string;
    limitTokens: number;
    usedTokens: number;
    ratio: number;
    state: string;
    enforce: boolean;
    active: boolean;
  }>;
}

const STATUS_FARBE: Record<Status, string> = {
  erlaubt: 'text-emerald-700 dark:text-emerald-400',
  standard: 'text-content-muted',
  laufzeit: 'text-content-muted',
  'nicht-freigegeben': 'text-red-600 dark:text-red-400',
  'verbindung-fehlt': 'text-red-600 dark:text-red-400',
  'verbindung-inaktiv': 'text-amber-700 dark:text-amber-300',
};

/**
 * **Diese App › KI** (this app › AI) (ADR 0471) — the AI from an app's point of view, in
 * one place: **what it may do** (default AI + grants, read only; granting happens in the instance's
 * matrix, ADR 0468), **how it uses it** (the app's model defaults, ADR 0470), **where it uses it**
 * (every place with the runtime's verdict, plus unused grants) and **how much it may**
 * (the quota that applies to it). Only the instance creates connections (ADR 0469); the
 * build assistant is in the panel (E6).
 */
export default function AdminAppKi() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const scope = useConnectionScope();
  const appId = scope.appId;
  const { data } = useQuery({
    queryKey: ['ki-nutzung', appId],
    queryFn: () => api.get<{ data: KiUebersicht }>(`/api/admin/apps/${appId}/ki-nutzung`),
    select: (r) => r.data,
    enabled: scope.ready && appId !== null,
  });

  if (!scope.ready || appId === null) {
    return <p className="text-sm text-content-faint">{t('common.loading')}</p>;
  }
  const ortText = (s: KiUebersicht['stellen'][number]) =>
    s.ort === 'app-standard'
      ? t('appKi.ort.app-standard')
      : t('appKi.ortMitName', { ort: t(`appKi.ort.${s.ort}`), name: s.ortName });
  const typText = (s: KiUebersicht['stellen'][number]) =>
    s.ort === 'app-standard'
      ? s.typ === 'default'
        ? t('ai.defaultModel')
        : t(`ai.fn.${s.typ}`)
      : s.typ;
  const ungenutzt = (data?.freigaben ?? []).filter((f) => !f.genutzt);

  return (
    <AdminPageShell scope="app" intro={t('appKi.intro')}>
      <div className="space-y-10">
        <LlmGrantsSection appId={appId} />

        <section>
          <SectionHeader title={t('kiStandards.titel')} subtitle={t('kiStandards.untertitel')} />
          <AppKiStandards appId={appId} />
          <p className="mt-2 text-xs">
            <EditGloballyLink
              tab="llm"
              testid="model-standards-instance"
              label={t('llm.modelsEditAtInstance')}
            />
          </p>
        </section>

        <section data-testid="app-ki-nutzung">
          <SectionHeader title={t('appKi.nutzungTitel')} subtitle={t('appKi.nutzungUntertitel')} />
          {(data?.stellen ?? []).length === 0 ? (
            <p className="text-sm text-content-faint">{t('appKi.keineNutzung')}</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-edge text-left text-content-muted">
                  <th className="py-1.5">{t('appKi.spalteOrt')}</th>
                  <th className="py-1.5">{t('appKi.spalteArt')}</th>
                  <th className="py-1.5">{t('appKi.spalteModell')}</th>
                  <th className="py-1.5">{t('appKi.spalteStatus')}</th>
                </tr>
              </thead>
              <tbody>
                {data!.stellen.map((s, i) => (
                  <tr key={i} className="border-b border-edge align-top">
                    <td className="py-1.5">{ortText(s)}</td>
                    <td className="py-1.5 text-xs text-content-muted">{typText(s)}</td>
                    <td className="py-1.5 font-mono text-xs">
                      {s.wirksam ?? (
                        <span className="text-content-faint">{t('appKi.ohneModell')}</span>
                      )}
                    </td>
                    <td
                      className={`py-1.5 text-xs ${STATUS_FARBE[s.status]}`}
                      data-testid={`app-ki-nutzung-status-${i}`}
                    >
                      {t(`appKi.status.${s.status}`)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {ungenutzt.length > 0 && (
            <p className="mt-3 text-xs text-content-muted" data-testid="app-ki-ungenutzt">
              {t('appKi.ungenutzt')}{' '}
              <span className="font-mono">
                {ungenutzt.map((f) => `@${f.connectionSlug}/${f.model ?? '*'}`).join(' · ')}
              </span>
            </p>
          )}
        </section>

        <section data-testid="app-ki-kontingent">
          <SectionHeader
            title={t('appKi.kontingentTitel')}
            subtitle={t('appKi.kontingentUntertitel')}
          />
          {(data?.kontingent ?? []).length === 0 ? (
            <p className="text-sm text-content-faint">{t('appKi.keinKontingent')}</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {data!.kontingent.map((k) => (
                <li key={k.id} className={k.active ? '' : 'text-content-faint'}>
                  {t(`appKi.kontingentBereich.${k.scope === 'app' ? 'app' : 'instanz'}`)}:{' '}
                  {t('appKi.kontingentStand', {
                    used: k.usedTokens.toLocaleString(locale),
                    limit: k.limitTokens.toLocaleString(locale),
                    pct: Math.round(k.ratio * 100),
                  })}
                  {!k.enforce && ` · ${t('appKi.nurWarnung')}`}
                  {!k.active && ` · ${t('common.inactive')}`}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs">
            <Link
              to="/admin-global/operations"
              search={{ tab: 'ai-usage' }}
              className="text-blue-600 hover:underline dark:text-blue-400"
              data-testid="app-ki-kontingent-pflegen"
            >
              {t('appKi.kontingentPflegen')}
            </Link>
          </p>
        </section>
      </div>
    </AdminPageShell>
  );
}
