import { describe, it, expect, vi, beforeAll, afterEach, beforeEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * The workflow editor and polling (ADR 0445, correction K3/M2): “Eingeschaltet” (enabled) only travels
 * when the switch was moved (a stale tab would otherwise bring back a deleted workflow); a new
 * workflow with polling starts out switched off; if saving invalidates the state, the editor asks
 * with the warning of “Stand zurücksetzen” (reset state) and only then saves with
 * `resetPollState`. Harness as in `editor-je-datensatz.test.tsx`.
 */

const navigiert: unknown[] = [];
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => (ziel: unknown) => {
    navigiert.push(ziel);
    return Promise.resolve();
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const confirmMock = vi.fn(async () => true);
vi.mock('../features/shared/ConfirmProvider.js', () => ({ useConfirm: () => confirmMock }));
vi.mock('../features/admin/flow-builder/validate-graph.js', () => ({
  firstConfigIssue: () => null,
}));
vi.mock('../features/admin/flow-builder/TestRunControl.js', () => ({ default: () => null }));
vi.mock('../features/admin/ConfigVersionsPanel.js', () => ({ ConfigVersionsPanel: () => null }));
vi.mock('../features/admin/WorkflowStepFields.js', () => ({ WorkflowStepFields: () => null }));
/** The canvas: shows only the “Allgemein” (general) form (name, trigger). */
vi.mock('../features/admin/flow-builder/FlowEditor.js', () => ({
  default: ({ renderGeneral }: { renderGeneral: ReactNode }) =>
    createElement('div', { 'data-testid': 'leinwand' }, renderGeneral),
}));
/** The shell: a save button and the content. */
vi.mock('../features/builder-shell/BuilderShellLayout.js', () => {
  const durch = ({ children }: { children?: ReactNode }) => createElement('div', null, children);
  return {
    default: ({
      children,
      onSave,
      canSave,
      error,
    }: {
      children: ReactNode;
      onSave: () => void;
      canSave: boolean;
      error?: string;
    }) =>
      createElement(
        'div',
        null,
        createElement(
          'button',
          { 'data-testid': 'speichern', onClick: onSave, disabled: !canSave },
          'speichern'
        ),
        error ? createElement('p', { 'data-testid': 'fehler' }, error) : null,
        children
      ),
    BuilderBody: durch,
    BuilderFullBleedPanel: durch,
    BuilderManagerColumn: durch,
    BuilderToolbarDivider: () => null,
    BuilderToolbarToggle: durch,
  };
});

const geaendert: Array<{ url: string; body: Record<string, unknown> }> = [];
class ApiClientError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly details?: unknown
  ) {
    super(message);
  }
}
let putFehler: ApiClientError | null = null;
vi.mock('../lib/api-client.js', () => ({
  ApiClientError,
  api: {
    get: vi.fn((url: string) => {
      if (url === '/api/apps') return Promise.resolve({ data: [] });
      if (url === '/api/admin/workflows')
        return Promise.resolve({
          data: [{ id: 7, name: 'Mahnlauf', trigger_type: 'manual', is_active: true }],
        });
      if (url === '/api/admin/workflows/8/abfrage')
        return Promise.resolve({ data: { stand: null, abrufe: [], angelegt: 0 } });
      if (url.includes('/http-connectors')) return Promise.resolve({ data: [] });
      if (url === '/api/admin/workflows/8')
        return Promise.resolve({
          data: {
            id: 8,
            name: 'Tickets',
            description: '',
            trigger_type: 'poll',
            trigger_config: {
              httpConnectorId: 4,
              operation: 'suche',
              state: { kind: 'seen_ids', idField: 'id' },
            },
            config: {
              nodes: [{ id: 'start', type: 'start', position: { x: 0, y: 0 } }],
              edges: [],
            },
            is_active: true,
            subscriptions: [],
          },
        });
      if (url === '/api/admin/workflows/7')
        return Promise.resolve({
          data: {
            id: 7,
            name: 'Mahnlauf',
            description: 'läuft montags',
            trigger_type: 'manual',
            trigger_config: {},
            config: {
              nodes: [{ id: 'start', type: 'start', position: { x: 0, y: 0 } }],
              edges: [],
            },
            is_active: true,
            subscriptions: [],
          },
        });
      return Promise.reject(new Error(`unerwartet: ${url}`));
    }),
    post: vi.fn(),
    put: vi.fn((url: string, body: Record<string, unknown>) => {
      geaendert.push({ url, body });
      if (putFehler && !body['resetPollState']) return Promise.reject(putFehler);
      return Promise.resolve({ data: {} });
    }),
    delete: vi.fn(),
  },
}));

const { default: WorkflowBuilderShell } = await import('../features/admin/WorkflowBuilderShell.js');

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let qc: QueryClient;

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  navigiert.length = 0;
  geaendert.length = 0;
  putFehler = null;
  confirmMock.mockClear();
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

/** Renders the editor into the same root — a second call is the address change without a rebuild. */
async function zeige(workflowId?: number) {
  if (!root) {
    qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => {
    root!.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(WorkflowBuilderShell, workflowId !== undefined ? { workflowId } : {})
      )
    );
  });
  await warte();
}

const felder = () =>
  [
    ...container!.querySelectorAll('[data-testid="leinwand"] input[type="text"]'),
  ] as HTMLInputElement[];

async function tippe(feld: HTMLInputElement, wert: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(feld, wert);
    feld.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const checkbox = () =>
  container!.querySelector('[data-testid="leinwand"] input[type="checkbox"]') as HTMLInputElement;
async function klicke(el: HTMLElement) {
  await act(async () => el.click());
  await warte();
}
const speichern = () =>
  klicke(container!.querySelector('[data-testid="speichern"]') as HTMLButtonElement);

describe('Schalter „Eingeschaltet“ (K3)', () => {
  it('reist nicht mit, solange er nicht bewegt wurde', async () => {
    await zeige(7);
    await tippe(felder()[1]!, 'neu');
    await speichern();
    expect(geaendert).toHaveLength(1);
    expect(geaendert[0]!.body).not.toHaveProperty('isActive');
  });

  it('bewegt: reist mit', async () => {
    await zeige(7);
    expect(checkbox().checked).toBe(true);
    await klicke(checkbox());
    await speichern();
    expect(geaendert[0]!.body).toHaveProperty('isActive', false);
  });

  it('ein neuer Workflow mit Abruf im Takt steht ausgeschaltet da, mit Hinweis', async () => {
    await zeige(undefined);
    const auswahl = container!.querySelector(
      '[data-testid="leinwand"] select'
    ) as HTMLSelectElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(
        auswahl,
        'poll'
      );
      auswahl.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await warte();
    expect(checkbox().checked).toBe(false);
    expect(container!.textContent).toContain('workflows.poll.newInactive');
  });
});

describe('Ein Speichern, das den Stand entwertet (M2)', () => {
  it('fragt nach und speichert danach mit resetPollState', async () => {
    putFehler = new ApiClientError('reset', 'POLL_STATE_RESET_REQUIRED', {
      grund: 'stand_zuruecksetzen',
    });
    await zeige(8);
    await tippe(felder()[1]!, 'neu');
    await speichern();
    expect(confirmMock).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'workflows.poll.resetOnSaveText' })
    );
    expect(geaendert.map((g) => g.body['resetPollState'] ?? false)).toEqual([false, true]);
  });

  it('läuft beim Zurücksetzen gerade ein Abruf, steht der Grund in der Sprache der Oberfläche (K-d)', async () => {
    putFehler = new ApiClientError('A poll of this workflow is running right now', 'CONFLICT', {
      grund: 'abfrage_laeuft',
    });
    await zeige(8);
    await tippe(felder()[1]!, 'neu');
    await speichern();
    expect(container!.textContent).toContain('workflows.poll.conflict.abfrage_laeuft');
    expect(container!.textContent).not.toContain('A poll of this workflow is running');
  });

  it('ohne Zustimmung wird nicht zurückgesetzt', async () => {
    putFehler = new ApiClientError('reset', 'POLL_STATE_RESET_REQUIRED');
    confirmMock.mockResolvedValueOnce(false);
    await zeige(8);
    await tippe(felder()[1]!, 'neu');
    await speichern();
    expect(geaendert).toHaveLength(1);
  });
});
