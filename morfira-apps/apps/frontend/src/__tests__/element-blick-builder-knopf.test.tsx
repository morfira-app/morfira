import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import type { ElementInspect } from '../stores/page-inspect.js';

/**
 * “Im Builder öffnen” (open in builder) in the element view (inspection mode) — **no dead button** (ADR 0452 § 11,
 * added later with ADR 0453):
 *
 * - Under `/admin-global/…` (the Core administration in the Administration frame) there is no app in the
 *   address and thus no builder it could jump to.
 * - On a built-in part of Morfira (Knowledge under `/wissen/…`) the builder may not save
 *   (ADR 0450) — the jump would lead into a locked editor.
 * - On a customer's app it stays.
 *
 * Where it is missing, the view says “nur Diagnose” (diagnostics only) — a missing button without a reason makes the admin
 * look for the way to change things that does not exist.
 */

const params: { appSlug?: string } = {};
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => () => Promise.resolve(),
  useParams: () => params,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('../lib/api-client.js', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

const { default: ElementBlick } = await import('../features/diagnose/ElementBlick.js');
const { useBestandteilStore } = await import('../stores/bestandteil-store.js');

const ELEMENT = {
  id: 5,
  ref: 'liste',
  type: 'table',
  sourceType: null,
  rowCount: 0,
  sourceParams: [],
  dependsOn: [],
  dependents: [],
  reloading: false,
  deferred: false,
} as unknown as ElementInspect;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | undefined;
let container: HTMLElement | undefined;
afterEach(() => {
  const r = root;
  if (r) act(() => r.unmount());
  container?.remove();
  root = undefined;
  delete params.appSlug;
  useBestandteilStore.getState().setzeKuerzel([]);
});

function hinweis(): boolean {
  return document.querySelector('[data-testid="element-blick-nur-diagnose"]') !== null;
}

function knoepfe(): string[] {
  container = document.createElement('div');
  document.body.appendChild(container);
  const r = createRoot(container);
  root = r;
  act(() =>
    r.render(
      createElement(ElementBlick, {
        element: ELEMENT,
        appId: 252,
        pageId: 1,
        onReload: () => undefined,
        builderPageId: 1,
        anker: { top: 10, left: 10, right: 30, bottom: 30 },
        onClose: () => undefined,
      })
    )
  );
  return [...document.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim());
}

describe('Element-Blick: „Im Builder öffnen“ nur, wo es einen Builder gibt', () => {
  it('an einer App des Kunden steht der Knopf', () => {
    params.appSlug = 'elektro';
    expect(knoepfe()).toContain('inspect.openElement');
    // Changing is possible here — no “nur Diagnose” hint.
    expect(hinweis()).toBe(false);
  });

  it('ohne App in der Adresse (Core-Verwaltung unter /admin-global/…) nicht', () => {
    const da = knoepfe();
    expect(da).not.toContain('inspect.openElement');
    // The view itself stays: reloading still works.
    expect(da).toContain('diagnose.reloadElement');
    // … and it says why the way to change things is missing.
    expect(hinweis()).toBe(true);
  });

  it('an einem Bestandteil von Morfira (Wissen) nicht — sein Builder speichert nicht', () => {
    params.appSlug = 'wissen';
    useBestandteilStore.getState().setzeKuerzel(['wissen']);
    expect(knoepfe()).not.toContain('inspect.openElement');
    expect(hinweis()).toBe(true);
  });
});
