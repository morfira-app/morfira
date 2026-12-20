import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import type { SwZustand } from '../../../lib/service-worker.js';

/**
 * The page "Dieses Gerät einrichten" (Set up this device) (ADR 0585): status from the self-test,
 * steps only where they are needed, instructions of the recognized device, Firefox with its own
 * hint, fingerprint with the sentence that it only counts against the notice.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) =>
      o?.['returnObjects'] ? [`${key}.1`, `${key}.2`] : key,
    i18n: { language: 'de' },
  }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

let sw: SwZustand = { art: 'laeuft' };
vi.mock('../../../lib/service-worker.js', () => ({
  registriereServiceWorker: async () => sw,
}));

const PEM = `-----BEGIN CERTIFICATE-----\n${btoa('wurzel-bytes')}\n-----END CERTIFICATE-----\n`;
let eigeneCa = true;
/** The check port the proxy names (`null`: older configuration), and how the probe turns out. */
let pruefport: number | null = null;
let probeGelingt = true;
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (url === '/morfira-pruefport') {
    return pruefport === null
      ? new Response('<!doctype html>', { status: 200, headers: { 'content-type': 'text/html' } })
      : new Response(String(pruefport), { status: 200, headers: { 'content-type': 'text/plain' } });
  }
  if (url.endsWith('/morfira-pruefung')) {
    if (!probeGelingt) throw new TypeError('NetworkError');
    return new Response(null, { status: 204 });
  }
  if (init?.method === 'HEAD') {
    return new Response(null, {
      status: 200,
      headers: { 'content-type': eigeneCa ? 'application/x-x509-ca-cert' : 'text/html' },
    });
  }
  return new Response(PEM, { status: 200 });
});

const { default: Seite } = await import('../GeraetEinrichtenPage.js');

let root: Root | null = null;
let container: HTMLElement | null = null;
async function zeige(ua: string): Promise<HTMLElement> {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(Seite));
  });
  for (let i = 0; i < 3; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
  return container;
}
const status = (c: HTMLElement) =>
  c.querySelector('[data-testid="einrichten-status"]')?.getAttribute('data-vertrauen');

const ANDROID_FF = 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0';
const WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';

beforeEach(() => {
  sw = { art: 'laeuft' };
  eigeneCa = true;
  pruefport = null;
  probeGelingt = true;
  vi.stubGlobal('fetch', fetchMock);
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  vi.unstubAllGlobals();
});

describe('Dieses Gerät einrichten', () => {
  it('says trusted and shows no steps when the service worker runs', async () => {
    const c = await zeige(WINDOWS);
    expect(status(c)).toBe('vertraut');
    expect(c.querySelector('[data-testid="einrichten-laden"]')).toBeNull();
  });

  it('guides a device that clicked the warning away: download, fingerprint, its own steps', async () => {
    sw = { art: 'fehler', name: 'SecurityError', meldung: 'SSL' };
    const c = await zeige(ANDROID_FF);
    expect(status(c)).toBe('nichtVertraut');
    expect(c.querySelector('[data-testid="einrichten-laden"]')?.getAttribute('href')).toBe(
      '/morfira-root.crt'
    );
    const anleitung = c.querySelector('[data-testid="einrichten-anleitung"]')!;
    expect(anleitung.getAttribute('data-system')).toBe('android');
    expect(anleitung.querySelectorAll('li')).toHaveLength(2);
    expect(c.querySelector('[data-testid="einrichten-firefox"]')?.textContent).toBe(
      'geraetEinrichten.firefoxAndroid'
    );
    expect(c.querySelector('[data-testid="einrichten-abdruck"]')?.textContent).toMatch(
      /SHA-256[0-9A-F:]+/
    );
    expect(c.textContent).toContain('geraetEinrichten.vergleichen');
  });

  it('does not call Firefox trusted although its service worker runs, and shows its steps', async () => {
    const c = await zeige(ANDROID_FF);
    expect(status(c)).toBe('firefoxUngewiss');
    expect(c.querySelector('[data-testid="einrichten-laden"]')).not.toBeNull();
    expect(c.querySelector('[data-testid="einrichten-firefox"]')?.textContent).toBe(
      'geraetEinrichten.firefoxAndroid'
    );
  });

  it('confirms Firefox through the check port and shows no steps (ADR 0587)', async () => {
    pruefport = 8443;
    const c = await zeige(ANDROID_FF);
    expect(status(c)).toBe('vertraut');
    expect(c.querySelector('[data-testid="einrichten-status"]')?.getAttribute('data-probe')).toBe(
      'bestanden'
    );
    expect(c.querySelector('[data-testid="einrichten-laden"]')).toBeNull();
  });

  it('says „not confirmed“ with all steps when the check port fails — the case from the phone', async () => {
    pruefport = 8443;
    probeGelingt = false;
    const c = await zeige(ANDROID_FF);
    expect(status(c)).toBe('nichtBestaetigt');
    expect(c.querySelector('[data-testid="einrichten-laden"]')).not.toBeNull();
    expect(c.querySelector('[data-testid="einrichten-firefox"]')?.textContent).toBe(
      'geraetEinrichten.firefoxAndroid'
    );
  });

  it('shows the steps too when it cannot tell — never a false „all good“', async () => {
    sw = { art: 'haengt' };
    const c = await zeige(WINDOWS);
    expect(status(c)).toBe('unbekannt');
    expect(c.querySelector('[data-testid="einrichten-anleitung"]')?.getAttribute('data-system')).toBe(
      'windows'
    );
  });

  it('lets one pick another system', async () => {
    sw = { art: 'haengt' };
    const c = await zeige(WINDOWS);
    await act(async () => {
      (c.querySelector('[data-testid="einrichten-system-ios"]') as HTMLElement).click();
    });
    expect(c.querySelector('[data-testid="einrichten-anleitung"]')?.getAttribute('data-system')).toBe(
      'ios'
    );
  });

  it('needs nothing with a public certificate', async () => {
    eigeneCa = false;
    sw = { art: 'haengt' };
    const c = await zeige(WINDOWS);
    expect(status(c)).toBe('oeffentlich');
    expect(c.querySelector('[data-testid="einrichten-laden"]')).toBeNull();
  });

  it('offers a QR code of itself on a computer, not on a phone', async () => {
    const c = await zeige(WINDOWS);
    expect(c.querySelector('[data-testid="einrichten-qr"]')?.getAttribute('aria-label')).toMatch(
      /\/geraet-einrichten$/
    );
    act(() => root?.unmount());
    const d = await zeige(ANDROID_FF);
    expect(d.querySelector('[data-testid="einrichten-qr"]')).toBeNull();
  });
});
