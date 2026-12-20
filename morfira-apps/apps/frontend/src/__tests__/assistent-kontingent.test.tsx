import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
// i18n runs in the test on the default language (en).
import i18n from '../lib/i18n.js';
import type { AiBudgetList, AiBudgetRule } from '../features/admin/ai-usage/types.js';

/**
 * The daily budget of the user assistant as a rule of the AI quota (ADR 0183) — in the
 * UI:
 *
 *  - The “KI-Verbrauch” (AI consumption) tab shows the rule “per cost bearer” as such, with the most
 *    exhausted bearer, and reports the superseded setting `assistant.daily_turns`.
 *  - The form creates a function rule per cost bearer (only for function rules).
 *  - The block speaks of the user's **own** quota.
 *  - The assistant administration (AI usage) says where the limit is now maintained.
 */

const getMock = vi.fn();
const postMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { get: getMock, post: postMock, put: vi.fn(), delete: vi.fn() },
  ApiClientError: class extends Error {},
}));
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ appSlug: 'demo' }),
  Link: ({ children, search }: { children: ReactNode; search?: { tab?: string } }) =>
    createElement('a', { 'data-tab': search?.tab }, children),
}));

const { default: AiBudgetRules } = await import('../features/admin/ai-usage/AiBudgetRules.js');
const { ConfirmProvider } = await import('../features/shared/ConfirmProvider.js');
const { AdminAssistantUsage } = await import('../features/admin/AdminAssistantUsage.js');
const { aiBudgetErrorText } = await import('../features/elements/ai-budget.js');
const { useAuthStore } = await import('../stores/auth-store.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const REGEL: AiBudgetRule = {
  id: 7,
  scope: 'function',
  scopeRef: 'assistant',
  perBearer: true,
  bearer: 'bernd',
  limitTokens: 1_000_000,
  limitCost: null,
  currency: null,
  warnPercent: 80,
  enforce: true,
  active: true,
  note: null,
  usedTokens: 900_000,
  usedCost: 0,
  unconvertedCurrencies: [],
  ratio: 0.9,
  state: 'warning',
};

let container: HTMLElement;
let root: Root;

async function zeige(element: ReactNode, antworten: Record<string, unknown>) {
  getMock
    .mockReset()
    .mockImplementation((pfad: string) => Promise.resolve({ data: antworten[pfad] ?? [] }));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(ConfirmProvider, null, element)
      )
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}
const liste = (extra: Partial<AiBudgetList> = {}): AiBudgetList => ({
  timezone: 'Europe/Berlin',
  currency: 'EUR',
  rules: [REGEL],
  legacy: [],
  ...extra,
});

async function klick(el: Element | null | undefined) {
  if (!el) throw new Error('Element fehlt');
  await act(async () => {
    (el as HTMLElement).click();
    await new Promise((r) => setTimeout(r, 0));
  });
}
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
  useAuthStore.setState({ user: null });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('Reiter „KI-Verbrauch": die Regel des Assistenten', () => {
  const RULES = '/api/admin/operations/ai-budgets';

  it('zeigt sie als Funktionsregel je Kostenträger, mit dem höchsten Stand und wessen er ist', async () => {
    await zeige(createElement(AiBudgetRules), { [RULES]: liste() });
    const zeile = container.querySelector('[data-testid="ai-budget-rule-7"]')!.textContent ?? '';
    expect(zeile).toContain('Function User assistant, per cost bearer');
    expect(zeile).toContain('highest today: bernd');
    expect(zeile).toContain('today 90 % — 900,000 of 1,000,000 tokens');
    expect(container.querySelector('[data-testid="ai-budget-legacy"]')).toBeNull();
  });

  it('heute ungenutzt: sagt, dass noch niemand sie ausschöpft', async () => {
    await zeige(createElement(AiBudgetRules), {
      [RULES]: liste({ rules: [{ ...REGEL, bearer: null, usedTokens: 0, ratio: 0, state: 'ok' }] }),
    });
    expect(container.textContent).toContain('not used by anyone today');
  });

  it('meldet die abgelöste Einstellung, statt sie still zu übergehen', async () => {
    await zeige(createElement(AiBudgetRules), {
      [RULES]: liste({ legacy: [{ key: 'assistant.daily_turns', value: '50' }] }),
    });
    const hinweis = container.querySelector('[data-testid="ai-budget-legacy"]')?.textContent ?? '';
    expect(hinweis).toContain('assistant.daily_turns = 50');
    expect(hinweis).toContain('no longer read');
  });

  it('legt eine Funktionsregel je Kostenträger an', async () => {
    await zeige(createElement(AiBudgetRules), { [RULES]: liste({ rules: [] }) });
    await klick(knopf('Add rule'));
    expect(document.body.textContent).not.toContain('Separately per cost bearer');
    aendern(document.querySelector('#ai-budget-scope'), 'function');
    aendern(document.querySelector('#ai-budget-ref'), 'assistant');
    const jeTraeger = [...document.querySelectorAll('label')].find((l) =>
      l.textContent?.includes('Separately per cost bearer')
    );
    await klick(jeTraeger?.querySelector('input'));
    await klick(knopf('Save'));
    expect(postMock).toHaveBeenCalledWith(
      RULES,
      expect.objectContaining({ scope: 'function', scopeRef: 'assistant', perBearer: true })
    );
  });

  it('ohne Haken bleibt es eine Regel für alle zusammen (kein perBearer im Aufruf)', async () => {
    await zeige(createElement(AiBudgetRules), { [RULES]: liste({ rules: [] }) });
    await klick(knopf('Add rule'));
    aendern(document.querySelector('#ai-budget-scope'), 'function');
    aendern(document.querySelector('#ai-budget-ref'), 'assistant');
    await klick(knopf('Save'));
    const body = postMock.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(body).not.toHaveProperty('perBearer');
  });
});

describe('Die Sperre spricht vom eigenen Kontingent', () => {
  it('Funktionsregel je Kostenträger ⇒ „your personal quota for this AI function"', () => {
    const text = aiBudgetErrorText(
      i18n.t.bind(i18n),
      'AI_BUDGET_EXHAUSTED',
      { budget: { scope: 'function', perBearer: true, usedTokens: 1000, limitTokens: 1000 } },
      'fallback'
    );
    expect(text).toContain('your personal quota for this AI function');
    expect(text).toContain('1,000 of 1,000 tokens');
  });

  it('Gegenprobe: eine Funktionsregel für alle bleibt „this AI function"', () => {
    const text = aiBudgetErrorText(
      i18n.t.bind(i18n),
      'AI_BUDGET_EXHAUSTED',
      { budget: { scope: 'function', usedTokens: 1000, limitTokens: 1000 } },
      'fallback'
    );
    expect(text).toContain('(this AI function)');
  });
});

describe('Assistent-Verwaltung (KI-Nutzung) verweist auf die Regel', () => {
  const antworten = {
    '/api/apps': [{ id: 3, slug: 'demo', name: 'Demo' }],
    '/api/admin/apps/3/assistant/usage': {
      turns: 0,
      answered: 0,
      unanswered: 0,
      inputTokens: 0,
      outputTokens: 0,
      avgDurationMs: 0,
      topViews: [],
      unansweredQuestions: [],
    },
  };

  it('sagt, wo die Tagesgrenze gepflegt wird — mit Weg dorthin für globale Admins', async () => {
    useAuthStore.setState({ user: { username: 'admin', isAdmin: true } as never });
    await zeige(createElement(AdminAssistantUsage), antworten);
    const hinweis = container.querySelector('[data-testid="assistant-budget-hint"]')!;
    expect(hinweis.textContent).toContain('per cost bearer, in tokens');
    expect(hinweis.querySelector('a')?.getAttribute('data-tab')).toBe('ai-usage');
  });

  it('ohne Admin-Rechte der Hinweis, aber kein Verweis, der ins Leere führte', async () => {
    useAuthStore.setState({ user: { username: 'anna', isAdmin: false } as never });
    await zeige(createElement(AdminAssistantUsage), antworten);
    const hinweis = container.querySelector('[data-testid="assistant-budget-hint"]')!;
    expect(hinweis.textContent).toContain('Operations → AI usage');
    expect(hinweis.querySelector('a')).toBeNull();
  });
});
