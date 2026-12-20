import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * ADR 0600, Phase 4 in the frontend: the user assistant of an app shows its evidence like the
 * personal assistant — the bar takes the place of the view lines (ADR 0101), opens for the latest
 * answer and reads through the route of this app. An answer from before keeps its line.
 */

const { post, get } = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));
vi.mock('../lib/api-client.js', () => ({
  api: { post, get, delete: vi.fn() },
  ApiClientError: class extends Error {},
}));
vi.mock('@tanstack/react-router', () => ({ Link: () => null }));

import '../lib/i18n.js';
import UserAssistantChat from '../features/assistant/UserAssistantChat.js';
import { ConfirmProvider } from '../features/shared/ConfirmProvider.js';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});
const warte = () => act(async () => new Promise((r) => setTimeout(r, 0)));

const beleg = {
  tool: 'apps_query_view',
  args: { view: 'rechnungen.liste', filters: [{ field: 'status', op: 'ne', value: 'Bezahlt' }] },
  total: 7,
  fingerprint: 'a'.repeat(16),
  day: '2026-12-11',
};
const lesung = {
  ok: true,
  tool: 'apps_query_view',
  app: 'elektro',
  target: 'rechnungen.liste',
  title: 'Rechnungen',
  link: { appSlug: 'elektro', pageSlug: 'rechnungen' },
  columns: [{ field: 'nr', title: 'Nr.' }],
  rows: [{ nr: 'RE-1' }, { nr: 'RE-2' }],
  total: 7,
  truncated: true,
  aggregates: null,
  groups: null,
  filters: [{ field: 'status', title: 'Status', op: 'ne', value: 'Bezahlt' }],
  sort: null,
  day: '2026-12-11',
  totalThen: 7,
  changed: false,
};

async function zeige(messages: unknown[]): Promise<void> {
  get.mockReset().mockImplementation(async (url: string) => {
    if (url === '/api/apps/7/assistant/conversations') return { data: [{ id: 3, title: 'x' }] };
    if (url === '/api/apps/7/assistant/conversations/3') {
      return { data: { id: 3, title: 'x', messages } };
    }
    if (url === '/api/apps/7/assistant/conversations/3/belege/77/0') return { data: lesung };
    return { data: [] };
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(
          ConfirmProvider,
          null,
          createElement(UserAssistantChat, { appId: 7, appSlug: 'elektro', viewCount: 1 })
        )
      )
    )
  );
  for (let i = 0; i < 4; i++) await warte();
}

const frage = { role: 'user', content: 'Welche Rechnungen sind offen?' };
const aufruf = { name: 'query_view', view: 'rechnungen.liste', rows: 7, total: 7 };

describe('Belege des Anwender-Assistenten (ADR 0600, Phase 4)', () => {
  it('zeigt die Belegleiste statt der Ansichtszeile und liest über die Route dieser App', async () => {
    await zeige([
      frage,
      {
        role: 'assistant',
        content: 'Sieben Rechnungen sind offen.',
        calls: [aufruf],
        belege: [beleg],
        belegeLauf: 77,
      },
    ]);
    const leiste = container.querySelector('[data-testid="belege"]');
    expect(leiste).not.toBeNull();
    // The latest answer, 7 hits: opened by itself, read through the route of this app.
    expect(get).toHaveBeenCalledWith('/api/apps/7/assistant/conversations/3/belege/77/0');
    const inhalt = container.querySelector('[data-testid="beleg-0-inhalt"]');
    expect(inhalt?.textContent).toContain('RE-1');
    // The old line “rechnungen.liste · 7 Treffer” is not shown twice.
    expect([...container.querySelectorAll('.font-mono')].map((e) => e.textContent)).not.toContain(
      'rechnungen.liste'
    );
  });

  it('eine Antwort von vorher behält ihre Ansichtszeile', async () => {
    await zeige([frage, { role: 'assistant', content: 'Sieben.', calls: [aufruf] }]);
    expect(container.querySelector('[data-testid="belege"]')).toBeNull();
    expect([...container.querySelectorAll('.font-mono')].map((e) => e.textContent)).toContain(
      'rechnungen.liste'
    );
  });
});
