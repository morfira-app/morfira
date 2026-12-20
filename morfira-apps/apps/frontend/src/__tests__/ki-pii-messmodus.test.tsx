import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
// Side-effect: initialize the global i18n instance so `useTranslation()` works in jsdom.
// i18n runs in the test on the default language (en) — the expectations check the behavior.
import '../lib/i18n.js';
import type { AiPiiEimer, AiPiiOverview } from '../features/admin/ai-usage/types.js';

/**
 * Guard for ADR 0186 in the interface:
 *
 *  - The “KI-Verbrauch” (AI usage) tab shows the evaluation of the measuring mode — and says explicitly that
 *    **nothing** is redacted yet and what the detection does not see (no false security).
 *  - The connections administration shows each connection's classification visibly, and the
 *    form names the default derived from the address while it is being typed.
 */

const getMock = vi.fn();
const putMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { get: getMock, post: vi.fn(), put: putMock, delete: vi.fn() },
}));
// `Link`: The link to the counterpart in “KI & Wissen” (ADR 0459) is on the page.
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({}),
  Link: ({ children }: { children?: unknown }) => children,
}));

const { default: AiPiiMeasurement } =
  await import('../features/admin/ai-usage/AiPiiMeasurement.js');
const { default: AiCorePrivacy } = await import('../features/admin/ai-usage/AiCorePrivacy.js');
const { default: AdminLlm } = await import('../features/admin/AdminLlm.js');
const { default: LlmConnectionFormModal } =
  await import('../features/admin/LlmConnectionFormModal.js');
const { ConfirmProvider } = await import('../features/shared/ConfirmProvider.js');
type LlmConnectionItem = import('../features/admin/AdminLlm.js').LlmConnectionItem;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;

async function rendere(el: ReturnType<typeof createElement>) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(QueryClientProvider, { client: qc }, createElement(ConfirmProvider, null, el))
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(() => {
  getMock.mockReset();
  putMock.mockReset().mockResolvedValue({ data: {} });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const zahlen = { calls: 0, callsWithHits: 0, hits: 0, files: 0, incomplete: 0 };
function eimer(key: string, label: string, extra: Partial<AiPiiEimer> = {}): AiPiiEimer {
  return { key, label, ...zahlen, byType: {}, today: { ...zahlen }, ...extra };
}

function messung(extra: Partial<AiPiiOverview> = {}): AiPiiOverview {
  return {
    mode: 'measure',
    modes: { measure: 20 },
    timezone: 'Europe/Berlin',
    days: 30,
    measuredSince: '2026-09-27T08:00:00.000Z',
    allCalls: { period: 40, today: 4 },
    total: eimer('all', 'all', {
      calls: 20,
      callsWithHits: 5,
      hits: 12,
      files: 3,
      byType: { email: 9, iban: 3 },
      today: { calls: 2, callsWithHits: 1, hits: 2, files: 1, incomplete: 0 },
    }),
    byType: [
      { type: 'email', hits: 9, calls: 4, todayHits: 2 },
      { type: 'iban', hits: 3, calls: 1, todayHits: 0 },
    ],
    byApp: [eimer('5', 'Rechnungen', { calls: 12, callsWithHits: 4, byType: { email: 9 } })],
    byKind: [eimer('extract', 'extract', { calls: 3, files: 3 })],
    byConnection: [eimer('openrouter', 'openrouter', { calls: 20, callsWithHits: 5 })],
    measureFailures: 0,
    ...extra,
  };
}

describe('Auswertung des Messmodus im Reiter „KI-Verbrauch“', () => {
  it('ist als Messmodus gekennzeichnet und nennt die Grenzen der Erkennung', async () => {
    getMock.mockResolvedValue({ data: messung() });
    await rendere(createElement(AiPiiMeasurement));
    expect(getMock).toHaveBeenCalledWith('/api/admin/operations/ai-usage/pii');
    const text = container.textContent ?? '';
    expect(text).toContain('Measuring mode');
    expect(text).toContain('the content leaves unchanged');
    expect(text).not.toContain('Protection active');
    expect(text).toContain('No rule detects names');
  });

  it('sagt „Schutz aktiv“ erst, wenn der jüngste Aufruf geschützt wurde — mit den Aufrufen je Aktion (ADR 0255)', async () => {
    getMock.mockResolvedValue({
      data: messung({ mode: 'protect', modes: { pseudonymize: 15, measure: 5 } }),
    });
    await rendere(createElement(AiPiiMeasurement));
    const text = container.textContent ?? '';
    expect(text).toContain('Protection active');
    expect(text).toContain('do not leave in clear text');
    expect(text).not.toContain('the content leaves unchanged');
    expect(container.querySelector('[data-testid="ai-pii-modes"]')?.textContent).toBe(
      'Checked calls per action: pseudonymised 15 · count only 5'
    );
  });

  it('zeigt Anteil extern, Anteil mit Treffern, Treffer je Typ, je App, je Art und die Dateien', async () => {
    getMock.mockResolvedValue({ data: messung() });
    await rendere(createElement(AiPiiMeasurement));
    const text = container.textContent ?? '';
    expect(text).toContain('50 % of all calls'); // 20 of 40
    expect(text).toContain('25 %'); // 5 of 20 with hits
    expect(text).toContain('E-mail addresses');
    expect(text).toContain('IBANs');
    expect(text).toContain('Rechnungen');
    expect(text).toContain('Document extraction');
    expect(text).toContain('3 files');
    expect(text).toContain('@openrouter');
  });

  it('warnt, wenn die Erkennung gescheitert ist, statt still zu kleine Zahlen zu zeigen', async () => {
    getMock.mockResolvedValue({ data: messung({ measureFailures: 2 }) });
    await rendere(createElement(AiPiiMeasurement));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('failed 2 times');
  });

  it('sagt, wenn noch nichts untersucht wurde', async () => {
    getMock.mockResolvedValue({ data: messung({ measuredSince: null }) });
    await rendere(createElement(AiPiiMeasurement));
    expect(container.textContent).toContain('No call to an external connection has been checked');
  });
});

function verbindung(extra: Partial<LlmConnectionItem>): LlmConnectionItem {
  return {
    id: 1,
    name: 'OpenRouter',
    slug: 'openrouter',
    provider: 'openai-compatible',
    config: { baseUrl: 'https://openrouter.ai/api/v1' },
    secret_ref: 'db:openrouter_api_key',
    is_active: true,
    is_global: true,
    is_env: false,
    data_location: 'external',
    data_location_source: 'address',
    ...extra,
  };
}

const TREIBER = [
  { type: 'openai-compatible', needsBaseUrl: true, canListModels: true },
  { type: 'anthropic', needsBaseUrl: false, canListModels: false },
];

describe('Einstufung in der Verwaltung der Verbindungen', () => {
  it('jede Verbindung zeigt, ob sie das Haus verlässt und woher die Einstufung stammt', async () => {
    getMock.mockImplementation((pfad: string) =>
      Promise.resolve(
        pfad.endsWith('/llm-connections')
          ? {
              data: {
                connections: [
                  verbindung({}),
                  verbindung({
                    id: 0,
                    slug: 'env',
                    name: 'Umgebung (.env)',
                    is_env: true,
                    config: { baseUrl: 'http://core-backend:8000/v1' },
                    data_location: 'local',
                  }),
                  verbindung({ id: 2, slug: 'firma', data_location_source: 'admin' }),
                ],
                providers: TREIBER,
                defaultSlug: 'openrouter',
                appDefaultSlug: null,
              },
            }
          : { data: { model: null, models: [], functions: {}, keys: [] } }
      )
    );
    await rendere(createElement(AdminLlm));
    const badges = [...container.querySelectorAll('[data-testid="llm-data-location"]')].map(
      (b) => b.textContent
    );
    expect(badges).toEqual([
      'External · from the address',
      'Local · from the address',
      'External · set manually',
    ]);
  });

  it('das Formular nennt die Vorgabe aus der Adresse live und hält eine Festlegung beim Speichern', async () => {
    const onSaved = vi.fn();
    await rendere(
      createElement(LlmConnectionFormModal, {
        connection: verbindung({ config: { baseUrl: 'http://core-backend:8000/v1' } }),
        providers: TREIBER,
        onSaved,
        onClose: () => {},
      })
    );
    const auswahl = container.querySelector<HTMLSelectElement>('#llm-data-location')!;
    expect(auswahl.options[0]!.textContent).toBe('Automatic from the address (Local)');

    // Different address ⇒ different default, even before saving.
    const adresse = container.querySelector<HTMLInputElement>('#llm-base-url')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(adresse, 'https://openrouter.ai/api/v1');
      adresse.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(auswahl.options[0]!.textContent).toBe('Automatic from the address (External)');

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(auswahl, 'local');
      auswahl.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const speichern = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Save'
    )!;
    await act(async () => {
      speichern.click();
    });
    expect(putMock).toHaveBeenCalledWith(
      '/api/admin/llm-connections/1',
      expect.objectContaining({
        config: expect.objectContaining({ dataLocation: 'local' }),
      })
    );
  });

  it('ohne Festlegung schickt das Formular keine — die Vorgabe bleibt automatisch', async () => {
    await rendere(
      createElement(LlmConnectionFormModal, {
        connection: verbindung({}),
        providers: TREIBER,
        onSaved: () => {},
        onClose: () => {},
      })
    );
    const speichern = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Save'
    )!;
    await act(async () => {
      speichern.click();
    });
    const body = putMock.mock.calls[0]![1] as { config: Record<string, unknown> };
    expect(body.config).not.toHaveProperty('dataLocation');
  });

  it('extern: Die Zeile nennt, was der Schutz tut (ADR 0255)', async () => {
    getMock.mockImplementation((pfad: string) =>
      Promise.resolve(
        pfad.endsWith('/llm-connections')
          ? {
              data: {
                connections: [
                  verbindung({ pii_action: 'pseudonymize', file_action: 'block' }),
                  verbindung({ id: 2, slug: 'firma', pii_action: 'measure', file_action: 'allow' }),
                  verbindung({ id: 3, slug: 'lokal', data_location: 'local', pii_action: 'off' }),
                ],
                providers: TREIBER,
                defaultSlug: 'openrouter',
                appDefaultSlug: null,
              },
            }
          : { data: { model: null, models: [], functions: {}, keys: [] } }
      )
    );
    await rendere(createElement(AdminLlm));
    const badges = [...container.querySelectorAll('[data-testid="llm-data-location"]')].map(
      (b) => b.textContent
    );
    expect(badges).toEqual([
      'External · from the address · pseudonyms · files blocked',
      'External · from the address · count only · files allowed',
      'Local · from the address',
    ]);
  });

  it('extern: Das Formular bietet den Schutz an, nennt die Vorgabe und hält eine Festlegung', async () => {
    await rendere(
      createElement(LlmConnectionFormModal, {
        connection: verbindung({
          config: { baseUrl: 'https://openrouter.ai/api/v1', piiAction: 'redact' },
        }),
        providers: TREIBER,
        onSaved: () => {},
        onClose: () => {},
      })
    );
    const auswahl = container.querySelector<HTMLSelectElement>('#llm-pii-action')!;
    expect(auswahl.options[0]!.textContent).toBe(
      'Default (Pseudonymise — placeholders instead of values)'
    );
    // When editing, the setting is in the form — otherwise it would be lost on saving.
    expect(auswahl.value).toBe('redact');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(auswahl, 'block');
      auswahl.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const speichern = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Save'
    )!;
    await act(async () => {
      speichern.click();
    });
    expect(putMock).toHaveBeenCalledWith(
      '/api/admin/llm-connections/1',
      expect.objectContaining({ config: expect.objectContaining({ piiAction: 'block' }) })
    );
  });

  it('extern: Bilder und PDFs sind ab Werk gesperrt, eine Freigabe wird gespeichert (ADR 0256)', async () => {
    await rendere(
      createElement(LlmConnectionFormModal, {
        connection: verbindung({ config: { baseUrl: 'https://openrouter.ai/api/v1' } }),
        providers: TREIBER,
        onSaved: () => {},
        onClose: () => {},
      })
    );
    const auswahl = container.querySelector<HTMLSelectElement>('#llm-file-action')!;
    expect(auswahl.options[0]!.textContent).toBe('Default (Block — files are not sent)');
    expect(auswahl.value).toBe('');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(auswahl, 'allow');
      auswahl.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(container.textContent).toContain('Only allow this if a contract');
    const speichern = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Save'
    )!;
    await act(async () => {
      speichern.click();
    });
    expect(putMock).toHaveBeenCalledWith(
      '/api/admin/llm-connections/1',
      expect.objectContaining({ config: expect.objectContaining({ fileAction: 'allow' }) })
    );
  });

  it('lokal: keine Auswahl, sondern der Hinweis, dass kein Schutz nötig ist', async () => {
    await rendere(
      createElement(LlmConnectionFormModal, {
        connection: verbindung({ config: { baseUrl: 'http://core-backend:8000/v1' } }),
        providers: TREIBER,
        onSaved: () => {},
        onClose: () => {},
      })
    );
    expect(container.querySelector('#llm-pii-action')).toBeNull();
    expect(container.querySelector('#llm-file-action')).toBeNull();
    expect(container.querySelector('[data-testid="llm-pii-local"]')?.textContent).toContain(
      'stays on premises'
    );
  });
});

// ── Output limits per connection (ADR 0323) ─────────────────────────────────────────────────────
// `agentMaxTokens`/`chatMaxTokens` have always been evaluated, but maintained nowhere — and because
// saving reassembles `config`, every edit in the form deleted a value that had been set via the API.
describe('Ausgabegrenzen der Verbindung', () => {
  it('stehen beim Bearbeiten im Formular und gehen beim Speichern nicht verloren', async () => {
    await rendere(
      createElement(LlmConnectionFormModal, {
        connection: verbindung({
          config: {
            baseUrl: 'https://openrouter.ai/api/v1',
            agentMaxTokens: 24000,
            chatMaxTokens: 2048,
          },
        }),
        providers: TREIBER,
        onSaved: () => {},
        onClose: () => {},
      })
    );
    expect(container.querySelector<HTMLInputElement>('#llm-agent-max-tokens')!.value).toBe('24000');
    expect(container.querySelector<HTMLInputElement>('#llm-chat-max-tokens')!.value).toBe('2048');
    const speichern = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Save'
    )!;
    await act(async () => {
      speichern.click();
    });
    expect(putMock).toHaveBeenCalledWith(
      '/api/admin/llm-connections/1',
      expect.objectContaining({
        config: expect.objectContaining({ agentMaxTokens: 24000, chatMaxTokens: 2048 }),
      })
    );
  });

  it('bietet sie nur dem Treiber an, der sie liest', async () => {
    await rendere(
      createElement(LlmConnectionFormModal, {
        connection: verbindung({ provider: 'anthropic', config: {} }),
        providers: TREIBER,
        onSaved: () => {},
        onClose: () => {},
      })
    );
    expect(container.querySelector('#llm-agent-max-tokens')).toBeNull();
  });
});

// ── About Morfira Core (Core ADR-052) ────────────────────────────────────────────────────────────
describe('Datenschutz-Lage von Morfira Core im Reiter „KI-Verbrauch“', () => {
  const modell = (name: string, extra: Record<string, unknown> = {}) => ({
    name,
    dataLocation: 'external',
    dataLocationSource: 'derived',
    piiAction: 'pseudonymize',
    fileAction: 'block',
    ...extra,
  });
  const setup = (slug: string, lage: string, extra: Record<string, unknown> = {}) => ({
    slug,
    mode: 'rag',
    models: ['gpt-4o-mini'],
    partial: false,
    guardrail: false,
    lage,
    filesAllowed: false,
    external: ['gpt-4o-mini'],
    ...extra,
  });

  it('nennt je Setup die Lage und warnt laut, wenn ein Cloud-Modell ungeschützt ist', async () => {
    getMock.mockResolvedValue({
      data: {
        kind: 'ok',
        connection: 'Umgebung (.env)',
        models: [modell('gpt-4o-mini'), modell('offen', { piiAction: 'off', fileAction: 'allow' })],
        setups: [
          setup('wissen-fragen', 'protected'),
          setup('rat', 'unprotected', { filesAllowed: true, partial: true }),
        ],
      },
    });
    await rendere(createElement(AiCorePrivacy));
    const zeilen = [...container.querySelectorAll('[data-testid="ai-core-privacy-setup"]')].map(
      (z) => z.textContent
    );
    expect(zeilen[0]).toContain('cloud, protected');
    expect(zeilen[1]).toContain('cloud, unprotected');
    expect(zeilen[1]).toContain('images/PDFs allowed');
    expect(zeilen[1]).toContain('at least');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'AI & knowledge › AI models › Models in Core'
    );
    expect(container.textContent).toContain('offen: cloud, unchecked, files allowed');
  });

  it('ohne ungeschütztes Setup keine Warnung', async () => {
    getMock.mockResolvedValue({
      data: {
        kind: 'ok',
        connection: 'Umgebung (.env)',
        models: [modell('gpt-4o-mini')],
        setups: [setup('wissen-fragen', 'protected')],
      },
    });
    await rendere(createElement(AiCorePrivacy));
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('ein älterer Core wird benannt, nicht als „alles gut“ gezeigt', async () => {
    getMock.mockResolvedValue({ data: { kind: 'outdated', connection: 'Umgebung (.env)' } });
    await rendere(createElement(AiCorePrivacy));
    expect(container.textContent).toContain('does not report its data protection state yet');
  });
});
