import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * Barcode scan by camera (demo finding U19, ADR 0400): a recognized code lands in the field and triggers
 * `submitRef` — like a hand scanner. Without `BarcodeDetector` (iPad, Firefox) there is no
 * button, and the camera is released again after the scan.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
  // The error text helper reaches `lib/i18n.ts`, which registers the React binding.
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

const { default: TextInputElement } =
  await import('../features/elements/input/TextInputElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { usePageContext } = await import('../features/page-context/use-page-context.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');

const emptyContext = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: {} },
  user: { USERNAME: 'tester' },
  app: { APP_ID: 1, APP_NAME: 'Test', APP_SLUG: 'laden' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

let container: HTMLDivElement | undefined;
let root: Root | undefined;
let kontext: ReturnType<typeof usePageContext> | undefined;
function Spion(): null {
  kontext = usePageContext();
  return null;
}

const stop = vi.fn();
function geraetMitKamera(codes: string[]) {
  const detect = vi.fn().mockResolvedValue(codes.map((rawValue) => ({ rawValue })));
  class BarcodeDetector {
    static getSupportedFormats = () => Promise.resolve(['ean_13', 'qr_code']);
    detect = detect;
  }
  vi.stubGlobal('BarcodeDetector', BarcodeDetector);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) },
  });
  // jsdom plays no video: report ready, fulfill `play`.
  Object.defineProperty(HTMLMediaElement.prototype, 'readyState', {
    configurable: true,
    get: () => 4,
  });
  HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined);
  return detect;
}

function render(config: Record<string, unknown>): HTMLDivElement {
  const element = {
    id: 3,
    app_id: 1,
    page_id: 1,
    element_type: 'input',
    ref_name: 'ean',
    config,
    data_source: null,
    sort_order: 1,
    is_active: true,
  } as unknown as PageElement;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      createElement(PageContextProvider, {
        initialContext: emptyContext,
        children: [
          createElement(Spion, { key: 's' }),
          createElement(ReloadContext.Provider, {
            key: 'r',
            value: {
              liveData: {},
              reloadingIds: new Set<number>(),
              elementErrors: {},
              triggerReload: vi.fn(),
              triggerReloadMany: vi.fn(),
              reloadAll: vi.fn(),
            },
            children: createElement(TextInputElement, { element } as never),
          }),
        ],
      })
    )
  );
  return container;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  vi.unstubAllGlobals();
  stop.mockClear();
  vi.useRealTimers();
});

describe('Barcode-Scan am Eingabefeld (U19)', () => {
  it('ein erkannter Code steht im Feld, löst submitRef aus und gibt die Kamera ab', async () => {
    vi.useFakeTimers();
    geraetMitKamera(['4006381333931']);
    const el = render({ label: 'EAN', scan: 'barcode', submitRef: 'artikel_suchen' });
    const ausgeloest: unknown[] = [];
    kontext!.bus.on('element:submit', (p) => ausgeloest.push(p));
    const knopf = el.querySelector<HTMLButtonElement>('[data-testid="barcode-scan"]')!;
    expect(knopf.className).toContain('min-h-11');
    await act(async () => knopf.click());
    expect(document.querySelector('[role="dialog"] video')).not.toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(el.querySelector('input')!.value).toBe('4006381333931');
    expect((kontext!.getTree().page.elements['ean'] as { value: string }).value).toBe(
      '4006381333931'
    );
    expect(ausgeloest).toEqual([{ refName: 'artikel_suchen', source: 'ean' }]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(stop).toHaveBeenCalled();
  });

  it('ohne BarcodeDetector (iPad, Firefox) kein Knopf — das Feld bleibt, wie es war', () => {
    vi.stubGlobal('BarcodeDetector', undefined);
    const el = render({ label: 'EAN', scan: 'barcode' });
    expect(el.querySelector('[data-testid="barcode-scan"]')).toBeNull();
    expect(el.querySelector('input')).not.toBeNull();
  });

  it('ohne scan kein Knopf und keine zusätzliche Hülle', () => {
    geraetMitKamera([]);
    const el = render({ label: 'Suche' });
    expect(el.querySelector('[data-testid="barcode-scan"]')).toBeNull();
    expect(el.querySelector('input')!.parentElement!.className).toBe('flex flex-col gap-1');
  });

  it('Abbrechen schließt den Sucher und gibt die Kamera ab, ohne etwas einzutragen', async () => {
    geraetMitKamera([]);
    const el = render({ label: 'EAN', scan: 'barcode' });
    await act(async () =>
      el.querySelector<HTMLButtonElement>('[data-testid="barcode-scan"]')!.click()
    );
    const abbrechen = [
      ...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
    ].find((b) => b.textContent === 'common.cancel')!;
    await act(async () => abbrechen.click());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(stop).toHaveBeenCalled();
    expect(el.querySelector('input')!.value).toBe('');
  });
});
