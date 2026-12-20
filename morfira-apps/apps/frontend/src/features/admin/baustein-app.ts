import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import type { Application } from '@morfira/types';

import { api } from '../../lib/api-client.js';
import { useVerwaltungsUmfeld } from '../verwaltung/modus.js';

/**
 * The app of an **app-bound** building block — calculation rules (ADR 0068) and optimization models
 * (ADR 0147).
 *
 * Both sit in the instance bundle “Bausteine”, but each belongs to exactly one app
 * (`application_js_function.app_id`, `application_solver_model.app_id`). Until ADR 0434 they took the
 * app silently from the address `/<app>/admin-global/building-blocks` — and whoever came from an
 * app-less instance page got the start app's, without it being stated anywhere. On the
 * app-less address there would be none at all: the list would stay empty, a save would go to
 * `/apps/undefined/…`. Now the tab names the app visibly (selection next to the title, badge
 * “Gilt nur für …” (applies only to …)), and the address carries it as `?app=<short name>`.
 *
 * Order: `?app=` → the app of the address (if a page is still app-embedded) → the
 * default: the app of the way back (`rueckweg.ts` — the most recently opened, otherwise the start app). The
 * default is visible (selection and badge name it), so not a silent choice. A short name that does not exist
 * (for this person) yields **no** app — then the selection stands empty, instead of silently
 * taking another one.
 */
export function bausteinAppKuerzel(
  gewaehlt: unknown,
  adresse: string | undefined,
  vorgabe: string | null
): string | null {
  if (typeof gewaehlt === 'string' && gewaehlt !== '') return gewaehlt;
  return adresse ?? vorgabe;
}

export interface BausteinApp {
  /** The chosen app — `undefined` as long as none is chosen or it does not exist. */
  app: Application | undefined;
  /** The apps the person may see (`/api/apps`), for the selection. */
  apps: Application[];
  /** The short name that was searched for — set, but without `app`: this app does not exist. */
  kuerzel: string | null;
  /** Chooses an app: writes `?app=` (with `replace`, a switch is not a page change). */
  waehle: (kuerzel: string) => void;
}

export function useBausteinApp(): BausteinApp {
  const vorgabe = useVerwaltungsUmfeld()?.rueckApp?.slug ?? null;
  const params = useParams({ strict: false }) as { appSlug?: string };
  const search = useSearch({ strict: false }) as { app?: unknown };
  const navigate = useNavigate();
  // The same cache entry as shell and menu — no additional request.
  const { data: alle = [] } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    select: (r) => r.data,
    staleTime: 60_000,
  });
  // Built-in parts of Morfira (ADR 0450) get no building blocks from the operator: their
  // calculation rules and models come with the bundle, and the server blocks every change. As a
  // default (most recently opened app) they therefore do not count either.
  const apps = alle.filter((a) => !a.systemKey);
  const vorgabeBau = apps.some((a) => a.slug === vorgabe) ? vorgabe : null;
  const kuerzel = bausteinAppKuerzel(search.app, params.appSlug, vorgabeBau);
  return {
    app: kuerzel ? apps.find((a) => a.slug === kuerzel) : undefined,
    apps,
    kuerzel,
    waehle: (neu) =>
      void navigate({
        to: '.',
        search: (prev: Record<string, unknown>) => ({ ...prev, app: neu }),
        replace: true,
        resetScroll: false,
      }),
  };
}
