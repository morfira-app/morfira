import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import type { ContextTree } from '@morfira/types';
import { createPageContextState } from '../../page-context/page-context-state.js';
import { executeElementAction } from '../element-action.js';

/**
 * GUARD of the search page in the “Wissen” bundle — and in general of every button that
 * jumps to an address that carries a value from the page.
 *
 * The search hangs on exactly this chain: The button navigates to
 * `?q=${page.elements.suchfeld.value}`, the hit list reads `${params.q}`. Two
 * links were already proven individually — row actions navigate with a query string, and a button
 * reads element values in `action.params`. The **combination** was not, and it is the place
 * where an unresolved token silently lands as text in the address: The page loads, looks
 * right and never finds anything. That is exactly how the deep-link error from phase 2 came about.
 */

const context: ContextTree = {
  sys: {
    LOCALE: 'de',
    CURRENT_DATE: '2026-07-29',
    CURRENT_TIME: '12:00:00',
    CURRENT_DATETIME: '2026-07-29T12:00:00.000Z',
    CURRENT_YEAR: '2026',
    CURRENT_MONTH: '07',
    CURRENT_DAY: '29',
    CURRENT_TIMESTAMP: 1785326400000,
    TODAY: '2026-07-29',
    NOW: '2026-07-29T12:00:00.000Z',
    USER: 'admin',
  },
  user: {
    USERNAME: 'admin',
    DISPLAY_NAME: 'Admin',
    USER_ID: 1,
    DOMAIN: 'morfira',
    ROLES: ['admin'],
    IS_ADMIN: true,
    IS_SUPERADMIN: false,
  },
  app: { APP_ID: 1, APP_NAME: 'Wissen' },
  page: { PAGE_ID: 1, PAGE_NAME: 'Suchen', PAGE_SLUG: 'suche', elements: {} },
  params: {},
  flow: {},
};

/**
 * The address is read from the **shipped bundle**, not written in here: Otherwise
 * the test would keep checking its own copy while the real page long since does something else.
 *
 * Since ADR 0157 the search lives in the “Wissen” app instead of the Core Console — exactly this
 * move was caught by the test, because it looked for the button where it no longer was.
 */
const SEARCH_URL: string = (() => {
  // Path relative to the package root directory (Vitest sets it as `cwd`) — `import.meta.url` is
  // not a `file:` address in the frontend's Vite test run.
  const bundle = JSON.parse(
    readFileSync(resolve(process.cwd(), '../../bundles/wissen/wissen.json'), 'utf8')
  ) as {
    pages: { slug: string; elements: { ref_name?: string; config?: Record<string, unknown> }[] }[];
  };
  const button = bundle.pages
    .find((p) => p.slug === 'suche')
    ?.elements.find((e) => e.ref_name === 'suchen_button');
  const action = button?.config?.['action'] as { url?: string } | undefined;
  if (!action?.url) throw new Error('Suchen-Knopf ohne Ziel-Adresse im Bündel');
  return action.url;
})();

/** The same address with the value inserted — derived instead of written in, so that a move of
 *  the page (like the one from the console into the “Wissen” app) takes the expectation along. */
const mitWert = (wert: string): string => SEARCH_URL.replace(/\$\{[^}]*\}/g, wert);

/**
 * The target as the router gets it. Since 2026-10 the button carries only the parameters
 * (`?q=…`, ADR 0132) instead of `/wissen/suche?q=…` — the page stays, and a hard-coded
 * app slug jumped into nothing under a different abbreviation. The path then comes from the current address.
 */
const ziel = (navigate: ReturnType<typeof vi.fn>): string =>
  (navigate.mock.calls[0]?.[0] as { to: string }).to;
const erwartet = (wert: string): string =>
  SEARCH_URL.startsWith('?') ? `${window.location.pathname}${mitWert(wert)}` : mitWert(wert);

describe('Navigation mit einem Wert von der Seite', () => {
  it('setzt den eingetippten Suchbegriff in die Adresse ein', async () => {
    const ctx = createPageContextState(structuredClone(context));
    ctx.register('suchfeld', { value: 'Rechnungsnummer', _type: 'text' });
    const navigate = vi.fn();

    await executeElementAction({ type: 'navigate', url: SEARCH_URL }, { ctx, navigate });

    expect(ziel(navigate)).toBe(erwartet('Rechnungsnummer'));
  });

  it('lässt auch bei nie berührtem Feld keinen Token stehen', async () => {
    // The most likely case of all: page loaded, immediately pressed “Suchen” (search). Then
    // the element was never registered — and an unresolvable token stays literally in place.
    const ctx = createPageContextState(structuredClone(context));
    const navigate = vi.fn();

    await executeElementAction({ type: 'navigate', url: SEARCH_URL }, { ctx, navigate });

    const target = (navigate.mock.calls[0]?.[0] as { to: string }).to;
    expect(target).not.toContain('${');
  });

  it('lässt bei leerem Feld keinen Token in der Adresse stehen', async () => {
    // The unpleasant case: An unresolved token stays literally in place and travels along as a
    // search term — the page loads, but never finds anything.
    const ctx = createPageContextState(structuredClone(context));
    ctx.register('suchfeld', { value: '', _type: 'text' });
    const navigate = vi.fn();

    await executeElementAction({ type: 'navigate', url: SEARCH_URL }, { ctx, navigate });

    const target = ziel(navigate);
    expect(target).not.toContain('${');
    // Since ADR 0225 an empty value removes the parameter (`?q=` → without `q`); for the
    // data source “empty” is the same as “missing” (`buildPageQuery` discards empty values).
    expect(target).toBe(SEARCH_URL.startsWith('?') ? window.location.pathname : erwartet(''));
  });
});
