import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * A setting says what its default is, what it counts in — and how to get back.
 *
 * So far the editor showed key, description, type and value. Whoever had set `log_retention_days` to 7
 * learned nowhere that 90 was intended: a one-way street. And whether
 * `agent_cache_ttl_s` counts in seconds or minutes was only in the name.
 *
 * With 76 settings, grouping is added — an unstructured list is a ribbon without
 * a hold.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts && 'wert' in opts ? `Standard: ${String(opts['wert'])}` : key,
    i18n: { language: 'de' },
  }),
}));
const postMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { post: postMock, get: vi.fn() },
  ApiClientError: class ApiClientError extends Error {},
}));

const { default: PropertyGridElement } =
  await import('../features/elements/property-grid/PropertyGridElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');

const context = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: {} },
  user: { USERNAME: 'tester', DISPLAY_NAME: 'Tester', USER_ID: '1' },
  app: { APP_ID: 1, APP_NAME: 'Test' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

const ZEILEN = [
  {
    key: 'log_retention_days',
    value: '7',
    value_type: 'int',
    description: 'Aufbewahrung in Tagen',
    category: 'logging',
    default_value: '90',
    unit: 'Tage',
  },
  {
    key: 'agent_max_depth',
    value: '5',
    value_type: 'int',
    description: 'Maximale Tiefe',
    category: 'agents',
    default_value: '5',
    unit: '',
  },
];

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function rendere(config: Record<string, unknown>): HTMLDivElement {
  const element = {
    id: 3,
    app_id: 1,
    page_id: 1,
    element_type: 'property-grid',
    ref_name: 'grid',
    config,
    data_source: { type: 'api' },
    sort_order: 1,
    is_active: true,
  } as unknown as PageElement;
  const tree: ReactElement = createElement(PageContextProvider, {
    initialContext: context,
    children: createElement(ReloadContext.Provider, {
      value: {
        liveData: {},
        reloadingIds: new Set<number>(),
        elementErrors: {},
        triggerReload: vi.fn(),
        triggerReloadMany: vi.fn(),
        reloadAll: vi.fn(),
      },
      children: createElement(PropertyGridElement, {
        element,
        initialData: ZEILEN,
        appId: 1,
        pageId: 1,
      }),
    }),
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(tree));
  return container;
}

const BASIS = { keyField: 'key', valueField: 'value', typeField: 'value_type' };

describe('Einstellungs-Editor: Standard, Einheit, Gruppen', () => {
  it('zeigt den Standard und bietet Zurücksetzen, wenn der Wert abweicht', () => {
    const c = rendere({ ...BASIS, defaultField: 'default_value' });
    expect(c.textContent).toContain('Standard: 90');
    const zuruecksetzen = [...c.querySelectorAll('button')].filter(
      (b) => b.textContent === 'propertyGrid.reset'
    );
    // Only on the deviating row — on the other the value is the default.
    expect(zuruecksetzen).toHaveLength(1);
  });

  it('setzt auf den Standard zurück, ohne zu speichern', () => {
    const c = rendere({ ...BASIS, defaultField: 'default_value' });
    const knopf = [...c.querySelectorAll('button')].find(
      (b) => b.textContent === 'propertyGrid.reset'
    );
    act(() => {
      knopf!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const feld = c.querySelector('input[type="number"]') as HTMLInputElement;
    expect(feld.value).toBe('90');
    // The button disappears because the value is now the default.
    expect(
      [...c.querySelectorAll('button')].filter((b) => b.textContent === 'propertyGrid.reset')
    ).toHaveLength(0);
  });

  it('sagt eine Ablehnung der Datenbank in der Sprache der Oberfläche (ADR 0641)', async () => {
    postMock.mockResolvedValue({
      data: {
        status: 'error',
        error: 'the database rejected the statement (SQLSTATE 42883)',
        errorInfo: { art: 'database', teile: { state: '42883' } },
      },
    });
    const c = rendere({ ...BASIS, defaultField: 'default_value', saveActionId: 4 });
    const klick = (text: string) =>
      act(async () =>
        [...c.querySelectorAll('button')].find((b) => b.textContent === text)!.click()
      );
    await klick('propertyGrid.reset');
    await klick('propertyGrid.save');
    expect(c.textContent).toContain('stepFail.database');
    expect(c.textContent).not.toContain('SQLSTATE');
  });

  it('zeigt die Einheit, wo es eine gibt', () => {
    const c = rendere({ ...BASIS, unitField: 'unit' });
    expect(c.textContent).toContain('Tage');
  });

  it('gruppiert nach dem angegebenen Feld', () => {
    const c = rendere({ ...BASIS, groupField: 'category' });
    expect(c.textContent).toContain('logging');
    expect(c.textContent).toContain('agents');
  });

  it('ohne Gruppenfeld bleibt es eine Liste ohne Überschriften', () => {
    const c = rendere(BASIS);
    expect(c.textContent).not.toContain('logging');
  });
});
