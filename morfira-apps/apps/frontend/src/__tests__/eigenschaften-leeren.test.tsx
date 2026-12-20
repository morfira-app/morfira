import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ConfigSchemaField } from '@morfira/types';

/**
 * What is removed in the properties panel via ✕ stays removed.
 *
 * The panel additionally held every value in react-hook-form. Its `useController` returns the **original**
 * state for `undefined` — whoever deleted the last header action or deselected “Zeilen-Klick” (row click)
 * saw the entry again immediately, and the next change wrote it back. What is checked
 * is therefore the behavior in a shell that holds the configuration like the editor store and
 * returns every change — not a helper function.
 */

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({
    t: (key: string, opts?: { defaultValue?: string }) => opts?.defaultValue || key,
    i18n: { language: 'de' },
  }),
}));

const SCHEMA: ConfigSchemaField[] = [
  {
    field_key: 'options.pagination',
    sort_order: 4030,
    definition: {
      type: 'boolean',
      label: 'Paginierung',
      group: 'Ordnung',
      rank: 'normal',
      defaultValue: true,
    },
  },
  {
    field_key: 'options.pageSize',
    sort_order: 4040,
    definition: {
      type: 'number',
      label: 'Einträge pro Seite',
      group: 'Ordnung',
      rank: 'normal',
      dependsOn: { field: 'options.pagination', value: true },
    },
  },
  {
    field_key: 'options.headerActions',
    sort_order: 5030,
    definition: {
      type: 'table-actions',
      label: 'Kopf-Aktionen',
      group: 'Verhalten',
      rank: 'normal',
    },
  },
  {
    field_key: 'options.onRowClick',
    sort_order: 5050,
    definition: {
      type: 'table-row-click',
      label: 'Zeilen-Klick',
      group: 'Verhalten',
      rank: 'normal',
    },
  },
] as unknown as ConfigSchemaField[];

vi.mock('../features/page-editor/hooks/use-config-schema.js', () => ({
  useConfigSchema: () => ({ data: SCHEMA, isLoading: false }),
}));
vi.mock('../features/page-editor/table-config/use-table-config.js', () => ({
  useAppActions: () => ({ actions: [], isLoading: false }),
  useTableCollection: () => '',
  useTableColumns: () => [],
  useCheckedColumns: () => [],
  useCollectionSchema: () => undefined,
  useHasSaveAction: () => false,
}));
vi.mock('../lib/api-client.js', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

const { ConfigForm } = await import('../features/page-editor/ConfigForm.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.setItem('morfira.configForm.mode', 'all');
});

let container: HTMLElement;
let root: Root;
let latest: Record<string, unknown> = {};

/** Holds the configuration like the editor store: patch on the top level, re-render. */
function Huelle({ start }: { start: Record<string, unknown> }) {
  const [config, setConfig] = useState(start);
  latest = config;
  return createElement(ConfigForm, {
    elementType: 'table',
    config,
    onChange: (patch: Record<string, unknown>) => setConfig((c) => ({ ...c, ...patch })),
  });
}

function mount(start: Record<string, unknown>) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(createElement(Huelle, { start })));
}

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const options = () => (latest['options'] ?? {}) as Record<string, unknown>;

describe('Eigenschaften-Panel: Entfernen wirkt', () => {
  it('die letzte Kopf-Aktion verschwindet per ✕ — aus der Anzeige und aus der Konfiguration', () => {
    mount({ options: { headerActions: [{ type: 'navigate', label: 'Öffnen', url: '/x' }] } });
    expect(container.textContent).toContain('Öffnen');

    const loeschen = container.querySelector<HTMLButtonElement>(
      'button[aria-label="common.delete"]'
    );
    expect(loeschen).not.toBeNull();
    act(() => loeschen!.click());

    expect(options()['headerActions']).toBeUndefined();
    expect(container.textContent).not.toContain('Öffnen');
  });

  it('abgewählter Zeilen-Klick bleibt abgewählt', () => {
    mount({ options: { onRowClick: { type: 'navigate', url: '/detail' } } });
    const schalter = () =>
      [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((el) =>
        el.parentElement?.textContent?.includes('tableActions.rowClickEnable')
      );
    expect(schalter()?.checked).toBe(true);

    act(() => schalter()!.click());

    expect(options()['onRowClick']).toBeUndefined();
    expect(schalter()?.checked).toBe(false);
  });

  it('eine neue Aktion nach dem Löschen bringt die gelöschte nicht zurück', () => {
    mount({ options: { headerActions: [{ type: 'navigate', label: 'Alt', url: '/x' }] } });
    act(() =>
      container.querySelector<HTMLButtonElement>('button[aria-label="common.delete"]')!.click()
    );
    const hinzufuegen = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'tableActions.add'
    );
    act(() => hinzufuegen!.click());

    const actions = options()['headerActions'] as unknown[];
    expect(actions).toHaveLength(1);
    expect(JSON.stringify(actions)).not.toContain('Alt');
  });

  it('Sichtbarkeit rechnet mit Vorgaben: „Einträge pro Seite" steht da, ohne dass Paginierung gesetzt ist', () => {
    mount({});
    expect(container.textContent).toContain('Einträge pro Seite');

    const paginierung = container.querySelector<HTMLButtonElement>(
      '[data-testid="cfg-options.pagination"]'
    );
    act(() => paginierung!.click());

    expect(options()['pagination']).toBe(false);
    expect(container.textContent).not.toContain('Einträge pro Seite');
  });
});
