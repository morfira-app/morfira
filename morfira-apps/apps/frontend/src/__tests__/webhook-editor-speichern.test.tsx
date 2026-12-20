import { describe, it, expect, vi, beforeAll, afterEach, beforeEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Guard for ADR 0441, addendum M1 (b) and K3 — the real action editor:
 *
 * - A **saved, invalid** webhook declaration stays unchanged in the request after “Speichern” (save) of another
 *   field (the server leaves an unchanged one alone) — before, saving failed on it with an
 *   English schema message as a “Schritt-Fehler” (step error).
 * - A **changed**, invalid one is not saved; the message is the own, translated one.
 * - The check tick is honest: An invalid declaration is a problem, a missing one is not.
 *
 * Canvas, shell and side areas are stand-ins as in `editor-je-datensatz.test.tsx`; the
 * webhook area is a stand-in with a button that “types in” a declaration.
 */

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => () => Promise.resolve() }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
vi.mock('../features/admin/flow-builder/TestRunControl.js', () => ({ default: () => null }));
vi.mock('../features/admin/ConfigVersionsPanel.js', () => ({ ConfigVersionsPanel: () => null }));
vi.mock('../features/admin/ActionStepFields.js', () => ({ ActionStepFields: () => null }));
vi.mock('../features/admin/ActionManagerBar.js', () => ({ ActionManagerBar: () => null }));
vi.mock('../features/admin/ActionContractPanel.js', () => ({ ActionContractPanel: () => null }));
vi.mock('../features/admin/AiSuggestionsPanel.js', () => ({ default: () => null }));
vi.mock('../features/collab/PresenceBar.js', () => ({ default: () => null }));
vi.mock('../features/admin/flow-builder/FlowEditor.js', () => ({
  default: ({ renderGeneral }: { renderGeneral: ReactNode }) =>
    createElement('div', null, renderGeneral),
}));

const NEU_UNGUELTIG = {
  signature: { method: 'hmac_sha256', header: 'X-Sig', secretRef: 'klartext' },
};
vi.mock('../features/admin/WebhookPanel.js', () => ({
  WebhookPanel: ({
    onWebhookChange,
  }: {
    onWebhookChange: (next: Record<string, unknown> | undefined) => void;
  }) =>
    createElement(
      'button',
      { 'data-testid': 'webhook-tippen', onClick: () => onWebhookChange(NEU_UNGUELTIG) },
      'tippen'
    ),
}));

/** The shell: save button, error line and the problems as text. */
const huelle: { problems: Array<{ id: string }>; error: string } = { problems: [], error: '' };
vi.mock('../features/builder-shell/BuilderShellLayout.js', () => {
  const durch = ({ children }: { children?: ReactNode }) => createElement('div', null, children);
  return {
    default: ({
      children,
      onSave,
      problems,
      error,
    }: {
      children: ReactNode;
      onSave: () => void;
      problems?: Array<{ id: string }>;
      error?: string;
    }) => {
      huelle.problems = problems ?? [];
      huelle.error = error ?? '';
      return createElement(
        'div',
        null,
        createElement('button', { 'data-testid': 'speichern', onClick: onSave }, 'speichern'),
        children
      );
    },
    BuilderBody: durch,
    BuilderFullBleedPanel: durch,
    BuilderManagerColumn: durch,
    BuilderToolbarDivider: () => null,
    BuilderToolbarToggle: durch,
  };
});

const GESPEICHERT_UNGUELTIG = {
  signature: {
    method: 'hmac_sha256',
    header: 'X-Hub-Signature-256',
    secretRef: '${secret:db:HOOK}',
    toleranceSeconds: 7200,
  },
};
let geladeneConfig: Record<string, unknown> = {};
const geschickt: Array<Record<string, unknown>> = [];
vi.mock('../lib/api-client.js', () => ({
  api: {
    get: vi.fn((url: string) => {
      if (url === '/api/admin/actions/5') {
        return Promise.resolve({
          data: { id: 5, name: 'Eingang', description: 'alt', config: geladeneConfig },
        });
      }
      return Promise.resolve({ data: [] });
    }),
    put: vi.fn((_url: string, body: Record<string, unknown>) => {
      geschickt.push(body);
      return Promise.resolve({ data: {} });
    }),
    post: vi.fn(),
    delete: vi.fn(),
  },
}));

const { default: ActionBuilderShell } = await import('../features/admin/ActionBuilderShell.js');

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  geschickt.length = 0;
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
});

async function warte() {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function zeige(config: Record<string, unknown>) {
  geladeneConfig = config;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(ActionBuilderShell, { appId: 1, appSlug: 'app', actionId: 5 })
      )
    )
  );
  await warte();
}

const klick = async (testid: string) => {
  await act(async () => {
    (container!.querySelector(`[data-testid="${testid}"]`) as HTMLButtonElement).click();
  });
  await warte();
};

/** Change the description — the second text field in the “Allgemein” (general) form. */
async function beschreibung(text: string) {
  const feld = container!.querySelectorAll('input[type="text"]')[1] as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(feld, text);
    feld.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const GRAPH = { nodes: [{ id: 'start', type: 'start', position: { x: 0, y: 0 } }], edges: [] };

describe('Aktions-Editor mit gespeicherter, ungültiger Webhook-Deklaration', () => {
  it('zeigt sie als Problem und speichert andere Felder, ohne sie anzutasten', async () => {
    await zeige({ ...GRAPH, webhook: GESPEICHERT_UNGUELTIG });
    expect(huelle.problems.map((p) => p.id)).toContain('webhook-invalid');
    await beschreibung('neu');
    await klick('speichern');
    expect(huelle.error).toBe('');
    expect(geschickt).toHaveLength(1);
    expect(geschickt[0]!['description']).toBe('neu');
    expect((geschickt[0]!['config'] as Record<string, unknown>)['webhook']).toEqual(
      GESPEICHERT_UNGUELTIG
    );
  });

  it('eine geänderte, ungültige wird nicht gespeichert — mit eigener, übersetzter Meldung', async () => {
    await zeige({ ...GRAPH });
    expect(huelle.problems.map((p) => p.id)).not.toContain('webhook-invalid');
    await klick('webhook-tippen');
    expect(huelle.problems.map((p) => p.id)).toContain('webhook-invalid');
    await klick('speichern');
    expect(geschickt).toHaveLength(0);
    expect(huelle.error).toBe('actions.webhook.saveInvalid');
  });
});
