import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * ADR 0253 in the frontend — the user assistant runs actions of its pages, and the user
 * keeps control over it: below the answer it shows which action ran (or is waiting for
 * consent), how many records it touched, and a button takes it back — via the user's
 * route, only after the follow-up question.
 */

const { post, get } = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));
vi.mock('../lib/api-client.js', () => ({
  api: { post, get, delete: vi.fn() },
  ApiClientError: class extends Error {},
}));
// The receipt links into the form; the test does not need the router.
vi.mock('@tanstack/react-router', () => ({ Link: () => null }));

import '../lib/i18n.js';
import i18n from 'i18next';
import UserAssistantChat from '../features/assistant/UserAssistantChat.js';
import { ConfirmProvider } from '../features/shared/ConfirmProvider.js';

const t = i18n.t.bind(i18n);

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
const knopf = (label: string) =>
  [...document.querySelectorAll('button')].filter((b) => b.textContent === label);

describe('Anwender-Chat mit Aktionen (ADR 0253)', () => {
  const posten = [{ collection: 'rechnungen', recordKey: 'R-1', ergebnis: 'wiederherstellen' }];

  function zeige(): void {
    get.mockReset().mockImplementation(async (url: string) => {
      if (url === '/api/apps/7/assistant/conversations') return { data: [{ id: 3, title: 'x' }] };
      if (url === '/api/apps/7/assistant/conversations/3') {
        return {
          data: {
            id: 3,
            title: 'x',
            messages: [
              { role: 'user', content: 'Setz R-1 auf bezahlt und storniere R-2' },
              {
                role: 'assistant',
                content: 'R-1 ist bezahlt. Für R-2 brauche ich Ihre Zustimmung.',
                calls: [
                  { name: 'run_action', action: 'Bezahlt setzen', status: 'success' },
                  { name: 'run_action', action: 'Stornieren', confirmationRequired: true },
                ],
                lauf: {
                  runId: 77,
                  dataChanges: {
                    datensaetze: 1,
                    tabellen: [{ collection: 'rechnungen', datensaetze: 1 }],
                  },
                },
              },
            ],
          },
        };
      }
      if (url === '/api/apps/7/assistant/runs/77/data-rollback') return { data: posten };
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
            createElement(UserAssistantChat, {
              appId: 7,
              appSlug: 'elektro',
              viewCount: 1,
              actionCount: 2,
            })
          )
        )
      )
    );
  }

  it('zeigt Aktionen mit Ausgang, die Bilanz und nimmt über die Anwender-Route zurück', async () => {
    zeige();
    await warte();
    await warte();
    expect(container.textContent).toContain(t('userAssistant.actionCount', { count: 2 }));
    const aktionen = [...container.querySelectorAll('[data-testid="user-assistant-action"]')].map(
      (li) => li.textContent
    );
    expect(aktionen).toEqual([
      `Bezahlt setzen ${t('userAssistant.actionDone')}`,
      `Stornieren ${t('userAssistant.actionWaiting')}`,
    ]);
    expect(container.textContent).toContain(
      t('ai.build.dataRecords', { count: 1, tables: 'rechnungen' })
    );

    post.mockReset().mockResolvedValue({ data: posten });
    await act(async () => knopf(t('ai.build.dataRollback'))[0]!.click());
    await warte();
    expect(post).not.toHaveBeenCalled();
    await act(async () => knopf(t('ai.build.dataRollback')).at(-1)!.click());
    await warte();
    expect(post).toHaveBeenCalledWith('/api/apps/7/assistant/runs/77/data-rollback', {});
    expect(container.textContent).toContain(t('ai.build.dataRolledBack', { count: 1 }));
  });

  it('ohne Aktionen bleibt der Hinweis „ändern kann er nichts"', async () => {
    get.mockReset().mockResolvedValue({ data: [] });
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
    await warte();
    expect(container.textContent).toContain(t('userAssistant.empty'));
    expect(container.textContent).not.toContain(t('userAssistant.emptyActions'));
  });
});
