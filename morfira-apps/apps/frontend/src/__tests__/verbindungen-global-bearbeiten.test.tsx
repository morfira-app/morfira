import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
// i18n runs in the test on the default language (en).
import '../lib/i18n.js';

/**
 * Where one edits a global connection. In an app it is only visible — there, instead of
 * edit/delete, the way to the instance level is shown (before, the buttons were missing without a word). And at
 * the instance level itself, global database and REST connectors can be edited: The
 * server reports every entry there as `is_global`, and the lists hid the buttons exactly then
 * — a global connector could be changed nowhere anymore.
 */

const getMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { get: getMock, post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ appSlug: 'listen' }),
  Link: ({
    to,
    params,
    search,
    children,
    ...rest
  }: {
    to: string;
    params?: { appSlug: string };
    search: { tab: string };
    children: ReactNode;
  }) =>
    createElement(
      'a',
      {
        ...rest,
        'data-to': params ? to.replace('$appSlug', params.appSlug) : to,
        'data-tab': search.tab,
      },
      children
    ),
}));
vi.mock('../features/admin/AiAgentChat.js', () => ({ AiAgentChat: () => null }));

const { default: AdminLlm } = await import('../features/admin/AdminLlm.js');
const { AdminConnectors } = await import('../features/admin/AdminConnectors.js');
const { AdminHttpConnectors } = await import('../features/admin/AdminHttpConnectors.js');
const { ConnectionScopeProvider } = await import('../features/admin/connections/scope.js');
const { ConfirmProvider } = await import('../features/shared/ConfirmProvider.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const LLM = {
  connections: [
    {
      id: 0,
      name: 'Umgebung (.env)',
      slug: 'env',
      provider: 'openai-compatible',
      config: { baseUrl: 'http://core-backend:8000/v1' },
      secret_ref: null,
      is_active: true,
      is_global: true,
      is_env: true,
    },
    {
      id: 5,
      name: 'Anthropic-API',
      slug: 'anthropic-api',
      provider: 'anthropic',
      config: { defaultModel: 'claude-sonnet-5-5' },
      secret_ref: 'db:anthropic',
      is_active: true,
      is_global: true,
      is_env: false,
    },
  ],
  providers: [{ type: 'anthropic', needsBaseUrl: false, canListModels: true }],
  defaultSlug: 'anthropic-api',
  appDefaultSlug: null,
};
const DB = [
  {
    id: 3,
    name: 'Warenwirtschaft',
    type: 'postgres',
    config: { host: 'db.intern', database: 'ww' },
    secret_ref: null,
    is_active: true,
    updated_at: '2026-10-14T08:00:00Z',
    is_global: true,
  },
];
const HTTP = [
  {
    id: 4,
    name: 'TMDb',
    config: { baseUrl: 'https://api.themoviedb.org/3', auth: { type: 'none' } },
    secret_ref: null,
    is_active: true,
    updated_at: '2026-10-14T08:00:00Z',
    is_global: true,
  },
];

let container: HTMLElement;
let root: Root;

async function zeige(el: ReturnType<typeof createElement>, global: boolean) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(
          ConfirmProvider,
          null,
          createElement(ConnectionScopeProvider, { global, children: el })
        )
      )
    );
  });
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

const knoepfe = () =>
  [...container.querySelectorAll('button')].map((b) => b.textContent?.trim() ?? '');
const links = () =>
  [...container.querySelectorAll('[data-testid="edit-globally"]')].map((a) => ({
    to: a.getAttribute('data-to'),
    tab: a.getAttribute('data-tab'),
  }));

beforeEach(() => {
  getMock.mockReset().mockImplementation((pfad: string) => {
    if (pfad === '/api/apps')
      return Promise.resolve({ data: [{ id: 7, slug: 'listen', name: 'Listen' }] });
    if (pfad.endsWith('/llm-connections')) return Promise.resolve({ data: LLM });
    if (pfad.endsWith('/http-connectors')) return Promise.resolve({ data: HTTP });
    if (pfad.endsWith('/connectors')) return Promise.resolve({ data: DB });
    return Promise.resolve({ data: { model: null, models: [], functions: {}, keys: [] } });
  });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('Globale Verbindungen in einer App', () => {
  it('KI: statt Bearbeiten der Weg zur Instanz-Ebene, die Env-Verbindung ohne beides', async () => {
    await zeige(createElement(AdminLlm), false);
    expect(knoepfe()).not.toContain('Edit');
    expect(knoepfe()).not.toContain('Delete');
    // The cross-app AI connections are maintained under “KI & Wissen › KI-Modelle” (ADR 0462).
    expect(links()).toEqual([{ to: '/admin-global/ai-models', tab: 'connections' }]);
    // Creating happens only in the instance (ADR 0469) — in an app there is no button.
    expect(knoepfe()).not.toContain('+ Connection');
  });

  it('Datenbank und REST: ebenso, mit dem Reiter Datenquellen', async () => {
    await zeige(
      createElement(
        'div',
        null,
        createElement(AdminConnectors),
        createElement(AdminHttpConnectors)
      ),
      false
    );
    expect(knoepfe()).not.toContain('Edit');
    expect(links()).toEqual([
      { to: '/admin-global/connections', tab: 'data-sources' },
      { to: '/admin-global/connections', tab: 'data-sources' },
    ]);
  });
});

describe('Globale Verbindungen auf der Instanz-Ebene', () => {
  it('KI: bearbeiten und löschen, kein Verweis', async () => {
    await zeige(createElement(AdminLlm), true);
    expect(knoepfe()).toContain('+ Connection');
    expect(knoepfe().filter((k) => k === 'Edit')).toHaveLength(1);
    expect(links()).toEqual([]);
  });

  it('Datenbank und REST lassen sich bearbeiten — vorher fehlten die Knöpfe auch hier', async () => {
    await zeige(
      createElement(
        'div',
        null,
        createElement(AdminConnectors),
        createElement(AdminHttpConnectors)
      ),
      true
    );
    expect(knoepfe().filter((k) => k === 'Edit')).toHaveLength(2);
    expect(knoepfe().filter((k) => k === 'Delete')).toHaveLength(2);
    expect(links()).toEqual([]);
    expect(container.textContent).not.toContain('Global');
  });
});
