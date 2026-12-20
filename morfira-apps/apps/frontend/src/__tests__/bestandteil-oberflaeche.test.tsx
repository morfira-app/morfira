import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Application } from '@morfira/types';

/**
 * Guard for ADR 0450 in the UI: on a **built-in part of Morfira** the Administration offers
 * nothing that the server rejects with `409 SYSTEM_APP_PROTECTED`.
 *
 * - The register (the one place of the menu items) shows on the “Diese App” (this app) level only what remains
 *   for the operator — a new entry without `fuerBestandteil` disappears for built-in parts.
 * - “Apps verwalten” (manage apps) marks the built-in part and shows neither edit, disable, delete
 *   nor “Als Vorlage” (as template; ADR 0455) — the export stays.
 * - “Versionen” (versions) offers nothing to restore on a built-in part (ADR 0451).
 */

const { get, navigate } = vi.hoisted(() => ({ get: vi.fn(), navigate: vi.fn() }));
vi.mock('../lib/api-client.js', () => ({
  api: { get, post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigate,
  useParams: () => ({}),
  useSearch: () => ({}),
  Link: ({ children }: { children: unknown }) => children,
}));

import '../lib/i18n.js';
import i18n from 'i18next';
import {
  VERWALTUNG_REGISTER,
  sichtbareEintraege,
  uebersichtsKacheln,
} from '../features/verwaltung/register.js';
import AdminAppsList from '../features/admin/AdminAppsList.js';
import { AppVersionsPanel } from '../features/admin/AppVersionsPanel.js';
import { ManageAppsContext } from '../features/admin/manage-apps-context.js';
import { ConfirmProvider } from '../features/shared/ConfirmProvider.js';

const t = i18n.t.bind(i18n);

const KONSOLE: Application = {
  id: 186,
  slug: 'core-console',
  name: 'Core Console',
  meta: {},
  isActive: true,
  systemKey: 'core-verwaltung',
  createdAt: '2026-11-01T00:00:00.000Z',
};
const WISSEN: Application = {
  id: 252,
  slug: 'wissen',
  name: 'Wissen',
  meta: {},
  isActive: true,
  systemKey: 'wissen',
  createdAt: '2026-11-01T00:00:00.000Z',
};
const LAGER: Application = {
  id: 5,
  slug: 'lager',
  name: 'Lager',
  meta: {},
  isActive: true,
  createdAt: '2026-11-01T00:00:00.000Z',
};

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  get.mockReset();
  navigate.mockReset();
});

async function zeige(element: ReturnType<typeof createElement>) {
  container = document.createElement('div');
  document.body.appendChild(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(container);
  await act(async () => {
    root!.render(
      createElement(QueryClientProvider, { client }, createElement(ConfirmProvider, null, element))
    );
  });
  await act(async () => new Promise((r) => setTimeout(r, 0)));
  return container;
}

describe('Register: an einem Bestandteil bleibt, was dem Betreiber gehört', () => {
  const admin = { istAdmin: true, darfAppVerwalten: true };

  it('kein Page-Builder, keine Aktionen, keine Berichte', () => {
    const normal = sichtbareEintraege('app', admin).map((e) => e.key);
    expect(normal).toEqual(expect.arrayContaining(['page-builder', 'actions', 'reports']));
    const bestandteil = sichtbareEintraege('app', { ...admin, istBestandteil: true }).map(
      (e) => e.key
    );
    expect(bestandteil).toEqual(['overview', 'data', 'integrations', 'access']);
    expect(uebersichtsKacheln('app', { ...admin, istBestandteil: true }).map((e) => e.key)).toEqual(
      ['data', 'integrations', 'access']
    );
  });

  it('der App-Verwalter behält seine Rollen; die Instanz-Ebene bleibt unberührt', () => {
    const verwalter = { istAdmin: false, darfAppVerwalten: true, istBestandteil: true };
    expect(sichtbareEintraege('app', verwalter).map((e) => e.key)).toEqual([
      'rollen',
      'papierkorb',
    ]);
    expect(sichtbareEintraege('instanz', { ...admin, istBestandteil: true })).toEqual(
      sichtbareEintraege('instanz', admin)
    );
  });

  it('jeder Eintrag, der bleibt, ist ausdrücklich markiert (Voreinstellung gesperrt)', () => {
    const bleibt = VERWALTUNG_REGISTER.filter((e) => e.ebene === 'app' && e.fuerBestandteil);
    expect(bleibt.map((e) => e.key).sort()).toEqual(
      ['access', 'data', 'integrations', 'overview', 'papierkorb', 'rollen'].sort()
    );
  });
});

describe('„Apps verwalten“', () => {
  it('kennzeichnet den Bestandteil und zeigt keine Knöpfe, die scheitern würden', async () => {
    const el = await zeige(
      createElement(
        ManageAppsContext.Provider,
        {
          value: {
            apps: [KONSOLE, LAGER],
            isLoading: false,
            selectedAppId: null,
            setSelectedAppId: vi.fn(),
            invalidate: vi.fn(),
          },
        },
        createElement(AdminAppsList)
      )
    );
    expect(el.querySelector('[data-testid="app-bestandteil-core-console"]')?.textContent).toBe(
      t('bestandteil.badge')
    );
    expect(el.querySelector('[data-testid="app-bestandteil-lager"]')).toBeNull();
    const zeilen = [...el.querySelectorAll('[data-testid="app-row-actions"]')];
    const knoepfe = (i: number) =>
      [...zeilen[i]!.querySelectorAll('button')].map((b) => b.textContent);
    const konsole = knoepfe(
      zeilen.findIndex((z) => z.closest('tr')?.textContent?.includes('core-console'))
    );
    const lager = knoepfe(
      zeilen.findIndex((z) => z.closest('tr')?.textContent?.includes('/lager'))
    );
    for (const verboten of [t('common.edit'), t('manageApps.deactivate'), t('manageApps.delete')]) {
      expect(konsole).not.toContain(verboten);
      expect(lager).toContain(verboten);
    }
    expect(konsole).toContain(t('manageApps.open'));
  });

  it('bietet an Bestandteilen kein „Als Vorlage“ an, wohl aber den Export (ADR 0455)', async () => {
    const el = await zeige(
      createElement(
        ManageAppsContext.Provider,
        {
          value: {
            apps: [KONSOLE, WISSEN, LAGER],
            isLoading: false,
            selectedAppId: null,
            setSelectedAppId: vi.fn(),
            invalidate: vi.fn(),
          },
        },
        createElement(AdminAppsList)
      )
    );
    expect(el.querySelector('[data-testid="app-vorlage-core-console"]')).toBeNull();
    expect(el.querySelector('[data-testid="app-vorlage-wissen"]')).toBeNull();
    expect(el.querySelector('[data-testid="app-vorlage-lager"]')?.textContent).toBe(
      t('templates.saveAction')
    );
    const zeile = [...el.querySelectorAll('[data-testid="app-row-actions"]')].find((z) =>
      z.closest('tr')?.textContent?.includes('core-console')
    )!;
    const knoepfe = [...zeile.querySelectorAll('button')].map((b) => b.textContent);
    expect(knoepfe).not.toContain(t('templates.saveAction'));
    expect(knoepfe.some((k) => k?.startsWith(t('manageApps.export')))).toBe(true);
  });
});

describe('„Apps verwalten“ führt Wissen gekennzeichnet, mit „Pflegen“ (ADR 0453)', () => {
  it('Öffnen führt nach Wissen, Pflegen in seine Verwaltung — wie bei der KI-Verwaltung', async () => {
    const el = await zeige(
      createElement(
        ManageAppsContext.Provider,
        {
          value: {
            apps: [KONSOLE, WISSEN, LAGER],
            isLoading: false,
            selectedAppId: null,
            setSelectedAppId: vi.fn(),
            invalidate: vi.fn(),
          },
        },
        createElement(AdminAppsList)
      )
    );
    expect(el.querySelector('[data-testid="app-bestandteil-wissen"]')?.textContent).toBe(
      t('bestandteil.badge')
    );
    expect(el.querySelector('[data-testid="app-pflegen-wissen"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="app-pflegen-core-console"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="app-pflegen-lager"]')).toBeNull();

    act(() => (el.querySelector('[data-testid="app-open-wissen"]') as HTMLElement).click());
    expect(navigate).toHaveBeenLastCalledWith({ to: '/$appSlug', params: { appSlug: 'wissen' } });
    act(() => (el.querySelector('[data-testid="app-pflegen-wissen"]') as HTMLElement).click());
    expect(navigate).toHaveBeenLastCalledWith({
      to: '/$appSlug/admin/overview',
      params: { appSlug: 'wissen' },
    });
    // The Core administration continues to open in the Administration (ADR 0452).
    act(() => (el.querySelector('[data-testid="app-open-core-console"]') as HTMLElement).click());
    expect(navigate).toHaveBeenLastCalledWith({ to: '/admin-global/ai-operations' });
  });
});

describe('„Versionen“ an einem Bestandteil', () => {
  it('keine Fassung lässt sich zurückholen — den Stand hält der Abgleich (ADR 0451)', async () => {
    get.mockImplementation(async (url: string) =>
      url.endsWith('/versions')
        ? {
            data: [
              {
                id: 9,
                version: 4,
                title: 'Stand vor',
                description: null,
                created_by: 'a',
                created_at: '2026-11-02T00:00:00Z',
              },
              {
                id: 8,
                version: 3,
                title: 'Auslieferung neu',
                description: null,
                created_by: 'a',
                created_at: '2026-11-02T00:00:00Z',
              },
              {
                id: 5,
                version: 2,
                title: 'Auslieferung alt',
                description: null,
                created_by: 'a',
                created_at: '2026-10-02T00:00:00Z',
              },
            ],
          }
        : { data: [] }
    );
    const el = await zeige(
      createElement(AppVersionsPanel, { apps: [KONSOLE, LAGER], appId: 186, onAppChange: vi.fn() })
    );
    const eintraege = [...el.querySelectorAll('li')];
    const knopf = (titel: string) =>
      eintraege.find((li) => li.textContent?.includes(titel))?.querySelector('button') ?? null;
    expect(knopf('Auslieferung neu')).toBeNull();
    expect(knopf('Auslieferung alt')).toBeNull();
    expect(knopf('Stand vor')).toBeNull();
    expect(el.querySelector('[data-testid="versionen-bestandteil"]')).not.toBeNull();
  });
});
