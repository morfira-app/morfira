import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { Application } from '@morfira/types';

import { api } from '../../lib/api-client.js';
import { appAnzeigeName } from '../shared/app-name.js';
import { useVerwaltungsUmfeld } from './modus.js';
import { verwaltungsEintrag } from './register.js';

/**
 * The frame of an administration page (ADR 0432): breadcrumb (“Administration › level › bundle”) and
 * title above the tab bar — the page anchor that a deep link was missing so far (gap L12). With it a
 * bundle has a title again; ADR 0098 had left it to the active tab.
 *
 * Title and level come from the registry, not from the page: that way menu and frame cannot drift
 * apart. On the app level the breadcrumb names the app, on the instance level “Instance”.
 *
 * On an **overview page** (ADR 0433) the breadcrumb ends at the level, and the title names what is
 * being administered (“Elektro Schmidt verwalten” or “Morfira verwalten”); `unterzeile` carries the
 * key figures there.
 */
export default function VerwaltungRahmen({
  bereich,
  unterzeile,
}: {
  bereich: string;
  unterzeile?: ReactNode;
}) {
  const { t } = useTranslation();
  const eintrag = verwaltungsEintrag(bereich);
  const umfeld = useVerwaltungsUmfeld();
  const params = useParams({ strict: false }) as { appSlug?: string };
  // The same cache entry that `AppShell` fills anyway — no additional request.
  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
    select: (r) => r.data,
    enabled: eintrag?.ebene === 'app',
  });
  if (!eintrag) return null;

  const app = apps?.find((a) => a.slug === params.appSlug);
  const appName = app ? appAnzeigeName(app, t) : (params.appSlug ?? '');
  const ebene = eintrag.ebene === 'instanz' ? t('verwaltung.ebeneInstanz') : appName;
  const titel = eintrag.uebersicht
    ? t('verwaltung.uebersicht.kopf', {
        name: eintrag.ebene === 'instanz' ? (umfeld?.instanzName ?? ebene) : appName,
      })
    : t(eintrag.titelKey);
  const glieder = (
    eintrag.uebersicht ? [t('verwaltung.titel'), ebene] : [t('verwaltung.titel'), ebene, titel]
  ).filter(Boolean);

  return (
    <div className="mb-4 shrink-0 space-y-1" data-testid="verwaltung-rahmen">
      <nav aria-label={t('verwaltung.pfad')} className="text-xs text-content-muted">
        <ol className="flex flex-wrap items-center gap-1">
          {glieder.map((glied, i) => (
            <li key={i} className="flex items-center gap-1">
              {i > 0 && <span aria-hidden="true">›</span>}
              <span>{glied}</span>
            </li>
          ))}
        </ol>
      </nav>
      <h1 className="text-xl font-semibold text-content">{titel}</h1>
      {unterzeile && <div className="text-sm text-content-muted">{unterzeile}</div>}
    </div>
  );
}
