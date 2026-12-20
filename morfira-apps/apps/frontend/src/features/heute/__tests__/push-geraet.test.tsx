import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * Check page for web push (ADR 0576, prototype for spike V6): off from the factory, a person sees
 * nothing, an admin only the switch; if it is on and the browser cannot do push (no secure
 * context, iOS without home screen), the page says so instead of showing a button without effect.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

let stand: unknown = { erlaubt: false, schluessel: null, geraete: [], protokoll: null };
const put = vi.fn(async () => ({}));
vi.mock('../../../lib/api-client.js', async (orig) => ({
  ...(await orig<object>()),
  api: {
    get: async () => ({ data: stand }),
    put: (...a: unknown[]) => put(...(a as [])),
    post: vi.fn(),
    delete: vi.fn(),
  },
}));
let admin = false;
vi.mock('../../../stores/auth-store.js', () => ({
  useAuthStore: (sel: (s: { user: { isAdmin: boolean } }) => unknown) =>
    sel({ user: { isAdmin: admin } }),
}));

const { default: PushGeraet } = await import('../PushGeraet.js');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');

let root: Root | null = null;
let container: HTMLElement | null = null;
async function zeige(): Promise<HTMLElement> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(createElement(QueryClientProvider, { client: qc }, createElement(PushGeraet)));
  });
  await act(async () => new Promise((r) => setTimeout(r, 0)));
  return container;
}

beforeEach(() => {
  admin = false;
  stand = { erlaubt: false, schluessel: null, geraete: [], protokoll: null };
  put.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

describe('PushGeraet', () => {
  it('ab Werk aus: eine Person sieht nichts', async () => {
    const el = await zeige();
    expect(el.querySelector('[data-testid="heute-push"]')).toBeNull();
  });

  it('ab Werk aus: ein Admin sieht nur den Schalter und legt ihn um', async () => {
    admin = true;
    const el = await zeige();
    const schalter = el.querySelector<HTMLInputElement>('[data-testid="push-erlaubt"]')!;
    expect(schalter.checked).toBe(false);
    expect(el.querySelector('[data-testid="push-einschalten"]')).toBeNull();
    await act(async () => schalter.click());
    expect(put).toHaveBeenCalledWith('/api/push/einstellungen', { erlaubt: true });
  });

  it('an, aber ohne sicheren Kontext: sagt warum, statt einen wirkungslosen Knopf zu zeigen', async () => {
    stand = { erlaubt: true, schluessel: 'x', geraete: [], protokoll: null };
    const el = await zeige();
    const hinweis = el.querySelector('[data-testid="push-geht-nicht"]')!;
    expect(hinweis.textContent).toBe('heute.push.gehtNicht.https heute.push.einrichten');
    // … and leads to the device setup (ADR 0585).
    expect(hinweis.querySelector('a')?.getAttribute('href')).toBe('/geraet-einrichten');
    expect(el.querySelector('[data-testid="push-einschalten"]')).toBeNull();
  });

  it('eine unvollständige Antwort macht die Seite nicht kaputt', async () => {
    stand = {};
    const el = await zeige();
    expect(el.querySelector('[data-testid="heute-push"]')).toBeNull();
  });
  it('ohne laufenden Service-Worker hängt „Einschalten“ nicht, sondern führt zur Einrichtung (ADR 0585)', async () => {
    const vorher = {
      sicher: Object.getOwnPropertyDescriptor(window, 'isSecureContext'),
    };
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    Object.defineProperty(navigator, 'serviceWorker', {
      value: { ready: new Promise(() => undefined) },
      configurable: true,
    });
    vi.stubGlobal('PushManager', function PushManager() {});
    vi.stubGlobal(
      'Notification',
      Object.assign(function Notification() {}, {
        permission: 'default',
        requestPermission: async () => 'granted',
      })
    );
    try {
      stand = { erlaubt: true, schluessel: 'x', geraete: [], protokoll: null };
      const el = await zeige();
      const knopf = el.querySelector('[data-testid="push-einschalten"]') as HTMLButtonElement;
      expect(knopf).not.toBeNull();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      await act(async () => {
        knopf.click();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(8_001);
      });
      expect(el.textContent).toContain('heute.push.keinServiceWorker');
      expect(el.querySelector('[data-testid="push-einrichten"]')?.getAttribute('href')).toBe(
        '/geraet-einrichten'
      );
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      if (vorher.sicher) Object.defineProperty(window, 'isSecureContext', vorher.sicher);
      else Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true });
    }
  });
});
