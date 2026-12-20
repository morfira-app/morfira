import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { createElement, act, type ReactElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Application } from '@morfira/types';

/**
 * ADR 0453: **Knowledge has a fixed place in the
 * shell, set apart from the customer's apps, in every mode of the app selection.** Since ADR 0472
 * this place is **at the bottom above “Instanz verwalten”** (Manage instance); top left stands the
 * instance's mark.
 *
 * - Every mode has a place (`einstiegsOrt`); in the modes with a bar at the bottom of the bar, in
 *   `tabs` as the first tab (on the phone additionally in the overlay), otherwise at the bottom of
 *   the menu column.
 * - In the bar the entry stands **after** the apps, separated from them by a line, and before the
 *   instance icon — never in their list; as a tab it stands at the front. When active it carries
 *   `aria-current`.
 * - The shell wires every place from the same rule (source-text check like
 *   `verwaltung-rueckweg.test.ts` — rendering the shell completely would mean faking twenty queries).
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => () => Promise.resolve(),
  Link: ({
    children,
    params,
    to,
    ...rest
  }: { children?: ReactNode; params?: { appSlug?: string }; to?: string } & Record<
    string,
    unknown
  >) =>
    createElement('a', { ...rest, href: params?.appSlug ? `/${params.appSlug}` : to }, children),
}));

vi.mock('../../icons/index.js', () => ({ renderIcon: () => null }));

const { einstiegsOrt } = await import('../fester-einstieg.js');
const { default: FesterEinstieg } = await import('../FesterEinstieg.js');
const { SidebarSwitcher, WideSidebarSwitcher, TabsSwitcher } =
  await import('../AppSwitcherModes.js');
const { default: SystemMarke, markenBild, MORFIRA_ZEICHEN } = await import('../SystemMarke.js');

const app = (id: number, slug: string, systemKey?: string): Application =>
  ({
    id,
    slug,
    name: slug,
    meta: {},
    isActive: true,
    createdAt: '',
    ...(systemKey ? { systemKey } : {}),
  }) as Application;
const WISSEN = app(252, 'wissen', 'wissen');
const APPS = [app(1, 'elektro'), app(2, 'dach')];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | undefined;
let container: HTMLElement | undefined;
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
});

/** The order of the targets in the presentation — entry and apps. */
const ziele = (el: HTMLElement) => [...el.querySelectorAll('a')].map((a) => a.getAttribute('href'));

describe('einstiegsOrt — jeder Modus hat einen Platz', () => {
  it('kein Modus bleibt ohne Einstieg', () => {
    for (const modus of ['sidebar', 'sidebar-wide', 'dropdown', 'tabs', 'none'] as const) {
      const ort = einstiegsOrt(modus);
      expect(ort.leiste !== null || ort.kopf || ort.spalte === 'immer', modus).toBe(true);
    }
  });

  it('mit Leiste in der Leiste — das Telefon-Overlay trägt die Leiste mit', () => {
    expect(einstiegsOrt('sidebar')).toEqual({ leiste: 'kachel', kopf: false, spalte: null });
    expect(einstiegsOrt('sidebar-wide')).toEqual({ leiste: 'breit', kopf: false, spalte: null });
  });

  it('`tabs`: erster Reiter, auf dem Telefon zusätzlich im Overlay der Menüspalte', () => {
    expect(einstiegsOrt('tabs')).toEqual({ leiste: null, kopf: true, spalte: 'telefon' });
  });

  it('`dropdown` und `none`: oben in der Menüspalte, nicht in der Liste des Auswahlfelds', () => {
    expect(einstiegsOrt('dropdown').spalte).toBe('immer');
    expect(einstiegsOrt('none').spalte).toBe('immer');
  });
});

describe('FesterEinstieg', () => {
  it('führt auf die App (ihre Startseite, ADR 0190), beschriftet über i18n', () => {
    for (const variante of ['kachel', 'breit', 'reiter', 'zeile'] as const) {
      const el = mount(createElement(FesterEinstieg, { app: WISSEN, aktiv: false, variante }));
      const a = el.querySelector('[data-testid="fester-einstieg-wissen"]');
      expect(a?.getAttribute('href'), variante).toBe('/wissen');
      expect(a?.getAttribute('title')).toBe('bestandteil.name.wissen');
      expect(a?.getAttribute('aria-current')).toBeNull();
      act(() => root?.unmount());
      root = undefined;
    }
  });

  it('aktiv — man ist in Wissen — trägt `aria-current` und die Farbe der Instanz', () => {
    const el = mount(
      createElement(FesterEinstieg, { app: WISSEN, aktiv: true, variante: 'kachel' })
    );
    const a = el.querySelector('a')!;
    expect(a.getAttribute('aria-current')).toBe('page');
    // Since ADR 0538 in the instance's color, tinted like every active menu entry.
    expect(a.className).toContain('bg-shell-aktiv');
  });

  it('eine App des Kunden hat keinen festen Einstieg', () => {
    const el = mount(
      createElement(FesterEinstieg, { app: APPS[0]!, aktiv: false, variante: 'zeile' })
    );
    expect(el.querySelector('a')).toBeNull();
  });
});

describe('Abgesetzt von den Apps', () => {
  const einstieg = (variante: 'kachel' | 'breit' | 'reiter') =>
    createElement(FesterEinstieg, { app: WISSEN, aktiv: false, variante });

  const instanz = createElement('a', {
    href: '/admin-global',
    'data-testid': 'verwaltung-instanz',
  });

  it('schmale Leiste: Marke oben, Wissen unten über dem Instanz-Symbol, Linie zu den Apps', () => {
    const el = mount(
      createElement(SidebarSwitcher, {
        apps: APPS,
        currentAppSlug: 'elektro',
        marke: createElement(SystemMarke, { logo: null, variante: 'kachel' }),
        fuss: [createElement('span', { key: 'w' }, einstieg('kachel')), instanz],
      })
    );
    expect(ziele(el)).toEqual(['/', '/elektro', '/dach', '/wissen', '/admin-global']);
    const marke = el.querySelector('[data-testid="app-leiste-marke"]')!;
    expect(marke.className).toContain('border-b');
    expect(marke.className).toContain('h-12');
    const fuss = el.querySelector('[data-testid="app-leiste-fuss"]')!;
    expect(fuss.className).toContain('border-t');
    expect([...fuss.querySelectorAll('a')].map((a) => a.getAttribute('data-testid'))).toEqual([
      'fester-einstieg-wissen',
      'verwaltung-instanz',
    ]);
  });

  it('breite Leiste: ebenso, mit Namen', () => {
    const el = mount(
      createElement(WideSidebarSwitcher, {
        apps: APPS,
        currentAppSlug: undefined,
        marke: createElement(SystemMarke, { logo: null, variante: 'breit' }),
        fuss: einstieg('breit'),
      })
    );
    expect(ziele(el)).toEqual(['/', '/elektro', '/dach', '/wissen']);
    expect(el.querySelector('[data-testid="app-leiste-fuss"]')?.textContent).toBe(
      'bestandteil.name.wissen'
    );
  });

  it('ohne Apps des Kunden keine Linie über dem Fuß — sie hinge ins Leere', () => {
    const el = mount(
      createElement(SidebarSwitcher, {
        apps: [],
        currentAppSlug: undefined,
        fuss: einstieg('kachel'),
      })
    );
    expect(el.querySelector('[data-testid="app-leiste-fuss"]')?.className).not.toContain(
      'border-t'
    );
  });

  it('Reiter: vorn, ein Strich trennt ihn von den Apps', () => {
    const el = mount(
      createElement(TabsSwitcher, {
        apps: APPS,
        currentAppSlug: undefined,
        einstieg: einstieg('reiter'),
      })
    );
    const nav = el.querySelector('[data-testid="app-switcher-tabs"]')!;
    const kinder = [...nav.children].map(
      (k) => k.getAttribute('data-testid') ?? k.getAttribute('href')
    );
    expect(kinder).toEqual(['fester-einstieg-wissen', 'app-reiter-trenner', '/elektro', '/dach']);
  });

  it('ohne Einstieg und Instanz-Symbol (keine Rolle an Wissen, kein Admin) kein leerer Fuß, kein Strich', () => {
    const el = mount(
      createElement('div', null, [
        createElement(SidebarSwitcher, { key: 's', apps: APPS, currentAppSlug: undefined }),
        createElement(TabsSwitcher, { key: 't', apps: APPS, currentAppSlug: undefined }),
      ])
    );
    expect(el.querySelector('[data-testid="app-leiste-fuss"]')).toBeNull();
    expect(el.querySelector('[data-testid="app-reiter-trenner"]')).toBeNull();
  });
});

describe('Die Marke der Instanz oben links (ADR 0472)', () => {
  it('ohne eigenes Systemlogo das Zeichen von Morfira', () => {
    expect(markenBild(null)).toBe(MORFIRA_ZEICHEN);
    expect(markenBild('')).toBe(MORFIRA_ZEICHEN);
    expect(MORFIRA_ZEICHEN).toBe('/favicon.svg');
    const el = mount(createElement(SystemMarke, { logo: null, variante: 'kachel' }));
    const a = el.querySelector('[data-testid="system-marke"]')!;
    expect(a.querySelector('img')?.getAttribute('src')).toBe('/favicon.svg');
    expect(a.getAttribute('data-eigenes-logo')).toBe('nein');
  });

  it('mit Systemlogo dieses, und der Klick führt auf den Startbildschirm', () => {
    const logo = 'https://example.org/logo.png';
    expect(markenBild(logo)).toBe(logo);
    const el = mount(createElement(SystemMarke, { logo, variante: 'breit' }));
    const a = el.querySelector('[data-testid="system-marke"]')!;
    expect(a.getAttribute('href')).toBe('/');
    expect(a.getAttribute('title')).toBe('shell.toStart');
    expect(a.querySelector('img')?.getAttribute('src')).toBe(logo);
    expect(a.getAttribute('data-eigenes-logo')).toBe('ja');
  });

  it('ein breites Firmenlogo wird in die schmale Leiste eingepasst, nicht gestaucht', () => {
    const el = mount(createElement(SystemMarke, { logo: null, variante: 'kachel' }));
    expect(el.querySelector('img')?.className).toContain('object-contain');
  });
});

describe('Die Shell verdrahtet jeden Platz aus `einstiegsOrt`', () => {
  const SHELL = readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), '../AppShell.tsx'),
    'utf8'
  );

  it('die Einstiege sind die festen Einstiege der Liste der Person', () => {
    expect(SHELL).toMatch(
      /const einstiegsApps = useMemo\(\(\) => festeEinstiege\(apps\), \[apps\]\)/
    );
    expect(SHELL).toMatch(/const einstiegOrt = einstiegsOrt\(switcherMode\)/);
  });

  it('beide Leisten: Marke oben, Wissen im Fuß vor dem Instanz-Symbol; `tabs` als Reiter', () => {
    expect(
      SHELL.match(/marke=\{<SystemMarke logo=\{systemLogo\} variante="(kachel|breit)" \/>\}/g)
    ).toHaveLength(2);
    expect(SHELL).toContain("fuss={leistenFuss('kachel')}");
    expect(SHELL).toContain("fuss={leistenFuss('breit')}");
    expect(SHELL).toMatch(
      /const wissen = einstiegOrt\.leiste \? festerEinstieg\(einstiegOrt\.leiste\) : null;[\s\S]*?\{wissen\}\s*\{instanzZiel && \(\s*<InstanzEinstieg/
    );
    expect(SHELL).toContain("einstieg={einstiegOrt.kopf ? festerEinstieg('reiter') : null}");
  });

  it('ohne Leiste: Wissen und Instanz am Fuß der Menüspalte, die Marke vor dem Namen', () => {
    expect(SHELL).toMatch(
      /const spaltenEinstieg =\s+einstiegOrt\.spalte && einstiegsApps\.length > 0 \? einstiegOrt\.spalte : null/
    );
    expect(SHELL).toMatch(
      /\{spaltenEinstieg && \(\s*<div\s+className=\{einstiegsZeileClass\(spaltenEinstieg\)\}[\s\S]*?\{spaltenInstanz && instanzZiel && \(\s*<InstanzEinstieg/
    );
    expect(SHELL).toMatch(/\{!appLeiste && \(\s*<img\s+src=\{markenBild\(systemLogo\)\}/);
  });

  it('aktiv ist er in Wissen, nie auf der Instanz-Ebene (dort ist keine App markiert)', () => {
    expect(SHELL).toContain('aktiv={app.slug === markierteApp}');
    expect(SHELL).toMatch(/const markierteApp = ebeneInstanz \? undefined : params\.appSlug/);
  });
});

describe('Einstieg der Navigation: automatische Prüfung der Barrierefreiheit (ADR 0622)', () => {
  it('jede Darstellung des Einstiegs hat keine automatisch erkennbaren Barrieren', async () => {
    const { a11yFindings } = await import('../../../__tests__/a11y-pruefung.js');
    for (const variante of ['kachel', 'breit', 'reiter', 'zeile'] as const) {
      const el = mount(createElement(FesterEinstieg, { app: WISSEN, aktiv: true, variante }));
      expect(await a11yFindings(el), variante).toEqual([]);
      act(() => root?.unmount());
      root = undefined;
      el.remove();
    }
  });
});
