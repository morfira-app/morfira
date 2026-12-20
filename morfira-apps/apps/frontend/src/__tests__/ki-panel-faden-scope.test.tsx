import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Demo findings L1/A13: On first opening, the panel loaded the most recent app-free thread. If its
 * response only arrived after the app was settled (and the state had been cleared), its
 * messages and its identifier ended up in the panel — the selection showed “Neuer Chat” (New chat), the next message
 * went into the foreign thread, and the assistant received its history as context. It happened
 * twice on a production instance (runs 891 and 904 in the roofer thread 211).
 */

const { post, get, stream } = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn(), stream: vi.fn() }));
vi.mock('../lib/api-client.js', () => ({ api: { post, get, delete: vi.fn() } }));
vi.mock('../lib/sse-client.js', () => ({ openSseStream: stream }));

import '../lib/i18n.js';
import { AiAgentChat, withoutUiContext } from '../features/admin/AiAgentChat.js';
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

describe('Admin-Panel: Faden und App-Scope', () => {
  it('verwirft die Lade-Antwort eines Fadens, wenn inzwischen die App gewechselt hat', async () => {
    let fremdenFadenLiefern: (v: unknown) => void = () => undefined;
    get.mockReset().mockImplementation((url: string) => {
      if (url.startsWith('/api/admin/ai-agent/status')) {
        return Promise.resolve({ data: { configured: true } });
      }
      if (url === '/api/admin/ai-agent/conversations') {
        return Promise.resolve({
          data: [{ id: 211, appId: null, title: 'Dachdecker', updatedAt: '' }],
        });
      }
      if (url === '/api/admin/ai-agent/conversations?appId=459')
        return Promise.resolve({ data: [] });
      if (url === '/api/admin/ai-agent/conversations/211') {
        // Only arrives later — after the app switch.
        return new Promise((r) => (fremdenFadenLiefern = r));
      }
      return Promise.resolve({ data: [] });
    });
    stream.mockReset().mockResolvedValue(undefined);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const render = (appId?: number) =>
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(ConfirmProvider, null, createElement(AiAgentChat, appId ? { appId } : {}))
      );

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    // First without an app (the shell does not know it yet) — the app-free thread 211 is requested …
    act(() => root.render(render()));
    await warte();
    // … then the app is settled, and only after that the response for 211 arrives.
    act(() => root.render(render(459)));
    await warte();
    await act(async () => {
      fremdenFadenLiefern({
        data: {
          id: 211,
          messages: [{ role: 'user', content: 'Lege bitte eine App Dachdeckerei an' }],
        },
      });
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(container.textContent).not.toContain('Dachdeckerei');

    // The next message does NOT go into thread 211.
    const feld = container.querySelector('textarea')!;
    const setzer = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    act(() => {
      setzer.call(feld, 'Weiter mit Stufe 2');
      feld.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const senden = [...container.querySelectorAll('button')].find((b) =>
      /senden|send/i.test(b.textContent ?? '')
    )!;
    await act(async () => {
      senden.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    const body = JSON.parse((stream.mock.calls[0]![4] as { body: string }).body) as {
      appId?: number;
      conversationId?: number;
      messages: unknown[];
    };
    expect(body.appId).toBe(459);
    expect(body.conversationId).toBeUndefined();
    expect(body.messages).toHaveLength(1);
  });

  it('zeigt die Nachricht des Menschen ohne angehängte UI-Kontext-Zeile (Altfäden)', () => {
    expect(
      withoutUiContext('Weiter mit Stufe 2\n\n[UI context: open page: "projekte" (pageId 3508)]')
    ).toBe('Weiter mit Stufe 2');
    expect(withoutUiContext('ohne Kontext')).toBe('ohne Kontext');
  });
});
