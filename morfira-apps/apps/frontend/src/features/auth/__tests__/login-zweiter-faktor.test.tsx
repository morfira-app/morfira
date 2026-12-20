import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Sign-in with a second factor (ADR 0616, README limitation “no second factor for local accounts”,
 * fixed 2026-12) — the page's side of what the server enforces:
 *  - After the right password the page asks for the code. The token for that step is **not** stored
 *    as a session — the shell would load and run into nothing but 403 `TOTP_REQUIRED`.
 *  - The code goes to `/api/auth/totp` with that token; only its answer becomes the session.
 *  - A wrong code keeps the step open; going back revokes the token for the step.
 *  - If the password still has to be changed, the change follows the code.
 *  - Whoever was signed out for silence reads why.
 */

const suche: { grund?: string } = {};
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const navigateMock = vi.fn(() => Promise.resolve());
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
  useSearch: () => suche,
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

const SCHRITT = tokenMit({ username: 'meisterin', domain: 'konten', mfa: true });
const WECHSEL = tokenMit({ username: 'meisterin', domain: 'konten', pwc: true });
const VOLL = tokenMit({
  userId: 7,
  username: 'meisterin',
  displayName: 'Meisterin',
  domain: 'konten',
  roles: [],
  isAdmin: false,
  isSuperAdmin: false,
});

const fetchMock = vi.fn();
function antwort(status: number, body: unknown) {
  return Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
}
/** What `/api/auth/totp` answers — set per test. */
let totpAntwort: () => ReturnType<typeof antwort>;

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

/** Password step done — the page now shows the code field. */
async function bisZumCode() {
  await zeige();
  tippe(container.querySelector('input[autocomplete="username"]'), 'meisterin');
  tippe(container.querySelector('input[autocomplete="current-password"]'), 'mein-passwort');
  await sende(container.querySelector('form'));
}
const codeFeld = () => container.querySelector('[data-testid="login-totp-code"]');
const aufruf = (url: string) => fetchMock.mock.calls.find(([u]) => u === url);

beforeEach(() => {
  delete suche.grund;
  navigateMock.mockClear();
  useAuthStore.setState({ token: null, user: null });
  totpAntwort = () => antwort(200, { token: VOLL });
  fetchMock.mockReset().mockImplementation((url: string) => {
    if (url === '/api/auth/providers') {
      return antwort(200, {
        data: {
          providers: [
            { type: 'konten', label: 'Konto', passwordLogin: true, redirectLogin: false },
          ],
        },
      });
    }
    if (url === '/api/auth/login') return antwort(200, { token: SCHRITT, totpRequired: true });
    if (url === '/api/auth/totp') return totpAntwort();
    if (url === '/api/auth/logout') return antwort(200, { data: { revoked: true } });
    return antwort(404, {});
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('Anmeldung mit zweitem Faktor (ADR 0616)', () => {
  it('fragt nach dem Passwort den Code ab — ohne Sitzung und ohne Sprung in die App', async () => {
    await bisZumCode();
    expect(codeFeld()).not.toBeNull();
    expect(navigateMock).not.toHaveBeenCalled();
    expect(useAuthStore.getState().token).toBeNull();
    // Without six digits the button stays off.
    const knopf = container.querySelector<HTMLButtonElement>('[data-testid="login-totp-submit"]')!;
    expect(knopf.disabled).toBe(true);
    tippe(codeFeld(), '12a34 56789');
    expect((codeFeld() as HTMLInputElement).value).toBe('123456');
    expect(knopf.disabled).toBe(false);
  });

  it('schickt den Code mit dem Token des Schritts und übernimmt erst dessen Antwort', async () => {
    await bisZumCode();
    tippe(codeFeld(), '123456');
    await sende(container.querySelector('form'));

    const totp = aufruf('/api/auth/totp')!;
    const init = totp[1] as RequestInit;
    expect((init.headers as Record<string, string>)['Authorization']).toBe(`Bearer ${SCHRITT}`);
    expect(JSON.parse(init.body as string)).toEqual({ code: '123456' });
    expect(useAuthStore.getState().token).toBe(VOLL);
    expect(useAuthStore.getState().user?.username).toBe('meisterin');
    expect(navigateMock).toHaveBeenCalledWith({ to: '/' });
  });

  it('ein falscher Code lässt den Schritt offen und leert das Feld', async () => {
    totpAntwort = () => antwort(401, { code: 'INVALID_TOTP', message: 'The code is not valid' });
    await bisZumCode();
    tippe(codeFeld(), '000000');
    await sende(container.querySelector('form'));

    expect(container.textContent).toContain('auth.errors.invalidTotp');
    expect(codeFeld()).not.toBeNull();
    expect((codeFeld() as HTMLInputElement).value).toBe('');
    expect(useAuthStore.getState().token).toBeNull();
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it('zurück zur Anmeldung widerruft das Token des Schritts', async () => {
    await bisZumCode();
    const zurueck = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'auth.changePassword.backToLogin'
    )!;
    await act(async () => zurueck.click());
    expect(codeFeld()).toBeNull();
    const logout = aufruf('/api/auth/logout')!;
    expect(((logout[1] as RequestInit).headers as Record<string, string>)['Authorization']).toBe(
      `Bearer ${SCHRITT}`
    );
  });

  it('der erzwungene Passwortwechsel folgt nach dem Code — mit dem Token aus dessen Antwort', async () => {
    totpAntwort = () => antwort(200, { token: WECHSEL, mustChangePassword: true });
    await bisZumCode();
    tippe(codeFeld(), '123456');
    await sende(container.querySelector('form'));

    expect(container.querySelector('[data-testid="password-change-form"]')).not.toBeNull();
    expect(useAuthStore.getState().token).toBeNull();
    expect(navigateMock).not.toHaveBeenCalled();
  });
});

describe('Hinweis nach dem Abmelden wegen Untätigkeit (ADR 0616)', () => {
  it('die Anmeldeseite sagt, warum man hier steht', async () => {
    suche.grund = 'leerlauf';
    await zeige();
    expect(container.querySelector('[data-testid="login-idle-notice"]')?.textContent).toBe(
      'auth.signedOutIdle'
    );
  });

  it('ohne den Grund steht dort nichts', async () => {
    await zeige();
    expect(container.querySelector('[data-testid="login-idle-notice"]')).toBeNull();
  });
});

describe('Anmeldung: automatische Prüfung der Barrierefreiheit (ADR 0622)', () => {
  it('Anmeldemaske und Code-Schritt haben keine automatisch erkennbaren Barrieren', async () => {
    const { a11yFindings } = await import('../../../__tests__/a11y-pruefung.js');
    await zeige();
    expect(await a11yFindings(container)).toEqual([]);
    act(() => root.unmount());
    container.remove();
    await bisZumCode();
    expect(await a11yFindings(container)).toEqual([]);
  });
});
