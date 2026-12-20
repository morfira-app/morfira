import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ArrowRight, Check, Circle } from 'lucide-react';

import { api } from '../../lib/api-client.js';
import AdminPageShell from './AdminPageShell.js';
import { verbindungsName } from './connections/verbindungs-name.js';

export type SetupStepStatus = 'ok' | 'warn' | 'todo';

export interface SetupStep {
  key: 'llm' | 'identity' | 'embedder' | 'auth' | 'backup' | 'alerts' | 'firstApp' | 'wissen';
  status: SetupStepStatus;
  detail?: string;
  /** Finer cause (e.g. for the alarm recipient the same as in the operations check, ADR 0438). */
  grund?: string;
  href?: string;
}

export interface SetupStatus {
  steps: SetupStep[];
  openCount: number;
  complete: boolean;
}

/** Loads the setup status (admin-only endpoint). */
export function useSetupStatus(enabled = true) {
  return useQuery({
    queryKey: ['setup-status'],
    queryFn: () => api.get<{ data: SetupStatus }>('/api/admin/operations/setup'),
    select: (r) => r.data,
    enabled,
    staleTime: 60_000,
    // A non-admin gets 403 here — that is not an error that would need to be retried.
    retry: false,
  });
}

const ICONS: Record<SetupStepStatus, typeof Check> = {
  ok: Check,
  warn: AlertTriangle,
  todo: Circle,
};

const TONES: Record<SetupStepStatus, string> = {
  ok: 'text-emerald-600 dark:text-emerald-400',
  warn: 'text-amber-600 dark:text-amber-400',
  todo: 'text-content-faint',
};

/**
 * Setup (“Inbetriebnahme”) — the open setup steps as traffic-light cards.
 *
 * `scripts/install.sh` ended with terminal instructions (“seed the administration app”, “register
 * the local model”). Whoever opened the product afterward saw none of it. For the target segment
 * (mid-sized businesses without IT) an instruction that has scrolled once through a terminal is not
 * an instruction — it must be in the product for as long as it is open.
 *
 * Deliberately skippable: the list forces nothing, it only shows what is still pending. A `warn`
 * (e.g. an active dev login) does not count as an open item — in an evaluation environment that
 * is a deliberate choice and must not nag permanently.
 */
export function SetupChecklist() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data, isLoading, error } = useSetupStatus();

  if (isLoading) {
    return <p className="text-sm text-content-faint">{t('common.loading')}</p>;
  }
  if (error || !data) {
    return <p className="text-sm text-red-600 dark:text-red-400">{t('setup.loadError')}</p>;
  }

  return (
    <div className="space-y-4">
      <p className="text-xs text-content-subtle">
        {data.complete ? t('setup.allDone') : t('setup.openHint', { count: data.openCount })}
      </p>

      <ul className="space-y-2">
        {data.steps.map((step) => {
          const Icon = ICONS[step.status];
          return (
            <li key={step.key} className="flex items-start gap-3 rounded-lg border border-edge p-3">
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${TONES[step.status]}`} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-content">
                  {t(`setup.step.${step.key}.title`)}
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-content-subtle">
                  {t(
                    step.grund
                      ? [
                          `setup.step.${step.key}.${step.grund}`,
                          `setup.step.${step.key}.${step.status}`,
                        ]
                      : `setup.step.${step.key}.${step.status}`
                  )}
                </p>
                {step.detail && (
                  <p className="mt-1 break-words font-mono text-[11px] text-content-faint">
                    {verbindungsName(t, step.detail)}
                  </p>
                )}
              </div>
              {step.href && step.status !== 'ok' && (
                <button
                  onClick={() => void navigate({ to: step.href! })}
                  className="inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs font-medium text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40"
                >
                  {t('setup.goThere')}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** “Inbetriebnahme” tab in the operations bundle. The same list is available app-independently at `/setup`. */
export default function AdminSetup() {
  const { t } = useTranslation();
  return (
    <AdminPageShell scope="instance" intro={t('setup.intro')} width="wide">
      <SetupChecklist />
    </AdminPageShell>
  );
}
