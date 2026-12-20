import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
// i18n runs in the test on the default language (en).
import '../lib/i18n.js';

/**
 * Guard for ADR 0467:
 *
 * - **L1:** At the level “Diese App” (this app), the **instance's** selection lists are not shown — they apply to the
 *   instance. Before, selection lists stood there that silently switched all apps when changed. In
 *   their place: the values that apply and the way to the instance. At the instance level they stay selectable.
 * - **L2:** If the server reports model defaults that name a different connection, the page says
 *   that the default connection does not reach calls without their own model — and which defaults
 *   take precedence. Without an overlap, no notice.
 */

const getMock = vi.fn();
const putMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { get: getMock, post: vi.fn(), put: putMock, delete: vi.fn() },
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
  appDefaultSlug: null as string | null,
  defaultOverriddenBy: [] as Array<{ fn: string | null; model: string; slug: string }>,
};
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

let llm = LLM;
beforeEach(() => {
  llm = { ...LLM, defaultOverriddenBy: [] };
  putMock.mockReset();
  getMock.mockReset().mockImplementation((pfad: string) => {
    if (pfad === '/api/apps')
      return Promise.resolve({ data: [{ id: 7, slug: 'listen', name: 'Listen' }] });
    if (pfad.endsWith('/llm-connections')) return Promise.resolve({ data: llm });
    if (pfad === '/api/admin/ai/default-model')
      return Promise.resolve({
        data: {
          model: '@anthropic-api/claude-haiku-5-5',
          models: [{ id: '@anthropic-api/claude-haiku-5-5', connection: 'Anthropic-API' }],
        },
      });
    if (pfad === '/api/admin/ai/function-models')
      return Promise.resolve({
        data: {
          functions: { agent: '@anthropic-api/claude-sonnet-5-5' },
          keys: ['agent', 'chat', 'meaning'],
          inherits: { meaning: 'agent' },
          models: [{ id: '@anthropic-api/claude-sonnet-5-5', connection: 'Anthropic-API' }],
        },
      });
    if (pfad.endsWith('/ki-standards'))
      return Promise.resolve({
        data: {
          app: { model: null, functions: {} },
          instanz: {
            model: '@anthropic-api/claude-haiku-5-5',
            functions: { agent: '@anthropic-api/claude-sonnet-5-5' },
          },
          keys: ['agent', 'chat', 'meaning'],
          inherits: { meaning: 'agent' },
          models: [{ id: '@anthropic-api/claude-sonnet-5-5', connection: 'Anthropic-API' }],
          ungueltig: [],
        },
      });
    return Promise.resolve({ data: {} });
  });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const q = (testid: string) => container.querySelector(`[data-testid="${testid}"]`);

describe('L1: Modell-Standards auf der Ebene „Diese App“', () => {
  it('in einer App keine Auswahlliste der Instanz — die Standards der App stehen auf „Diese App › KI“ (ADR 0471)', async () => {
    await zeige(createElement(AdminLlm), false);
    expect(q('ai-default-model')).toBeNull();
    expect(q('ai-function-models')).toBeNull();
    expect(q('app-ki-standards')).toBeNull();
    expect(putMock).not.toHaveBeenCalled();
  });

  it('auf der Instanz-Ebene bleiben sie wählbar', async () => {
    await zeige(createElement(AdminLlm), true);
    expect(q('ai-default-model')).not.toBeNull();
    expect(q('ai-function-models')).not.toBeNull();
    expect(q('app-ki-standards')).toBeNull();
  });
});

describe('L2: überdeckte Standardverbindung', () => {
  it('nennt die Verbindung und die Standards, die vorgehen', async () => {
    llm = {
      ...LLM,
      appDefaultSlug: 'anthropic-api',
      defaultOverriddenBy: [
        { fn: null, model: '@openrouter/openai/gpt-4o-mini', slug: 'openrouter' },
        { fn: 'agent', model: '@openrouter/anthropic/claude-sonnet-5', slug: 'openrouter' },
      ],
    };
    await zeige(createElement(AdminLlm), false);
    const hinweis = q('llm-standard-ueberdeckt');
    expect(hinweis).not.toBeNull();
    expect(hinweis?.textContent).toContain('anthropic-api');
    expect(hinweis?.textContent).toContain('@openrouter/openai/gpt-4o-mini');
    expect(hinweis?.textContent).toContain('@openrouter/anthropic/claude-sonnet-5');
  });

  it('ohne Überdeckung kein Hinweis', async () => {
    await zeige(createElement(AdminLlm), false);
    expect(q('llm-standard-ueberdeckt')).toBeNull();
  });
});
