import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MORFIRA_FARBEN, resolveShell, type Appearance } from '@morfira/builder-shared';

/**
 * The “Menü und Kopfzeile” (menu and header) section in the appearance editor (ADR 0540).
 *
 * What is pinned down: it exists only on the instance (E2), on the app a hint. Without a setting it shows
 * the default of new installations; a choice starts from it and writes the style explicitly. The
 * style tiles and the preview show the real shell from `resolveShell`, light and dark. Saving
 * writes `shell` with the rest of the instance's appearance; the contrast row comes from the guard.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'de' },
  }),
}));
vi.mock('../../AdminPageShell.js', () => ({
  default: ({ children }: { children: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../AppearancePreview.js', () => ({ AppearancePreview: () => null }));
vi.mock('../StylesheetEditor.js', () => ({ StylesheetEditor: () => null }));

const getMock = vi.fn();
const putMock = vi.fn();
vi.mock('../../../../lib/api-client.js', () => ({
  api: { get: getMock, post: vi.fn(), put: putMock, patch: vi.fn(), delete: vi.fn() },
  ApiClientError: class extends Error {},
}));

const { AdminAppearance } = await import('../AdminAppearance.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;

const q = (sel: string) => document.querySelector(sel);

async function warte() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function zeige(appearance: Appearance | null) {
  getMock.mockReset().mockImplementation((pfad: string) =>
    Promise.resolve(
      pfad === '/api/admin/apps'
        ? {
            data: [
              {
                id: 5,
                slug: 'app5',
                name: 'App 5',
                meta: { icon: 'star' },
                isActive: true,
                createdAt: '2026-11-28T00:00:00Z',
              },
            ],
          }
        : { data: { logoUrl: null, title: null, appSwitcher: 'sidebar', appearance } }
    )
  );
  putMock.mockReset().mockResolvedValue({});
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(createElement(QueryClientProvider, { client: qc }, createElement(AdminAppearance)));
  });
  await warte();
}

async function klick(sel: string) {
  const el = q(sel) as HTMLElement | null;
  if (!el) throw new Error(`${sel} fehlt`);
  await act(async () => {
    el.click();
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function waehle(sel: string, wert: string) {
  const el = q(sel) as HTMLSelectElement;
  await act(async () => {
    el.value = wert;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await warte();
}

/** The variables that a preview box carries on the element. */
function variable(sel: string, name: string): string {
  return (q(sel) as HTMLElement).style.getPropertyValue(name);
}

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('Menü und Kopfzeile in der Maske', () => {
  it('ohne Einstellung: Getönt in Morfira, als Vorgabe ausgewiesen', async () => {
    await zeige(null);
    const abschnitt = q('[data-testid="appearance-shell"]')!;
    expect(abschnitt.getAttribute('data-stil')).toBe('getoent');
    expect(q('[data-testid="appearance-shell-stil-getoent"]')!.getAttribute('aria-checked')).toBe(
      'true'
    );
    expect((q('[data-testid="appearance-shell-preset"]') as HTMLSelectElement).value).toBe(
      'morfira'
    );
    expect(q('[data-testid="appearance-shell-ist-vorgabe"]')).not.toBeNull();
    // Morfira comes first in the color setting — and only once, even if Morfira exists as an app preset (L18).
    const optionen = [...q('[data-testid="appearance-shell-preset"]')!.querySelectorAll('option')];
    expect(optionen[0]!.value).toBe('morfira');
    expect(optionen.filter((o) => o.value === 'morfira')).toHaveLength(1);
  });

  it('die Vorschau zeigt die echte Shell hell und dunkel — der Rahmen ist Tinte', async () => {
    await zeige(null);
    const hell = '[data-testid="shell-vorschau"] [data-testid="shell-bild-light"]';
    const dunkel = '[data-testid="shell-vorschau"] [data-testid="shell-bild-dark"]';
    expect(q(hell)!.getAttribute('data-shell-schema')).toBe('light');
    expect(q(dunkel)!.getAttribute('data-shell-schema')).toBe('dark');
    expect(q(dunkel)!.classList.contains('dark')).toBe(true);
    expect(variable(hell, '--shell-rahmen')).toBe(MORFIRA_FARBEN.rahmen);
    expect(variable(dunkel, '--shell-rahmen')).toBe(
      resolveShell(null, 'dark').vars['--shell-rahmen']
    );
    // The same anchors as in the shell: frame rule and rearranged header from index.css.
    expect(q(hell)!.getAttribute('data-shell-rahmen')).toBe('md');
    expect(q(hell)!.querySelector('[data-shell-kopf]')).not.toBeNull();
  });

  it('jede Stil-Kachel zeigt ihren Stil, unabhängig von der Wahl', async () => {
    await zeige(null);
    for (const stil of ['klassisch', 'hell', 'getoent', 'verlauf']) {
      const bild = q(`[data-testid="shell-bild-light-${stil}"]`)!;
      expect(bild.getAttribute('data-shell-stil')).toBe(stil);
    }
    expect(variable('[data-testid="shell-bild-light-verlauf"]', '--shell-verlauf')).toMatch(
      /gradient/
    );
  });

  it('ohne Einstellung tragen die Kacheln das Farb-Setting der Vorgabe, nicht den Instanz-Akzent', async () => {
    await zeige({ accent: '#059669' });
    expect(variable('[data-testid="shell-bild-light-getoent"]', '--shell-rahmen')).toBe(
      MORFIRA_FARBEN.rahmen
    );
  });

  it('eine Wahl beginnt bei der Vorgabe und schreibt den Stil ausdrücklich', async () => {
    await zeige({ accent: '#2563eb' });
    await klick('[data-testid="appearance-shell-stil-verlauf"]');
    expect(q('[data-testid="appearance-shell"]')!.getAttribute('data-stil')).toBe('verlauf');
    expect(putMock).not.toHaveBeenCalled();
    await klick('[data-testid="appearance-save"]');
    expect(putMock).toHaveBeenCalledWith('/api/admin/instance-settings', {
      appearance: { accent: '#2563eb', shell: { stil: 'verlauf', farben: { preset: 'morfira' } } },
    });
  });

  it('Bestand (Klassisch): Farb-Setting „Akzent der Instanz“, Rücksetzen auf die Vorgabe', async () => {
    await zeige({ accent: '#0d9488', shell: { stil: 'klassisch' } });
    expect(q('[data-testid="appearance-shell"]')!.getAttribute('data-stil')).toBe('klassisch');
    expect((q('[data-testid="appearance-shell-preset"]') as HTMLSelectElement).value).toBe('');
    await klick('[data-testid="appearance-shell-vorgabe"]');
    expect(q('[data-testid="appearance-shell"]')!.getAttribute('data-stil')).toBe('getoent');
    await klick('[data-testid="appearance-save"]');
    expect(putMock).toHaveBeenCalledWith('/api/admin/instance-settings', {
      appearance: { accent: '#0d9488' },
    });
  });

  it('ein Preset wechseln, ein leeres Feld fällt weg', async () => {
    await zeige({ shell: { stil: 'getoent', farben: { preset: 'morfira' } } });
    await waehle('[data-testid="appearance-shell-preset"]', 'fresh-green');
    await waehle('[data-testid="appearance-shell-preset"]', '');
    await klick('[data-testid="appearance-save"]');
    expect(putMock).toHaveBeenCalledWith('/api/admin/instance-settings', {
      appearance: { shell: { stil: 'getoent' } },
    });
  });

  it('Textur: Vorgabe keine, Wahl bleibt beim Stilwechsel, „keine“ entfernt sie wieder (ADR 0541)', async () => {
    await zeige({ shell: { stil: 'getoent' } });
    expect(q('[data-testid="appearance-shell-textur-keine"]')!.getAttribute('aria-checked')).toBe(
      'true'
    );
    await klick('[data-testid="appearance-shell-textur-linien"]');
    expect(
      q('[data-testid="shell-vorschau"] [data-testid="shell-bild-light"]')!.getAttribute(
        'data-shell-textur'
      )
    ).toBe('linien');
    expect(
      variable(
        '[data-testid="shell-vorschau"] [data-testid="shell-bild-dark"]',
        '--shell-textur-tinte'
      )
    ).toMatch(/^#[0-9a-f]{8}$/);
    await klick('[data-testid="appearance-shell-stil-verlauf"]');
    await klick('[data-testid="appearance-save"]');
    expect(putMock).toHaveBeenLastCalledWith('/api/admin/instance-settings', {
      appearance: { shell: { stil: 'verlauf', textur: 'linien' } },
    });
    await klick('[data-testid="appearance-shell-textur-keine"]');
    await klick('[data-testid="appearance-save"]');
    expect(putMock).toHaveBeenLastCalledWith('/api/admin/instance-settings', {
      appearance: { shell: { stil: 'verlauf' } },
    });
  });

  it('die Kontrastzeile: zehn Befunde, im Auslieferungsstand alle in Ordnung', async () => {
    await zeige(null);
    const zeilen = [...q('[data-testid="appearance-shell-kontrast"]')!.querySelectorAll('li')];
    expect(zeilen).toHaveLength(10);
    expect(zeilen.every((z) => z.getAttribute('data-ok') === 'ja')).toBe(true);
    expect(zeilen[0]!.textContent).toContain('appearance.contrast.shellMenue');
  });

  it('an der App nur der Hinweis — Menü und Kopfzeile gehören zur Instanz (E2)', async () => {
    await zeige(null);
    await waehle('[data-testid="appearance-scope-app"]', '5');
    expect(q('[data-testid="appearance-shell"]')).toBeNull();
    expect(q('[data-testid="shell-vorschau"]')).toBeNull();
    expect(q('[data-testid="appearance-shell-hinweis"]')!.textContent).toBe(
      'appearance.shell.nurInstanz'
    );
  });
});
