import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mocks must be declared before imports that use them
const logoutMock = vi.fn();
const sitzung = { token: 'test-token' };
vi.mock('../stores/auth-store.js', () => ({
  useAuthStore: {
    getState: () => ({ token: sitzung.token, logout: logoutMock }),
  },
}));

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

// Import after mocks are registered
import { api, ApiClientError } from '../lib/api-client.js';

describe('api-client', () => {
  beforeEach(() => fetchMock.mockReset());

  it('sends GET request with Authorization header', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ data: [] }),
    });

    await api.get('/api/apps');

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/apps',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer test-token',
        }),
      })
    );
  });

  it('sends POST with JSON body and correct method', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ token: 'abc' }),
    });

    await api.post('/api/auth/login', { username: 'admin', password: 'dev' });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/login',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ username: 'admin', password: 'dev' }),
      })
    );
  });

  it('throws ApiClientError with code on non-ok response', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 404,
      json: async () => ({ code: 'NOT_FOUND', message: 'Page not found' }),
    });

    const err = await api.get('/api/missing').catch((e) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect((err as ApiClientError).code).toBe('NOT_FOUND');
    expect((err as ApiClientError).message).toBe('Page not found');
  });

  it('uses HTTP_ERROR code when server returns no code', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ message: 'Internal error' }),
    });

    const err = await api.get('/api/broken').catch((e) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect((err as ApiClientError).code).toBe('HTTP_ERROR');
  });

  it('propagates network errors as-is', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    await expect(api.get('/api/apps')).rejects.toThrow('Failed to fetch');
  });

  it('returns parsed JSON on success', async () => {
    const payload = { data: [{ id: 1, name: 'Test App' }] };
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => payload,
    });

    const result = await api.get('/api/apps');
    expect(result).toEqual(payload);
  });
});

describe('leere Antwort (204)', () => {
  beforeEach(() => fetchMock.mockReset());

  // This is how a browser answers on 204: there is no body, `json()` throws.
  const leer = () => ({
    ok: true,
    status: 204,
    headers: new Headers(),
    json: async () => {
      throw new SyntaxError("Failed to execute 'json' on 'Response': Unexpected end of JSON input");
    },
  });

  it('ein Löschen ohne Antwortkörper ist gelungen, kein Fehler', async () => {
    fetchMock.mockResolvedValueOnce(leer());
    await expect(api.delete('/api/assistent/gedaechtnis/e1')).resolves.toBeUndefined();
  });

  it('gilt für jede Methode, nicht nur fürs Löschen', async () => {
    fetchMock.mockResolvedValueOnce(leer());
    await expect(api.post('/api/irgendwas', {})).resolves.toBeUndefined();
  });

  it('eine Antwort mit Körper wird weiter gelesen', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ data: 1 }) });
    await expect(api.delete('/api/irgendwas')).resolves.toEqual({ data: 1 });
  });
});

describe('401 auf der öffentlichen Fläche (ADR 0094)', () => {
  const setzePfad = (pfad: string) => {
    // jsdom does not let `location.href` be overwritten — the property is replaced.
    Object.defineProperty(window, 'location', {
      value: { pathname: pfad, href: pfad },
      writable: true,
      configurable: true,
    });
  };

  beforeEach(() => {
    logoutMock.mockReset();
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({
      ok: false,
      status: 401,
      headers: { get: () => null },
      json: async () => ({ code: 'UNAUTHORIZED' }),
    });
  });

  it('meldet ab und leitet um — überall sonst', async () => {
    // Since ADR 0171 `logout` itself does the redirect to the sign-in page (including the cleanup);
    // without a revoke call, because the server has just rejected the token.
    setzePfad('/meine-app/liste');
    await expect(api.get('/api/apps')).rejects.toBeInstanceOf(ApiClientError);
    expect(logoutMock).toHaveBeenCalledWith({ revoke: false });
  });

  it('lässt den anonymen Besucher in Ruhe', async () => {
    // The public page incidentally calls two signed-in endpoints. Their 401 threw the
    // visitor onto the sign-in page until ADR 0094 — the public view was thus unusable for its
    // only purpose. The error is still thrown, just without a redirect.
    setzePfad('/public/42/liste');
    await expect(api.get('/api/apps/element-types')).rejects.toBeInstanceOf(ApiClientError);
    expect(logoutMock).not.toHaveBeenCalled();
    expect(window.location.href).toBe('/public/42/liste');
  });
});

describe('401 nach ersetztem Token (Passwortwechsel, ADR 0280)', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    logoutMock.mockReset();
    sitzung.token = 'test-token';
    // The block before leaves the path standing on the public surface.
    Object.defineProperty(window, 'location', {
      value: { pathname: '/meine-app/liste', href: '/meine-app/liste' },
      writable: true,
      configurable: true,
    });
  });

  it('wiederholt einmal mit dem neuen Token, statt abzumelden', async () => {
    fetchMock.mockImplementationOnce(async () => {
      // While the request was in flight, the password change replaced the token.
      sitzung.token = 'neues-token';
      return { ok: false, status: 401, headers: new Headers(), json: async () => ({}) };
    });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({ data: 1 }),
    });
    await expect(api.get('/api/apps')).resolves.toEqual({ data: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const zweiter = fetchMock.mock.calls[1]?.[1] as { headers: Record<string, string> };
    expect(zweiter.headers['Authorization']).toBe('Bearer neues-token');
    expect(logoutMock).not.toHaveBeenCalled();
  });

  it('meldet ab, wenn das Token unverändert ist — das 401 ist dann echt', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 401,
      headers: new Headers(),
      json: async () => ({}),
    });
    await expect(api.get('/api/apps')).rejects.toBeInstanceOf(ApiClientError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(logoutMock).toHaveBeenCalledOnce();
  });
});
