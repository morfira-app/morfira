import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
// i18n runs in the test on the default language (en).
import i18n from '../lib/i18n.js';

/**
 * The AI quota in the AI element (ADR 0181): When the warning threshold is reached, the element
 * shows the notice from the response (“85 % of today's AI quota used”), and a block (429
 * `AI_BUDGET_EXHAUSTED`) it explains in the user's language with scope and status — instead of
 * the German server text or an empty response.
 */

class ApiClientErrorAttrappe extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly details?: unknown
  ) {
    super(message);
  }
}
const postMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  ApiClientError: ApiClientErrorAttrappe,
  api: { post: (...args: unknown[]) => postMock(...args), get: vi.fn() },
}));
vi.mock('../stores/auth-store.js', () => ({
  useAuthStore: Object.assign(() => false, { getState: () => ({ token: 't' }) }),
}));

const { aiBudgetErrorText } = await import('../features/elements/ai-budget.js');
const { default: AiSummaryElement } =
  await import('../features/elements/ai-summary/AiSummaryElement.js');
const { default: AiChatElement } = await import('../features/elements/ai-chat/AiChatElement.js');
const { default: CouncilElement } = await import('../features/elements/council/CouncilElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');

const t = i18n.t.bind(i18n);
const SPERRE = {
  budget: { scope: 'user', scopeRef: 'nutzerin', usedTokens: 120000, limitTokens: 100000 },
};
const SERVERTEXT = 'Das heutige KI-Kontingent für Kostenträger „nutzerin" ist erschöpft (…).';

describe('aiBudgetErrorText', () => {
  it('macht aus der Sperre einen Satz mit Bereich und Stand', () => {
    expect(aiBudgetErrorText(t, 'AI_BUDGET_EXHAUSTED', SPERRE, SERVERTEXT)).toBe(
      "Today's AI quota (your personal quota) is used up: 120,000 of 100,000 tokens. Further AI requests are possible again tomorrow — or once an administrator raises the limit."
    );
  });

  it('ohne Einzelheiten ein allgemeiner Satz, andere Fehler bleiben unverändert', () => {
    expect(aiBudgetErrorText(t, 'AI_BUDGET_EXHAUSTED', undefined, SERVERTEXT)).toContain(
      "Today's AI quota is used up."
    );
    expect(aiBudgetErrorText(t, 'AI_TIMEOUT', SPERRE, 'Zeitüberschreitung')).toBe(
      'Zeitüberschreitung'
    );
  });

  it('das erschöpfte Budget im Core nennt dessen Ort, nicht das eigene Kontingent (ADR 0460)', () => {
    const text = aiBudgetErrorText(t, 'AI_CORE_BUDGET_EXHAUSTED', undefined, SERVERTEXT);
    expect(text).toContain('The AI budget in Core is used up.');
    expect(text).toContain('Whole instance › Operations › Budgets in Core');
  });
});

// ── The elements ────────────────────────────────────────────────────────────────────────────────
const kontext = {
  params: {},
  page: { PAGE_ID: 5, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: {} },
  user: { USERNAME: 'nutzerin' },
  app: { APP_ID: 1, APP_NAME: 'Test' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

let container: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn();

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('fetch', fetchMock);
});
beforeEach(() => {
  postMock.mockReset();
  fetchMock.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function rendere(Komponente: unknown, typ: string, config: Record<string, unknown>) {
  const element = {
    id: 9,
    app_id: 1,
    page_id: 5,
    element_type: typ,
    ref_name: 'ki',
    config,
    data_source: null,
  } as unknown as PageElement;
  await act(async () => {
    root.render(
      createElement(PageContextProvider, {
        initialContext: kontext,
        children: createElement(Komponente as never, {
          element,
          initialData: [],
          appId: 1,
          pageId: 5,
        }),
      })
    );
  });
  await warten();
}
async function warten() {
  for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 5)));
}

describe('ai-summary', () => {
  it('zeigt den Hinweis bei erreichter Warnschwelle unter der Antwort', async () => {
    postMock.mockResolvedValue({
      data: {
        reply: 'Alles im Plan.',
        budgetNotice: { state: 'warning', percent: 85, scope: 'instance' },
      },
    });
    await rendere(AiSummaryElement, 'ai-summary', {});
    expect(container.textContent).toContain('Alles im Plan.');
    expect(container.querySelector('[data-testid="ai-budget-notice"]')?.textContent).toBe(
      "85 % of today's AI quota used."
    );
  });

  it('ohne Hinweis in der Antwort kein Hinweis', async () => {
    postMock.mockResolvedValue({ data: { reply: 'Alles im Plan.' } });
    await rendere(AiSummaryElement, 'ai-summary', {});
    expect(container.querySelector('[data-testid="ai-budget-notice"]')).toBeNull();
  });

  it('erklärt eine Sperre in der Sprache des Nutzers', async () => {
    postMock.mockRejectedValue(
      new ApiClientErrorAttrappe(SERVERTEXT, 'AI_BUDGET_EXHAUSTED', SPERRE)
    );
    await rendere(AiSummaryElement, 'ai-summary', {});
    expect(container.textContent).toContain("Today's AI quota (your personal quota) is used up");
    expect(container.textContent).not.toContain('Kontingent');
  });
});

describe('council', () => {
  it('erklärt eine Sperre in der Sprache des Nutzers', async () => {
    postMock.mockRejectedValue(
      new ApiClientErrorAttrappe(SERVERTEXT, 'AI_BUDGET_EXHAUSTED', SPERRE)
    );
    await rendere(CouncilElement, 'council', { question: 'Was tun?', model: '@env/rat' });
    await act(async () => {
      (container.querySelector('button') as HTMLButtonElement).click();
    });
    await warten();
    expect(container.textContent).toContain("Today's AI quota (your personal quota) is used up");
  });
});

describe('ai-chat (Strom)', () => {
  async function fragen() {
    const feld = container.querySelector('textarea') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    act(() => {
      setter?.call(feld, 'Wie viele Posten?');
      feld.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      (container.querySelector('button') as HTMLButtonElement).click();
    });
    await warten();
  }

  it('eine Sperre (429 vor dem Strom) erscheint als übersetzter Satz, ohne leere Antwortblase', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ code: 'AI_BUDGET_EXHAUSTED', message: SERVERTEXT, details: SPERRE }),
        { status: 429, headers: { 'Content-Type': 'application/json' } }
      )
    );
    await rendere(AiChatElement, 'ai-chat', {});
    await fragen();
    expect(container.textContent).toContain("Today's AI quota (your personal quota) is used up");
    // Only the question is still there — no empty bubble from the assistant.
    expect(container.textContent).not.toContain('Assistant');
  });

  it('der Hinweis kommt mit dem Schluss-Frame', async () => {
    const frames =
      'data: {"delta":"Drei."}\n\n' +
      'data: {"done":true,"reply":"Drei.","budgetNotice":{"state":"warning","percent":92,"scope":"app"}}\n\n';
    fetchMock.mockResolvedValue(new Response(frames, { status: 200 }));
    await rendere(AiChatElement, 'ai-chat', {});
    await fragen();
    expect(container.textContent).toContain('Drei.');
    expect(container.querySelector('[data-testid="ai-budget-notice"]')?.textContent).toBe(
      "92 % of today's AI quota used."
    );
  });
});
