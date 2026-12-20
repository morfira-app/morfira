import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Check, Copy, ExternalLink, LifeBuoy, X } from 'lucide-react';
import type { AuthUser } from '../../stores/auth-store.js';
import { useThemeStore } from '../../stores/theme-store.js';
import { useDiagnosticsStore } from '../../stores/diagnostics-store.js';
import { api } from '../../lib/api-client.js';
import { clearanceKey } from '../shell/user-display.js';
import {
  buildUserBundle,
  buildAdminBundle,
  formatBundle,
  type SessionFacts,
} from './diagnostics.js';
import { copyToClipboard } from '../../lib/clipboard.js';
import { contextScopeSummary, getContextSnapshot } from '../../stores/page-trace.js';

interface SessionInfo {
  version: string;
  serverTime: string;
  requestId: string | null;
  // admin-only (present when the caller is an admin):
  uptimeSec?: number;
  sseUsers?: number;
  sseConnections?: number;
}

interface Props {
  user: AuthUser;
  appName?: string;
  pageName?: string;
  onClose: () => void;
}

type TabKey = 'open' | 'code' | 'system' | 'events' | 'state';

/**
 * Session info panel (ADR 0061): the header button “Session & Diagnose” opens this modal, which
 * bundles all the information about the current session that matters for support — readable under
 * “Was ist offen” and as a **redacted, copyable diagnostic code**. Accessible to every user; the
 * admin tabs (full runtime state) are added on top. The pure `diagnostics` helper builds the
 * bundle (allowlist + redaction); this component is display only.
 */
export default function SessionInfoModal({ user, appName, pageName, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const theme = useThemeStore((s) => s.theme);
  const recentErrors = useDiagnosticsStore((s) => s.recentErrors);
  const recentEvents = useDiagnosticsStore((s) => s.recentEvents);
  const lastRequestId = useDiagnosticsStore((s) => s.lastRequestId);
  const clearDiagnostics = useDiagnosticsStore((s) => s.clear);
  // The context tree of the open page (B3). It is read **once** on opening: a panel that re-renders
  // on every keystroke of the page underneath is an observation that disturbs.
  const [zustand] = useState(() => [...getContextSnapshot()]);
  const [active, setActive] = useState<TabKey>('open');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const { data: info } = useQuery({
    queryKey: ['session-info'],
    queryFn: () => api.get<{ data: SessionInfo }>('/api/session-info'),
    select: (r) => r.data,
    staleTime: 10_000,
  });

  const facts = useMemo<SessionFacts>(
    () => ({
      clientTime: new Date().toISOString(),
      version: info?.version ?? '—',
      serverTime: info?.serverTime ?? null,
      requestId: lastRequestId ?? info?.requestId ?? null,
      ...(appName !== undefined ? { appName } : {}),
      ...(pageName !== undefined ? { pageName } : {}),
      pagePath: window.location.pathname,
      username: user.username,
      clearance: t(clearanceKey(user)),
      locale: i18n.language, // format-locale: ok (reports the interface language, not a format)
      theme,
      online: navigator.onLine,
      userAgent: navigator.userAgent,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      recentErrors,
      ...(user.isAdmin && info && info.uptimeSec !== undefined
        ? {
            runtime: {
              uptimeSec: info.uptimeSec,
              ...(info.sseUsers !== undefined ? { sseUsers: info.sseUsers } : {}),
              ...(info.sseConnections !== undefined ? { sseConnections: info.sseConnections } : {}),
            },
          }
        : {}),
      ...(recentEvents.length > 0 ? { events: recentEvents } : {}),
      // The “Zustand” (health) section was **always empty** — nobody filled `contextScopes` (B3).
      ...(user.isAdmin && zustand.length > 0 ? { contextScopes: contextScopeSummary() } : {}),
    }),
    [
      info,
      lastRequestId,
      appName,
      pageName,
      user,
      t,
      i18n.language,
      theme,
      recentErrors,
      recentEvents,
      zustand,
    ]
  );

  // The readable "what's open" view always uses the user sections; the copyable code carries the
  // role-appropriate bundle (admins get runtime + event timeline on top).
  const userBundle = useMemo(() => buildUserBundle(facts), [facts]);
  const copyBundle = useMemo(
    () => (user.isAdmin ? buildAdminBundle(facts) : userBundle),
    [user.isAdmin, facts, userBundle]
  );
  const copyText = useMemo(() => formatBundle(copyBundle, (k) => t(k)), [copyBundle, t]);

  const copy = async () => {
    try {
      if (!(await copyToClipboard(copyText))) throw new Error('copy failed');
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard may be blocked (insecure context) — the textarea below stays selectable.
    }
  };

  const tabs: Array<{ key: TabKey; label: string }> = [
    { key: 'open', label: t('session.tabs.open') },
    { key: 'code', label: t('session.tabs.code') },
    ...(user.isAdmin
      ? ([
          { key: 'system', label: t('session.tabs.system') },
          { key: 'state', label: t('session.tabs.state') },
          { key: 'events', label: t('session.tabs.events') },
        ] as const)
      : []),
  ];

  // Monitoring lives outside any app (ADR 0434) — reachable even when no app is open.
  const openMonitoring = () => {
    onClose();
    void navigate({ to: '/admin-global/operations', search: { tab: 'monitoring' } });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('session.title')}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-xl bg-white shadow-2xl dark:bg-gray-800"
      >
        <div className="flex items-start gap-4 border-b border-gray-200 p-6 dark:border-gray-700">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--app-accent,#2563eb)]/10 text-[var(--accent-text)]">
            <LifeBuoy className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-semibold text-gray-900 dark:text-gray-100">
              {t('session.title')}
            </h2>
            <p className="truncate text-sm text-gray-500 dark:text-gray-400">
              {t('session.subtitle')}
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label={t('common.close')}
            className="-mr-1 -mt-1 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:text-gray-500 dark:hover:bg-gray-700 dark:hover:text-gray-300"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex gap-1 border-b border-gray-200 px-4 pt-3 dark:border-gray-700">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setActive(tab.key)}
              className={[
                'rounded-t px-3 py-2 text-sm font-medium transition-colors',
                tab.key === active
                  ? 'text-[var(--accent-text)] border-b-2 border-[var(--accent-linie,var(--app-accent,#2563eb))] -mb-px'
                  : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200',
              ].join(' ')}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="max-h-[55vh] overflow-auto p-6">
          {active === 'open' && (
            <div className="space-y-5">
              {userBundle.sections.map((s) => (
                <div key={s.titleKey}>
                  <p className="mb-2 text-xs font-medium uppercase tracking-wide text-gray-400 dark:text-gray-500">
                    {t(s.titleKey)}
                  </p>
                  <dl className="space-y-2">
                    {s.fields.map((f, i) => (
                      <div key={i} className="flex items-baseline justify-between gap-4">
                        <dt className="shrink-0 text-sm text-gray-500 dark:text-gray-400">
                          {t(f.labelKey)}
                        </dt>
                        <dd className="min-w-0 break-all text-right text-sm text-gray-900 dark:text-gray-100">
                          {f.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
            </div>
          )}

          {active === 'code' && (
            <div className="space-y-3">
              <p className="text-sm text-gray-500 dark:text-gray-400">{t('session.code.hint')}</p>
              <button
                onClick={() => void copy()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--app-accent,#2563eb)] px-3 py-2 text-sm font-medium text-[var(--accent-contrast,#fff)] hover:opacity-90"
              >
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copied ? t('session.code.copied') : t('session.code.copy')}
              </button>
              <textarea
                readOnly
                value={copyText}
                className="h-56 w-full resize-y rounded-lg border border-gray-200 bg-gray-50 p-3 font-mono text-xs text-gray-800 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200"
              />
            </div>
          )}

          {active === 'system' && (
            <div className="space-y-5">
              <dl className="space-y-2">
                <Row label={t('session.field.version')} value={facts.version} />
                {facts.serverTime && (
                  <Row label={t('session.field.serverTime')} value={facts.serverTime} />
                )}
                {facts.runtime?.uptimeSec !== undefined && (
                  <Row label={t('session.field.uptime')} value={String(facts.runtime.uptimeSec)} />
                )}
                {facts.runtime?.sseUsers !== undefined && (
                  <Row label={t('session.field.sseUsers')} value={String(facts.runtime.sseUsers)} />
                )}
                {facts.runtime?.sseConnections !== undefined && (
                  <Row
                    label={t('session.field.sseConnections')}
                    value={String(facts.runtime.sseConnections)}
                  />
                )}
              </dl>
              <div className="flex flex-col gap-2">
                <button
                  onClick={openMonitoring}
                  className="inline-flex items-center gap-1.5 self-start rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700"
                >
                  <ExternalLink className="h-4 w-4" />
                  {t('session.monitoring')}
                </button>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {t('session.inspectHint')}
                </p>
              </div>
            </div>
          )}

          {active === 'state' && (
            <div className="space-y-2">
              {zustand.length === 0 ? (
                <p className="text-sm text-gray-500 dark:text-gray-400">{t('session.empty')}</p>
              ) : (
                <dl className="space-y-2">
                  {zustand.map((e) => (
                    <Row
                      key={`${e.scope}.${e.key}`}
                      label={`${e.scope}.${e.key}`}
                      value={e.value}
                    />
                  ))}
                </dl>
              )}
            </div>
          )}

          {active === 'events' && (
            <div className="space-y-5">
              <button
                type="button"
                onClick={clearDiagnostics}
                className="rounded border border-gray-200 px-2.5 py-1 text-xs text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
              >
                {t('session.clear')}
              </button>
              <EventList
                title={t('session.section.events')}
                emptyLabel={t('session.empty')}
                rows={[...recentEvents]
                  .reverse()
                  .map((e) => `${e.at} · ${e.name}${e.source ? ` (${e.source})` : ''}`)}
              />
              <EventList
                title={t('session.section.errors')}
                emptyLabel={t('session.empty')}
                rows={[...recentErrors]
                  .reverse()
                  .map((e) => `${e.at} · ${e.code}${e.requestId ? ` · ${e.requestId}` : ''}`)}
              />
            </div>
          )}
        </div>

        <div className="flex items-center justify-end border-t border-gray-200 px-6 py-4 dark:border-gray-700">
          <button
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
          >
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Labeled key/value row (Definition-List). Local presentation helper. */
function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="shrink-0 text-sm text-gray-500 dark:text-gray-400">{label}</dt>
      <dd className="min-w-0 break-all text-right text-sm text-gray-900 dark:text-gray-100">
        {value}
      </dd>
    </div>
  );
}

/** A titled, monospaced timeline list with an empty state. Local presentation helper. */
function EventList({
  title,
  rows,
  emptyLabel,
}: {
  title: string;
  rows: string[];
  emptyLabel: string;
}) {
  return (
    <div>
      <p className="mb-2 text-xs font-medium uppercase tracking-wide text-gray-400 dark:text-gray-500">
        {title}
      </p>
      {rows.length === 0 ? (
        <p className="text-sm text-gray-400 dark:text-gray-500">{emptyLabel}</p>
      ) : (
        <ul className="space-y-1 font-mono text-xs text-gray-700 dark:text-gray-300">
          {rows.map((r, i) => (
            <li key={i} className="break-all">
              {r}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
