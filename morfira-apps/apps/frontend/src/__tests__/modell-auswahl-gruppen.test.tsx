import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
// i18n runs in the test on the default language (en).
import '../lib/i18n.js';

/**
 * The model selection with a good 400 models (demo finding L3, ADR 0391): A large collective connection
 * is organized by provider, and the most recently chosen models are at the top.
 */

const getMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { get: getMock, post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

const { ModelSelect, modelProvider } = await import('../features/admin/ModelSelect.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const or = (model: string) => ({
  id: `@openrouter/${model}`,
  kind: 'model',
  connection: 'OpenRouter',
  connectionSlug: 'openrouter',
});
const MODELLE = [
  { id: '@anthropic-api/claude-opus-5-5', kind: 'model', connection: 'Anthropic-API' },
  { id: '@anthropic-api/claude-sonnet-5-5', kind: 'model', connection: 'Anthropic-API' },
  or('openai/gpt-6'),
  or('anthropic/claude-sonnet-5'),
  or('~anthropic/claude-sonnet-latest'),
  ...Array.from({ length: 30 }, (_, i) => or(`qwen/qwen-${i}`)),
  or('openrouter-auto'),
];

let container: HTMLElement | undefined;
let root: Root | undefined;

async function zeige(onChange: (v: string) => void = () => {}, modelle: unknown[] = MODELLE) {
  getMock.mockReset().mockResolvedValue({ data: modelle });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const c = document.createElement('div');
  document.body.appendChild(c);
  const r = createRoot(c);
  container = c;
  root = r;
  await act(async () => {
    r.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(ModelSelect, { value: '', onChange, purpose: 'builder' })
      )
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return c.querySelector('select') as HTMLSelectElement;
}

const gruppen = (select: HTMLSelectElement) =>
  [...select.querySelectorAll('optgroup')].map((g) => ({
    label: g.label,
    werte: [...g.querySelectorAll('option')].map((o) => o.value),
  }));

beforeEach(() => localStorage.clear());
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

describe('Modell-Auswahl mit vielen Modellen', () => {
  it('liest den Anbieter — der „~"-Zeiger gehört zum selben Anbieter', () => {
    expect(modelProvider('@openrouter/anthropic/claude-sonnet-5')).toBe('anthropic');
    expect(modelProvider('@openrouter/~anthropic/claude-sonnet-latest')).toBe('anthropic');
    expect(modelProvider('@anthropic-api/claude-opus-5-5')).toBeNull();
  });

  it('gliedert eine große Verbindung nach Anbieter, eine kleine bleibt eine Gruppe', async () => {
    const g = gruppen(await zeige());
    expect(g.map((x) => x.label)).toEqual([
      'Anthropic-API',
      'OpenRouter · Models',
      'OpenRouter · anthropic',
      'OpenRouter · openai',
      'OpenRouter · qwen',
    ]);
    expect(g.find((x) => x.label === 'OpenRouter · anthropic')?.werte).toEqual([
      '@openrouter/anthropic/claude-sonnet-5',
      '@openrouter/~anthropic/claude-sonnet-latest',
    ]);
    // Nothing gets lost: every model exactly once.
    expect(g.flatMap((x) => x.werte).sort()).toEqual(MODELLE.map((m) => m.id).sort());
  });

  it('stellt die zuletzt gewählten Modelle oben hin — beim nächsten Öffnen', async () => {
    const onChange = vi.fn();
    const select = await zeige(onChange);
    await act(async () => {
      select.value = '@openrouter/openai/gpt-6';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledWith('@openrouter/openai/gpt-6');
    act(() => root?.unmount());
    container?.remove();

    // A model that this selection does not offer stays out of the group.
    localStorage.setItem(
      'morfira-ai-models-recent',
      JSON.stringify([...JSON.parse(localStorage.getItem('morfira-ai-models-recent')!), '@x/weg'])
    );
    const g = gruppen(await zeige());
    expect(g[0]).toEqual({ label: 'Recently chosen', werte: ['@openrouter/openai/gpt-6'] });
  });
});

/**
 * **An assistant is not a model** (ADR 0462): The core's setups
 * travel like a model name and differ only via `kind` (from the gateway's `owned_by`). They
 * stand in a group of their own, “Assistenten (Core)”, after all models — never among the models
 * of the connection to the core.
 */
describe('Assistenten (Core) getrennt von den Modellen', () => {
  const core = (id: string, kind: 'model' | 'setup', connection = 'Morfira Core') => ({
    id,
    kind,
    connection,
    connectionSlug: connection === 'Morfira Core' ? 'env' : 'core-2',
  });
  const MIT_CORE = [
    { id: '@anthropic-api/claude-sonnet-5-5', kind: 'model', connection: 'Anthropic-API' },
    core('@env/gpt-4o-mini', 'model'),
    core('@env/wissen-fragen', 'setup'),
    core('@env/rat-der-stimmen', 'setup'),
  ];

  it('eine eigene Gruppe hinter allen Modellen; die Verbindung zum Core zeigt nur ihre Modelle', async () => {
    const g = gruppen(await zeige(() => {}, MIT_CORE));
    expect(g).toEqual([
      { label: 'Anthropic-API', werte: ['@anthropic-api/claude-sonnet-5-5'] },
      { label: 'Morfira Core', werte: ['@env/gpt-4o-mini'] },
      { label: 'Assistants (Core)', werte: ['@env/wissen-fragen', '@env/rat-der-stimmen'] },
    ]);
    // No separator more as an “option” in the model group (until ADR 0462 a disabled entry).
    const select = container!.querySelector('select')!;
    expect([...select.querySelectorAll('option[disabled]')]).toEqual([]);
  });

  it('auch bei einer großen Sammel-Verbindung und nur mit Assistenten', async () => {
    const viele = [
      ...Array.from({ length: 30 }, (_, i) => core(`@env/m-${i}`, 'model')),
      core('@env/wissen-fragen', 'setup'),
    ];
    const g = gruppen(await zeige(() => {}, viele));
    expect(g.at(-1)).toEqual({ label: 'Assistants (Core)', werte: ['@env/wissen-fragen'] });
    expect(g.slice(0, -1).flatMap((x) => x.werte)).not.toContain('@env/wissen-fragen');
    act(() => root?.unmount());
    container?.remove();
    const nur = gruppen(await zeige(() => {}, [core('@env/wissen-fragen', 'setup')]));
    expect(nur).toEqual([{ label: 'Assistants (Core)', werte: ['@env/wissen-fragen'] }]);
  });

  it('führen zwei Verbindungen Assistenten, trägt jede Gruppe den Namen ihrer Verbindung', async () => {
    const g = gruppen(
      await zeige(() => {}, [
        core('@env/wissen-fragen', 'setup'),
        core('@core-2/notizen', 'setup', 'Zweiter Core'),
      ])
    );
    expect(g.map((x) => x.label)).toEqual([
      'Assistants (Core) · Morfira Core',
      'Assistants (Core) · Zweiter Core',
    ]);
  });
});
