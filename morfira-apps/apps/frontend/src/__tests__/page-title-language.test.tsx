import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Application, AppNavPage } from '@morfira/types';
import { pageText, withLanguage } from '../lib/page-text.js';

/**
 * Page title and page help may be `$i18n` nodes (ADR 0026, Mehrsprachigkeit AP5b). Every place
 * that gets raw meta shows them through `pageText` in the reader's language — never as
 * `[object Object]` — and the editor keeps a page in one language a plain string.
 */

let sprache = 'de';
let navAntwort = { data: { data: [] as AppNavPage[] }, isLoading: false };
const LEER = { data: undefined, isLoading: false };

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: sprache } }),
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, className }: { children: ReactNode; className?: string }) =>
    createElement('a', { className }, children),
  useLocation: () => ({ pathname: '/demo/kunden' }),
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey }: { queryKey: unknown[] }) =>
    queryKey[0] === 'app-nav' ? navAntwort : LEER,
}));
vi.mock('../lib/api-client.js', () => ({ api: { get: vi.fn() } }));

const { AppNav } = await import('../features/shell/AppNav.js');

const KUNDEN = { $i18n: { de: 'Kunden', en: 'Customers' } };

describe('pageText', () => {
  it('picks the language, then the default language, then any', () => {
    expect(pageText(KUNDEN, 'en')).toBe('Customers');
    expect(pageText(KUNDEN, 'de')).toBe('Kunden');
    expect(pageText(KUNDEN, 'fr')).toBe('Kunden');
    expect(pageText({ $i18n: { en: 'Only English' } }, 'de')).toBe('Only English');
  });

  it('keeps a plain string and never renders an object', () => {
    expect(pageText('Kunden', 'en')).toBe('Kunden');
    expect(pageText({ foo: 'bar' }, 'de')).toBe('');
    expect(pageText(undefined, 'de')).toBe('');
  });
});

describe('withLanguage', () => {
  it('keeps a plain string while only the default language has a text', () => {
    expect(withLanguage('Kunden', 'de', 'Kundenliste')).toBe('Kundenliste');
    expect(withLanguage(undefined, 'de', 'Kunden')).toBe('Kunden');
  });

  it('turns into an $i18n node with the second language and back without it', () => {
    const zwei = withLanguage('Kunden', 'en', 'Customers');
    expect(zwei).toEqual(KUNDEN);
    expect(withLanguage(zwei, 'en', '')).toBe('Kunden');
  });

  it('stays a node when only another language is left', () => {
    expect(withLanguage(KUNDEN, 'de', '')).toEqual({ $i18n: { en: 'Customers' } });
  });
});

describe('App menu', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeAll(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
      true;
  });
  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    container = null;
    root = null;
  });

  function menue(lang: string): string {
    sprache = lang;
    const seite = { id: 1, slug: 'kunden', parentId: null, sortOrder: 1, meta: { title: KUNDEN } };
    navAntwort = { data: { data: [seite as unknown as AppNavPage] }, isLoading: false };
    const app = { id: 1, slug: 'demo', name: 'Demo', meta: {} } as unknown as Application;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root!.render(createElement(AppNav, { app, currentPageSlug: 'kunden' })));
    return container.textContent ?? '';
  }

  it('shows a translated title in English for en', () => {
    const text = menue('en');
    expect(text).toContain('Customers');
    expect(text).not.toContain('[object Object]');
  });

  it('shows it in German for de', () => {
    expect(menue('de')).toContain('Kunden');
  });
});
