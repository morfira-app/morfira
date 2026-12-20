import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { httpConnectorConfigSchema } from '@morfira/zod-schemas';

/**
 * The REST API form knows OAuth2 with a connected account (`oauth2_user`, ADR 0442): fields of their own,
 * what is saved is a valid descriptor (also as a public client without a
 * secret), when editing it comes back unchanged, and a plaintext secret does not save.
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

function speichernKnopf(c: HTMLElement) {
  return [...c.querySelectorAll('button')].find((b) => b.textContent === 'common.save')!;
}

function testFeld(c: HTMLElement, id: string) {
  const el = c.querySelector(`[data-testid="${id}"]`) as HTMLInputElement | null;
  expect(el, id).not.toBeNull();
  return el!;
}

describe('REST-API-Formular: OAuth2 mit verbundenem Konto', () => {
  it('bietet die Anmeldeart an und zeigt ihre Felder samt Hinweis', async () => {
    const c = await render();
    const auswahl = feld(c, 'httpConnectors.authLabel') as HTMLSelectElement;
    expect([...auswahl.options].map((o) => o.value)).toContain('oauth2_user');
    await act(async () => setze(auswahl, 'oauth2_user'));
    expect(c.textContent).toContain('connectorOAuth.hint');
    for (const id of [
      'oauth2-user-authorize-url',
      'oauth2-user-token-url',
      'oauth2-user-client-id',
      'oauth2-user-client-secret',
      'oauth2-user-scope',
      'oauth2-user-revocation-url',
      'oauth2-user-issuer',
    ]) {
      testFeld(c, id);
    }
  });

  it('speichert einen gültigen Deskriptor — öffentlicher Client ohne Geheimnis', async () => {
    const c = await render();
    await act(async () => {
      setze(feld(c, 'httpConnectors.nameLabel'), 'Postfach');
      setze(feld(c, 'httpConnectors.baseUrlLabel'), 'https://graph.microsoft.com/v1.0');
      setze(feld(c, 'httpConnectors.authLabel'), 'oauth2_user');
    });
    await act(async () => {
      setze(
        testFeld(c, 'oauth2-user-authorize-url'),
        'https://login.microsoftonline.com/${app.TENANT}/oauth2/v2.0/authorize'
      );
      setze(
        testFeld(c, 'oauth2-user-token-url'),
        'https://login.microsoftonline.com/${app.TENANT}/oauth2/v2.0/token'
      );
      setze(testFeld(c, 'oauth2-user-client-id'), '00000000-0000-0000-0000-000000000000');
      setze(testFeld(c, 'oauth2-user-scope'), 'openid profile offline_access Mail.Read');
      setze(
        testFeld(c, 'oauth2-user-issuer'),
        'https://login.microsoftonline.com/${app.TENANT}/v2.0'
      );
    });
    await act(async () => speichernKnopf(c).click());
    expect(postMock).toHaveBeenCalledTimes(1);
    const config = httpConnectorConfigSchema.parse(
      (postMock.mock.calls[0]![1] as { config: unknown }).config
    );
    expect(config.auth).toEqual({
      kind: 'oauth2_user',
      authorizeUrl: 'https://login.microsoftonline.com/${app.TENANT}/oauth2/v2.0/authorize',
      tokenUrl: 'https://login.microsoftonline.com/${app.TENANT}/oauth2/v2.0/token',
      clientIdRef: '00000000-0000-0000-0000-000000000000',
      scope: 'openid profile offline_access Mail.Read',
      issuer: 'https://login.microsoftonline.com/${app.TENANT}/v2.0',
    });
  });

  it('beim Bearbeiten kommt die Anmeldung unverändert zurück', async () => {
    const auth = {
      kind: 'oauth2_user',
      authorizeUrl: 'https://auth.example/authorize',
      tokenUrl: 'https://auth.example/token',
      revocationUrl: 'https://auth.example/revoke',
      clientIdRef: 'cid',
      clientSecretRef: '${secret:db:s}',
      scope: 'a b',
      authorizeParams: { prompt: 'consent' },
      tokenParams: { audience: 'x' },
      clientAuth: 'client_secret_basic',
    };
    const c = await render({
      id: 9,
      name: 'Bestand',
      config: { baseUrl: 'https://api.example', auth },
      secret_ref: null,
      is_active: true,
    });
    await act(async () => speichernKnopf(c).click());
    expect((putMock.mock.calls[0]![1] as { config: { auth: unknown } }).config.auth).toEqual(auth);
  });

  it('ein Klartext-Geheimnis speichert nicht, sondern meldet sich', async () => {
    const c = await render();
    await act(async () => {
      setze(feld(c, 'httpConnectors.nameLabel'), 'X');
      setze(feld(c, 'httpConnectors.baseUrlLabel'), 'https://api.example');
      setze(feld(c, 'httpConnectors.authLabel'), 'oauth2_user');
    });
    await act(async () => setze(testFeld(c, 'oauth2-user-client-secret'), 'klartext-geheimnis'));
    await act(async () => speichernKnopf(c).click());
    expect(postMock).not.toHaveBeenCalled();
    expect(c.textContent).toContain('httpConnectors.clientSecretRefInvalid');
  });
});
