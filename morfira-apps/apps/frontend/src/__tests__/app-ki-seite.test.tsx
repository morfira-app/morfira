import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
// i18n runs in the test on the default language (en).
import '../lib/i18n.js';

/**
 * Guard for ADR 0471: **This app › AI** in one place —
 * grants read-only with a path to the matrix, the app's model defaults, every use with the verdict
 * of the runtime, unused grants, the app's quota with a path to AI consumption. No
 * build assistant any more (E6: it lives in the panel) and no “+ Verbindung” (+ connection; ADR 0469).
 */

const getMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { get: getMock, post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ appSlug: 'listen' }),
  Link: ({
    to,
    search,
    children,
    ...rest
  }: {
    to: string;
    search: { tab: string };
    children: ReactNode;
  }) => createElement('a', { ...rest, 'data-to': to, 'data-tab': search.tab }, children),
}));
const chat = vi.fn(() => null);
vi.mock('../features/admin/AiAgentChat.js', () => ({ AiAgentChat: chat }));

const { default: AdminAppKi } = await import('../features/admin/AdminAppKi.js');
const { ConnectionScopeProvider } = await import('../features/admin/connections/scope.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const ANTWORTEN: Record<string, unknown> = {
  '/api/apps': [{ id: 5, slug: 'listen', name: 'Listen' }],
  '/api/admin/apps/5/llm-grants': {
    standard: { connectionSlug: 'anthropic-api', models: ['@anthropic-api/claude-haiku-5-5'] },
    connections: [
      { slug: 'anthropic-api', name: 'Anthropic', isActive: true, isStandard: true, grants: [] },
      {
        slug: 'openrouter',
        name: 'OpenRouter',
        isActive: true,
        isStandard: false,
        grants: [{ id: 1, model: 'openai/gpt-5', erteiltVon: 'admin', erteiltAm: null }],
      },
    ],
  },
  '/api/admin/apps/5/ki-standards': {
    app: { model: null, functions: {} },
    instanz: { model: '@anthropic-api/claude-haiku-5-5', functions: {} },
    keys: ['agent'],
    inherits: {},
    models: [],
    ungueltig: [],
  },
  '/api/admin/apps/5/ki-nutzung': {
    stellen: [
      {
        ort: 'seite',
        ortName: 'Start',
        ortId: 7,
        ortSlug: 'start',
        typ: 'ai-chat',
        modell: '${app.STARK}',
        wirksam: '@openrouter/anthropic/claude-opus-5',
        status: 'nicht-freigegeben',
      },
      {
        ort: 'aktion',
        ortName: 'Angebot',
        ortId: 3,
        typ: 'ai_generate',
        modell: null,
        wirksam: null,
        status: 'standard',
      },
    ],
    freigaben: [{ connectionSlug: 'openrouter', model: 'openai/gpt-5', genutzt: false }],
    kontingent: [
      {
        id: 2,
        scope: 'app',
        limitTokens: 500,
        usedTokens: 50,
        ratio: 0.1,
        state: 'ok',
        enforce: false,
        active: true,
      },
    ],
  },
};

let container: HTMLElement;
let root: Root;

beforeEach(async () => {
  getMock.mockReset().mockImplementation((pfad: string) => {
    const a = ANTWORTEN[pfad];
    return a === undefined
      ? Promise.reject(new Error(`unerwartet: ${pfad}`))
      : Promise.resolve({ data: a });
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(ConnectionScopeProvider, {
          global: false,
          children: createElement(AdminAppKi),
        })
      )
    );
  });
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const q = (id: string) => container.querySelector(`[data-testid="${id}"]`);

describe('Diese App › KI', () => {
  it('Freigaben nur lesend mit Weg zur Matrix, dazu die Modell-Standards der App', () => {
    expect(q('llm-grants-lesend')).not.toBeNull();
    expect(q('llm-grants-matrix')?.getAttribute('data-tab')).toBe('grants');
    expect(q('app-ki-standards')).not.toBeNull();
    expect(q('model-standards-instance')?.getAttribute('data-tab')).toBe('connections');
  });

  it('jede Nutzung mit dem Urteil der Laufzeit, ungenutzte Freigaben benannt', () => {
    const nutzung = q('app-ki-nutzung')!;
    expect(nutzung.textContent).toContain('Page “Start”');
    expect(nutzung.textContent).toContain('@openrouter/anthropic/claude-opus-5');
    expect(q('app-ki-nutzung-status-0')?.textContent).toContain('not granted');
    expect(q('app-ki-nutzung-status-1')?.textContent).toContain('takes the default');
    expect(q('app-ki-ungenutzt')?.textContent).toContain('@openrouter/openai/gpt-5');
  });

  it('das Kontingent der App mit Weg zum KI-Verbrauch', () => {
    const k = q('app-ki-kontingent')!;
    expect(k.textContent).toContain('This app');
    expect(k.textContent).toContain('50 of 500 tokens (10 %)');
    expect(k.textContent).toContain('warns only');
    expect(q('app-ki-kontingent-pflegen')?.getAttribute('data-tab')).toBe('ai-usage');
  });

  it('kein Bau-Assistent und kein Anlegen von Verbindungen', () => {
    expect(chat).not.toHaveBeenCalled();
    const knoepfe = [...container.querySelectorAll('button')].map((b) => b.textContent ?? '');
    expect(knoepfe.some((k) => /connection/i.test(k))).toBe(false);
  });
});
