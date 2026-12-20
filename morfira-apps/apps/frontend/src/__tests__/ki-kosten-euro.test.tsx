import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
// i18n runs in the test on the default language (en).
import '../lib/i18n.js';
import type {
  AiBudgetList,
  AiCostBackfillPreview,
  AiCostSettings,
  AiUsageBucket,
  AiUsageOverview,
} from '../features/admin/ai-usage/types.js';

/**
 * Guard for ADR 0182: The “KI-Verbrauch” (AI usage) tab shows costs in the **instance currency** —
 * with the share per origin (provider / price list / no price) — and says openly when no
 * rate is maintained for a currency, instead of silently leaving it out. Since ADR 0462, rates and
 * prices are maintained in the “KI & Wissen › KI-Modelle › Preise” tab (`AdminKiPreise`, the same
 * section `AiCostSettings`, the same view for the proposals); the usage tab points there. The
 * recalculation first shows a preview and asks before running, and a cost limit
 * suggests the instance currency and names what it does not see.
 */

const getMock = vi.fn();
const postMock = vi.fn();
const putMock = vi.fn();
const deleteMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { get: getMock, post: postMock, put: putMock, delete: deleteMock },
}));
// `Link`: The link to the prices under “KI & Wissen › KI-Modelle” (ADR 0462) is on the page.
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({}),
  Link: ({ children }: { children?: unknown }) => children,
}));
vi.mock('../features/admin/ai-usage/AiUsageChart.js', () => ({
  default: () => createElement('div', { 'data-testid': 'verlauf' }),
}));

const { default: AdminAiUsage } = await import('../features/admin/AdminAiUsage.js');
const { default: AdminKiPreise } = await import('../features/admin/AdminKiPreise.js');

/** Which tab is rendered — the usage or, since ADR 0462, the prices. */
let Reiter: () => unknown = AdminAiUsage;
const { ConfirmProvider } = await import('../features/shared/ConfirmProvider.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const OHNE = { currency: 'EUR', amount: 0, missing: [] };

function eimer(key: string, extra: Partial<AiUsageBucket> = {}): AiUsageBucket {
  return {
    key,
    label: key,
    calls: 3,
    inputTokens: 900,
    outputTokens: 100,
    estimatedTokens: 0,
    costs: [],
    converted: OHNE,
    sourceTokens: { provider: 0, price_list: 0, none: 1000 },
    today: { calls: 1, inputTokens: 90, outputTokens: 10, costs: [], converted: OHNE },
    ...extra,
  };
}

function uebersicht(extra: Partial<AiUsageOverview> = {}): AiUsageOverview {
  return {
    timezone: 'Europe/Berlin',
    currency: 'EUR',
    missingRates: [],
    days: 30,
    total: eimer('all', {
      calls: 10,
      inputTokens: 900_000,
      outputTokens: 100_000,
      costs: [
        { currency: 'USD', amount: 2 },
        { currency: 'EUR', amount: 0.5 },
      ],
      converted: { currency: 'EUR', amount: 2.3, missing: [] },
      sourceTokens: { provider: 600_000, price_list: 300_000, none: 100_000 },
    }),
    byApp: [],
    byBearer: [],
    byKind: [],
    byModel: [
      eimer('@openrouter/openai/gpt-4o-mini', {
        sourceTokens: { provider: 1000, price_list: 0, none: 0 },
      }),
      eimer('@env/setup-a', { sourceTokens: { provider: 0, price_list: 0, none: 1000 } }),
    ],
    bySource: [],
    bySourceDetail: [],
    core: { kind: 'no-core' },
    daily: [],
    writeFailures: 0,
    ...extra,
  };
}

const KOSTEN: AiCostSettings = {
  currency: 'EUR',
  rates: [
    {
      from: 'USD',
      to: 'EUR',
      rate: 0.92,
      updatedAt: '2026-09-20T10:00:00Z',
      updatedBy: 'verwalterin',
    },
  ],
  prices: [
    {
      id: 4,
      modelRef: '@env',
      connectionSlug: 'env',
      model: null,
      inputPerMillion: 0,
      outputPerMillion: 0,
      currency: 'EUR',
      note: 'lokal',
      updatedAt: '2026-09-20T10:00:00Z',
      updatedBy: 'verwalterin',
    },
  ],
};

const VORSCHAU: AiCostBackfillPreview = {
  defaultConnection: 'openrouter',
  rows: 11,
  pricedRows: 9,
  costs: [{ currency: 'USD', amount: 6.4 }],
  groups: [
    {
      connectionSlug: 'openrouter',
      model: 'anthropic/claude-sonnet-5',
      connectionAssumed: true,
      rows: 9,
      calls: 76,
      inputTokens: 2_022_134,
      outputTokens: 22_065,
      estimated: false,
      price: {
        modelRef: '@openrouter/anthropic/claude-sonnet-5',
        fallback: false,
        inputPerMillion: 3,
        outputPerMillion: 15,
        currency: 'USD',
      },
      cost: 6.4,
    },
    {
      connectionSlug: 'env',
      model: 'setup-a',
      connectionAssumed: false,
      rows: 2,
      calls: 2,
      inputTokens: 100,
      outputTokens: 10,
      estimated: true,
      price: null,
      cost: null,
    },
  ],
};

let container: HTMLElement;
let root: Root;

async function zeige(
  daten: AiUsageOverview = uebersicht(),
  regeln: AiBudgetList = { timezone: 'Europe/Berlin', currency: 'EUR', rules: [], legacy: [] }
) {
  getMock
    .mockReset()
    .mockImplementation((pfad: string) =>
      Promise.resolve(
        pfad === '/api/admin/operations/ai-budgets'
          ? { data: regeln }
          : pfad === '/api/admin/operations/ai-costs'
            ? { data: KOSTEN }
            : pfad === '/api/admin/operations/ai-costs/backfill'
              ? { data: VORSCHAU }
              : pfad === '/api/apps'
                ? { data: [] }
                : pfad === '/api/admin/operations/ai-usage/pii'
                  ? { data: { mode: 'measure', measuredSince: null } }
                  : { data: daten }
      )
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
        createElement(ConfirmProvider, null, createElement(Reiter as () => null))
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
/** Let queries and follow-up renders settle (the preview only loads on opening). */
async function warte() {
  await act(async () => {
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
  Reiter = AdminAiUsage;
  postMock
    .mockReset()
    .mockResolvedValue({ data: { rows: 9, costs: [{ currency: 'USD', amount: 6.4 }] } });
  putMock.mockReset().mockResolvedValue({ data: {} });
  deleteMock.mockReset().mockResolvedValue({ data: {} });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
});

describe('Kosten in der Instanz-Währung', () => {
  it('zeigt die umgerechneten Kosten und den Anteil je Herkunft', async () => {
    await zeige();
    const text = container.textContent ?? '';
    expect(text).toContain('€2.30');
    const herkunft = container.querySelector('[data-testid="ai-cost-sources"]')!.textContent ?? '';
    expect(herkunft).toContain('reported by provider: 60 %');
    expect(herkunft).toContain('from price list: 30 %');
    expect(herkunft).toContain('no price: 10 %');
  });

  it('ohne Kurs: der Betrag steht getrennt daneben, und ein Hinweis sagt, was die Grenze nicht sieht', async () => {
    await zeige(
      uebersicht({
        missingRates: ['USD'],
        total: eimer('all', {
          costs: [
            { currency: 'USD', amount: 2 },
            { currency: 'EUR', amount: 0.5 },
          ],
          converted: { currency: 'EUR', amount: 0.5, missing: [{ currency: 'USD', amount: 2 }] },
        }),
      })
    );
    expect(container.textContent).toContain('€0.50 + $2.00 without rate');
    // Since ADR 0463 the state of the pickup at the core is also on top as `status` — all read it.
    const hinweis = [...container.querySelectorAll('[role="status"]')]
      .map((e) => e.textContent ?? '')
      .join(' ');
    expect(hinweis).toContain('No exchange rate to EUR is maintained for USD');
    expect(hinweis).toContain('do not count towards any cost limit in EUR');
  });

  it('markiert in „Je Modell" die Modelle ohne Preis', async () => {
    await zeige();
    const eintraege = [...container.querySelectorAll('li')];
    const env = eintraege.find((li) => li.textContent?.includes('@env/setup-a'));
    const router = eintraege.find((li) =>
      li.textContent?.includes('@openrouter/openai/gpt-4o-mini')
    );
    expect(env?.textContent).toContain('no price');
    expect(router?.textContent).not.toContain('no price');
  });
});

describe('Preise und Kurse wohnen unter „KI-Modelle“ (ADR 0462)', () => {
  it('der Verbrauch pflegt sie nicht mehr, sondern verweist auf den Reiter „Preise“', async () => {
    await zeige();
    expect(container.querySelector('[data-testid="ai-cost-settings"]')).toBeNull();
    expect(getMock).not.toHaveBeenCalledWith('/api/admin/operations/ai-costs');
    const verweis = container.querySelector('[data-testid="preise-verweis"]')?.textContent ?? '';
    expect(verweis).toContain('AI & knowledge › AI models › Prices');
  });

  it('der Reiter „Preise“ liest die Vorschläge aus derselben Sicht wie der Verbrauch', async () => {
    Reiter = AdminKiPreise;
    await zeige(uebersicht({ missingRates: ['USD'] }));
    expect(container.querySelector('[data-testid="ai-cost-settings"]')).not.toBeNull();
    expect(getMock).toHaveBeenCalledWith('/api/admin/operations/ai-usage');
    expect(container.textContent).toContain('Rate missing for USD');
  });
});

describe('Preise und Kurse pflegen', () => {
  beforeEach(() => {
    Reiter = AdminKiPreise;
  });

  it('zeigt Kurse mit Datum und Namen der letzten Pflege und die Preisliste', async () => {
    await zeige();
    expect(getMock).toHaveBeenCalledWith('/api/admin/operations/ai-costs');
    const kurs = container.querySelector('[data-testid="ai-rate-USD"]')?.textContent ?? '';
    expect(kurs).toContain('1 USD = 0.92 EUR');
    expect(kurs).toContain('maintained');
    expect(kurs).toContain('verwalterin');
    const preis = container.querySelector('[data-testid="ai-price-4"]')?.textContent ?? '';
    expect(preis).toContain('@env');
    expect(preis).toContain('fallback');
    expect(preis).toContain('0 EUR');
  });

  it('setzt einen Kurs von Hand — die fehlende Währung ist vorbelegt', async () => {
    await zeige(uebersicht({ missingRates: ['GBP'] }));
    const von = container.querySelector('input[aria-label="Foreign currency"]') as HTMLInputElement;
    expect(von.value).toBe('GBP');
    aendern(container.querySelector('input[aria-label="Rate"]'), '1,15');
    await klick(knopf('Save rate'));
    expect(putMock).toHaveBeenCalledWith('/api/admin/operations/ai-costs/rates/GBP', {
      rate: 1.15,
    });
  });

  it('legt einen Preis an: Modell mit Verbindung, je 1 Mio., in der Instanz-Währung vorbelegt', async () => {
    await zeige();
    await klick(knopf('Add price'));
    expect((document.querySelector('#ai-price-currency') as HTMLInputElement).value).toBe('EUR');
    // The models without a price come first in the selection.
    const vorschlaege = [...document.querySelectorAll('#ai-price-model-options option')].map(
      (o) => (o as HTMLOptionElement).value
    );
    expect(vorschlaege[0]).toBe('@env/setup-a');
    aendern(document.querySelector('#ai-price-model'), '@openrouter/anthropic/claude-sonnet-5');
    aendern(document.querySelector('#ai-price-in'), '3');
    aendern(document.querySelector('#ai-price-out'), '15');
    aendern(document.querySelector('#ai-price-currency'), 'USD');
    await klick(knopf('Save'));
    expect(postMock).toHaveBeenCalledWith('/api/admin/operations/ai-costs/prices', {
      modelRef: '@openrouter/anthropic/claude-sonnet-5',
      inputPerMillion: 3,
      outputPerMillion: 15,
      currency: 'USD',
      note: null,
    });
  });

  it('ein Modell ohne Verbindung lässt sich nicht speichern', async () => {
    await zeige();
    await klick(knopf('Add price'));
    aendern(document.querySelector('#ai-price-model'), 'anthropic/claude-sonnet-5');
    aendern(document.querySelector('#ai-price-in'), '3');
    aendern(document.querySelector('#ai-price-out'), '15');
    expect((knopf('Save') as HTMLButtonElement).disabled).toBe(true);
  });

  it('löscht einen Preis erst nach der Rückfrage', async () => {
    await zeige();
    const zeile = container.querySelector('[data-testid="ai-price-4"]')!;
    await klick([...zeile.querySelectorAll('button')].find((b) => b.textContent === 'Delete'));
    expect(deleteMock).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Delete the price for @env?');
    await klick(knopf('Delete'));
    expect(deleteMock).toHaveBeenCalledWith('/api/admin/operations/ai-costs/prices/4');
  });
});

describe('Nachberechnung: erst Vorschau, dann Rückfrage', () => {
  beforeEach(() => {
    Reiter = AdminKiPreise;
  });

  it('zeigt die Vorschau ohne zu schreiben, führt erst nach Bestätigung aus', async () => {
    await zeige();
    await klick(knopf('Recalculate costs …'));
    await warte();
    expect(getMock).toHaveBeenCalledWith('/api/admin/operations/ai-costs/backfill');
    expect(postMock).not.toHaveBeenCalled();
    const dialog = document.querySelector('[role="dialog"][aria-label="Recalculate costs"]');
    const text = dialog?.textContent ?? '';
    expect(text).toContain('11 records without cost, 9 of them with a price');
    expect(text).toContain('assumed: default connection');
    expect(text).toContain('@openrouter/anthropic/claude-sonnet-5');
    expect(text).toContain('no price');

    await klick(knopf('Recalculate'));
    expect(postMock).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Price 9 records without cost');
    await klick(knopf('Recalculate'));
    expect(postMock).toHaveBeenCalledWith('/api/admin/operations/ai-costs/backfill', {});
    expect(
      document.querySelector('[data-testid="ai-cost-backfill-result"]')?.textContent
    ).toContain('9 records recalculated');
  });

  it('Abbrechen in der Rückfrage führt nichts aus', async () => {
    await zeige();
    await klick(knopf('Recalculate costs …'));
    await warte();
    await klick(knopf('Recalculate'));
    // The follow-up question is open — otherwise canceling would check nothing.
    expect(document.body.textContent).toContain('Price 9 records without cost');
    await klick(knopf('Cancel'));
    expect(postMock).not.toHaveBeenCalled();
  });
});

describe('Kostengrenze in der Instanz-Währung', () => {
  it('nennt an der Regel, welche Kosten sie mangels Kurs nicht sieht', async () => {
    await zeige(uebersicht(), {
      timezone: 'Europe/Berlin',
      currency: 'EUR',
      rules: [
        {
          id: 1,
          scope: 'instance',
          scopeRef: null,
          perBearer: false,
          bearer: null,
          limitTokens: 10_000_000,
          limitCost: 5,
          currency: 'EUR',
          warnPercent: 80,
          enforce: true,
          active: true,
          note: null,
          usedTokens: 100,
          usedCost: 0.5,
          unconvertedCurrencies: ['USD'],
          ratio: 0.1,
          state: 'ok',
        },
      ],
      legacy: [],
    });
    const regel = container.querySelector('[data-testid="ai-budget-rule-1"]')?.textContent ?? '';
    expect(regel).toContain("This limit does not see today's costs in USD");
  });

  it('das Regel-Formular schlägt die Instanz-Währung vor', async () => {
    await zeige(uebersicht(), {
      timezone: 'Europe/Berlin',
      currency: 'CHF',
      rules: [],
      legacy: [],
    });
    await klick(knopf('Add rule'));
    expect((document.querySelector('#ai-budget-currency') as HTMLInputElement).value).toBe('CHF');
    expect(document.body.textContent).toContain('In CHF (instance currency) all costs count');
  });
});
