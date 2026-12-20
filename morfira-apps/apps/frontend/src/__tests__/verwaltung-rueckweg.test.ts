import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Where the return path from the instance level is remembered (ADR 0434, E3): **per tab** (`sessionStorage`).
 *
 * - Two tabs with different apps do not disturb each other: Nothing lands in the `localStorage` that all
 *   tabs share.
 * - A reload keeps the app (the same session of the tab) — checked by freshly loading the module.
 * - Without storage (blocked) the memory in state still applies, instead of toppling the shell.
 * - The shell remembers the address's app and hands the return path to menu and pages.
 *
 * The fallback stages themselves (remembered → start app → none) are checked by `verwaltung-modus.test.tsx`.
 */

const SCHLUESSEL = 'morfira-verwaltung-app';
const laden = async () => (await import('../features/verwaltung/rueckweg.js')).useGemerkteApp;

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.resetModules();
  vi.restoreAllMocks();
});

describe('Die zuletzt geöffnete App — je Tab gemerkt', () => {
  it('merkt die Kennung im sessionStorage, nicht im localStorage', async () => {
    const store = await laden();
    expect(store.getState().appId).toBeNull();
    store.getState().merke(3);
    expect(store.getState().appId).toBe(3);
    expect(sessionStorage.getItem(SCHLUESSEL)).toBe('3');
    expect(Object.keys(localStorage)).toEqual([]);
  });

  it('ein Neuladen des Tabs behält die App', async () => {
    (await laden()).getState().merke(4);
    vi.resetModules();
    expect((await laden()).getState().appId).toBe(4);
  });

  it('ein zweiter Tab (eigener sessionStorage) beginnt ohne Merkung', async () => {
    (await laden()).getState().merke(4);
    sessionStorage.clear(); // another tab has its own, empty storage
    vi.resetModules();
    expect((await laden()).getState().appId).toBeNull();
  });

  it('ein unbrauchbarer Wert zählt als „nichts gemerkt“', async () => {
    sessionStorage.setItem(SCHLUESSEL, 'elektro');
    expect((await laden()).getState().appId).toBeNull();
  });

  it('gesperrter Speicher: die Merkung gilt im Zustand weiter', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('gesperrt');
    });
    const store = await laden();
    store.getState().merke(5);
    expect(store.getState().appId).toBe(5);
  });
});

describe('Die Shell merkt die App der Adresse und reicht den Rückweg weiter', () => {
  const SHELL = readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), '../features/shell/AppShell.tsx'),
    'utf8'
  );

  it('gemerkt wird nur eine aufgelöste App der Adresse', () => {
    expect(SHELL).toMatch(/if \(currentApp\) merkeApp\(currentApp\.id\)/);
  });

  it('Menü, Einstiege und Seiten bekommen denselben Rückweg', () => {
    expect(SHELL).toMatch(
      /rueckwegApp\(\s*\{ adresse: params\.appSlug \?\? null, gemerkt: gemerkteAppId/
    );
    expect(SHELL).toContain('rueckApp={rueckApp}');
    expect(SHELL).toMatch(
      /verwaltungsEinstiege\(\s*modus,\s*params\.appSlug \?\? null,\s*rechte,\s*rueckApp\?\.slug \?\? null/
    );
    // The pages (overview, app-bound building blocks) read it from the environment — with the same
    // rights as the menu, including the attribute “Bestandteil” (built-in part) (ADR 0450, 0453): Otherwise the
    // overview of “Diese App” of Knowledge would show tiles that the menu leaves out.
    expect(SHELL).toMatch(
      /rechte: \{\s*istAdmin,\s*darfAppVerwalten: darfAppVerwaltenWert,\s*istBestandteil: istBestandteilWert,\s*\},\s*rueckApp,/
    );
    expect(SHELL).toContain('const istBestandteilWert = rechte.istBestandteil === true;');
  });
});
