import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * Switches of the start screen. Three rules that carry the first impression:
 *
 * 1. **Without an app** the ways are there — before, this was a dead end (a sentence and a button
 *    into the admin administration list).
 * 2. **A non-admin** gets an explanation, not a collection of buttons that all run into a 403:
 *    they may not create apps.
 * 3. **If the AI area is switched off** (ADR 0034), the AI way is dropped. A card that leads into
 *    an empty panel is worse than one card fewer.
 */

const authState = { user: { isAdmin: true } as { isAdmin: boolean } | null };
const featureState = { ai: true };

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

// The api-client pulls in the i18n initialization; the requests themselves run here via the
// mocked `useQuery`, so the client is never really needed.
vi.mock('../../../lib/api-client.js', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => () => Promise.resolve(),
  Link: ({ children, params, ...rest }: { children?: unknown; params?: { appSlug?: string } }) =>
    createElement('a', { ...rest, href: `/${params?.appSlug ?? ''}` }, children as never),
}));

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useQuery: () => ({ data: { ai: featureState.ai } }),
}));

vi.mock('../../../stores/auth-store.js', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) => selector({ user: authState.user }),
}));

vi.mock('../../admin/AppFormModal.js', () => ({
  AppFormModal: () => createElement('div', { 'data-testid': 'app-form' }),
}));

vi.mock('../AiAssistantPanel.js', () => ({
  AiAssistantPanel: () => createElement('div', { 'data-testid': 'ai-panel' }),
}));

const { default: StartScreen } = await import('../StartScreen.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement | undefined;
let root: Root | undefined;

function mount(node: ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  const r = createRoot(container);
  root = r;
  act(() => r.render(node));
  return container;
}

afterEach(() => {
  const r = root;
  if (r) act(() => r.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  authState.user = { isAdmin: true };
  featureState.ai = true;
});

describe('StartScreen', () => {
  it('offers all three paths to an admin without apps', () => {
    const el = mount(createElement(StartScreen, { hasApps: false }));
    const text = el.textContent ?? '';
    expect(text).toContain('start.fromTemplate');
    expect(text).toContain('start.withAi');
    expect(text).toContain('start.blank');
  });

  it('drops the AI path when the AI feature is switched off', () => {
    featureState.ai = false;
    const el = mount(createElement(StartScreen, { hasApps: false }));
    const text = el.textContent ?? '';
    expect(text).toContain('start.fromTemplate');
    expect(text).not.toContain('start.withAi');
    expect(text).toContain('start.blank');
  });

  it('explains the situation to a non-admin instead of offering forbidden actions', () => {
    authState.user = { isAdmin: false };
    const el = mount(createElement(StartScreen, { hasApps: false }));
    const text = el.textContent ?? '';
    expect(text).toContain('start.noAppsForUser');
    expect(text).not.toContain('start.blank');
    expect(text).not.toContain('start.fromTemplate');
  });

  it('falls back to the plain hint once apps exist', () => {
    const el = mount(createElement(StartScreen, { hasApps: true }));
    const text = el.textContent ?? '';
    expect(text).toContain('shell.selectApp');
    expect(text).not.toContain('start.fromTemplate');
  });

  it('lists every app it is given as the overview behind "All apps" (ADR 0352)', () => {
    const apps = [
      { id: 3, slug: 'auswertung', name: 'Auswertung', meta: {}, isActive: true, createdAt: '' },
      { id: 447, slug: 'dach', name: 'Dach', meta: {}, isActive: true, createdAt: '' },
    ];
    const el = mount(createElement(StartScreen, { hasApps: true, apps }));
    const kacheln = [...el.querySelectorAll('[data-testid="start-app-kachel"]')];
    expect(kacheln.map((k) => k.getAttribute('href'))).toEqual(['/auswertung', '/dach']);
    expect(el.textContent).not.toContain('shell.selectApp');
  });

  it('opens the app form when a creating path is chosen', () => {
    const el = mount(createElement(StartScreen, { hasApps: false }));
    expect(document.querySelector('[data-testid="app-form"]')).toBeNull();
    const blank = [...el.querySelectorAll('button')].find((b) =>
      (b.textContent ?? '').includes('start.blank')
    );
    act(() => (blank as HTMLButtonElement).click());
    expect(document.querySelector('[data-testid="app-form"]')).not.toBeNull();
  });

  describe('Wissen hat einen eigenen Bereich, nicht unter „Alle Apps“ (ADR 0453)', () => {
    const wissen = {
      id: 252,
      slug: 'wissen',
      name: 'Wissen',
      meta: {},
      isActive: true,
      createdAt: '',
      systemKey: 'wissen',
    };
    const apps = [
      { id: 3, slug: 'auswertung', name: 'Auswertung', meta: {}, isActive: true, createdAt: '' },
    ];
    const bereich = (el: HTMLElement) => el.querySelector('[data-testid="start-feste-einstiege"]');

    it('in der Übersicht „Alle Apps“ steht er für sich, die Kacheln bleiben die Apps des Kunden', () => {
      const el = mount(createElement(StartScreen, { hasApps: true, apps, einstiege: [wissen] }));
      const kacheln = [...el.querySelectorAll('[data-testid="start-app-kachel"]')];
      expect(kacheln.map((k) => k.getAttribute('href'))).toEqual(['/auswertung']);
      const b = bereich(el)!;
      expect(b.textContent).toContain('einstieg.bereich');
      expect(
        b.querySelector('[data-testid="start-fester-einstieg-wissen"]')?.getAttribute('href')
      ).toBe('/wissen');
      // Not in the apps grid.
      expect(b.closest('ul')).toBeNull();
    });

    it('ein Admin ohne eigene App sieht die drei Wege — und Wissen daneben', () => {
      const el = mount(createElement(StartScreen, { hasApps: false, einstiege: [wissen] }));
      expect(el.textContent).toContain('start.fromTemplate');
      expect(bereich(el)).not.toBeNull();
    });

    it('wer keine App hat, aber Wissen öffnen darf, findet es hier', () => {
      authState.user = { isAdmin: false };
      const el = mount(createElement(StartScreen, { hasApps: false, einstiege: [wissen] }));
      expect(el.textContent).toContain('start.noAppsForUser');
      expect(bereich(el)?.querySelector('a')?.getAttribute('href')).toBe('/wissen');
    });

    it('ohne Zugang zu Wissen kein Bereich', () => {
      const el = mount(createElement(StartScreen, { hasApps: true, apps }));
      expect(bereich(el)).toBeNull();
    });
  });
});
