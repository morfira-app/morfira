import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ChevronDown, LayoutGrid } from 'lucide-react';
import type { Application } from '@morfira/types';

import { renderIcon } from '../icons/index.js';
import { appAnzeigeName } from '../shared/app-name.js';
import { LEISTEN_TRENNER, LEISTEN_TRENNER_OBEN } from './mobile-nav.js';

export type AppSwitcherMode = 'sidebar' | 'sidebar-wide' | 'dropdown' | 'tabs' | 'none';

interface Props {
  apps: Application[];
  /** The marked app — `undefined` on the instance level of the Administration (ADR 0432). */
  currentAppSlug: string | undefined;
}

/**
 * What stands set apart from the apps in the bar (ADR 0472): `marke` (mark) at the top — the
 * instance's system logo (without one of its own, the Morfira mark), in a row as tall as the header
 * bar beside it; `fuss` (foot) at the bottom — the fixed entry of Knowledge (ADR 0453), a tool of
 * the users and not an app of the customer, below it the instance icon of the Administration
 * (ADR 0432). Both do not scroll with the apps.
 */
interface LeistenProps extends Props {
  marke?: ReactNode;
  fuss?: ReactNode;
}

/**
 * Presentations of the app selection (instance-wide setting `ui.app_switcher`).
 *
 * The narrow tile bar on the left was hard-wired. It permanently costs 56 px and works well as long
 * as the icons speak for themselves and there are few apps — in an instance with a single app it is
 * wasted space, with twenty apps a guessing column. Which form fits, only the operator knows;
 * therefore these are modes instead of an assumption.
 *
 * Every mode renders **the same** list, just differently. No mode hides apps: what the user may
 * see is still determined solely by the server's app list. The list is the **customer's** apps
 * (`kundenApps`, ADR 0453) — the built-in parts of Morfira have places of their own: the Core
 * administration in the Administration (ADR 0452), Knowledge as a fixed entry (`fuss` or `einstieg`).
 */

const dotColor = (app: Application) => (app.meta.color as string | undefined) ?? '#6366f1';

/** Tile with icon or initial — the shared image mark of all modes and of the app overview. */
export function AppTile({
  app,
  active,
  size = 'md',
}: {
  app: Application;
  active: boolean;
  size?: 'md' | 'sm';
}) {
  const { t } = useTranslation();
  const icon = renderIcon(
    app.meta.icon,
    size === 'sm' ? 'text-base leading-none' : 'text-xl leading-none'
  );
  const box = size === 'sm' ? 'w-6 h-6 text-xs' : 'w-9 h-9 text-sm';
  return (
    <span
      className={[
        box,
        'rounded-lg flex items-center justify-center text-white font-bold shrink-0 transition-all',
        active ? '' : 'opacity-75 group-hover:opacity-100',
      ].join(' ')}
      style={{ backgroundColor: dotColor(app) }}
    >
      {icon ?? appAnzeigeName(app, t).charAt(0).toUpperCase()}
    </span>
  );
}

/** Mode `sidebar` (default): narrow tile bar at the far left — the previous state. */
export function SidebarSwitcher({ apps, currentAppSlug, marke, fuss }: LeistenProps) {
  const { t } = useTranslation();
  return (
    <div className="w-14 bg-shell-leiste bg-(image:--shell-verlauf) bg-fixed flex flex-col items-center pb-2 shrink-0">
      {marke && (
        // As tall as the header bar beside it (`h-12`) — the line below aligns with that of the menu.
        <div
          className={`mb-1 flex h-12 w-full shrink-0 items-center justify-center ${LEISTEN_TRENNER}`}
          data-testid="app-leiste-marke"
        >
          {marke}
        </div>
      )}
      {/* The tiles scroll, the foot stays put — with many apps it would otherwise slide out of the
          picture. `py-1` keeps the ring of the marked tile clear of the edge of the scroll area. */}
      <div
        className={`flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto py-1 ${marke ? '' : 'mt-1'}`}
      >
        {apps.map((app) => (
          <Link
            key={app.id}
            to="/$appSlug"
            params={{ appSlug: app.slug }}
            title={appAnzeigeName(app, t)}
            className={[
              'group rounded-lg',
              app.slug === currentAppSlug
                ? 'ring-2 ring-shell-ring ring-offset-2 ring-offset-shell-leiste'
                : '',
            ].join(' ')}
          >
            <AppTile app={app} active={app.slug === currentAppSlug} />
          </Link>
        ))}
      </div>
      {fuss && (
        // The divider only if apps stand above it — otherwise it would hang in the void.
        <div
          className={`mt-1 flex w-full shrink-0 flex-col items-center gap-1 pt-2 ${apps.length > 0 ? LEISTEN_TRENNER_OBEN : ''}`}
          data-testid="app-leiste-fuss"
        >
          {fuss}
        </div>
      )}
    </div>
  );
}

/** Mode `sidebar-wide`: the same bar with names — when icons alone do not speak. */
export function WideSidebarSwitcher({ apps, currentAppSlug, marke, fuss }: LeistenProps) {
  const { t } = useTranslation();
  return (
    <div className="w-44 bg-shell-leiste bg-(image:--shell-verlauf) bg-fixed flex flex-col pb-3 shrink-0">
      {marke && (
        <div
          className={`mb-2 flex h-12 shrink-0 items-center px-3 ${LEISTEN_TRENNER}`}
          data-testid="app-leiste-marke"
        >
          {marke}
        </div>
      )}
      <div
        className={`flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto ${marke ? '' : 'mt-3'}`}
      >
        {apps.map((app) => {
          const active = app.slug === currentAppSlug;
          return (
            <Link
              key={app.id}
              to="/$appSlug"
              params={{ appSlug: app.slug }}
              title={appAnzeigeName(app, t)}
              className={[
                'group mx-2 flex items-center gap-2 rounded-lg px-2 py-1.5 transition-colors',
                active ? 'bg-shell-ueber-stark' : 'hover:bg-shell-ueber',
              ].join(' ')}
            >
              <AppTile app={app} active={active} size="sm" />
              <span
                className={[
                  'min-w-0 truncate text-sm',
                  active ? 'font-medium text-shell-titel' : 'text-shell-app-text',
                ].join(' ')}
              >
                {appAnzeigeName(app, t)}
              </span>
            </Link>
          );
        })}
      </div>
      {fuss && (
        <div
          className={`mt-1 flex shrink-0 flex-col gap-0.5 pt-2 ${apps.length > 0 ? LEISTEN_TRENNER_OBEN : ''}`}
          data-testid="app-leiste-fuss"
        >
          {fuss}
        </div>
      )}
    </div>
  );
}

/**
 * What the selection field says when no app **of the customer** is marked. When one stands in
 * Knowledge (ADR 0453), something is certainly chosen — it just is not in this list but as a fixed
 * entry below it. “App wählen” (Choose app) would pretend there that nothing is open; “App wechseln”
 * (Switch app) says where the field leads. Without an open app (instance level) it stays “App wählen”.
 */
export function auswahlTextKey(currentAppSlug: string | undefined): string {
  return currentAppSlug ? 'appSwitcher.wechseln' : 'appSwitcher.choose';
}

/** Mode `dropdown`: selection field above the page menu — saves the left column entirely. */
export function DropdownSwitcher({ apps, currentAppSlug }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const current = apps.find((a) => a.slug === currentAppSlug);

  return (
    <div className="relative px-2 pt-2">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={t('appSwitcher.choose')}
        data-testid="app-switcher-dropdown"
        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-shell-ueber"
      >
        {current ? (
          <AppTile app={current} active size="sm" />
        ) : (
          // No customer app marked: on the instance level or in a built-in part with a fixed entry
          // (Knowledge, ADR 0453). A gray square looked like “nothing chosen”.
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-shell-app-text">
            <LayoutGrid className="h-4 w-4" aria-hidden="true" />
          </span>
        )}
        <span
          className="min-w-0 flex-1 truncate text-sm font-medium text-shell-titel"
          data-testid="app-switcher-dropdown-text"
        >
          {current ? appAnzeigeName(current, t) : t(auswahlTextKey(currentAppSlug))}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-shell-symbol transition-transform ${open ? '' : '-rotate-90'}`}
        />
      </button>

      {open && (
        <>
          {/* A click beside it closes — without this surface the list would stay open on every
              further click. */}
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} aria-hidden />
          <ul className="absolute inset-x-2 z-20 mt-1 max-h-72 overflow-y-auto rounded-lg bg-shell-spalte py-1 shadow-xl ring-1 ring-black/20">
            {apps.map((app) => (
              <li key={app.id}>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    void navigate({ to: '/$appSlug', params: { appSlug: app.slug } });
                  }}
                  className={[
                    'group flex w-full items-center gap-2 px-2 py-1.5 text-left transition-colors',
                    app.slug === currentAppSlug ? 'bg-shell-ueber' : 'hover:bg-shell-ueber',
                  ].join(' ')}
                >
                  <AppTile app={app} active={app.slug === currentAppSlug} size="sm" />
                  <span className="min-w-0 truncate text-sm text-shell-app-name">
                    {appAnzeigeName(app, t)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/**
 * Mode `tabs`: tabs in the header bar — maximum content width, carries up to ~5 apps. `einstieg`
 * (entry) stands at the front, separated from the apps by a line (ADR 0453).
 */
export function TabsSwitcher({ apps, currentAppSlug, einstieg }: Props & { einstieg?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <nav
      className="flex min-w-0 items-center gap-1 overflow-x-auto"
      data-testid="app-switcher-tabs"
    >
      {einstieg && (
        <>
          {einstieg}
          <span
            aria-hidden="true"
            className="mx-1 h-5 w-px shrink-0 bg-kopf-linie"
            data-testid="app-reiter-trenner"
          />
        </>
      )}
      {apps.map((app) => {
        const active = app.slug === currentAppSlug;
        return (
          <Link
            key={app.id}
            to="/$appSlug"
            params={{ appSlug: app.slug }}
            title={appAnzeigeName(app, t)}
            className={[
              'group flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 text-sm transition-colors',
              active
                ? 'bg-kopf-hover font-medium text-kopf-text-aktiv'
                : 'text-kopf-symbol hover:bg-kopf-hover hover:text-kopf-titel',
            ].join(' ')}
          >
            <AppTile app={app} active={active} size="sm" />
            {/* 8rem instead of 10rem: at 1366 px with search and tools on the right, three apps plus
                Knowledge did not fit — the last tab ran off (phase 5); the full name is in the `title`. */}
            <span className="max-w-[8rem] truncate">{appAnzeigeName(app, t)}</span>
          </Link>
        );
      })}
    </nav>
  );
}
