import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Application, AppNavPage } from '@morfira/types';

/**
 * The page icon chosen in the page builder (`meta.icon`) appears in the app's menu.
 *
 * The chain was intact up to the browser — stored in `application_page.meta`, delivered by
 * `/api/apps/:id/nav`, typed in `AppNavPage.meta.icon` — only nobody drew it: the menu
 * read only the title from `meta`.
 */

let navPages: AppNavPage[] = [];
/**
 * Stable answers as with TanStack Query — an object that is new on every render would make the menu's
 * effects (which depend on the data) run again endlessly.
 */
let navAntwort = { data: { data: navPages }, isLoading: false };
const LEER = { data: undefined, isLoading: false };

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, className }: { children: ReactNode; className?: string }) =>
    createElement('a', { className }, children),
  useLocation: () => ({ pathname: '/demo/start' }),
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey }: { queryKey: unknown[] }) =>
    queryKey[0] === 'app-nav' ? navAntwort : LEER,
}));
vi.mock('../lib/api-client.js', () => ({ api: { get: vi.fn() } }));

const { AppNav } = await import('../features/shell/AppNav.js');

const APP = { id: 1, slug: 'demo', name: 'Demo', meta: {} } as unknown as Application;
const seite = (id: number, title: string, icon?: string): AppNavPage =>
  ({
    id,
    slug: `s${id}`,
    parentId: null,
    sortOrder: id,
    meta: { title, ...(icon !== undefined ? { icon } : {}) },
  }) as AppNavPage;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
});

function mount() {
  navAntwort = { data: { data: navPages }, isLoading: false };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(createElement(AppNav, { app: APP, currentPageSlug: 's1' })));
}

const eintrag = (title: string) =>
  [...container!.querySelectorAll('a')].find((a) => a.textContent?.includes(title))!;

describe('Seiten-Icons im App-Menü', () => {
  it('zeichnet das gewählte Icon vor dem Titel', () => {
    navPages = [seite(1, 'Start', 'boxicons:bx-home'), seite(2, 'Kunden', 'boxicons:bx-user')];
    mount();
    expect(eintrag('Start').querySelector('i.bx.bx-home')).not.toBeNull();
    expect(eintrag('Kunden').querySelector('i.bx.bx-user')).not.toBeNull();
  });

  it('hält den Platz frei, wenn nur manche Seiten ein Icon haben — die Titel fluchten', () => {
    navPages = [seite(1, 'Start', 'boxicons:bx-home'), seite(2, 'Kunden')];
    mount();
    expect(eintrag('Kunden').querySelector('span[aria-hidden="true"]')).not.toBeNull();
    expect(eintrag('Kunden').querySelector('i')).toBeNull();
  });

  it('ohne ein einziges Icon bleibt das Menü, wie es war', () => {
    navPages = [seite(1, 'Start'), seite(2, 'Kunden', '')];
    mount();
    expect(eintrag('Start').querySelector('span[aria-hidden="true"]')).toBeNull();
  });
});
