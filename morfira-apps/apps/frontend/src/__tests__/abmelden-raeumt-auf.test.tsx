import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * Guard for ADR 0171: **signing out cleans up in the browser.**
 *
 * Before, logout forgot only the token: it did not navigate, the query cache kept the predecessor's
 * data fresh for another 30–60 s, the `sessionStorage` (flow store) stayed in place, and the
 * notification stream kept knocking every three seconds with the revoked token. Whoever signed in on
 * the same device afterwards saw data that was not theirs.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));
const navigateMock = vi.fn(() => Promise.resolve());
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
  useSearch: () => ({}),
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: [] }),
}));
const openSseStreamMock = vi.fn();
vi.mock('../lib/sse-client.js', async (original) => ({
  ...(await original<typeof import('../lib/sse-client.js')>()),
  openSseStream: (...args: unknown[]) => openSseStreamMock(...args),
}));

const { useAuthStore, onSessionEnd, isTokenExpired } = await import('../stores/auth-store.js');
const { useNotificationsStore } = await import('../features/notifications/notifications-store.js');
const { SseHttpError } = await import('../lib/sse-client.js');
const { default: LoginPage } = await import('../features/auth/LoginPage.js');
const { markSsoPending } = await import('../features/auth/sso-pending.js');

function tokenMit(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, '');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.signatur`;
}

const inEinerStunde = () => Math.floor(Date.now() / 1000) + 3600;
const replaceMock = vi.fn();
const fetchMock = vi.fn();

function setzeOrt(pathname: string, hash = '') {
  Object.defineProperty(window, 'location', {
    value: { pathname, search: '', hash, href: pathname + hash, replace: replaceMock },
    writable: true,
    configurable: true,
  });
}

beforeEach(() => {
  replaceMock.mockReset();
  navigateMock.mockClear();
  openSseStreamMock.mockReset();
  fetchMock.mockReset().mockResolvedValue({
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => ({ data: [] }),
  });
  vi.stubGlobal('fetch', fetchMock);
  sessionStorage.clear();
  setzeOrt('/meine-app/liste');
  useAuthStore.setState({
    token: tokenMit({ username: 'anna', exp: inEinerStunde() }),
    user: null,
  });
});

afterEach(() => {
  useNotificationsStore.getState().stop();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Logout räumt auf (ADR 0171)', () => {
  it('widerruft am Server, leert Cache und sessionStorage und lädt die Anmeldeseite neu', async () => {
    const cacheLeeren = vi.fn();
    const abmelden = onSessionEnd(cacheLeeren);
    sessionStorage.setItem('morfira-flow', '{"kunde":"Meier"}');

    await useAuthStore.getState().logout();
    abmelden();

    expect(fetchMock).toHaveBeenCalledWith('/api/auth/logout', expect.objectContaining({ method: 'POST' }));
    expect(useAuthStore.getState().token).toBeNull();
    expect(cacheLeeren).toHaveBeenCalledTimes(1);
    expect(sessionStorage.length).toBe(0);
    expect(replaceMock).toHaveBeenCalledWith('/login');
  });

  it('ohne Widerruf-Aufruf, wenn der Server das Token schon abgewiesen hat', async () => {
    await useAuthStore.getState().logout({ revoke: false });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(useAuthStore.getState().token).toBeNull();
    expect(replaceMock).toHaveBeenCalledWith('/login');
  });

  it('beendet den Benachrichtigungs-Stream und verwirft seinen Inhalt', async () => {
    openSseStreamMock.mockImplementation(() => new Promise(() => undefined));
    useNotificationsStore.getState().start();
    useNotificationsStore.setState({
      notifications: [
        { id: 1, appId: 1, level: 'info', title: 'Für anna', body: null, readAt: null, createdAt: 't' },
      ],
    });
    expect(useNotificationsStore.getState().started).toBe(true);

    await useAuthStore.getState().logout({ revoke: false });

    expect(useNotificationsStore.getState().started).toBe(false);
    expect(useNotificationsStore.getState().notifications).toEqual([]);
  });
});

describe('Der Stream hört bei 401 auf (ADR 0171)', () => {
  it('verbindet nicht neu, sondern meldet ab', async () => {
    vi.useFakeTimers();
    openSseStreamMock.mockRejectedValue(new SseHttpError('Token has been revoked', 401));

    useNotificationsStore.getState().start();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(openSseStreamMock).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().token).toBeNull();
    expect(replaceMock).toHaveBeenCalledWith('/login');
  });

  it('ein Netzaussetzer bleibt ein Grund, neu zu verbinden', async () => {
    vi.useFakeTimers();
    openSseStreamMock.mockRejectedValue(new Error('network'));

    useNotificationsStore.getState().start();
    await vi.advanceTimersByTimeAsync(7_000);

    expect(openSseStreamMock.mock.calls.length).toBeGreaterThan(1);
    expect(useAuthStore.getState().token).not.toBeNull();
  });
});

describe('Ein abgelaufenes Token wird nicht übernommen (ADR 0171)', () => {
  it('erkennt den Ablauf aus dem Token', () => {
    expect(isTokenExpired(tokenMit({ exp: 1 }))).toBe(true);
    expect(isTokenExpired(tokenMit({ exp: inEinerStunde() }))).toBe(false);
  });

  it('verwirft es beim Wiederherstellen aus dem localStorage', async () => {
    localStorage.setItem(
      'morfira-auth',
      JSON.stringify({ state: { token: tokenMit({ username: 'alt', exp: 1 }), user: null }, version: 0 })
    );
    await useAuthStore.persist.rehydrate();
    expect(useAuthStore.getState().token).toBeNull();

    const frisch = tokenMit({ username: 'neu', exp: inEinerStunde() });
    localStorage.setItem('morfira-auth', JSON.stringify({ state: { token: frisch, user: null }, version: 0 }));
    await useAuthStore.persist.rehydrate();
    expect(useAuthStore.getState().token).toBe(frisch);
  });
});

describe('Kein Login über einen fremden Link (ADR 0171)', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  async function oeffneAnmeldeseite(hash: string) {
    setzeOrt('/login', hash);
    window.history.replaceState = vi.fn();
    useAuthStore.setState({ token: null, user: null });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(createElement(LoginPage));
    });
  }

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
  });

  it('nimmt ein Token im Fragment nicht an, wenn die Anmeldung nicht in diesem Tab begann', async () => {
    const fremd = tokenMit({ username: 'angreifer', exp: inEinerStunde() });
    await oeffneAnmeldeseite(`#token=${encodeURIComponent(fremd)}`);
    expect(useAuthStore.getState().token).toBeNull();
    expect(navigateMock).not.toHaveBeenCalled();
    expect(container?.textContent).toContain('auth.ssoFailed');
  });

  it('nimmt es an, wenn dieser Tab die SSO-Anmeldung begonnen hat', async () => {
    markSsoPending();
    const eigen = tokenMit({ username: 'anna', exp: inEinerStunde() });
    await oeffneAnmeldeseite(`#token=${encodeURIComponent(eigen)}`);
    expect(useAuthStore.getState().token).toBe(eigen);
    expect(navigateMock).toHaveBeenCalled();
  });
});
