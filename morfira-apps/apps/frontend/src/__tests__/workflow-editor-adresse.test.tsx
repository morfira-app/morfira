import { describe, it, expect, vi, beforeAll, afterEach, beforeEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * The workflow editor without an app (ADR 0434, spike V2): It lives under `/admin-global/workflows` and
 * navigates only there — after saving a new workflow, when opening another one from the
 * list and on “Neuer Workflow” (new workflow). Until then every one of these jumps hung on `/$appSlug/admin/workflows`
 * and needed an app that has nothing to do with the workflow.
 *
 * The real `WorkflowBuilderShell` including `WorkflowManagerBar` is rendered; only canvas, shell and
 * test run are replaced by stand-ins — they do not navigate.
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

const gesendet: Array<{ url: string; body: unknown }> = [];
vi.mock('../lib/api-client.js', () => ({
  api: {
    get: vi.fn((url: string) => {
      if (url === '/api/apps') return Promise.resolve({ data: [] });
      if (url === '/api/admin/workflows')
        return Promise.resolve({
          data: [
            { id: 9, name: 'Kontaktpflege', trigger_type: 'manual', is_active: true },
            { id: 10, name: 'Folge', trigger_type: 'event', is_active: false },
          ],
        });
      return Promise.reject(new Error(`unerwartet: ${url}`));
    }),
    post: vi.fn((url: string, body: unknown) => {
      gesendet.push({ url, body });
      return Promise.resolve({ data: { id: 42 } });
    }),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

const { default: WorkflowBuilderShell } = await import('../features/admin/WorkflowBuilderShell.js');

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  navigiert.length = 0;
  gesendet.length = 0;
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

async function zeige() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      createElement(QueryClientProvider, { client: qc }, createElement(WorkflowBuilderShell))
    );
  });
  await warte();
}

const $ = (sel: string) => container!.querySelector(sel);

describe('Workflow-Editor unter /admin-global/workflows (ADR 0434)', () => {
  it('nach dem Speichern eines neuen Workflows: auf dessen app-lose Adresse', async () => {
    await zeige();
    const name = $('[data-testid="leinwand"] input[type="text"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(name, 'Mahnlauf');
      name.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      ($('[data-testid="speichern"]') as HTMLButtonElement).click();
    });
    await warte();
    expect(gesendet.map((g) => g.url)).toEqual(['/api/admin/workflows']);
    expect(navigiert).toEqual([
      { to: '/admin-global/workflows/$workflowId', params: { workflowId: '42' } },
    ]);
  });

  it('die Liste öffnet einen Workflow und „Neuer Workflow“ auf der app-losen Adresse', async () => {
    await zeige();
    const eintrag = [...container!.querySelectorAll('span')].find(
      (s) => s.textContent === 'Kontaktpflege'
    );
    await act(async () => {
      eintrag!.click();
    });
    await warte();
    expect(navigiert).toEqual([
      { to: '/admin-global/workflows/$workflowId', params: { workflowId: '9' } },
    ]);
    const neu = [...container!.querySelectorAll('button')].find(
      (b) => b.textContent === 'workflows.newWorkflow'
    );
    await act(async () => {
      neu!.click();
    });
    await warte();
    expect(navigiert.at(-1)).toEqual({ to: '/admin-global/workflows' });
  });
});

describe('Workflow-Liste: ausgeschaltet lesbar (ADR 0448)', () => {
  it('ein ausgeschalteter Workflow trägt das Kennzeichen, ein eingeschalteter nicht', async () => {
    await zeige();
    const marken = [...container!.querySelectorAll('[data-testid="workflow-ausgeschaltet"]')];
    expect(marken).toHaveLength(1);
    expect(marken[0]!.textContent).toBe('workflows.ausgeschaltet');
    expect(marken[0]!.closest('[class*="rounded-lg"]')?.textContent).toContain('Folge');
  });
});
