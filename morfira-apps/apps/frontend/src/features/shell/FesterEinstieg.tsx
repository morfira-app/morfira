import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { Application } from '@morfira/types';

import { einstiegsDarstellung } from './fester-einstieg.js';

/**
 * The fixed entry of a built-in part (ADR 0453 — Knowledge) in one of the four forms that the modes
 * of the app selection need (`einstiegsOrt`):
 *
 * - `kachel` (tile) — at the bottom of the narrow app bar, above the instance icon (ADR 0472). An
 *   icon on the dark bar like that one, **not** a colored app tile: Knowledge is not an app of the
 *   customer.
 * - `breit` (wide) — likewise in the app bar, with name.
 * - `reiter` (tab) — first tab of the header bar (mode `tabs`).
 * - `zeile` (row) — at the bottom of the menu column above “Instanz verwalten” (Manage instance)
 *   (modes `dropdown`, `none`, phone overlay in mode `tabs`).
 *
 * Leads to the app's start page (`/<short name>`, ADR 0190). When active — the person is in
 * Knowledge — it carries the app's accent color like the active menu entry of a page.
 */
export default function FesterEinstieg({
  app,
  aktiv,
  variante,
}: {
  app: Application;
  aktiv: boolean;
  variante: 'kachel' | 'breit' | 'reiter' | 'zeile';
}) {
  const { t } = useTranslation();
  const darstellung = einstiegsDarstellung(app.systemKey);
  if (!darstellung) return null;
  const Icon = darstellung.icon;
  const label = t(darstellung.titelKey);
  const gemeinsam = {
    to: '/$appSlug' as const,
    params: { appSlug: app.slug },
    title: label,
    'aria-current': aktiv ? ('page' as const) : undefined,
    'data-testid': `fester-einstieg-${app.systemKey ?? app.slug}`,
    'data-variante': variante,
  };
  // Active in the instance's color, tinted like every active menu entry (ADR 0538).
  const akzent = 'bg-shell-aktiv text-shell-text-stark';

  if (variante === 'kachel') {
    return (
      <Link
        {...gemeinsam}
        aria-label={label}
        className={`flex h-11 w-11 items-center justify-center rounded-lg transition-colors ${
          aktiv ? akzent : 'text-shell-symbol hover:bg-shell-ueber hover:text-shell-text-stark'
        }`}
      >
        <Icon className="h-5 w-5" aria-hidden="true" />
      </Link>
    );
  }
  if (variante === 'reiter') {
    return (
      <Link
        {...gemeinsam}
        className={[
          'flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 text-sm transition-colors',
          aktiv
            ? 'bg-kopf-hover font-medium text-kopf-text-aktiv'
            : 'text-kopf-symbol hover:bg-kopf-hover hover:text-kopf-titel',
        ].join(' ')}
      >
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="max-w-[10rem] truncate">{label}</span>
      </Link>
    );
  }
  return (
    <Link
      {...gemeinsam}
      className={[
        'mx-2 flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm transition-colors',
        aktiv
          ? `${akzent} font-medium`
          : 'text-shell-app-text hover:bg-shell-ueber hover:text-shell-text-stark',
      ].join(' ')}
    >
      {/* In the wide bar as wide as the tile of an app next to it — the names align. */}
      <span
        className={`flex shrink-0 items-center justify-center ${variante === 'breit' ? 'h-6 w-6' : ''}`}
      >
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </Link>
  );
}
