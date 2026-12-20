import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
// Side-effect: initialize the global i18n instance so `useTranslation()` works in jsdom.
// i18n runs in the test on the default language (en) — the expectations check the behavior.
import '../lib/i18n.js';
import type { AiUsageOverview } from '../features/admin/ai-usage/types.js';

/**
 * Tab “KI-Verbrauch” (AI usage) in the operations bundle (ADR 0180).
 *
 * What is checked is what an operator must see to answer the question “what does this cost us?”:
 * today and 30 days, costs in the provider's currency (never summed up), the rankings
 * with readable names instead of keys, the estimated share — and a warning when the evidence
 * has gaps, instead of silently showing numbers that are too small.
 */

const getMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { get: getMock, post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));
// `Link`: The link to the counterpart in “KI & Wissen” (ADR 0459) is on the page.
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({}),
  Link: ({ children }: { children?: unknown }) => children,
}));
// The chart itself is Recharts — what matters here is that it receives the days.
vi.mock('../features/admin/ai-usage/AiUsageChart.js', () => ({
  default: ({ days }: { days: unknown[] }) =>
    createElement('div', { 'data-testid': 'verlauf' }, `${days.length} Tage`),
}));

const { default: AdminAiUsage } = await import('../features/admin/AdminAiUsage.js');
const { ConfirmProvider } = await import('../features/shared/ConfirmProvider.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;

function eimer(key: string, label: string, extra: Partial<AiUsageOverview['total']> = {}) {
  return {
    key,
    label,
    calls: 4,
    inputTokens: 12_000,
    outputTokens: 800,
    estimatedTokens: 0,
    costs: [],
    converted: { currency: 'EUR', amount: 0, missing: [] },
    sourceTokens: { provider: 0, price_list: 0, none: 12_800 },
    today: {
      calls: 1,
      inputTokens: 300,
      outputTokens: 20,
      costs: [],
      converted: { currency: 'EUR', amount: 0, missing: [] },
    },
    ...extra,
  };
}

function uebersicht(extra: Partial<AiUsageOverview> = {}): AiUsageOverview {
  return {
    timezone: 'Europe/Berlin',
    currency: 'EUR',
    missingRates: [],
    days: 30,
    total: eimer('all', 'all', {
      calls: 9,
      inputTokens: 1_500_000,
      outputTokens: 20_000,
      estimatedTokens: 152_000,
      costs: [
        { currency: 'USD', amount: 0.0125 },
        { currency: 'EUR', amount: 2.5 },
      ],
      // No USD→EUR rate maintained: the dollar amount stays separate (ADR 0182).
      converted: {
        currency: 'EUR',
        amount: 2.5,
        missing: [{ currency: 'USD', amount: 0.0125 }],
      },
    }),
    byApp: [eimer('5', 'Rechnungen'), eimer('', '')],
    byBearer: [eimer('nutzerin', 'nutzerin'), eimer('unbekannt', 'unbekannt')],
    byKind: [eimer('builder', 'builder'), eimer('fill', 'fill')],
    byModel: [eimer('@openrouter/openai/gpt-4o-mini', '@openrouter/openai/gpt-4o-mini')],
    daily: [
      { day: '2026-09-23', calls: 0, inputTokens: 0, outputTokens: 0 },
      { day: '2026-09-24', calls: 9, inputTokens: 1_500_000, outputTokens: 20_000 },
    ],
    bySource: [],
    bySourceDetail: [],
    core: { kind: 'no-core' },
    writeFailures: 0,
    ...extra,
  };
}

async function zeige(daten: AiUsageOverview) {
  // The quota rules (ADR 0181) hang in the same tab and ask their own endpoint.
  getMock.mockReset().mockImplementation((pfad: string) =>
    Promise.resolve(
      pfad === '/api/admin/operations/ai-budgets'
        ? { data: { timezone: 'Europe/Berlin', rules: [] } }
        : // The PII protection's measuring mode (ADR 0186) asks its own endpoint.
          pfad === '/api/admin/operations/ai-usage/pii'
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
        createElement(ConfirmProvider, null, createElement(AdminAiUsage))
      )
    );
  });
  // Let the lazy chart and the query settle.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(() => getMock.mockReset());
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('Reiter „KI-Verbrauch"', () => {
  it('fragt den Admin-Endpunkt und zeigt heute, 30 Tage und die Kosten je Währung', async () => {
    await zeige(uebersicht());
    expect(getMock).toHaveBeenCalledWith('/api/admin/operations/ai-usage');
    const text = container.textContent ?? '';
    expect(text).toContain('Last 30 days');
    expect(text).toContain('1.5M in / 20K out');
    // Dollar and euro are shown side by side — never added into one number.
    expect(text).toContain('$0.0125');
    expect(text).toContain('€2.50');
    // 152 000 of 1 520 000 tokens are estimated.
    expect(text).toContain('estimated: 10 %');
    expect(container.querySelector('[data-testid="verlauf"]')?.textContent).toBe('2 Tage');
  });

  it('beschriftet die Ranglisten lesbar statt mit Schlüsseln', async () => {
    await zeige(uebersicht());
    const text = container.textContent ?? '';
    expect(text).toContain('Rechnungen');
    expect(text).toContain('no app (workflow, administration)');
    expect(text).toContain('nutzerin');
    expect(text).toContain('unknown (no entry point set)');
    expect(text).toContain('Builder agent');
    expect(text).toContain('Table fill');
    expect(text).toContain('@openrouter/openai/gpt-4o-mini');
  });

  it('warnt, wenn Verbrauchszeilen nicht geschrieben werden konnten', async () => {
    await zeige(uebersicht({ writeFailures: 3 }));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      '3 usage records could not be written'
    );
  });

  it('sagt es, wenn nichts verbraucht wurde, statt leere Kacheln zu zeigen', async () => {
    await zeige(uebersicht({ total: eimer('all', 'all', { calls: 0 }) }));
    expect(container.textContent).toContain('No language model was called in the last 30 days.');
    expect(container.querySelector('[data-testid="verlauf"]')).toBeNull();
  });

  it('hängt als Reiter im Betriebs-Bündel', () => {
    const hub = readFileSync(
      resolve(import.meta.dirname, '../features/admin/AdminOperationsHubPage.tsx'),
      'utf8'
    );
    // Since ADR 0461 from the list next to the bundle: group “KI-Kosten” (AI costs), component in `KOMPONENTEN`.
    expect(hub).toMatch(/'ai-usage': AdminAiUsage,/);
    const liste = readFileSync(
      resolve(import.meta.dirname, '../features/admin/betrieb-gliederung.ts'),
      'utf8'
    );
    expect(liste).toContain("'ai-usage': 'aiUsage.title'");
    // Next to it the core's budgets (ADR 0462).
    expect(liste).toMatch(/key: 'ki-kosten'[^}]*reiter: \['ai-usage', 'core-budgets'\]/);
  });
});
