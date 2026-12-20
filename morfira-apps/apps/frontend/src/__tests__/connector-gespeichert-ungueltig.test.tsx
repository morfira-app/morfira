import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * A saved connector that fails a current rule (final round R4) dropped out entirely
 * — “invalid descriptor”, no hint in the form. The form says on opening what is invalid,
 * and rejects a method overrider in the default headers, with a translated message.
 */
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, p?: Record<string, unknown>) =>
      p?.['name'] ? `${key}:${String(p['name'])}` : key,
    i18n: { language: 'de' },
  }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));
vi.mock('../lib/api-client.js', () => ({
  api: { post: vi.fn(), put: vi.fn(), get: vi.fn(async () => ({ data: [] })) },
  ApiClientError: class extends Error {},
}));

const { HttpConnectorFormModal } = await import('../features/admin/HttpConnectorFormModal.js');

let container: HTMLDivElement;
let root: Root;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function zeige(config: Record<string, unknown>) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const client = new QueryClient();
  act(() =>
    root.render(
      createElement(QueryClientProvider, {
        client,
        children: createElement(HttpConnectorFormModal as never, {
          appId: 1,
          connector: { id: 5, name: 'alt', config, secret_ref: null, is_active: true },
          onClose: vi.fn(),
          onSaved: vi.fn(),
        }),
      })
    )
  );
}

describe('Formular eines ungültigen gespeicherten Connectors', () => {
  it('nennt beim Öffnen Feld und übersetzten Grund', () => {
    zeige({
      baseUrl: 'https://x.example.org',
      defaultHeaders: { 'X-HTTP-Method-Override': 'DELETE' },
    });
    const hinweis = container.querySelector('[data-testid="connector-gespeichert-ungueltig"]');
    expect(hinweis?.textContent).toContain('httpConnectors.storedInvalid');
    expect(hinweis?.textContent).toContain(
      'defaultHeaders.X-HTTP-Method-Override: connectorOps.issue.methodOverride:X-HTTP-Method-Override'
    );
  });

  it('ein gültiger zeigt nichts', () => {
    zeige({ baseUrl: 'https://x.example.org', defaultHeaders: { Accept: 'a' } });
    expect(container.querySelector('[data-testid="connector-gespeichert-ungueltig"]')).toBeNull();
  });
});
