import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
// i18n runs in the test on the default language (en).
import '../lib/i18n.js';

/**
 * Grants of global AI connections (ADR 0223, since ADR 0468 as a matrix of the instance) and the
 * model selection.
 *
 * - **Matrix “KI & Wissen › KI-Modelle › Freigaben”:** rows = apps, columns = connections, in the header
 *   the free default AI. Granting (one model or all) via the respective app's route,
 *   revoking only after the follow-up question that names app and connection.
 * - **Tab “Datenzugriff” (data access) of the app:** read only — what applies, and the way to the matrix; no button
 *   that writes.
 * - **Model selection:** The one of an app queries the filtered list, the build agent's the
 *   unfiltered one — and a saved model that the selection does not offer does not silently look
 *   like “Standard” (default).
 */

const getMock = vi.fn();
const postMock = vi.fn();
const deleteMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { get: getMock, post: postMock, put: vi.fn(), delete: deleteMock },
}));
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ appSlug: 'listen' }),
  Link: ({
    to,
    search,
    children,
    ...rest
  }: {
    to: string;
    search: { tab: string };
    children: unknown;
  }) =>
    createElement(
      'a',
      { ...rest, 'data-to': to, 'data-tab': search.tab },
      children as Parameters<typeof createElement>[2]
    ),
}));

const { LlmGrantsSection } = await import('../features/admin/LlmGrantsSection.js');
const { default: AdminLlmFreigaben } = await import('../features/admin/AdminLlmFreigaben.js');
const { ModelSelect } = await import('../features/admin/ModelSelect.js');
const { ConfirmProvider } = await import('../features/shared/ConfirmProvider.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const FREIGABEN = {
  standard: { connectionSlug: 'openrouter', models: ['@openrouter/openai/gpt-4o-mini'] },
  connections: [
    { slug: 'env', name: 'Umgebung (.env)', isActive: true, isStandard: false, grants: [] },
    {
      slug: 'openrouter',
      name: 'OpenRouter',
      isActive: true,
      isStandard: true,
      grants: [
        { id: 7, model: 'openai/gpt-5', erteiltVon: 'admin', erteiltAm: '2026-10-03T10:00:00Z' },
      ],
    },
  ],
};
const MATRIX = {
  standard: { connectionSlug: 'openrouter', models: ['@openrouter/openai/gpt-4o-mini'] },
  apps: [
    { id: 5, slug: 'listen', name: 'Listen', bestandteil: false },
    { id: 9, slug: 'wissen', name: 'Wissen', bestandteil: true },
  ],
  connections: [
    { slug: 'env', name: 'Umgebung (.env)', isActive: true, isStandard: false },
    { slug: 'openrouter', name: 'OpenRouter', isActive: true, isStandard: true },
  ],
  grants: [
    {
      id: 7,
      appId: 5,
      connectionSlug: 'openrouter',
      model: 'openai/gpt-5',
      erteiltVon: 'admin',
      erteiltAm: '2026-10-03T10:00:00Z',
    },
    {
      id: 8,
      appId: 9,
      connectionSlug: 'env',
      model: null,
      erteiltVon: 'admin',
      erteiltAm: '2026-10-03T10:00:00Z',
    },
  ],
};
const MODELLE = [
  { id: '@env/wissen-fragen', kind: 'setup', connection: 'Umgebung (.env)', connectionSlug: 'env' },
  {
    id: '@openrouter/openai/gpt-4o-mini',
    kind: 'model',
    connection: 'OpenRouter',
    connectionSlug: 'openrouter',
  },
];

let container: HTMLElement;
let root: Root;

async function zeige(element: ReturnType<typeof createElement>) {
  getMock.mockReset().mockImplementation((pfad: string) =>
    Promise.resolve({
      data: pfad.startsWith('/api/admin/ai/models')
        ? MODELLE
        : pfad === '/api/admin/llm-grants'
          ? MATRIX
          : pfad === '/api/apps'
            ? []
            : FREIGABEN,
    })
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
        createElement(ConfirmProvider, null, element)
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
const knopfMitLabel = (label: string) =>
  [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === label);

beforeEach(() => {
  postMock.mockReset().mockResolvedValue({ data: { id: 8 } });
  deleteMock.mockReset().mockResolvedValue({ data: {} });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('Datenzugriff der App: nur lesend', () => {
  it('zeigt die freie Standard-KI und je Verbindung die Freigaben — ohne einen Knopf, der schreibt', async () => {
    await zeige(createElement(LlmGrantsSection, { appId: 5 }));
    expect(getMock).toHaveBeenCalledWith('/api/admin/apps/5/llm-grants');
    expect(container.textContent).toContain('Default AI (free):');
    expect(container.textContent).toContain('@openrouter/openai/gpt-4o-mini');
    expect(container.textContent).toContain('openai/gpt-5');
    const zeile = (slug: string) =>
      [...container.querySelectorAll('tr')].find((tr) => tr.textContent?.includes(`@${slug}`));
    expect(zeile('openrouter')?.textContent).toContain('Default');
    expect(zeile('env')?.textContent).not.toContain('Default');
    expect(container.querySelectorAll('button, input, form')).toHaveLength(0);
    const weg = container.querySelector('[data-testid="llm-grants-matrix"]');
    expect(weg?.getAttribute('data-to')).toBe('/admin-global/ai-models');
    expect(weg?.getAttribute('data-tab')).toBe('grants');
  });
});

describe('Matrix der Instanz: KI-Modelle › Freigaben', () => {
  const zelle = (app: string, slug: string) =>
    container.querySelector(`[data-testid="llm-matrix-zelle-${app}-${slug}"]`);

  it('Zeilen = Apps, Spalten = Verbindungen; die Standard-KI steht im Kopf', async () => {
    await zeige(createElement(AdminLlmFreigaben));
    expect(getMock).toHaveBeenCalledWith('/api/admin/llm-grants');
    expect(container.querySelector('[data-testid="llm-matrix-standard"]')?.textContent).toContain(
      '@openrouter/openai/gpt-4o-mini'
    );
    expect(zelle('listen', 'openrouter')?.textContent).toContain('openai/gpt-5');
    expect(zelle('wissen', 'env')?.textContent).toContain('all models');
    expect(zelle('listen', 'env')?.textContent).not.toContain('all models');
  });

  it('gibt alle Modelle einer Verbindung frei (model = null) — über die Route der App', async () => {
    await zeige(createElement(AdminLlmFreigaben));
    await klick(zelle('listen', 'env')?.querySelector('button'));
    await klick(
      [...(zelle('listen', 'env')?.querySelectorAll('button') ?? [])].find(
        (b) => b.textContent === 'Grant all models'
      )
    );
    expect(postMock).toHaveBeenCalledWith('/api/admin/apps/5/llm-grants', {
      connectionSlug: 'env',
      model: null,
    });
  });

  it('ein Assistent (Core-Setup) ist im Vorschlag als solcher beschriftet, nicht als Modell (ADR 0462)', async () => {
    await zeige(createElement(AdminLlmFreigaben));
    await klick(zelle('listen', 'env')?.querySelector('button'));
    const vorschlag = container.querySelector('#llm-matrix-models-env option');
    expect(vorschlag?.getAttribute('value')).toBe('wissen-fragen');
    expect(vorschlag?.getAttribute('label')).toBe('Assistants (Core)');
  });

  it('entzieht erst nach der Rückfrage, die App und Verbindung nennt', async () => {
    await zeige(createElement(AdminLlmFreigaben));
    await klick(knopfMitLabel('Revoke openai/gpt-5'));
    expect(deleteMock).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Revoke the grant for “openai/gpt-5”');
    expect(document.body.textContent).toContain('in app “Listen”');
    const bestaetigen = [
      ...document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button'),
    ].find((b) => b.textContent === 'Revoke');
    await klick(bestaetigen);
    expect(deleteMock).toHaveBeenCalledWith('/api/admin/apps/5/llm-grants/7');
  });
});

describe('Modell-Auswahl', () => {
  it('in einer App: fragt die gefilterte Liste ab', async () => {
    await zeige(createElement(ModelSelect, { value: '', onChange: () => {}, appId: 5 }));
    expect(getMock).toHaveBeenCalledWith('/api/admin/ai/models?appId=5');
  });

  it('Bau-Agent: fragt die ungefilterte Liste ab', async () => {
    await zeige(
      createElement(ModelSelect, { value: '', onChange: () => {}, appId: 5, purpose: 'builder' })
    );
    expect(getMock).toHaveBeenCalledWith('/api/admin/ai/models?appId=5&purpose=builder');
  });

  it('ein gespeichertes, nicht angebotenes Modell bleibt sichtbar', async () => {
    await zeige(
      createElement(ModelSelect, {
        value: '@openrouter/openai/gpt-5',
        onChange: () => {},
        appId: 5,
      })
    );
    const select = container.querySelector('select') as HTMLSelectElement;
    expect(select.value).toBe('@openrouter/openai/gpt-5');
    expect(select.selectedOptions[0]?.textContent).toContain('not offered');
  });
});
