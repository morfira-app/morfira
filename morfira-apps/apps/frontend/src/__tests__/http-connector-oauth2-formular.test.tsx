import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { httpConnectorConfigSchema } from '@morfira/zod-schemas';

/**
 * The REST API form knows OAuth2 client credentials (ADR 0435): fields of their own, hint, and
 * what is saved is a valid descriptor — when editing it comes back unchanged.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const postMock = vi.fn().mockResolvedValue({ data: { id: 1 } });
const putMock = vi.fn().mockResolvedValue({ data: { id: 1 } });
vi.mock('../lib/api-client.js', () => ({
  api: { post: postMock, put: putMock, get: vi.fn() },
  // Like the real class — `describeApiError` reads `code`, `details`, `status`.
  ApiClientError: class ApiClientError extends Error {
    code: string;
    details?: unknown;
    status: number;
    constructor(error: { code: string; message: string; details?: unknown }, status = 0) {
      super(error.message);
      this.code = error.code;
      this.details = error.details;
      this.status = status;
    }
  },
}));
const { ApiClientError } = await import('../lib/api-client.js');

const { HttpConnectorFormModal } = await import('../features/admin/HttpConnectorFormModal.js');

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  postMock.mockClear();
  putMock.mockClear();
});

async function render(connector?: unknown) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(HttpConnectorFormModal, {
          ...(connector ? { connector: connector as never } : {}),
          onSaved: vi.fn(),
          onClose: vi.fn(),
        })
      )
    );
  });
  return container;
}

function setze(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const proto =
    el instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(
    new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })
  );
}

/** The input field under a label (i18n key, because `t` returns the key). */
function feld(c: HTMLElement, label: string) {
  const l = [...c.querySelectorAll('label')].find((x) => x.textContent === label);
  expect(l, `Beschriftung ${label}`).toBeDefined();
  return l!.parentElement!.querySelector('input, select, textarea') as
    | HTMLInputElement
    | HTMLSelectElement
    | HTMLTextAreaElement;
}

describe('REST-API-Formular: OAuth2 (Client Credentials)', () => {
  it('bietet die Anmeldeart an und zeigt ihre Felder samt Hinweis', async () => {
    const c = await render();
    const auswahl = feld(c, 'httpConnectors.authLabel') as HTMLSelectElement;
    expect([...auswahl.options].map((o) => o.value)).toContain('oauth2_client');
    expect(c.textContent).not.toContain('httpConnectors.tokenUrlLabel');
    await act(async () => setze(auswahl, 'oauth2_client'));
    expect(c.textContent).toContain('httpConnectors.oauth2Hint');
    for (const l of [
      'httpConnectors.tokenUrlLabel',
      'httpConnectors.clientIdRefLabel',
      'httpConnectors.clientSecretRefLabel',
      'httpConnectors.scopeLabel',
      'httpConnectors.clientAuthLabel',
      'httpConnectors.tokenParamsLabel',
    ]) {
      expect(c.textContent).toContain(l);
    }
  });

  it('speichert einen gültigen Deskriptor', async () => {
    const c = await render();
    await act(async () => {
      setze(feld(c, 'httpConnectors.nameLabel'), 'Graph');
      setze(feld(c, 'httpConnectors.baseUrlLabel'), 'https://graph.microsoft.com/v1.0');
      setze(feld(c, 'httpConnectors.authLabel'), 'oauth2_client');
    });
    await act(async () => {
      setze(
        feld(c, 'httpConnectors.tokenUrlLabel'),
        'https://login.microsoftonline.com/t/oauth2/v2.0/token'
      );
      setze(feld(c, 'httpConnectors.clientIdRefLabel'), '${secret:db:graph_client_id}');
      setze(feld(c, 'httpConnectors.clientSecretRefLabel'), '${secret:db:graph_client_secret}');
      setze(feld(c, 'httpConnectors.scopeLabel'), 'https://graph.microsoft.com/.default');
      setze(feld(c, 'httpConnectors.clientAuthLabel'), 'client_secret_basic');
      setze(feld(c, 'httpConnectors.tokenParamsLabel'), '{ "resource": "https://graph" }');
    });
    const speichern = [...c.querySelectorAll('button')].find(
      (b) => b.textContent === 'common.save'
    )!;
    await act(async () => speichern.click());

    expect(postMock).toHaveBeenCalledTimes(1);
    const body = postMock.mock.calls[0]![1] as { name: string; config: unknown };
    expect(body.name).toBe('Graph');
    const config = httpConnectorConfigSchema.parse(body.config);
    expect(config.auth).toEqual({
      kind: 'oauth2_client',
      tokenUrl: 'https://login.microsoftonline.com/t/oauth2/v2.0/token',
      clientIdRef: '${secret:db:graph_client_id}',
      clientSecretRef: '${secret:db:graph_client_secret}',
      scope: 'https://graph.microsoft.com/.default',
      tokenParams: { resource: 'https://graph' },
      clientAuth: 'client_secret_basic',
    });
  });

  it('beim Bearbeiten kommt die Anmeldung unverändert zurück', async () => {
    const auth = {
      kind: 'oauth2_client',
      tokenUrl: 'https://login.example/token',
      clientIdRef: 'cid',
      clientSecretRef: '${secret:db:s}',
      scope: 'a b',
      tokenParams: { audience: 'x' },
    };
    const c = await render({
      id: 9,
      name: 'Bestand',
      config: { baseUrl: 'https://api.example', auth },
      secret_ref: null,
      is_active: true,
    });
    const speichern = [...c.querySelectorAll('button')].find(
      (b) => b.textContent === 'common.save'
    )!;
    await act(async () => speichern.click());
    expect(putMock).toHaveBeenCalledTimes(1);
    expect((putMock.mock.calls[0]![1] as { config: { auth: unknown } }).config.auth).toEqual(auth);
  });

  it('ungültiges JSON in den Zusatzfeldern speichert nicht, sondern meldet sich', async () => {
    const c = await render();
    await act(async () => {
      setze(feld(c, 'httpConnectors.nameLabel'), 'X');
      setze(feld(c, 'httpConnectors.baseUrlLabel'), 'https://api.example');
      setze(feld(c, 'httpConnectors.authLabel'), 'oauth2_client');
    });
    await act(async () => {
      setze(feld(c, 'httpConnectors.clientSecretRefLabel'), '${secret:db:s}');
      setze(feld(c, 'httpConnectors.tokenParamsLabel'), '{ kaputt');
    });
    const speichern = [...c.querySelectorAll('button')].find(
      (b) => b.textContent === 'common.save'
    )!;
    await act(async () => speichern.click());
    expect(postMock).not.toHaveBeenCalled();
    expect(c.textContent).toContain('httpConnectors.tokenParamsInvalid');
  });

  /** Fills in a valid OAuth2 login; `over` then changes individual fields. */
  async function ausfuellen(c: HTMLElement, over: Record<string, string> = {}) {
    await act(async () => {
      setze(feld(c, 'httpConnectors.nameLabel'), 'Graph');
      setze(feld(c, 'httpConnectors.baseUrlLabel'), 'https://graph.example');
      setze(feld(c, 'httpConnectors.authLabel'), 'oauth2_client');
    });
    await act(async () => {
      setze(feld(c, 'httpConnectors.tokenUrlLabel'), 'https://login.example/token');
      setze(feld(c, 'httpConnectors.clientIdRefLabel'), 'cid');
      setze(feld(c, 'httpConnectors.clientSecretRefLabel'), '${secret:db:s}');
      for (const [label, wert] of Object.entries(over)) setze(feld(c, label), wert);
    });
  }
  const speichern = async (c: HTMLElement) => {
    const knopf = [...c.querySelectorAll('button')].find((b) => b.textContent === 'common.save')!;
    await act(async () => knopf.click());
  };

  it('ein Geheimnis im Klartext wird vor dem Absenden abgefangen — mit Hinweis, was zu tun ist', async () => {
    const c = await render();
    await ausfuellen(c, { 'httpConnectors.clientSecretRefLabel': 'mein-echtes-geheimnis' });
    await speichern(c);
    expect(postMock).not.toHaveBeenCalled();
    expect(c.textContent).toContain('httpConnectors.clientSecretRefInvalid');
    expect(c.textContent).not.toContain('mein-echtes-geheimnis-');
  });

  it('ein Eintrag mit Port in der Host-Freigabe ist ein Eingabefehler', async () => {
    const c = await render();
    await ausfuellen(c, { 'httpConnectors.allowHostsLabel': 'localhost\n127.0.0.1:18480' });
    await speichern(c);
    expect(postMock).not.toHaveBeenCalled();
    expect(c.textContent).toContain('httpConnectors.allowHostsPort');
  });

  it('die Feldbefunde des Servers erscheinen, nicht nur „Invalid request body“', async () => {
    postMock.mockRejectedValueOnce(
      new ApiClientError(
        {
          code: 'VALIDATION_ERROR',
          message: 'Invalid request body',
          details: {
            fieldErrors: {
              config: ['tokenParams must not set a field the token request sets itself'],
            },
          },
        },
        400
      )
    );
    const c = await render();
    await ausfuellen(c);
    await speichern(c);
    expect(postMock).toHaveBeenCalledTimes(1);
    expect(c.textContent).toContain(
      'config: tokenParams must not set a field the token request sets itself'
    );
    expect(c.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('Client-Kennung und -Geheimnis stehen je in voller Breite (kein abgeschnittener Verweis)', async () => {
    const c = await render();
    await act(async () => setze(feld(c, 'httpConnectors.authLabel'), 'oauth2_client'));
    for (const l of ['httpConnectors.clientIdRefLabel', 'httpConnectors.clientSecretRefLabel']) {
      const label = [...c.querySelectorAll('label')].find((x) => x.textContent === l)!;
      expect(label.parentElement!.className).not.toContain('flex-1');
    }
  });
});
