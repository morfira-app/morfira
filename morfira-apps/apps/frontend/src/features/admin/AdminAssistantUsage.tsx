import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

import type { Application } from '@morfira/types';
import { api } from '../../lib/api-client.js';
import { useAuthStore } from '../../stores/auth-store.js';
import AdminPageShell from './AdminPageShell.js';
import { useFormatLocale } from '../../lib/format-locale.js';

interface UsageSummary {
  turns: number;
  answered: number;
  unanswered: number;
  inputTokens: number;
  outputTokens: number;
  avgDurationMs: number;
  topViews: Array<{ view: string; count: number }>;
  unansweredQuestions: Array<{ question: string; username: string; at: string }>;
}

/**
 * Usage of the user assistant (ADR 0102) — evidence **and** product signal.
 *
 * The metrics answer “what does it cost”; the list below answers the more useful question:
 * **which form is missing?** Every question without an answer is a hint at it. That turns the
 * worry “people ask instead of maintaining the app” (risk R6) into a feedback channel to
 * further development.
 *
 * Answered questions deliberately do **not** appear verbatim: The operator does not need them, and
 * nobody ordered reading along on all questions (R1).
 */
export function AdminAssistantUsage() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const params = useParams({ strict: false }) as { appSlug?: string };
  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    select: (r) => r.data,
    staleTime: 60_000,
  });
  const appId = apps?.find((a) => a.slug === params.appSlug)?.id;
  // Only a global admin maintains the rules (Operations → KI-Verbrauch) — only he gets the way there.
  const isAdmin = useAuthStore((s) => s.user?.isAdmin ?? false);

  const { data, isLoading } = useQuery({
    queryKey: ['admin-assistant-usage', appId],
    queryFn: () => api.get<{ data: UsageSummary }>(`/api/admin/apps/${appId}/assistant/usage`),
    select: (r) => r.data,
    enabled: appId !== undefined,
  });

  const kennzahlen: Array<{ label: string; value: string }> = data
    ? [
        { label: t('assistantAdmin.turns'), value: String(data.turns) },
        { label: t('assistantAdmin.answered'), value: String(data.answered) },
        { label: t('assistantAdmin.unanswered'), value: String(data.unanswered) },
        {
          label: t('assistantAdmin.tokens'),
          value: `${data.inputTokens.toLocaleString(locale)} / ${data.outputTokens.toLocaleString(locale)}`,
        },
        {
          label: t('assistantAdmin.avgDuration'),
          value: `${(data.avgDurationMs / 1000).toFixed(1)} s`,
        },
      ]
    : [];

  return (
    <AdminPageShell scope="app" intro={t('assistantAdmin.usageIntro')}>
      {/* The daily budget never was a field here, only a setting (ADR 0102); since ADR 0183
          it is a rule of the AI quota. Whoever looks for the limit here learns where it is. */}
      <p className="mb-4 text-xs text-content-subtle" data-testid="assistant-budget-hint">
        {t('assistantAdmin.budgetHint')}
        {isAdmin && (
          <>
            {' '}
            <Link
              to="/admin-global/operations"
              search={{ tab: 'ai-usage' }}
              className="text-blue-600 hover:underline dark:text-blue-400"
            >
              {t('assistantAdmin.budgetLink')}
            </Link>
          </>
        )}
      </p>
      {isLoading ? (
        <div className="h-24 animate-pulse rounded bg-surface-muted" />
      ) : !data || data.turns === 0 ? (
        <p className="text-sm text-content-muted">{t('assistantAdmin.noUsage')}</p>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {kennzahlen.map((k) => (
              <div key={k.label} className="rounded border border-edge px-2.5 py-2">
                <p className="text-[11px] text-content-subtle">{k.label}</p>
                <p className="text-sm font-semibold text-content">{k.value}</p>
              </div>
            ))}
          </div>

          {data.topViews.length > 0 && (
            <section className="space-y-1">
              <h2 className="text-sm font-semibold text-content">{t('assistantAdmin.topViews')}</h2>
              <ul className="space-y-0.5">
                {data.topViews.map((v) => (
                  <li key={v.view} className="flex justify-between text-xs text-content-muted">
                    <span className="font-mono">{v.view}</span>
                    <span>{v.count}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="space-y-1">
            <h2 className="text-sm font-semibold text-content">
              {t('assistantAdmin.openQuestions')}
            </h2>
            <p className="text-[11px] text-content-subtle">
              {t('assistantAdmin.openQuestionsHint')}
            </p>
            {data.unansweredQuestions.length === 0 ? (
              <p className="text-xs text-content-muted">{t('assistantAdmin.noOpenQuestions')}</p>
            ) : (
              <ul className="space-y-1">
                {data.unansweredQuestions.map((q, i) => (
                  <li key={i} className="rounded border border-edge px-2.5 py-1.5">
                    <p className="text-xs text-content">{q.question}</p>
                    <p className="text-[11px] text-content-subtle">
                      {q.username} · {new Date(q.at).toLocaleString(locale)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </AdminPageShell>
  );
}
