import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ArrowRight, BookOpen, LayoutTemplate, Sparkles, SquarePen } from 'lucide-react';
import type { Application } from '@morfira/types';

import { api } from '../../lib/api-client.js';
import { appAnzeigeName } from '../shared/app-name.js';
import { useAuthStore } from '../../stores/auth-store.js';
import { AppFormModal } from '../admin/AppFormModal.js';
import { useSetupStatus } from '../admin/AdminSetup.js';
import { useBetriebsCheck } from '../admin/AdminBetriebsCheck.js';
import { AiAssistantPanel } from './AiAssistantPanel.js';
import { AppTile } from './AppSwitcherModes.js';
import { einstiegsDarstellung } from './fester-einstieg.js';

/**
 * The own area of the built-in parts with a fixed entry (ADR 0453 — Knowledge): **not** under “Alle
 * Apps” (All apps) but below it on its own, with the heading “Teil von Morfira” (Part of Morfira).
 * Knowledge is a tool of the users, not an app of the customer. Empty if the person may not open
 * Knowledge.
 */
function EinstiegsBereich({ einstiege }: { einstiege: readonly Application[] }) {
  const { t } = useTranslation();
  const karten = einstiege.flatMap((app) => {
    const d = einstiegsDarstellung(app.systemKey);
    return d ? [{ app, d }] : [];
  });
  if (karten.length === 0) return null;
  return (
    <section className="space-y-2" data-testid="start-feste-einstiege">
      <h2 className="text-xs font-semibold tracking-wide text-content-subtle uppercase">
        {t('einstieg.bereich')}
      </h2>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {karten.map(({ app, d }) => (
          <li key={app.id}>
            <Link
              to="/$appSlug"
              params={{ appSlug: app.slug }}
              data-testid={`start-fester-einstieg-${app.systemKey ?? app.slug}`}
              className="group flex items-center gap-3 rounded-xl border border-edge bg-surface p-4 transition-colors hover:border-blue-400 hover:bg-blue-50/40 dark:hover:border-blue-500 dark:hover:bg-blue-950/20"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gray-800 text-white dark:bg-gray-700">
                <d.icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-content-strong">
                  {t(d.titelKey)}
                </span>
                <span className="block text-xs text-content-subtle">{t(d.beschreibungKey)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Start screen without an open app.
 *
 * Before, there stood a sentence (“Noch keine App vorhanden”) and a button that led into the
 * **admin administration list** — so from the empty page into an administration tool. For someone
 * opening the platform for the first time, that was a dead end: they saw neither what Morfira can
 * do nor where to start.
 *
 * Now the three ways stand side by side as equals — take a template, have it described, start
 * empty. Deliberately no assistant that forces through steps: one user wants to get going, the
 * other first wants to see what there is.
 *
 * For non-admins (who may not create apps) there remains an honest explanation instead of a
 * collection of buttons that all run into a 403.
 */
export default function StartScreen({
  hasApps,
  apps,
  einstiege = [],
}: {
  /** Are there apps **of the customer**? Knowledge does not count (ADR 0453). */
  hasApps: boolean;
  /** The built-in parts with a fixed entry that the person may open (Knowledge, ADR 0453). */
  einstiege?: readonly Application[];
  /**
   * The app overview (`/?auswahl`, ADR 0352): since `/` opens the start app, it is the way to the
   * other apps where no selection stands beside it (mode `none`). Without it, the short notice
   * remains that one sees only while the redirect to the start app is still running.
   */
  apps?: readonly Application[];
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const isAdmin = useAuthStore((s) => s.user?.isAdmin ?? false);

  // `agent`: after creating, open the AI assistant with the fresh app.
  const [creating, setCreating] = useState<null | 'blank' | 'agent'>(null);
  const [agentApp, setAgentApp] = useState<Application | null>(null);

  // If the AI feature area is switched off for this instance (ADR 0034), the second way is dropped —
  // a card that leads into an empty panel is worse than one card fewer.
  const { data: features } = useQuery({
    queryKey: ['features'],
    queryFn: () => api.get<{ data: { ai: boolean } }>('/api/features'),
    select: (r) => r.data,
    staleTime: 60_000,
  });
  const aiEnabled = features?.ai ?? true;

  // Open setup steps (only admins see the endpoint). The notice also appears if apps already exist —
  // it does not hang on the first start but on “is something open”.
  const { data: setup } = useSetupStatus(isAdmin);

  /**
   * Banner for open setup steps. Deliberately a notice with a way there and **not** a forced
   * assistant: whoever only wants to look at the instance should not have to go through five
   * steps. Disappears by itself as soon as nothing is open any more.
   */
  const setupBanner =
    setup && setup.openCount > 0 ? (
      <div className="flex items-start justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 dark:border-amber-900/60 dark:bg-amber-950/30">
        <div className="min-w-0">
          <p className="text-sm font-medium text-amber-900 dark:text-amber-200">
            {t('setup.bannerTitle', { count: setup.openCount })}
          </p>
          <p className="mt-0.5 text-xs text-amber-800/80 dark:text-amber-300/80">
            {t('setup.bannerHint')}
          </p>
        </div>
        <button
          onClick={() => void navigate({ to: '/setup' })}
          className="shrink-0 rounded bg-amber-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-amber-700"
        >
          {t('setup.openSetup')}
        </button>
      </div>
    ) : null;

  // Open must-have items of the operations check (ADR 0376) — the setup list asks once, the check
  // asks permanently. Without this notice, an active dev login or an alert address to which no mail
  // ever arrives would stay as invisible as before in the server log.
  const { data: check } = useBetriebsCheck(isAdmin);
  const betriebsBanner =
    check && check.offenMuss > 0 ? (
      <div
        data-testid="betriebs-check-banner"
        className="flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-3 dark:border-red-900/60 dark:bg-red-950/30"
      >
        <div className="min-w-0">
          <p className="text-sm font-medium text-red-900 dark:text-red-200">
            {t('betriebsCheck.bannerTitle', { count: check.offenMuss })}
          </p>
          <p className="mt-0.5 text-xs text-red-800/80 dark:text-red-300/80">
            {t('betriebsCheck.bannerHint')}
          </p>
        </div>
        <button
          onClick={() =>
            void navigate({ to: '/admin-global/operations', search: { tab: 'check' } })
          }
          className="shrink-0 rounded bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700"
        >
          {t('betriebsCheck.bannerOpen')}
        </button>
      </div>
    ) : null;

  // There are already apps — then this is only the hint “select on the left” (plus open
  // setup steps, if any are pending).
  if (hasApps) {
    return (
      <div className="space-y-4">
        {betriebsBanner}
        {setupBanner}
        {apps ? (
          <div className="mx-auto max-w-4xl space-y-4">
            <h1 className="text-lg font-semibold text-content-strong">{t('start.appsTitle')}</h1>
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {apps.map((app) => (
                <li key={app.id}>
                  <Link
                    to="/$appSlug"
                    params={{ appSlug: app.slug }}
                    data-testid="start-app-kachel"
                    className="group flex items-center gap-3 rounded-xl border border-edge bg-surface p-4 transition-colors hover:border-blue-400 hover:bg-blue-50/40 dark:hover:border-blue-500 dark:hover:bg-blue-950/20"
                  >
                    <AppTile app={app} active />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-content-strong">
                        {appAnzeigeName(app, t)}
                      </span>
                      {typeof app.meta.description === 'string' && app.meta.description && (
                        <span className="block truncate text-xs text-content-subtle">
                          {app.meta.description}
                        </span>
                      )}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <EinstiegsBereich einstiege={einstiege} />
          </div>
        ) : (
          <div className="text-sm text-gray-400 dark:text-gray-500">{t('shell.selectApp')}</div>
        )}
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-xl space-y-3">
        <h1 className="text-lg font-semibold text-gray-800 dark:text-gray-100">
          {t('start.noAppsTitle')}
        </h1>
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('start.noAppsForUser')}</p>
        <EinstiegsBereich einstiege={einstiege} />
        <button
          onClick={() => void navigate({ to: '/help' })}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 hover:underline dark:text-blue-400"
        >
          <BookOpen className="h-4 w-4" />
          {t('start.browseHelp')}
        </button>
      </div>
    );
  }

  const onAppCreated = (app: Application) => {
    void qc.invalidateQueries({ queryKey: ['apps'] });
    void qc.invalidateQueries({ queryKey: ['admin-apps'] });
    if (creating === 'agent') {
      // The builder agent always works on a concrete app — therefore create first,
      // then open the panel with this app.
      setAgentApp(app);
      setCreating(null);
      return;
    }
    setCreating(null);
    void navigate({ to: '/$appSlug', params: { appSlug: app.slug } });
  };

  const cardClass =
    'group flex w-full flex-col items-start gap-2 rounded-xl border border-gray-200 bg-white p-5 text-left transition-colors hover:border-blue-400 hover:bg-blue-50/40 dark:border-gray-700 dark:bg-gray-800 dark:hover:border-blue-500 dark:hover:bg-blue-950/20';

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold text-gray-800 dark:text-gray-100">
          {t('start.title')}
        </h1>
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('start.subtitle')}</p>
      </header>

      {betriebsBanner}
      {setupBanner}

      <div className={`grid grid-cols-1 gap-4 ${aiEnabled ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
        <button onClick={() => void navigate({ to: '/templates' })} className={cardClass}>
          <LayoutTemplate className="h-6 w-6 text-blue-600 dark:text-blue-400" />
          <span className="text-sm font-semibold text-gray-800 dark:text-gray-100">
            {t('start.fromTemplate')}
          </span>
          <span className="text-xs leading-relaxed text-gray-500 dark:text-gray-400">
            {t('start.fromTemplateHint')}
          </span>
          <span className="mt-auto inline-flex items-center gap-1 pt-2 text-xs font-medium text-blue-600 dark:text-blue-400">
            {t('start.browseTemplates')}
            <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
          </span>
        </button>

        {aiEnabled && (
          <button onClick={() => setCreating('agent')} className={cardClass}>
            <Sparkles className="h-6 w-6 text-blue-600 dark:text-blue-400" />
            <span className="text-sm font-semibold text-gray-800 dark:text-gray-100">
              {t('start.withAi')}
            </span>
            <span className="text-xs leading-relaxed text-gray-500 dark:text-gray-400">
              {t('start.withAiHint')}
            </span>
            <span className="mt-auto inline-flex items-center gap-1 pt-2 text-xs font-medium text-blue-600 dark:text-blue-400">
              {t('start.describeIt')}
              <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
            </span>
          </button>
        )}

        <button onClick={() => setCreating('blank')} className={cardClass}>
          <SquarePen className="h-6 w-6 text-blue-600 dark:text-blue-400" />
          <span className="text-sm font-semibold text-gray-800 dark:text-gray-100">
            {t('start.blank')}
          </span>
          <span className="text-xs leading-relaxed text-gray-500 dark:text-gray-400">
            {t('start.blankHint')}
          </span>
          <span className="mt-auto inline-flex items-center gap-1 pt-2 text-xs font-medium text-blue-600 dark:text-blue-400">
            {t('start.createApp')}
            <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
          </span>
        </button>
      </div>

      <EinstiegsBereich einstiege={einstiege} />

      <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-800/50">
        <p className="text-sm font-medium text-gray-700 dark:text-gray-200">
          {t('start.firstTimeTitle')}
        </p>
        <p className="mt-1 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
          {t('start.firstTimeHint')}
        </p>
        <div className="mt-3 flex flex-wrap gap-4">
          <button
            onClick={() => void navigate({ to: '/templates' })}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
          >
            <LayoutTemplate className="h-3.5 w-3.5" />
            {t('start.openDiscoverApp')}
          </button>
          <button
            onClick={() => void navigate({ to: '/help' })}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
          >
            <BookOpen className="h-3.5 w-3.5" />
            {t('start.browseHelp')}
          </button>
        </div>
      </div>

      {creating && <AppFormModal onSaved={onAppCreated} onClose={() => setCreating(null)} />}

      {agentApp && (
        <AiAssistantPanel
          open
          appId={agentApp.id}
          appName={agentApp.name}
          onClose={() => {
            const slug = agentApp.slug;
            setAgentApp(null);
            void navigate({ to: '/$appSlug', params: { appSlug: slug } });
          }}
        />
      )}
    </div>
  );
}
