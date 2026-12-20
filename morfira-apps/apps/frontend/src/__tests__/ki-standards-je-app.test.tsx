import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
// i18n runs in the test on the default language (en).
import '../lib/i18n.js';

/**
 * Guard for ADR 0470: **model defaults of this app.**
 *
 * - Only what is allowed is offered (the route's list); the empty option says what applies then —
 *   inherited app function, app in general or the instance (same order as in the backend).
 * - A choice writes via `PUT …/ki-standards` with `fnKey` (`null` = general).
 * - A set model that is no longer allowed stays visible and is marked.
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
    search,
    children,
    ...rest
  }: {
    to: string;
    search: { tab: string };
    children: ReactNode;
  }) => createElement('a', { ...rest, 'data-to': to, 'data-tab': search.tab }, children),
}));

const { AppKiStandards, geltendOhneEigeneWahl } =
  await import('../features/admin/AppKiStandards.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const DATEN = {
  app: { model: null as string | null, functions: { agent: '@openrouter/openai/gpt-5' } },
  instanz: {
    model: '@anthropic-api/claude-haiku-5-5',
    functions: { chat: '@anthropic-api/claude-sonnet-5-5' },
  },
  keys: ['agent', 'chat', 'meaning', 'summarize'],
  inherits: { meaning: 'agent' },
  models: [
    {
      id: '@anthropic-api/claude-haiku-5-5',
      connection: 'Anthropic',
      connectionSlug: 'anthropic-api',
    },
    { id: '@openrouter/openai/gpt-5', connection: 'OpenRouter', connectionSlug: 'openrouter' },
  ],
  ungueltig: [] as Array<{ fn: string | null; model: string; grund: string }>,
};

let container: HTMLElement | undefined;
let root: Root | undefined;
let daten = DATEN;

async function zeige() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(AppKiStandards, { appId: 5 })
      )
    );
  });
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}
const q = (id: string) => container!.querySelector<HTMLSelectElement>(`[data-testid="${id}"]`);
const optionen = (id: string) => [...(q(id)?.querySelectorAll('option') ?? [])].map((o) => o.value);

beforeEach(() => {
  daten = structuredClone(DATEN);
  putMock.mockReset().mockResolvedValue({ data: {} });
  getMock.mockReset().mockImplementation(() => Promise.resolve({ data: daten }));
});
afterEach(() => {
  const r = root;
  if (r) act(() => r.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

describe('was ohne eigene Wahl greift (rein)', () => {
  it('geerbte App-Funktion → App allgemein → Instanz-Funktion → Instanz allgemein', () => {
    expect(geltendOhneEigeneWahl(DATEN, 'meaning')).toEqual({
      quelle: 'app-fn',
      wert: '@openrouter/openai/gpt-5',
      von: 'agent',
    });
    expect(geltendOhneEigeneWahl(DATEN, 'chat')).toEqual({
      quelle: 'instanz',
      wert: '@anthropic-api/claude-sonnet-5-5',
    });
    expect(geltendOhneEigeneWahl(DATEN, 'summarize').wert).toBe('@anthropic-api/claude-haiku-5-5');
    expect(
      geltendOhneEigeneWahl({ ...DATEN, app: { ...DATEN.app, model: '@x/y' } }, 'chat').quelle
    ).toBe('app');
    expect(geltendOhneEigeneWahl(DATEN, null).wert).toBe('@anthropic-api/claude-haiku-5-5');
  });
});

describe('Modell-Standards dieser App', () => {
  it('bietet nur das Erlaubte an, die leere Option sagt, was greift', async () => {
    await zeige();
    expect(getMock).toHaveBeenCalledWith('/api/admin/apps/5/ki-standards');
    expect(optionen('app-ki-standard-chat')).toEqual([
      '',
      '@anthropic-api/claude-haiku-5-5',
      '@openrouter/openai/gpt-5',
    ]);
    expect(q('app-ki-standard-chat')?.options[0]?.textContent).toContain(
      '@anthropic-api/claude-sonnet-5-5'
    );
    expect(q('app-ki-standard-meaning')?.options[0]?.textContent).toMatch(/agent/i);
    expect(q('app-ki-standard-agent')?.value).toBe('@openrouter/openai/gpt-5');
    expect(
      container!
        .querySelector('[data-testid="app-ki-standards-freigaben"]')
        ?.getAttribute('data-tab')
    ).toBe('grants');
  });

  it('eine Wahl schreibt — allgemein mit fnKey null', async () => {
    await zeige();
    const liste = q('app-ki-standard-default')!;
    await act(async () => {
      liste.value = '@anthropic-api/claude-haiku-5-5';
      liste.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(putMock).toHaveBeenCalledWith('/api/admin/apps/5/ki-standards', {
      fnKey: null,
      model: '@anthropic-api/claude-haiku-5-5',
    });
  });

  it('ein nicht mehr erlaubtes Modell bleibt sichtbar und ist markiert', async () => {
    daten.app.functions = { agent: '@openrouter/anthropic/claude-opus-5' };
    daten.ungueltig = [
      { fn: 'agent', model: '@openrouter/anthropic/claude-opus-5', grund: 'nicht-freigegeben' },
    ];
    await zeige();
    expect(q('app-ki-standard-agent')?.value).toBe('@openrouter/anthropic/claude-opus-5');
    expect(
      container!.querySelector('[data-testid="app-ki-standard-agent-ungueltig"]')?.textContent
    ).toContain('no longer granted');
  });
});
