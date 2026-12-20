import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Forced password change after the first sign-in of a local account (ADR 0280).
 *
 * The one promise that must not break here: With a token that still owes the change,
 * the sign-in page does **not** go into the app and does **not** store it as a session — the shell would
 * otherwise load and run into nothing but 403 `PASSWORD_CHANGE_REQUIRED`. Instead the change form appears on the same
 * page, which goes to `/api/auth/password` with the provisional token and the password just entered
 * and only then redirects.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const navigateMock = vi.fn(() => Promise.resolve());
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
  useSearch: () => ({}),
}));

const { useAuthStore } = await import('../../../stores/auth-store.js');
const { default: LoginPage } = await import('../LoginPage.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

function tokenMit(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, '');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.signatur`;
}

const VORLAEUFIG = tokenMit({ username: 'meister', domain: 'konten', pwc: true });
const NEU = tokenMit({
  userId: 7,
  username: 'meister',
  displayName: 'Meister',
  domain: 'konten',
  roles: [],
  isAdmin: false,
  isSuperAdmin: false,
});

const PROVIDERS = [
  { type: 'local', label: 'Dev login', passwordLogin: true, redirectLogin: false },
  { type: 'konten', label: 'Konto', passwordLogin: true, redirectLogin: false },
];

const fetchMock = vi.fn();
function antwort(status: number, body: unknown) {
  return Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
}

let container: HTMLElement;
let root: Root;

async function zeige() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(createElement(QueryClientProvider, { client: qc }, createElement(LoginPage)));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

function tippe(input: Element | null, value: string) {
  if (!input) throw new Error('Eingabefeld fehlt');
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function sende(form: Element | null) {
  if (!form) throw new Error('Formular fehlt');
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(() => {
  navigateMock.mockClear();
  useAuthStore.setState({ token: null, user: null });
  fetchMock.mockReset().mockImplementation((url: string) => {
    if (url === '/api/auth/providers') return antwort(200, { data: { providers: PROVIDERS } });
    if (url === '/api/auth/login')
      return antwort(200, { token: VORLAEUFIG, mustChangePassword: true });
    if (url === '/api/auth/password') return antwort(200, { token: NEU });
    return antwort(404, {});
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('Anmeldung mit ausstehendem Passwortwechsel (ADR 0280)', () => {
  it('wählt bei „local,konten" die Konten-Anmeldung vor', async () => {
    await zeige();
    const konten = container.querySelector('[data-testid="login-method-konten"]');
    const local = container.querySelector('[data-testid="login-method-local"]');
    expect(konten?.getAttribute('aria-checked')).toBe('true');
    expect(local?.getAttribute('aria-checked')).toBe('false');
  });

  it('zeigt das Wechsel-Formular statt zu navigieren und speichert das vorläufige Token nicht', async () => {
    await zeige();
    tippe(container.querySelector('input[autocomplete="username"]'), 'meister');
    tippe(container.querySelector('input[autocomplete="current-password"]'), 'erstes-passwort');
    await sende(container.querySelector('form'));

    const login = fetchMock.mock.calls.find(([url]) => url === '/api/auth/login');
    expect(JSON.parse((login![1] as RequestInit).body as string)).toEqual({
      username: 'meister',
      password: 'erstes-passwort',
      provider: 'konten',
    });
    expect(navigateMock).not.toHaveBeenCalled();
    expect(useAuthStore.getState().token).toBeNull();
    expect(container.querySelector('[data-testid="password-change-form"]')).not.toBeNull();
    // The previous password is known — the form does not ask for it again.
    expect(container.querySelector('[data-testid="password-current"]')).toBeNull();
  });

  it('schickt das vorläufige Token an /api/auth/password und übernimmt das neue', async () => {
    await zeige();
    tippe(container.querySelector('input[autocomplete="username"]'), 'meister');
    tippe(container.querySelector('input[autocomplete="current-password"]'), 'erstes-passwort');
    await sende(container.querySelector('form'));

    tippe(container.querySelector('[data-testid="password-new"]'), 'ein langer neuer Satz');
    tippe(container.querySelector('[data-testid="password-repeat"]'), 'ein langer neuer Satz');
    await sende(container.querySelector('[data-testid="password-change-form"]'));

    const wechsel = fetchMock.mock.calls.find(([url]) => url === '/api/auth/password');
    expect(wechsel).toBeDefined();
    const init = wechsel![1] as RequestInit;
    expect((init.headers as Record<string, string>)['Authorization']).toBe(`Bearer ${VORLAEUFIG}`);
    expect(JSON.parse(init.body as string)).toEqual({
      currentPassword: 'erstes-passwort',
      newPassword: 'ein langer neuer Satz',
    });
    expect(useAuthStore.getState().token).toBe(NEU);
    expect(useAuthStore.getState().user?.domain).toBe('konten');
    expect(navigateMock).toHaveBeenCalledWith({ to: '/' });
  });

  it('prüft die Wiederholung im Browser, bevor etwas gesendet wird', async () => {
    await zeige();
    tippe(container.querySelector('input[autocomplete="username"]'), 'meister');
    tippe(container.querySelector('input[autocomplete="current-password"]'), 'erstes-passwort');
    await sende(container.querySelector('form'));

    tippe(container.querySelector('[data-testid="password-new"]'), 'ein langer neuer Satz');
    tippe(container.querySelector('[data-testid="password-repeat"]'), 'ein anderer Satz!!');
    await sende(container.querySelector('[data-testid="password-change-form"]'));

    expect(fetchMock.mock.calls.some(([url]) => url === '/api/auth/password')).toBe(false);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      'auth.passwordRules.mismatch'
    );
  });

  it('nennt eine Sperre beim Namen statt „falsches Passwort"', async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url === '/api/auth/providers') return antwort(200, { data: { providers: PROVIDERS } });
      return antwort(403, { code: 'ACCOUNT_LOCKED', message: 'Account is locked' });
    });
    await zeige();
    tippe(container.querySelector('input[autocomplete="username"]'), 'meister');
    tippe(
      container.querySelector('input[autocomplete="current-password"]'),
      'richtig-aber-gesperrt'
    );
    await sende(container.querySelector('form'));

    expect(container.textContent).toContain('auth.errors.accountLocked');
    expect(navigateMock).not.toHaveBeenCalled();
  });
});
