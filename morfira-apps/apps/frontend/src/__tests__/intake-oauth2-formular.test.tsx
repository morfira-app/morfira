import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createIntakeSchema, updateIntakeSchema } from '@morfira/zod-schemas';

/**
 * The document intake form knows OAuth2 client credentials for IMAP (ADR 0438): choice of the
 * login type, the same fields and checks as the REST API (shared: `OAuth2ClientFields`,
 * `useOAuth2ClientForm`), the server's field findings via `ErrorNotice` — and a channel from before
 * ADR 0438 saves itself unchanged, without `auth`.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const postMock = vi.fn().mockResolvedValue({ data: { id: 1 } });
const putMock = vi.fn().mockResolvedValue({ data: { id: 1 } });
vi.mock('../lib/api-client.js', () => ({
  api: { post: postMock, put: putMock, get: vi.fn() },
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
const { IntakeFormModal } = await import('../features/admin/IntakeFormModal.js');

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

async function render(intake?: unknown) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(IntakeFormModal, {
          appId: 3,
          ...(intake ? { intake: intake as never } : {}),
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

function feld(c: HTMLElement, label: string) {
  const l = [...c.querySelectorAll('label')].find((x) => x.textContent === label);
  expect(l, `Beschriftung ${label}`).toBeDefined();
  return l!.parentElement!.querySelector('input, select, textarea') as
    | HTMLInputElement
    | HTMLSelectElement
    | HTMLTextAreaElement;
}

const speichern = async (c: HTMLElement) => {
  const knopf = [...c.querySelectorAll('button')].find((b) => b.textContent === 'common.save')!;
  await act(async () => knopf.click());
};

/** Name, host, mailbox and a valid OAuth2 login; `over` then changes fields. */
async function ausfuellen(c: HTMLElement, over: Record<string, string> = {}) {
  await act(async () => {
    setze(feld(c, 'intake.nameLabel'), 'Rechnungseingang');
    setze(feld(c, 'intake.hostLabel'), 'outlook.office365.com');
    setze(feld(c, 'intake.authLabel'), 'oauth2_client');
  });
  await act(async () => {
    setze(feld(c, 'intake.usernameLabel'), 'rechnungen@firma.example');
    setze(
      feld(c, 'httpConnectors.tokenUrlLabel'),
      'https://login.microsoftonline.com/${app.TENANT}/oauth2/v2.0/token'
    );
    setze(feld(c, 'httpConnectors.clientIdRefLabel'), '${secret:db:m365_client_id}');
    setze(feld(c, 'httpConnectors.clientSecretRefLabel'), '${secret:db:m365_client_secret}');
    setze(feld(c, 'httpConnectors.scopeLabel'), 'https://outlook.office365.com/.default');
    for (const [label, wert] of Object.entries(over)) setze(feld(c, label), wert);
  });
}

describe('Dokument-Eingang: OAuth2 für IMAP', () => {
  it('bietet beide Anmeldearten; OAuth2 zeigt seine Felder samt Hinweis, statt des Passworts', async () => {
    const c = await render();
    const auswahl = feld(c, 'intake.authLabel') as HTMLSelectElement;
    expect([...auswahl.options].map((o) => o.value)).toEqual(['password', 'oauth2_client']);
    expect(auswahl.value).toBe('password');
    expect(c.textContent).toContain('intake.passwordLabel');
    expect(c.textContent).not.toContain('httpConnectors.tokenUrlLabel');
    await act(async () => setze(auswahl, 'oauth2_client'));
    expect(c.textContent).toContain('intake.oauth2Hint');
    expect(c.textContent).toContain('intake.oauth2UsernameHint');
    for (const l of [
      'httpConnectors.tokenUrlLabel',
      'httpConnectors.clientIdRefLabel',
      'httpConnectors.clientSecretRefLabel',
      'httpConnectors.scopeLabel',
      'httpConnectors.clientAuthLabel',
      'httpConnectors.tokenParamsLabel',
      'intake.oauth2AllowHostsLabel',
    ]) {
      expect(c.textContent).toContain(l);
    }
    expect(c.textContent).not.toContain('intake.passwordLabel');
  });

  it('speichert einen gültigen Kanal — ohne Passwort, mit der Anmeldung in der Konfiguration', async () => {
    const c = await render();
    await ausfuellen(c, { 'intake.oauth2AllowHostsLabel': '' });
    await speichern(c);
    expect(postMock).toHaveBeenCalledTimes(1);
    const [pfad, body] = postMock.mock.calls[0]! as [string, Record<string, unknown>];
    expect(pfad).toBe('/api/admin/apps/3/intakes');
    expect(body).not.toHaveProperty('password');
    expect(body).not.toHaveProperty('secretRef');
    const parsed = createIntakeSchema.parse(body);
    expect(parsed.config).toMatchObject({
      host: 'outlook.office365.com',
      username: 'rechnungen@firma.example',
      auth: {
        kind: 'oauth2_client',
        tokenUrl: 'https://login.microsoftonline.com/${app.TENANT}/oauth2/v2.0/token',
        clientIdRef: '${secret:db:m365_client_id}',
        clientSecretRef: '${secret:db:m365_client_secret}',
        scope: 'https://outlook.office365.com/.default',
      },
    });
  });

  it('ein Geheimnis im Klartext wird vor dem Absenden abgefangen', async () => {
    const c = await render();
    await ausfuellen(c, { 'httpConnectors.clientSecretRefLabel': 'mein-echtes-geheimnis' });
    await speichern(c);
    expect(postMock).not.toHaveBeenCalled();
    expect(c.textContent).toContain('httpConnectors.clientSecretRefInvalid');
  });

  it('eine Token-Adresse im Hausnetz: Freigabe wird gespeichert, ein Port ist ein Eingabefehler', async () => {
    const c = await render();
    await ausfuellen(c, { 'intake.oauth2AllowHostsLabel': 'keycloak.intern:8443' });
    await speichern(c);
    expect(postMock).not.toHaveBeenCalled();
    expect(c.textContent).toContain('httpConnectors.allowHostsPort');

    await act(async () => setze(feld(c, 'intake.oauth2AllowHostsLabel'), 'keycloak.intern'));
    await speichern(c);
    const body = postMock.mock.calls[0]![1] as {
      config: { auth: { allowPrivateHosts?: string[] } };
    };
    expect(body.config.auth.allowPrivateHosts).toEqual(['keycloak.intern']);
  });

  it('die Feldbefunde des Servers erscheinen über ErrorNotice', async () => {
    postMock.mockRejectedValueOnce(
      new ApiClientError(
        {
          code: 'VALIDATION_ERROR',
          message: 'Invalid request body',
          details: { fieldErrors: { config: ['only ${app.…} and ${secret:…} placeholders'] } },
        },
        400
      )
    );
    const c = await render();
    await ausfuellen(c);
    await speichern(c);
    expect(c.textContent).toContain('config: only ${app.…} and ${secret:…} placeholders');
    expect(c.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('ein Kanal von vor ADR 0438 (ohne `auth`) speichert sich unverändert — ohne `auth`', async () => {
    const alt = {
      id: 5,
      name: 'Alt',
      intake_type: 'imap',
      config: { host: 'imap.example', username: 'u@example', ssl: true, mailbox: 'INBOX' },
      secret_ref: 'db:intake_5',
      is_active: true,
    };
    const c = await render(alt);
    expect((feld(c, 'intake.authLabel') as HTMLSelectElement).value).toBe('password');
    await speichern(c);
    const body = putMock.mock.calls[0]![1] as {
      config: Record<string, unknown>;
      secretRef?: string;
    };
    expect(body.config).toEqual(alt.config);
    expect(body.config).not.toHaveProperty('auth');
    expect(body.secretRef).toBe('db:intake_5');
    expect(updateIntakeSchema.safeParse(body).success).toBe(true);
  });

  it('beim Bearbeiten kommt eine OAuth2-Anmeldung unverändert zurück', async () => {
    const auth = {
      kind: 'oauth2_client',
      tokenUrl: 'https://login.example/token',
      clientIdRef: 'cid',
      clientSecretRef: '${secret:db:s}',
      scope: 'https://outlook.office365.com/.default',
      clientAuth: 'client_secret_basic',
      allowPrivateHosts: ['10.0.0.7'],
    };
    const c = await render({
      id: 6,
      name: 'M365',
      intake_type: 'imap',
      config: { host: 'outlook.office365.com', username: 'r@firma.example', ssl: true, auth },
      secret_ref: null,
      is_active: true,
    });
    await speichern(c);
    expect((putMock.mock.calls[0]![1] as { config: { auth: unknown } }).config.auth).toEqual(auth);
  });

  it('eine Meldung zur anderen Anmeldeart verschwindet beim Wechsel (Abnahme: blieb stehen)', async () => {
    const c = await render();
    await ausfuellen(c, { 'httpConnectors.clientSecretRefLabel': 'klartext' });
    await speichern(c);
    expect(c.textContent).toContain('httpConnectors.clientSecretRefInvalid');
    await act(async () => setze(feld(c, 'intake.authLabel'), 'password'));
    expect(c.textContent).not.toContain('httpConnectors.clientSecretRefInvalid');
  });
});

describe('REST-API-Formular: dieselbe Regel (geteilte Bausteine)', () => {
  it('eine Meldung zur anderen Anmeldeart verschwindet beim Wechsel', async () => {
    const { HttpConnectorFormModal } = await import('../features/admin/HttpConnectorFormModal.js');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        createElement(
          QueryClientProvider,
          { client: qc },
          createElement(HttpConnectorFormModal, { onSaved: vi.fn(), onClose: vi.fn() })
        )
      );
    });
    const c = container;
    await act(async () => {
      setze(feld(c, 'httpConnectors.nameLabel'), 'X');
      setze(feld(c, 'httpConnectors.baseUrlLabel'), 'https://api.example');
      setze(feld(c, 'httpConnectors.authLabel'), 'oauth2_client');
    });
    await act(async () => setze(feld(c, 'httpConnectors.clientSecretRefLabel'), 'klartext'));
    await speichern(c);
    expect(c.textContent).toContain('httpConnectors.clientSecretRefInvalid');
    await act(async () => setze(feld(c, 'httpConnectors.authLabel'), 'bearer'));
    expect(c.textContent).not.toContain('httpConnectors.clientSecretRefInvalid');
  });
});
