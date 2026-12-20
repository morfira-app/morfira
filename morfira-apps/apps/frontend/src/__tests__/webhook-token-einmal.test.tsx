import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Guard for ADR 0179 in the frontend: **The webhook token is shown exactly once.**
 *
 * The server only stores the hash; `GET /api/admin/actions/:id` only says `has_webhook`.
 * The panel therefore shows the address only right after creation — with a copy button and the
 * notice that it will not come again later — and for an existing webhook only “gesetzt” (set).
 */

const { post, get } = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));
vi.mock('../lib/api-client.js', () => ({ api: { post, get, delete: vi.fn() } }));

import '../lib/i18n.js';
import i18n from 'i18next';
import { WebhookPanel } from '../features/admin/WebhookPanel.js';
import { ConfirmProvider } from '../features/shared/ConfirmProvider.js';

const t = i18n.t.bind(i18n);
const TOKEN = 'beispiel0123456789abcdef0123456789abcdef01234567';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function zeige(hasWebhook: boolean): void {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(['action-webhook', 4], { data: { has_webhook: hasWebhook } });
  get.mockReset().mockResolvedValue({ data: { has_webhook: true } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(ConfirmProvider, null, createElement(WebhookPanel, { actionId: 4 }))
      )
    )
  );
}

const knopf = (label: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent === label);

describe('Webhook-Token wird genau einmal angezeigt (ADR 0179)', () => {
  it('nach dem Erzeugen: Adresse mit Token, Kopier-Knopf und Hinweis „nur jetzt"', async () => {
    zeige(false);
    post.mockReset().mockResolvedValue({ data: { webhookToken: TOKEN } });
    await act(async () => knopf(t('actions.webhook.generate'))!.click());

    expect(post).toHaveBeenCalledWith('/api/admin/actions/4/webhook', {});
    expect(container.textContent).toContain(`/api/hooks/${TOKEN}`);
    expect(container.textContent).toContain(t('actions.webhook.tokenOnce'));
    expect(knopf(t('common.copy'))).toBeDefined();
  });

  it('ein bestehender Webhook zeigt nur „gesetzt" — keine Adresse, kein Kopier-Knopf', () => {
    zeige(true);
    expect(container.textContent).toContain(t('actions.webhook.isSet'));
    expect(container.textContent).not.toContain('/api/hooks/');
    expect(knopf(t('common.copy'))).toBeUndefined();
    // Replacing and revoking remain possible.
    expect(knopf(t('actions.webhook.regenerate'))).toBeDefined();
    expect(knopf(t('actions.webhook.revoke'))).toBeDefined();
  });
});
