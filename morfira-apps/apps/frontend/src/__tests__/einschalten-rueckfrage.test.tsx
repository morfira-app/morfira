import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * The follow-up question when switching on a connector (ADR 0444, second round N2/N3/N4): default
 * headers with value, sensitive things first, no control characters — and a dialog that stays
 * operable with a long list: only the text scrolls, head and buttons stay put, the focus is on the
 * text on opening (Enter switches nothing on before you could read).
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

const { aktivierungsText } = await import('../features/admin/AdminHttpConnectors.js');
const { default: ConfirmDialog } = await import('../features/shared/ConfirmDialog.js');

let container: HTMLDivElement | undefined;
let root: Root | undefined;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = undefined;
});

const t = ((k: string) => k) as never;
const op = (o: Record<string, unknown>) => ({ label: String(o['key']), params: [], ...o }) as never;

describe('aktivierungsText', () => {
  it('Standard-Kopfzeilen mit Wert, dann Schreibendes und POST-Lesen vor lesendem GET', () => {
    const text = aktivierungsText(
      {
        name: 'x',
        config: {
          baseUrl: 'https://x.example.org',
          auth: { kind: 'none' },
          defaultHeaders: { Accept: 'application/json', 'X-Key': '${secret:db:k}' },
          operations: [
            op({ key: 'liste', effect: 'read', method: 'GET', path: '/l' }),
            op({ key: 'weg', effect: 'delete', method: 'DELETE', path: '/everything' }),
            op({ key: 'suche', effect: 'read', method: 'POST', path: '/s' }),
          ],
        } as never,
      },
      t
    );
    expect(text).toContain(
      'httpConnectors.defaultHeadersSent: Accept=application/json, X-Key=${secret:db:k}'
    );
    expect(text.indexOf('(weg)')).toBeLessThan(text.indexOf('(liste)'));
    expect(text.indexOf('(suche)')).toBeLessThan(text.indexOf('(liste)'));
  });

  it('Bidi-Zeichen im Pfad stehen sichtbar da, nie wörtlich', () => {
    const text = aktivierungsText(
      {
        name: 'x',
        config: {
          baseUrl: 'https://x.example.org',
          auth: { kind: 'none' },
          operations: [op({ key: 'k', effect: 'read', method: 'GET', path: '/x/‮etirw/' })],
        } as never,
      },
      t
    );
    expect(text).not.toMatch(/‮/);
    expect(text).toContain('⟨U+202E⟩');
  });
});

describe('ConfirmDialog bei langer Rückfrage', () => {
  function zeige(fokus?: 'lesen') {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() =>
      root!.render(
        createElement(ConfirmDialog, {
          title: 'T',
          text: Array.from({ length: 40 }, (_, i) => `• Operation ${i}`).join('\n'),
          confirmLabel: 'Aktivieren',
          onConfirm: vi.fn(),
          onCancel: vi.fn(),
          ...(fokus ? { fokus } : {}),
        })
      )
    );
    return container.querySelector<HTMLElement>('[data-testid="confirm-text"]')!;
  }

  it('hat keine automatisch erkennbaren Barrieren (ADR 0622)', async () => {
    const { a11yFindings } = await import('./a11y-pruefung.js');
    zeige('lesen');
    expect(await a11yFindings(container!)).toEqual([]);
  });

  it('mit `lesen` liegt der Fokus auf dem Text, nicht auf dem bestätigenden Knopf', () => {
    const text = zeige('lesen');
    expect(document.activeElement).toBe(text);
    expect(document.activeElement?.textContent).not.toBe('Aktivieren');
  });

  it('ohne Angabe wie bisher (Parität zum nativen Dialog): Fokus auf „bestätigen“', () => {
    zeige();
    expect(document.activeElement?.textContent).toBe('Aktivieren');
  });

  it('nur der Text scrollt: Höchsthöhe am Dialog, Text mit eigenem Scrollen, Knöpfe fest', () => {
    const text = zeige('lesen');
    const kasten = text.parentElement!;
    expect(kasten.className).toContain('max-h-[calc(100dvh-2rem)]');
    expect(text.className).toContain('overflow-y-auto');
    expect(text.className).toContain('min-h-0');
    expect(kasten.querySelector('h3')!.className).toContain('shrink-0');
  });
});
