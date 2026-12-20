import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, vi, beforeAll, afterEach, beforeEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * One editor per record, and a description can be emptied (findings of 2026-11-11, found
 * while playing through saving a workflow in the browser).
 *
 * 1. “+ Neuer Workflow” (new workflow) from an open workflow only changes the address; the route does not rebuild
 *    the editor. Name and steps of the old workflow stayed under “Workflow anlegen” (create workflow)
 *    — whoever saved unknowingly created a copy. Each of the three editor shells (workflow,
 *    action, report) therefore gives its editor a key from the record's identifier.
 * 2. `description || undefined` dropped an emptied field from the request; the server skipped
 *    it, and the old text stayed despite “gespeichert” (saved). The editors now always send the field.
 *
 * The real `WorkflowBuilderShell` is rendered; canvas, shell and test run are dummies as in
 * `workflow-editor-adresse.test.tsx`. Action and report editors have the same form; for them
 * the last test checks the form in the source text (building them in the test would take many times the dummies).
 */

const ADMIN = resolve(dirname(fileURLToPath(import.meta.url)), '../features/admin');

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
vi.mock('../features/shared/ConfirmProvider.js', () => ({ useConfirm: () => async () => true }));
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
    }: {
      children: ReactNode;
      onSave: () => void;
      canSave: boolean;
    }) =>
      createElement(
        'div',
        null,
        createElement(
          'button',
          { 'data-testid': 'speichern', onClick: onSave, disabled: !canSave },
          'speichern'
        ),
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
vi.mock('../lib/api-client.js', () => ({
  api: {
    get: vi.fn((url: string) => {
      if (url === '/api/apps') return Promise.resolve({ data: [] });
      if (url === '/api/admin/workflows')
        return Promise.resolve({
          data: [{ id: 7, name: 'Mahnlauf', trigger_type: 'manual', is_active: true }],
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

describe('Ein Editor je Datensatz', () => {
  it('„Neuer Workflow“ aus einem geöffneten Workflow beginnt leer', async () => {
    await zeige(7);
    expect(felder().map((f) => f.value)).toEqual(['Mahnlauf', 'läuft montags']);

    await zeige(undefined);
    expect(felder().map((f) => f.value)).toEqual(['', '']);
    expect(
      (container!.querySelector('[data-testid="speichern"]') as HTMLButtonElement).disabled
    ).toBe(true);
  });

  it('ungespeicherte Eingaben eines Workflows wandern nicht in den nächsten', async () => {
    await zeige(undefined);
    await tippe(felder()[0]!, 'Entwurf');
    await zeige(7);
    expect(felder().map((f) => f.value)).toEqual(['Mahnlauf', 'läuft montags']);
  });

  it('Aktions- und Berichts-Editor tragen dieselbe Hülle mit Schlüssel', () => {
    const quelle = (datei: string) => readFileSync(resolve(ADMIN, datei), 'utf8');
    expect(quelle('WorkflowBuilderShell.tsx')).toMatch(
      /export default function WorkflowBuilderShell\(props: Props\) \{\s*return <WorkflowEditor key=\{/
    );
    expect(quelle('ActionBuilderShell.tsx')).toMatch(
      /export default function ActionBuilderShell\(props: Props\) \{\s*return <ActionEditor key=\{/
    );
    expect(quelle('ReportBuilderShell.tsx')).toMatch(
      /export default function ReportBuilderShell\(props: Props\) \{\s*return <ReportEditor key=\{/
    );
  });
});

describe('Eine Beschreibung lässt sich leeren', () => {
  it('das geleerte Feld reist als leerer Text mit', async () => {
    await zeige(7);
    await tippe(felder()[1]!, '');
    await act(async () => {
      (container!.querySelector('[data-testid="speichern"]') as HTMLButtonElement).click();
    });
    await warte();
    expect(geaendert.map((g) => g.url)).toEqual(['/api/admin/workflows/7']);
    expect(geaendert[0]!.body).toHaveProperty('description', '');
  });

  it('kein Editor lässt ein geleertes Feld mehr aus der Anfrage fallen', () => {
    for (const datei of [
      'WorkflowBuilderShell.tsx',
      'ActionBuilderShell.tsx',
      'ReportBuilderShell.tsx',
    ]) {
      const text = readFileSync(resolve(ADMIN, datei), 'utf8');
      expect(text, datei).not.toMatch(/description:\s*description\s*\|\|\s*undefined/);
    }
  });
});
