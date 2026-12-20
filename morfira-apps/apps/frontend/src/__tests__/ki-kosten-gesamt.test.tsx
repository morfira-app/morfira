import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Guard for ADR 0463 — **“KI-Kosten” (AI costs): one total across both worlds, without double counting.**
 *
 *  - At the top the total of the view (`total`), below it exactly two origins: “aus Morfira” (from Morfira)
 *    and “im Core (eigene Läufe)” (in the core, own runs) — both even when one is empty; each origin
 *    expands to its breakdown (Morfira by kind, the core by cost bearer).
 *  - The state of the pickup as a sentence: without a core calm and without a button; unreachable or too
 *    old as a warning; “Jetzt abholen” (pick up now) requests the retrieval.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) =>
      o && typeof o === 'object' && 'count' in o ? `${key}:${String(o['count'])}` : key,
    i18n: { language: 'de' },
  }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));
const postMock = vi.fn().mockResolvedValue({ data: { kind: 'ok' } });
vi.mock('../lib/api-client.js', () => ({ api: { post: postMock, get: vi.fn() } }));

const {
  default: KiKostenGesamt,
  nachHerkunft,
  coreSatz,
} = await import('../features/admin/ai-usage/KiKostenGesamt.js');
type AiUsageOverview = import('../features/admin/ai-usage/types.js').AiUsageOverview;
type AiUsageBucket = import('../features/admin/ai-usage/types.js').AiUsageBucket;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

function eimer(key: string, betrag: number, calls: number): AiUsageBucket {
  const converted = { currency: 'EUR', amount: betrag, missing: [] };
  return {
    key,
    label: key.includes('|') ? key.split('|')[1]! : key,
    calls,
    inputTokens: 10,
    outputTokens: 2,
    estimatedTokens: 0,
    costs: [{ currency: 'EUR', amount: betrag }],
    converted,
    sourceTokens: { provider: 12, price_list: 0, none: 0 },
    today: { calls: 0, inputTokens: 0, outputTokens: 0, costs: [], converted },
  };
}

function sicht(extra: Partial<AiUsageOverview> = {}): AiUsageOverview {
  return {
    timezone: 'Europe/Berlin',
    currency: 'EUR',
    missingRates: [],
    days: 30,
    total: eimer('all', 0.087, 2),
    byApp: [],
    byBearer: [],
    byKind: [],
    byModel: [],
    bySource: [eimer('apps', 0.017, 1), eimer('core', 0.07, 1)],
    bySourceDetail: [
      eimer('apps|chat', 0.017, 1),
      eimer('core|core:heartbeat:buchhalter', 0.07, 1),
    ],
    core: { kind: 'ok', connection: 'env', at: '2026-11-15T12:00:00Z', imported: 1 },
    daily: [],
    writeFailures: 0,
    ...extra,
  };
}

let root: Root | undefined;
let container: HTMLDivElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

async function zeige(d: AiUsageOverview) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient();
  const kosten = (b: { converted: { amount: number } }) => `${b.converted.amount.toFixed(3)} €`;
  await act(async () => {
    root!.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(KiKostenGesamt, { data: d, kosten, zahl: String })
      ) as ReactElement
    );
  });
}
const $ = (sel: string) => container!.querySelector(sel);

describe('KI-Kosten oben im Reiter (ADR 0463)', () => {
  it('die Summe oben, darunter genau Morfira und der Core — zusammen die Summe', async () => {
    await zeige(sicht());
    expect($('[data-testid="ki-kosten-summe"]')?.textContent).toBe('0.087 €');
    const apps = $('[data-testid="ki-kosten-herkunft-apps"]')!;
    const core = $('[data-testid="ki-kosten-herkunft-core"]')!;
    expect(apps.querySelector('summary')?.textContent).toContain('kiKosten.herkunft.apps');
    expect(apps.querySelector('summary')?.textContent).toContain('0.017 €');
    expect(core.querySelector('summary')?.textContent).toContain('0.070 €');
    // Expandable: each origin has its breakdown.
    expect(apps.querySelector('details')).not.toBeNull();
    expect(apps.textContent).toContain('aiUsage.kind_chat');
    expect(core.textContent).toContain('core:heartbeat:buchhalter');
    expect(core.textContent).not.toContain('aiUsage.kind_chat');
  });

  it('pure: beide Herkünfte stehen da, auch die leere', () => {
    const r = nachHerkunft({ bySource: [eimer('apps', 1, 1)], bySourceDetail: [] });
    expect(r.map((h) => h.key)).toEqual(['apps', 'core']);
    expect(r[1]!.bucket).toBeNull();
  });

  it('ohne Core: ein ruhiger Satz, kein Knopf', async () => {
    await zeige(sicht({ core: { kind: 'no-core' }, bySource: [eimer('apps', 0.017, 1)] }));
    const stand = $('[data-testid="ki-kosten-core-stand"]')!;
    expect(stand.textContent).toBe('kiKosten.core.ohneCore');
    expect(stand.className).not.toContain('amber');
    expect(container!.querySelector('button')).toBeNull();
    expect($('[data-testid="ki-kosten-herkunft-core"]')?.textContent).toContain('—');
  });

  it('Core nicht erreichbar: eine Warnung, die sagt, dass seine Läufe fehlen; abholen fragt den Abruf an', async () => {
    await zeige(
      sicht({
        core: {
          kind: 'unreachable',
          connection: 'env',
          reason: 'timeout',
          at: '2026-11-15T12:00:00Z',
        },
      })
    );
    const stand = $('[data-testid="ki-kosten-core-stand"]')!;
    expect(stand.getAttribute('role')).toBe('status');
    expect(stand.textContent).toBe('kiKosten.core.nichtErreichbar');
    expect(stand.className).toContain('amber');
    await act(async () => {
      (container!.querySelector('button') as HTMLButtonElement).click();
    });
    expect(postMock).toHaveBeenCalledWith('/api/admin/operations/ai-usage/core-import', {});
  });

  it('pure: jeder Stand hat einen Satz, nur Ausfall und Altstand warnen', () => {
    const t = ((k: string) => k) as never;
    const z = (s: string) => s;
    expect(coreSatz({ kind: 'pending', connection: 'env' }, t, z)?.warnung).toBe(false);
    expect(coreSatz({ kind: 'outdated', connection: 'env', at: 'x' }, t, z)?.warnung).toBe(true);
    expect(
      coreSatz({ kind: 'ok', connection: 'env', at: '2026-11-15T12:00:00Z', imported: 0 }, t, z)
        ?.warnung
    ).toBe(false);
  });
});
