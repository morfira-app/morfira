import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * Shared device with person PIN in the browser (ADR 0328):
 *
 * - A device login leads to the person selection, not into the app; the device stays in memory,
 *   the person does not.
 * - Tile → PIN → session of the person; a wrong PIN names the remaining attempts, a locked one
 *   leads to the password.
 * - “Person wechseln” (switch person) cleans up like a logout (ADR 0171) and reloads the selection — the device
 *   stays signed in. Only “Gerät abmelden” (sign out device) forgets the device too.
 * - After ten minutes of silence the person ends.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) =>
      o && 'count' in o ? `${key}:${String(o['count'])}` : key,
    i18n: { language: 'de' },
  }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));
const navigateMock = vi.fn(() => Promise.resolve());
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
  useSearch: () => ({}),
}));
const personen = [
  { id: 7, displayName: 'Jan Geselle', hasPin: true, pinBlocked: false },
  { id: 8, displayName: 'Eva Ohnepin', hasPin: false, pinBlocked: false },
];
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: personen, isLoading: false, error: null }),
}));
const confirmMock = vi.fn(() => Promise.resolve(true));
vi.mock('../features/shared/ConfirmProvider.js', () => ({ useConfirm: () => confirmMock }));

const { useAuthStore, onSessionEnd } = await import('../stores/auth-store.js');
const { default: GeraetPage } = await import('../features/auth/GeraetPage.js');
const { pinTaste } = await import('../features/auth/geraet-pin.js');
const { leerlaufAbgelaufen, GERAET_LEERLAUF_MS, useGeraetLeerlauf } =
  await import('../features/shell/geraet-leerlauf.js');

function tokenMit(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, '');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.signatur`;
}
const bald = () => Math.floor(Date.now() / 1000) + 3600;
const GERAET = tokenMit({
  username: 'tablet',
  displayName: 'Tablet Baustelle',
  geraet: true,
  exp: bald(),
});
const PERSON = tokenMit({
  username: 'geselle',
  displayName: 'Jan',
  dev: { id: 40, login: 'tablet' },
  exp: bald(),
});

const replaceMock = vi.fn();
const fetchMock = vi.fn();
const antwort = (status: number, body: unknown) => ({
  ok: status < 400,
  status,
  headers: { get: () => null },
  json: async () => body,
});

beforeEach(() => {
  replaceMock.mockReset();
  navigateMock.mockClear();
  confirmMock.mockClear();
  fetchMock.mockReset().mockResolvedValue(antwort(200, {}));
  vi.stubGlobal('fetch', fetchMock);
  Object.defineProperty(window, 'location', {
    value: { pathname: '/dach/baustelle', search: '', hash: '', href: '/', replace: replaceMock },
    writable: true,
    configurable: true,
  });
  useAuthStore.setState({ token: null, user: null, device: null });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Gerät anmelden und Person wählen', () => {
  it('ein Gerät-Login landet im Gerät, nicht in der Sitzung', async () => {
    fetchMock.mockResolvedValueOnce(antwort(200, { token: GERAET, device: true }));
    const r = await useAuthStore.getState().login('tablet', 'tablet-passwort-1', 'konten');
    expect(r).toEqual({ mustChangePassword: false, device: true });
    const s = useAuthStore.getState();
    expect(s.token).toBeNull();
    expect(s.device).toEqual({ token: GERAET, login: 'tablet', displayName: 'Tablet Baustelle' });
  });

  it('Person + PIN → Sitzung der Person, mit dem Gerät-Token gefragt', async () => {
    useAuthStore.setState({ device: { token: GERAET, login: 'tablet', displayName: 'T' } });
    fetchMock.mockResolvedValueOnce(antwort(200, { token: PERSON }));
    await useAuthStore.getState().selectPerson(7, { pin: '4711' });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/auth/geraet/person');
    expect(init.headers.Authorization).toBe(`Bearer ${GERAET}`);
    expect(JSON.parse(init.body)).toEqual({ personId: 7, pin: '4711' });
    expect(useAuthStore.getState().user).toMatchObject({
      username: 'geselle',
      dev: { login: 'tablet' },
    });
  });

  it('mit Passwort statt PIN geht es über die Freigabe', async () => {
    useAuthStore.setState({ device: { token: GERAET, login: 'tablet', displayName: 'T' } });
    fetchMock.mockResolvedValueOnce(antwort(200, { token: PERSON }));
    await useAuthStore.getState().selectPerson(7, { password: 'mein-passwort-1' });
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/auth/geraet/entsperren');
  });

  it('ein widerrufenes Gerät meldet sich ab — eine falsche PIN nicht', async () => {
    useAuthStore.setState({ device: { token: GERAET, login: 'tablet', displayName: 'T' } });
    fetchMock.mockResolvedValueOnce(
      antwort(401, { code: 'INVALID_PIN', details: { remaining: 2 } })
    );
    await expect(useAuthStore.getState().selectPerson(7, { pin: '1357' })).rejects.toMatchObject({
      code: 'INVALID_PIN',
      details: { remaining: 2 },
    });
    expect(useAuthStore.getState().device).not.toBeNull();

    fetchMock.mockResolvedValueOnce(antwort(401, { code: 'TOKEN_REVOKED' }));
    await expect(useAuthStore.getState().selectPerson(7, { pin: '1357' })).rejects.toMatchObject({
      code: 'TOKEN_REVOKED',
    });
    expect(useAuthStore.getState().device).toBeNull();
    expect(replaceMock).toHaveBeenCalledWith('/login');
  });
});

describe('Person wechseln und Gerät abmelden', () => {
  it('„Person wechseln“ räumt auf, widerruft nur die Person und lädt die Auswahl', async () => {
    useAuthStore.setState({
      device: { token: GERAET, login: 'tablet', displayName: 'T' },
      token: PERSON,
      user: null,
    });
    const aufraeumen = vi.fn();
    const ab = onSessionEnd(aufraeumen);
    sessionStorage.setItem('morfira-flow', '{"kunde":"Meier"}');

    await useAuthStore.getState().logout();
    ab();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![1].headers.Authorization).toBe(`Bearer ${PERSON}`);
    expect(aufraeumen).toHaveBeenCalledTimes(1);
    expect(sessionStorage.length).toBe(0);
    expect(useAuthStore.getState()).toMatchObject({ token: null, user: null });
    expect(useAuthStore.getState().device?.token).toBe(GERAET);
    expect(replaceMock).toHaveBeenCalledWith('/geraet');
  });

  it('„Gerät abmelden“ widerruft beide und vergisst das Gerät', async () => {
    useAuthStore.setState({
      device: { token: GERAET, login: 'tablet', displayName: 'T' },
      token: PERSON,
    });
    await useAuthStore.getState().logoutDevice();
    const gesendet = fetchMock.mock.calls.map(([, init]) => init.headers.Authorization);
    expect(gesendet).toEqual([`Bearer ${PERSON}`, `Bearer ${GERAET}`]);
    expect(useAuthStore.getState().device).toBeNull();
    expect(replaceMock).toHaveBeenCalledWith('/login');
  });

  it('ohne Gerät bleibt das Abmelden, wie es war', async () => {
    useAuthStore.setState({ token: PERSON });
    await useAuthStore.getState().logout();
    expect(replaceMock).toHaveBeenCalledWith('/login');
  });
});

describe('Personenauswahl (GeraetPage)', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    useAuthStore.setState({ device: { token: GERAET, login: 'tablet', displayName: 'Tablet' } });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });
  const klick = async (testid: string) => {
    await act(async () => {
      container.querySelector<HTMLButtonElement>(`[data-testid="${testid}"]`)!.click();
    });
  };

  it('Kachel → Ziffern → Anmelden; eine Person ohne PIN ist nicht wählbar', async () => {
    await act(async () => root.render(createElement(GeraetPage)));
    expect(
      container.querySelector<HTMLButtonElement>('[data-testid="geraet-person-8"]')!.disabled
    ).toBe(true);
    await klick('geraet-person-7');
    const ok = () => container.querySelector<HTMLButtonElement>('[data-testid="geraet-ok"]')!;
    expect(ok().disabled).toBe(true);
    for (const z of ['4', '7', '1', '1']) await klick(`geraet-taste-${z}`);
    expect(ok().disabled).toBe(false);
    fetchMock.mockResolvedValueOnce(antwort(200, { token: PERSON }));
    await klick('geraet-ok');
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ personId: 7, pin: '4711' });
    expect(navigateMock).toHaveBeenCalledWith({ to: '/' });
  });

  it('falsche PIN: Restversuche; gesperrt: Passwort statt Ziffernfeld', async () => {
    await act(async () => root.render(createElement(GeraetPage)));
    await klick('geraet-person-7');
    for (const z of ['1', '3', '5', '7']) await klick(`geraet-taste-${z}`);
    fetchMock.mockResolvedValueOnce(
      antwort(401, { code: 'INVALID_PIN', details: { remaining: 1 } })
    );
    await klick('geraet-ok');
    expect(container.textContent).toContain('auth.errors.invalidPin:1');

    for (const z of ['1', '3', '5', '7']) await klick(`geraet-taste-${z}`);
    fetchMock.mockResolvedValueOnce(antwort(423, { code: 'PIN_BLOCKED' }));
    await klick('geraet-ok');
    expect(container.textContent).toContain('auth.errors.pinBlocked');
    expect(container.querySelector('[data-testid="geraet-passwort"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="geraet-ok"]')).toBeNull();
  });
});

describe('Ziffernfeld und Leerlauf', () => {
  it('Ziffern bis acht, Löschen, Enter; alles andere zählt nicht', () => {
    expect(pinTaste('471', '1')).toBe('4711');
    expect(pinTaste('12345678', '9')).toBe('12345678');
    expect(pinTaste('4711', 'Backspace')).toBe('471');
    expect(pinTaste('4711', 'Enter')).toBe('absenden');
    expect(pinTaste('4711', 'a')).toBeNull();
  });

  it('zehn Minuten Stille, nicht eine Sekunde weniger', () => {
    expect(GERAET_LEERLAUF_MS).toBe(10 * 60 * 1000);
    expect(leerlaufAbgelaufen(0, GERAET_LEERLAUF_MS - 1)).toBe(false);
    expect(leerlaufAbgelaufen(0, GERAET_LEERLAUF_MS)).toBe(true);
  });

  it('der Haken ruft das Ende nach Stille — Bedienung schiebt es hinaus', async () => {
    vi.useFakeTimers();
    const ende = vi.fn();
    function Probe({ aktiv }: { aktiv: boolean }) {
      useGeraetLeerlauf(aktiv, ende);
      return null;
    }
    const c = document.createElement('div');
    const r = createRoot(c);
    act(() => r.render(createElement(Probe, { aktiv: true })));
    act(() => vi.advanceTimersByTime(9 * 60 * 1000));
    window.dispatchEvent(new Event('pointerdown'));
    act(() => vi.advanceTimersByTime(9 * 60 * 1000));
    expect(ende).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(2 * 60 * 1000));
    expect(ende).toHaveBeenCalled();
    act(() => r.unmount());
  });

  it('ohne Gerät läuft kein Zeitgeber', () => {
    vi.useFakeTimers();
    const ende = vi.fn();
    function Probe() {
      useGeraetLeerlauf(false, ende);
      return null;
    }
    const r = createRoot(document.createElement('div'));
    act(() => r.render(createElement(Probe)));
    act(() => vi.advanceTimersByTime(60 * 60 * 1000));
    expect(ende).not.toHaveBeenCalled();
    act(() => r.unmount());
  });
});
