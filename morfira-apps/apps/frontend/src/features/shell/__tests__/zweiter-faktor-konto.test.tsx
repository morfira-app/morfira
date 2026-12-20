import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * The second factor under “my account” (ADR 0616): setting up shows the secret once — as a QR code
 * and as text — and only a code from the app switches the factor on; removing needs a current code
 * as well.
 *
 * Two things that must not break:
 *  - The QR picture's label does not carry the address: it contains the secret, and the label is
 *    what a screen reader announces.
 *  - The calls with a code go past the `api` client. A wrong code is a 401, and the client would
 *    answer that by signing the person out.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../../lib/api-client.js', () => ({ api: { get, post, delete: vi.fn() } }));

const { useAuthStore } = await import('../../../stores/auth-store.js');
const { default: SecondFactorSection } = await import('../SecondFactorSection.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const SECRET = 'JBSWY3DPEHPK3PXP';
const OTPAUTH = `otpauth://totp/Morfira:meisterin?secret=${SECRET}&issuer=Morfira`;

const fetchMock = vi.fn();
function antwort(status: number, body: unknown) {
  return Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
}

let container: HTMLElement;
let root: Root;
let aktiv = false;

async function zeige() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(QueryClientProvider, { client: qc }, createElement(SecondFactorSection))
    );
  });
  await warte();
}
const warte = () => act(async () => new Promise((r) => setTimeout(r, 0)));
const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
  container.querySelector<T>(`[data-testid="${id}"]`);

function tippe(input: Element | null, value: string) {
  if (!input) throw new Error('Eingabefeld fehlt');
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function sende() {
  await act(async () => {
    container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(() => {
  aktiv = false;
  useAuthStore.setState({ token: 'sitzung' });
  get.mockReset().mockImplementation(async () => ({ data: { active: aktiv } }));
  post.mockReset().mockResolvedValue({ data: { secret: SECRET, otpauth: OTPAUTH } });
  fetchMock.mockReset().mockImplementation(() => {
    aktiv = !aktiv;
    return antwort(200, { data: { active: aktiv } });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('Zweiter Faktor unter „Mein Konto“ (ADR 0616)', () => {
  it('einrichten: Geheimnis einmal zeigen, erst der Code schaltet ein', async () => {
    await zeige();
    expect($('user-second-factor-state')?.textContent).toBe('userMenu.secondFactor.off');
    await act(async () => $('user-second-factor-setup')!.click());
    await warte();
    expect(post).toHaveBeenCalledWith('/api/auth/totp/setup', {});

    const qr = $('user-second-factor-qr')!;
    expect(qr).not.toBeNull();
    // The label names the picture — the address with the secret is not what gets read out.
    expect(qr.getAttribute('aria-label')).toBe('userMenu.secondFactor.qrLabel');
    expect(qr.getAttribute('aria-label')).not.toContain(SECRET);
    expect($('user-second-factor-secret')?.textContent).toBe(SECRET);

    tippe($('user-second-factor-code'), '123456');
    await sende();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/auth/totp/confirm');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer sitzung');
    expect(JSON.parse(init.body as string)).toEqual({ code: '123456' });
    await warte();
    expect(container.textContent).toContain('userMenu.secondFactor.switchedOn');
    expect($('user-second-factor-state')?.textContent).toBe('userMenu.secondFactor.on');
    // The secret is gone from the page once the factor is on.
    expect(container.textContent).not.toContain(SECRET);
  });

  it('ein falscher Code meldet sich — und meldet die Person nicht ab', async () => {
    fetchMock.mockImplementation(() =>
      antwort(401, { code: 'INVALID_TOTP', message: 'The code is not valid' })
    );
    await zeige();
    await act(async () => $('user-second-factor-setup')!.click());
    await warte();
    tippe($('user-second-factor-code'), '000000');
    await sende();
    expect(container.textContent).toContain('auth.errors.invalidTotp');
    expect(useAuthStore.getState().token).toBe('sitzung');
    expect($('user-second-factor-qr')).not.toBeNull();
  });

  it('entfernen verlangt einen aktuellen Code', async () => {
    aktiv = true;
    await zeige();
    expect($('user-second-factor-state')?.textContent).toBe('userMenu.secondFactor.on');
    await act(async () => $('user-second-factor-remove')!.click());
    expect(fetchMock).not.toHaveBeenCalled();
    tippe($('user-second-factor-code'), '654321');
    await sende();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/auth/totp');
    expect(init.method).toBe('DELETE');
    expect(JSON.parse(init.body as string)).toEqual({ code: '654321' });
    await warte();
    expect(container.textContent).toContain('userMenu.secondFactor.removed');
  });
});
