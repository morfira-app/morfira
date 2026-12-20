import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import type { AuthUser } from '../../../stores/auth-store.js';

/**
 * The header bar in three zones (ADR 0338): Help center and Session & Diagnose share one
 * menu, light/dark and language stand in the account menu instead of as buttons of their own in the bar.
 */

const changeLanguage = vi.fn();
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'de', changeLanguage },
  }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

const { HilfeMenue } = await import('../HilfeMenue.js');
const { KontoMenue } = await import('../KontoMenue.js');
const { istApple } = await import('../kopfzeile.js');
const { useThemeStore } = await import('../../../stores/theme-store.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement | undefined;
let root: Root | undefined;

function zeige(element: ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  const r = createRoot(container);
  root = r;
  act(() => r.render(element));
  return container;
}

function klick(el: HTMLElement, testId: string) {
  const ziel = el.querySelector(`[data-testid="${testId}"]`) as HTMLElement | null;
  expect(ziel, testId).not.toBeNull();
  act(() => ziel?.click());
}

const feld = (el: HTMLElement, testId: string) =>
  el.querySelector(`[data-testid="${testId}-feld"]`);

afterEach(() => {
  const r = root;
  if (r) act(() => r.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  changeLanguage.mockReset();
});

describe('Hilfe-Menü', () => {
  it('bündelt Hilfe-Center und Session & Diagnose und schließt nach der Wahl', () => {
    const onHilfe = vi.fn();
    const onSession = vi.fn();
    const el = zeige(createElement(HilfeMenue, { knopfClassName: '', onHilfe, onSession }));
    expect(feld(el, 'hilfe-menue')).toBeNull();

    klick(el, 'hilfe-menue');
    expect(feld(el, 'hilfe-menue')).not.toBeNull();
    klick(el, 'session-oeffnen');
    expect(onSession).toHaveBeenCalledOnce();
    expect(feld(el, 'hilfe-menue')).toBeNull();

    klick(el, 'hilfe-menue');
    klick(el, 'hilfe-center-oeffnen');
    expect(onHilfe).toHaveBeenCalledOnce();
  });

  it('schließt mit Escape und beim Klick daneben', () => {
    const el = zeige(
      createElement(HilfeMenue, { knopfClassName: '', onHilfe: vi.fn(), onSession: vi.fn() })
    );
    klick(el, 'hilfe-menue');
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(feld(el, 'hilfe-menue')).toBeNull();

    klick(el, 'hilfe-menue');
    act(() => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(feld(el, 'hilfe-menue')).toBeNull();
  });

  it('bietet die Hilfe der Seite als ersten Eintrag an, mit Punkt am Knopf (ADR 0364)', () => {
    const onSeitenhilfe = vi.fn();
    const el = zeige(
      createElement(HilfeMenue, {
        knopfClassName: '',
        onHilfe: vi.fn(),
        onSession: vi.fn(),
        onSeitenhilfe,
      })
    );
    expect(el.querySelector('[data-testid="seitenhilfe-punkt"]')).not.toBeNull();

    klick(el, 'hilfe-menue');
    const eintraege = feld(el, 'hilfe-menue')?.querySelectorAll('[data-testid]');
    expect(eintraege?.[0]?.getAttribute('data-testid')).toBe('seitenhilfe-oeffnen');
    klick(el, 'seitenhilfe-oeffnen');
    expect(onSeitenhilfe).toHaveBeenCalledOnce();
    expect(feld(el, 'hilfe-menue')).toBeNull();
  });

  it('ohne Seiten-Hilfe weder Eintrag noch Punkt', () => {
    const el = zeige(
      createElement(HilfeMenue, { knopfClassName: '', onHilfe: vi.fn(), onSession: vi.fn() })
    );
    expect(el.querySelector('[data-testid="seitenhilfe-punkt"]')).toBeNull();
    klick(el, 'hilfe-menue');
    expect(el.querySelector('[data-testid="seitenhilfe-oeffnen"]')).toBeNull();
  });
});

describe('Konto-Menü', () => {
  const user: AuthUser = {
    userId: 7,
    username: 'meister',
    displayName: 'Max Meister',
    domain: 'konten',
    roles: [],
    isAdmin: false,
    isSuperAdmin: false,
  };

  it('zeigt die Initialen und stellt Hell/Dunkel um, ohne sich zu schließen', () => {
    act(() => useThemeStore.setState({ theme: 'light' }));
    const el = zeige(createElement(KontoMenue, { user, onKonto: vi.fn(), onLogout: vi.fn() }));
    expect(el.querySelector('[data-testid="konto-menue"]')?.textContent).toContain('MM');

    klick(el, 'konto-menue');
    expect(el.querySelector('[data-testid="konto-hell"]')?.getAttribute('aria-checked')).toBe(
      'true'
    );
    klick(el, 'konto-dunkel');
    expect(useThemeStore.getState().theme).toBe('dark');
    expect(feld(el, 'konto-menue')).not.toBeNull();
    // Choosing the already chosen appearance again does not switch back.
    klick(el, 'konto-dunkel');
    expect(useThemeStore.getState().theme).toBe('dark');
  });

  it('wechselt die Sprache', () => {
    const el = zeige(createElement(KontoMenue, { user, onKonto: vi.fn(), onLogout: vi.fn() }));
    klick(el, 'konto-menue');
    klick(el, 'konto-sprache-en');
    expect(changeLanguage).toHaveBeenCalledWith('en');
  });

  it('öffnet den Konto-Dialog und meldet ab', () => {
    const onKonto = vi.fn();
    const onLogout = vi.fn();
    const el = zeige(createElement(KontoMenue, { user, onKonto, onLogout }));
    klick(el, 'konto-menue');
    klick(el, 'konto-oeffnen');
    expect(onKonto).toHaveBeenCalledOnce();
    expect(feld(el, 'konto-menue')).toBeNull();

    klick(el, 'konto-menue');
    klick(el, 'konto-abmelden');
    expect(onLogout).toHaveBeenCalledOnce();
  });
});

describe('istApple', () => {
  it('erkennt Apple-Geräte und nur diese', () => {
    expect(istApple('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)')).toBe(true);
    expect(istApple('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')).toBe(true);
    expect(istApple('Mozilla/5.0 (X11; Linux x86_64)')).toBe(false);
    expect(istApple('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe(false);
  });
});
