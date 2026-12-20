import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * After an AI run that built something, the chat reloads the menu and app lists — as it already
 * does after discarding. Before, a newly created page only appeared in the menu after a reload,
 * although the assistant said it was there (found while recording the “KI-Assistent” explainer video).
 */

const { post, get, stream } = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn(), stream: vi.fn() }));
vi.mock('../lib/api-client.js', () => ({ api: { post, get, delete: vi.fn() } }));
vi.mock('../lib/sse-client.js', () => ({ openSseStream: stream }));

import '../lib/i18n.js';
import { AiAgentChat } from '../features/admin/AiAgentChat.js';
import { ConfirmProvider } from '../features/shared/ConfirmProvider.js';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollTo ??= () => undefined;
});

let container: HTMLElement;
let root: Root;

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const warte = () => act(async () => new Promise((r) => setTimeout(r, 0)));

const eimer = () => ({ added: [] as string[], removed: [] as string[], changed: [] as string[] });
const leer = {
  pages: eimer(),
  elements: { added: 0, removed: 0, changed: 0 },
  actions: eimer(),
  collections: eimer(),
  variables: eimer(),
  reports: eimer(),
  connectors: eimer(),
};

async function laufMit(diff: Record<string, unknown>): Promise<string[]> {
  get.mockReset().mockImplementation(async (url: string) => {
    if (url.startsWith('/api/admin/ai-agent/status')) return { data: { configured: true } };
    return { data: [] };
  });
  stream
    .mockReset()
    .mockImplementation(async (_url: string, _t: string, onMessage: (m: unknown) => void) => {
      onMessage({ data: { done: true, reply: 'Fertig.', diff } });
    });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidiert: string[] = [];
  const original = qc.invalidateQueries.bind(qc);
  qc.invalidateQueries = ((f?: { queryKey?: unknown[] }) => {
    invalidiert.push(String(f?.queryKey?.[0]));
    return original(f);
  }) as typeof qc.invalidateQueries;

  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(ConfirmProvider, null, createElement(AiAgentChat, { appId: 7 }))
      )
    )
  );
  await warte();

  const feld = container.querySelector('textarea')!;
  const setzer = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  act(() => {
    setzer.call(feld, 'Leg mir eine Kundenliste an');
    feld.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const senden = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Send');
  if (!senden) throw new Error('Senden-Knopf fehlt');
  await act(async () => senden.click());
  await warte();
  return invalidiert;
}

describe('Menü nach einem KI-Bau', () => {
  it('lädt Navigation und App-Listen nach, wenn der Lauf etwas geändert hat', async () => {
    const keys = await laufMit({
      ...leer,
      pages: { added: ['kunden'], removed: [], changed: [] },
      hasChanges: true,
    });
    expect(keys).toEqual(expect.arrayContaining(['app-nav', 'apps', 'admin-apps']));
  });

  it('lässt sie in Ruhe, wenn der Lauf nur gelesen hat', async () => {
    const keys = await laufMit({ ...leer, hasChanges: false });
    expect(keys).not.toContain('app-nav');
  });
});
