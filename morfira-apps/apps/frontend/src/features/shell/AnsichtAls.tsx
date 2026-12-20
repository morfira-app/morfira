import { useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Eye } from 'lucide-react';
import type { Application, AppNavResponse } from '@morfira/types';

import { api } from '../../lib/api-client.js';
import { useAuthStore } from '../../stores/auth-store.js';
import { useAnsichtStore } from '../../stores/ansicht-store.js';
import { roleLabel, useAppRoles } from '../admin/roles/use-app-roles.js';

/**
 * “Ansehen als Rolle” (View as role) (ADR 0334): switcher in the header bar and banner below it.
 *
 * After switching, every query is fetched anew — with the header `X-Ansicht-Als` the server
 * computes menu, start page, pages and data for the app role. The app then opens the way this role
 * opens it (its start page); ending leads back to the start likewise.
 */
function useWechsel(app: Application) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return async (wechsel: () => void) => {
    wechsel();
    await queryClient.resetQueries();
    await navigate({ to: '/$appSlug', params: { appSlug: app.slug } });
  };
}

/** The button — only for global admins and app managers, and only outside a preview. */
export function AnsichtAlsKnopf({ app }: { app: Application }) {
  const { t, i18n } = useTranslation();
  const isAdmin = useAuthStore((s) => s.user?.isAdmin ?? false);
  const ansicht = useAnsichtStore((s) => s.ansicht);
  const starte = useAnsichtStore((s) => s.starte);
  const wechsle = useWechsel(app);
  const [offen, setOffen] = useState(false);
  const huelle = useRef<HTMLDivElement | null>(null);

  // The same menu data as `AppNav` (same key) — they say whether the user manages.
  const { data: nav } = useQuery({
    queryKey: ['app-nav', app.id, i18n.language],
    queryFn: () => api.get<AppNavResponse>(`/api/apps/${app.id}/nav`),
    staleTime: 30_000,
  });
  const darf = !ansicht && (isAdmin || nav?.verwalten === true);
  const { data: rollen } = useAppRoles(darf && offen ? app.id : undefined);

  useEffect(() => {
    if (!offen) return;
    const schliesse = (e: MouseEvent) => {
      if (huelle.current && !huelle.current.contains(e.target as Node)) setOffen(false);
    };
    const taste = (e: KeyboardEvent) => e.key === 'Escape' && setOffen(false);
    document.addEventListener('mousedown', schliesse);
    document.addEventListener('keydown', taste);
    return () => {
      document.removeEventListener('mousedown', schliesse);
      document.removeEventListener('keydown', taste);
    };
  }, [offen]);

  if (!darf) return null;
  // A role of level `admin` sees everything anyway — viewing as it would show nothing new.
  const auswahl = (rollen?.rollen ?? []).filter((r) => r.level !== 'admin');

  return (
    <div ref={huelle} className="relative">
      <button
        type="button"
        onClick={() => setOffen((o) => !o)}
        aria-expanded={offen}
        aria-haspopup="menu"
        title={t('ansicht.open')}
        aria-label={t('ansicht.open')}
        data-testid="ansicht-als-knopf"
        className="inline-flex h-7 w-7 items-center justify-center rounded text-kopf-symbol-leise transition-colors hover:bg-kopf-hover hover:text-kopf-text"
      >
        <Eye className="h-4 w-4" />
      </button>
      {offen && (
        <div
          role="menu"
          className="absolute right-0 z-40 mt-1 w-60 rounded-md border border-edge bg-surface py-1 shadow-lg"
        >
          <p className="px-3 py-1.5 text-xs text-content-subtle">{t('ansicht.menuTitle')}</p>
          {rollen === undefined && (
            <p className="px-3 py-1.5 text-sm text-content-faint">{t('common.loading')}</p>
          )}
          {rollen !== undefined && auswahl.length === 0 && (
            <p className="px-3 py-1.5 text-sm text-content-faint">{t('ansicht.noRoles')}</p>
          )}
          {auswahl.map((r) => {
            const label = roleLabel(r, t);
            return (
              <div key={r.id}>
                <button
                  type="button"
                  role="menuitem"
                  data-testid={`ansicht-als-${r.name}`}
                  onClick={() => {
                    setOffen(false);
                    void wechsle(() => starte({ appId: app.id, rolle: r.name, label }));
                  }}
                  className="block w-full px-3 py-1.5 text-left text-sm text-content hover:bg-surface-muted"
                >
                  {label}
                </button>
                {/* “Ansehen als Person” (ADR 0629): a member of the role, with their own rows. */}
                {r.members.slice(0, 8).map((person) => (
                  <button
                    key={person}
                    type="button"
                    role="menuitem"
                    data-testid={`ansicht-als-${r.name}-${person}`}
                    onClick={() => {
                      setOffen(false);
                      void wechsle(() => starte({ appId: app.id, rolle: r.name, label, person }));
                    }}
                    className="block w-full py-1 pl-6 pr-3 text-left text-xs text-content-muted hover:bg-surface-muted"
                  >
                    {t('ansicht.alsPerson', { person })}
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** The banner above the page while the preview runs — with the way out. */
export function AnsichtBanner({ app }: { app: Application }) {
  const { t } = useTranslation();
  const ansicht = useAnsichtStore((s) => s.ansicht);
  const beende = useAnsichtStore((s) => s.beende);
  const wechsle = useWechsel(app);
  if (!ansicht || ansicht.appId !== app.id) return null;
  return (
    <div
      role="status"
      data-testid="ansicht-banner"
      className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-300 bg-amber-50 px-3 py-1.5 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100 md:px-6"
    >
      <span className="flex items-center gap-2">
        <Eye className="h-4 w-4 shrink-0" />
        {ansicht.person
          ? t('ansicht.bannerPerson', { rolle: ansicht.label, person: ansicht.person })
          : t('ansicht.banner', { rolle: ansicht.label })}
      </span>
      <button
        type="button"
        onClick={() => void wechsle(beende)}
        data-testid="ansicht-beenden"
        className="rounded border border-amber-400 px-2 py-0.5 text-xs font-medium hover:bg-amber-100 dark:border-amber-700 dark:hover:bg-amber-900"
      >
        {t('ansicht.end')}
      </button>
    </div>
  );
}
