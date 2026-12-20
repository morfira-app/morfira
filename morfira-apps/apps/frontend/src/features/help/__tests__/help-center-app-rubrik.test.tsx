import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * The section "Hilfe dieser App" (help of this app) stands on top — for admins in an app with many
 * pages **collapsed**, otherwise open; whoever does not build sees only it (ADR 0198).
 *
 * Expanded, the 32 page links of the Core console pushed the catalog below the fold, which is what
 * an admin came for. A user of the Knowledge app, on the other hand, saw 159 builder building
 * blocks and above them, collapsed, the eleven pages they were after (visual check 2026-10-02).
 *
 * A default like this silently flips back as soon as someone rebuilds the state — hence a guard
 * that checks the **rendered** state and not the source.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts && 'app' in opts ? `Hilfe dieser App: ${String(opts['app'])}` : key,
  }),
}));
vi.mock('@tanstack/react-router', () => ({ useParams: () => ({ appSlug: 'core-console' }) }));
vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ select }: { select?: (r: unknown) => unknown }) => ({
    data: select ? select({ data: [{ id: 186, slug: 'core-console', name: 'Core Console' }] }) : [],
  }),
}));
vi.mock('../../../lib/api-client.js', () => ({ api: { get: vi.fn() } }));

const rolle = { isAdmin: true };
vi.mock('../../../stores/auth-store.js', () => ({
  useAuthStore: (sel: (s: { user: { isAdmin: boolean } }) => unknown) => sel({ user: rolle }),
}));

const ZWEI = [
  { slug: 'budgets', title: 'Budgets', help: 'Ein Budget rechnet nur mit …' },
  { slug: 'traces', title: 'Traces', help: 'Spuren entstehen nur, wenn …' },
];
let SEITEN = ZWEI;
const VIELE = Array.from({ length: 32 }, (_, i) => ({
  slug: `s${i}`,
  title: `Seite ${i}`,
  help: 'x',
}));

vi.mock('../use-help-doc.js', () => ({
  useHelpIndex: () => ({
    data: [
      {
        category: 'element',
        type_key: 'table',
        title: 'Tabelle (`table`)',
        summary: 'Zeilen',
        has_content: true,
      },
    ],
    isLoading: false,
  }),
  useHelpSearch: () => ({ data: [], isFetching: false }),
  usePageHelp: () => ({ data: SEITEN }),
}));

const {
  default: HelpCenterPage,
  displayTitle,
  appHelpStartsOpen,
} = await import('../HelpCenterPage.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;

function rendere(): HTMLElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(createElement(HelpCenterPage)));
  return container;
}

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  rolle.isAdmin = true;
  SEITEN = ZWEI;
});

const rubrikKnopf = (c: HTMLElement) =>
  [...c.querySelectorAll('button')].find((b) => /Hilfe dieser App/.test(b.textContent ?? ''));

describe('Hilfe-Center: die Rubrik dieser App', () => {
  it('ist für Admins in einer App mit vielen Seiten beim Öffnen zugeklappt', () => {
    SEITEN = VIELE;
    const c = rendere();
    const knopf = rubrikKnopf(c);
    expect(knopf, 'Rubrik-Knopf').toBeTruthy();
    expect(knopf!.getAttribute('aria-expanded')).toBe('false');
    // The page list exists but is hidden — the catalog sits directly below it.
    const liste = c.querySelector('ul[hidden]');
    expect(liste, 'Liste ist verborgen').toBeTruthy();
    expect(liste!.textContent).toContain('Seite 0');
  });

  it('ist bei wenigen Seiten auch für Admins offen, der Katalog steht darunter', () => {
    const c = rendere();
    expect(rubrikKnopf(c)!.getAttribute('aria-expanded')).toBe('true');
    expect(c.textContent).toContain('Budgets');
    expect(c.textContent).toContain('Tabelle');
  });

  it('zeigt Anwendern nur die Hilfe der App — kein Baustein-Katalog, keine Baustein-Suche', () => {
    rolle.isAdmin = false;
    SEITEN = VIELE;
    const c = rendere();
    expect(rubrikKnopf(c)!.getAttribute('aria-expanded')).toBe('true');
    expect(c.querySelector('h1')!.textContent).toContain('Core Console');
    expect(c.textContent).toContain('helpCenter.appIntro');
    expect(c.textContent).not.toContain('Tabelle');
    expect(c.querySelector('input[type="search"]')).toBeNull();
  });

  it('zeigt Anwendern auch während des Ladens keinen Katalog', () => {
    rolle.isAdmin = false;
    SEITEN = undefined as unknown as typeof ZWEI;
    const c = rendere();
    expect(c.textContent).not.toContain('Tabelle');
    expect(c.querySelector('input[type="search"]')).toBeNull();
  });

  it('zeigt Titel ohne den Schlüssel in Backticks', () => {
    expect(displayTitle('Element-Wahl (`element-wahl`)')).toBe('Element-Wahl');
    expect(displayTitle('Tabelle')).toBe('Tabelle');
    const c = rendere();
    expect(c.textContent).not.toContain('`table`');
  });

  it('Vorgabe als Regel: Anwender immer offen, Admins bis zwölf Seiten', () => {
    expect(appHelpStartsOpen(false, 40)).toBe(true);
    expect(appHelpStartsOpen(true, 12)).toBe(true);
    expect(appHelpStartsOpen(true, 13)).toBe(false);
  });

  it('nennt die Zahl der Seiten schon im zugeklappten Zustand', () => {
    // Without the number it would not be apparent that opening is worthwhile.
    SEITEN = VIELE;
    expect(rubrikKnopf(rendere())!.textContent).toContain('(32)');
  });

  it('klappt auf Klick auf und wieder zu', () => {
    SEITEN = VIELE;
    const c = rendere();
    act(() => rubrikKnopf(c)!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(rubrikKnopf(c)!.getAttribute('aria-expanded')).toBe('true');
    expect(c.querySelector('ul[hidden]'), 'nach dem Öffnen nicht mehr verborgen').toBeFalsy();

    act(() => rubrikKnopf(c)!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(rubrikKnopf(c)!.getAttribute('aria-expanded')).toBe('false');
  });
});
