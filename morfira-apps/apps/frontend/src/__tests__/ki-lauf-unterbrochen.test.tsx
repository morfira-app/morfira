import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * ADR 0409 (physio demo PH2): A run that is interrupted in the middle of building ends with what
 * has been created. The thread shows the reason in the user's language, the way forward and the
 * checkpoint — also after reloading.
 */
const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../lib/api-client.js', () => ({ api: { post: vi.fn(), get, delete: vi.fn() } }));

import '../lib/i18n.js';
import i18n from 'i18next';
import { AiAgentChat } from '../features/admin/AiAgentChat.js';
import { ConfirmProvider } from '../features/shared/ConfirmProvider.js';

const t = i18n.t.bind(i18n);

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
const GRUND =
  'Die Antwort des Modells enthält einen Platzhalter, der keinem geschützten Wert zugeordnet ist.';

describe('Unterbrochener Lauf im Faden', () => {
  it('nennt den Grund und den Weg weiter statt der englischen Rückfall-Antwort', async () => {
    get.mockReset().mockImplementation(async (url: string) => {
      if (url.startsWith('/api/admin/ai-agent/status')) return { data: { configured: true } };
      if (url.startsWith('/api/admin/ai-agent/conversations/')) {
        return {
          data: {
            id: 5,
            messages: [
              { role: 'user', content: 'Bau mir eine Praxis-App' },
              {
                role: 'assistant',
                content: `Interrupted: ${GRUND} Tool calls so far: create_app (1 successful).`,
                build: { runId: 946, stopReason: 'error', stopError: GRUND },
              },
            ],
          },
        };
      }
      if (url.startsWith('/api/admin/ai-agent/conversations')) {
        return { data: [{ id: 5, title: 'x', updatedAt: '2026-11-06' }] };
      }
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
          createElement(ConfirmProvider, null, createElement(AiAgentChat, { appId: 7 }))
        )
      )
    );
    await warte();
    await warte();
    expect(container.textContent).toContain(t('ai.build.stoppedError', { grund: GRUND }));
    expect(container.textContent).toContain(t('ai.build.stoppedErrorHint'));
    expect(container.textContent).not.toContain('Interrupted:');
  });
});
