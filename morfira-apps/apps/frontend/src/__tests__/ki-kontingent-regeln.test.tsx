import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
// i18n runs in the test on the default language (en).
import '../lib/i18n.js';
import type { AiBudgetList, AiBudgetRule } from '../features/admin/ai-usage/types.js';

/**
 * The rules of the AI quota in the “KI-Verbrauch” (AI usage) tab (ADR 0181).
 *
 * An operator must see at a glance how far each rule is today — bar, percentage and
 * state — and whether it blocks or only warns. Creating, deleting (with a follow-up question) and the
 * day's time zone go through the admin routes.
 */

const getMock = vi.fn();
const postMock = vi.fn();
const putMock = vi.fn();
const deleteMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { get: getMock, post: postMock, put: putMock, delete: deleteMock },
}));
vi.mock('@tanstack/react-router', () => ({ useParams: () => ({}) }));

const { default: AiBudgetRules } = await import('../features/admin/ai-usage/AiBudgetRules.js');
const { ConfirmProvider } = await import('../features/shared/ConfirmProvider.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

function regel(extra: Partial<AiBudgetRule>): AiBudgetRule {
  return {
    id: 1,
    scope: 'instance',
    scopeRef: null,
    perBearer: false,
    bearer: null,
    limitTokens: 1_000_000,
    limitCost: null,
    currency: null,
    warnPercent: 80,
    enforce: false,
    active: true,
    note: null,
    usedTokens: 0,
    usedCost: 0,
    unconvertedCurrencies: [],
    ratio: 0,
    state: 'ok',
    ...extra,
  };
}

const LISTE: AiBudgetList = {
  timezone: 'Europe/Berlin',
  currency: 'EUR',
  legacy: [],
  rules: [
    regel({ id: 1, usedTokens: 850_000, ratio: 0.85, state: 'warning' }),
    regel({
      id: 2,
      scope: 'function',
      scopeRef: 'builder',
      limitTokens: 100_000,
      usedTokens: 130_000,
      ratio: 1.3,
      state: 'exhausted',
      enforce: true,
    }),
    regel({ id: 3, scope: 'user', scopeRef: 'm.muster', active: false }),
  ],
};

let container: HTMLElement;
let root: Root;

async function zeige(liste: AiBudgetList = LISTE) {
  getMock
    .mockReset()
    .mockImplementation((pfad: string) =>
      Promise.resolve(pfad === '/api/apps' ? { data: [] } : { data: liste })
    );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(ConfirmProvider, null, createElement(AiBudgetRules))
      )
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function klick(el: Element | null | undefined) {
  if (!el) throw new Error('Element fehlt');
  await act(async () => {
    (el as HTMLElement).click();
    await new Promise((r) => setTimeout(r, 0));
  });
}
/** The last button with this text — an open dialog sits in the DOM behind the list. */
const knopf = (text: string) =>
  [...document.querySelectorAll('button')].filter((b) => b.textContent?.trim() === text).at(-1);

function aendern(el: Element | null, wert: string) {
  const feld = el as HTMLInputElement | HTMLSelectElement;
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(feld), 'value')?.set;
  act(() => {
    setter?.call(feld, wert);
    feld.dispatchEvent(
      new Event(feld.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })
    );
  });
}

beforeEach(() => {
  postMock.mockReset().mockResolvedValue({ data: {} });
  putMock.mockReset().mockResolvedValue({ data: {} });
  deleteMock.mockReset().mockResolvedValue({ data: {} });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('Regeln des KI-Kontingents', () => {
  it('zeigt je Regel Stand, Prozent, Zustand und ob sie sperrt', async () => {
    await zeige();
    expect(getMock).toHaveBeenCalledWith('/api/admin/operations/ai-budgets');
    const instanz = container.querySelector('[data-testid="ai-budget-rule-1"]')!;
    expect(instanz.textContent).toContain('Whole instance');
    expect(instanz.textContent).toContain('today 85 % — 850,000 of 1,000,000 tokens');
    expect(instanz.textContent).toContain('warning');
    expect(instanz.textContent).toContain('warns only');

    const bau = container.querySelector('[data-testid="ai-budget-rule-2"]')!;
    expect(bau.textContent).toContain('Function Builder agent');
    expect(bau.textContent).toContain('used up');
    expect(bau.textContent).toContain('blocks');
    expect(bau.textContent).toContain('130 %');

    const nutzer = container.querySelector('[data-testid="ai-budget-rule-3"]')!;
    expect(nutzer.textContent).toContain('Cost bearer m.muster');
    expect(nutzer.textContent).toContain('Inactive');
  });

  it('der Balken folgt dem Stand und läuft nicht über 100 %', async () => {
    await zeige();
    const balken = [...container.querySelectorAll('[role="progressbar"]')];
    expect(balken.map((b) => b.getAttribute('aria-valuenow'))).toEqual(['85', '100', '0']);
    expect((balken[0]?.firstElementChild as HTMLElement).style.width).toBe('85%');
    expect((balken[1]?.firstElementChild as HTMLElement).style.width).toBe('100%');
  });

  it('sagt es, wenn es keine Regel gibt', async () => {
    await zeige({ timezone: 'UTC', currency: 'EUR', rules: [], legacy: [] });
    expect(container.textContent).toContain('No rule yet — AI usage is unlimited.');
  });

  it('löscht erst nach der Rückfrage', async () => {
    await zeige();
    const loeschen = container
      .querySelector('[data-testid="ai-budget-rule-2"]')!
      .querySelectorAll('button');
    await klick([...loeschen].find((b) => b.textContent === 'Delete'));
    expect(deleteMock).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Delete the quota rule');
    const bestaetigen = [
      ...document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button'),
    ].find((b) => b.textContent === 'Delete');
    await klick(bestaetigen);
    expect(deleteMock).toHaveBeenCalledWith('/api/admin/operations/ai-budgets/2');
  });

  it('legt eine Funktionsregel für den Bau-Agenten an, die nur warnt', async () => {
    await zeige();
    await klick(knopf('Add rule'));
    aendern(document.querySelector('#ai-budget-scope'), 'function');
    aendern(document.querySelector('#ai-budget-ref'), 'builder');
    aendern(document.querySelector('#ai-budget-tokens'), '500000');
    await klick(knopf('Save'));
    expect(postMock).toHaveBeenCalledWith('/api/admin/operations/ai-budgets', {
      scope: 'function',
      scopeRef: 'builder',
      limitTokens: 500_000,
      limitCost: null,
      currency: null,
      warnPercent: 80,
      enforce: false,
      active: true,
      note: null,
    });
  });

  it('stellt die Zeitzone des Tages über die Admin-Route um', async () => {
    await zeige();
    const auswahl = container.querySelector('#ai-usage-tz') as HTMLSelectElement;
    expect(auswahl.value).toBe('Europe/Berlin');
    // Only named zones — no bare offset in the selection.
    expect([...auswahl.options].some((o) => /^[+-]\d/.test(o.value))).toBe(false);
    aendern(auswahl, 'UTC');
    const speichern = [...container.querySelectorAll('button')].filter(
      (b) => b.textContent === 'Save'
    );
    await klick(speichern.at(-1));
    expect(putMock).toHaveBeenCalledWith('/api/admin/operations/ai-usage/timezone', {
      timezone: 'UTC',
    });
  });
});
