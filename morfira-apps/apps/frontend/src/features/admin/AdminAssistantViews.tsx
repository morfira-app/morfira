import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, CircleSlash } from 'lucide-react';

import type { Application } from '@morfira/types';
import { api } from '../../lib/api-client.js';
import AdminPageShell from './AdminPageShell.js';

interface ViewCandidate {
  key: string;
  purpose?: string;
  fields: string[];
  page: { slug: string; title?: string };
  elementType: string;
  sourceType?: string;
  enabled: boolean;
  released: boolean;
  filterPushdown: boolean;
  inspection: { blockers: Array<{ code: string; tokens?: string[] }> };
}

/**
 * Release overview of the user assistant (ADR 0099/0102): **all** data sources of the app, not
 * only the released ones — with what stands in the way of a release.
 *
 * The editor shows the blockers per building block; here is the overall view. It answers the question
 * an operator really has: “What can my assistant do — and why not more?” And it is the
 * counter-check against the creeping erosion of releases.
 */
export function AdminAssistantViews() {
  const { t } = useTranslation();
  const params = useParams({ strict: false }) as { appSlug?: string };
  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    select: (r) => r.data,
    staleTime: 60_000,
  });
  const appId = apps?.find((a) => a.slug === params.appSlug)?.id;

  const { data: views, isLoading } = useQuery({
    queryKey: ['admin-assistant-views', appId],
    queryFn: () => api.get<{ data: ViewCandidate[] }>(`/api/admin/apps/${appId}/assistant/views`),
    select: (r) => r.data,
    enabled: appId !== undefined,
  });

  const released = views?.filter((v) => v.released) ?? [];
  const rest = views?.filter((v) => !v.released) ?? [];

  return (
    <AdminPageShell scope="app" intro={t('assistantAdmin.viewsIntro')}>
      {isLoading ? (
        <div className="space-y-1.5">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-9 animate-pulse rounded bg-surface-muted" />
          ))}
        </div>
      ) : (views?.length ?? 0) === 0 ? (
        <p className="text-sm text-content-muted">{t('assistantAdmin.noSources')}</p>
      ) : (
        <div className="space-y-4">
          <section className="space-y-1.5">
            <h2 className="text-sm font-semibold text-content">
              {t('assistantAdmin.released', { count: released.length })}
            </h2>
            {released.length === 0 && (
              <p className="text-xs text-content-muted">{t('assistantAdmin.noneReleased')}</p>
            )}
            {released.map((v) => (
              <div
                key={v.key}
                className="flex items-start gap-2 rounded border border-edge px-2.5 py-1.5"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-600 dark:text-green-400" />
                <div className="min-w-0">
                  <p className="font-mono text-xs text-content">{v.key}</p>
                  {v.purpose && <p className="text-xs text-content-muted">{v.purpose}</p>}
                  <p className="text-[11px] text-content-subtle">
                    {v.fields.join(', ')}
                    {!v.filterPushdown && ` · ${t('assistantAdmin.noPushdown')}`}
                  </p>
                </div>
              </div>
            ))}
          </section>

          <section className="space-y-1.5">
            <h2 className="text-sm font-semibold text-content">
              {t('assistantAdmin.notReleased', { count: rest.length })}
            </h2>
            {rest.map((v) => (
              <div
                key={v.key}
                className="flex items-start gap-2 rounded border border-edge px-2.5 py-1.5"
              >
                <CircleSlash className="mt-0.5 h-4 w-4 shrink-0 text-content-subtle" />
                <div className="min-w-0">
                  <p className="font-mono text-xs text-content">{v.key}</p>
                  <p className="text-[11px] text-content-subtle">
                    {v.elementType}
                    {v.sourceType ? ` · ${v.sourceType}` : ''}
                  </p>
                  {v.enabled && v.inspection.blockers.length > 0 && (
                    <ul className="mt-0.5 space-y-0.5">
                      {v.inspection.blockers.map((b) => (
                        <li key={b.code} className="text-[11px] text-amber-700 dark:text-amber-400">
                          {t(`editor.dataSource.assistant.blocker.${b.code}`)}
                          {b.tokens?.length ? ` (${b.tokens.join(', ')})` : ''}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ))}
          </section>
        </div>
      )}
    </AdminPageShell>
  );
}
