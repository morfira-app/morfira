import { describe, it, expect, vi, beforeEach } from 'vitest';

import { useAuthStore } from '../stores/auth-store.js';
import { useAnsichtStore, ansichtKopf, istAdminJetzt } from '../stores/ansicht-store.js';
import { api } from '../lib/api-client.js';

/** “Ansehen als Rolle” (view as role; ADR 0334): what the browser sends along and how it presents itself while doing so. */

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

beforeEach(() => {
  useAnsichtStore.getState().beende();
  useAuthStore.setState({
    token: 't',
    user: {
      userId: 1,
      username: 'chefin',
      displayName: 'Chefin',
      domain: 'local',
      roles: [],
      isAdmin: true,
    } as never,
  });
  fetchMock.mockReset().mockResolvedValue({
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => ({ data: [] }),
  });
});

describe('Vorschau-Zustand', () => {
  it('ohne Vorschau kein Kopf, mit Vorschau `<appId>:<rolle>` (kodiert)', () => {
    expect(ansichtKopf()).toEqual({});
    useAnsichtStore.getState().starte({ appId: 447, rolle: 'Büro', label: 'Büro' });
    expect(ansichtKopf()).toEqual({ 'X-Ansicht-Als': '447:B%C3%BCro' });
    useAnsichtStore.getState().beende();
    expect(ansichtKopf()).toEqual({});
  });

  it('names a person after `@`, encoded on its own (ADR 0629)', () => {
    useAnsichtStore
      .getState()
      .starte({ appId: 447, rolle: 'geselle', label: 'Geselle', person: 'anna@firma.de' });
    expect(ansichtKopf()).toEqual({ 'X-Ansicht-Als': '447:geselle@anna%40firma.de' });
  });

  it('wird je Tab gemerkt — ein Neuladen bleibt in der Vorschau', () => {
    useAnsichtStore.getState().starte({ appId: 447, rolle: 'geselle', label: 'Geselle' });
    expect(JSON.parse(sessionStorage.getItem('morfira-ansicht-als') ?? 'null')).toEqual({
      appId: 447,
      rolle: 'geselle',
      label: 'Geselle',
    });
    useAnsichtStore.getState().beende();
    expect(sessionStorage.getItem('morfira-ansicht-als')).toBeNull();
  });

  it('der Admin ist in der Vorschau für die Oberfläche keiner', () => {
    expect(istAdminJetzt()).toBe(true);
    useAnsichtStore.getState().starte({ appId: 447, rolle: 'geselle', label: 'Geselle' });
    expect(istAdminJetzt()).toBe(false);
  });

  it('jede Anfrage des API-Clients trägt den Kopf', async () => {
    useAnsichtStore.getState().starte({ appId: 447, rolle: 'geselle', label: 'Geselle' });
    await api.get('/api/apps/447/nav');
    const kopf = (fetchMock.mock.calls[0]?.[1] as { headers: Record<string, string> }).headers;
    expect(kopf['X-Ansicht-Als']).toBe('447:geselle');
    expect(kopf['Authorization']).toBe('Bearer t');
  });
});
