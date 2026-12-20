import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ComponentType, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
import type { ElementProps } from '../features/elements/registry.js';
import type { PageContextState } from '../features/page-context/page-context-state.js';

/**
 * Guard for ADR 0161: what the server prefills on first load is **exactly** what the element
 * registers in the browser.
 *
 * The server does not know the components; it calculates with `initialElementValue` from
 * `@morfira/builder-shared`. If a component deviates from it (another shape, another default, a
 * parameter that is not removed), the page loads with one value on opening and with the other after the first
 * input — the error from F10 in another form. That is why every component is rendered here
 * and its registration compared.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
vi.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: undefined }) }));
vi.mock('../lib/api-client.js', () => ({ api: { post: vi.fn(), get: vi.fn() } }));
vi.mock('../features/json-editor/JsonEditor.js', () => ({
  default: () => null,
  jsonError: () => null,
}));

const { ELEMENT_TYPES_WITH_INITIAL_VALUE, initialElementValue } =
  await import('@morfira/builder-shared');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { usePageContext } = await import('../features/page-context/use-page-context.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');

const komponenten: Record<string, ComponentType<ElementProps>> = {
  input: (await import('../features/elements/input/TextInputElement.js')).default,
  'number-input': (await import('../features/elements/input/NumberInputElement.js')).default,
  datepicker: (await import('../features/elements/input/DatePickerElement.js')).default,
  dropdown: (await import('../features/elements/input/DropdownElement.js')).default,
  toggle: (await import('../features/elements/input/ToggleElement.js')).default,
  'date-range': (await import('../features/elements/input/DateRangeElement.js')).default,
  'transfer-list': (await import('../features/elements/input/TransferListElement.js')).default,
  'json-field': (await import('../features/elements/json-field/JsonFieldElement.js')).default,
};

/** Per type, configurations that really demand the default: tokens, missing parameters, defaults. */
const faelle: [string, Record<string, unknown>, Record<string, string>][] = [
  ['input', { defaultValue: 'Kunde ${params.k}' }, { k: 'A' }],
  ['input', { defaultValue: '${params.vid}' }, {}],
  ['input', {}, {}],
  ['number-input', { defaultValue: '${params.menge}' }, { menge: '5' }],
  ['datepicker', { defaultValue: '${params.tag}' }, { tag: '2026-09-17' }],
  ['dropdown', { defaultValue: '24h', staticData: [{ value: '24h', label: '24 Stunden' }] }, {}],
  ['dropdown', { defaultValue: '${params.f}' }, {}],
  ['toggle', { defaultOn: true, onValue: 'ja', offValue: 'nein' }, {}],
  ['toggle', {}, {}],
  ['date-range', { defaultFrom: '${params.von}', defaultTo: '2026-12-31' }, { von: '2026-01-01' }],
  ['date-range', { defaultFrom: '${params.von}' }, {}],
  ['transfer-list', { defaultSelected: ['a', 'b'] }, {}],
  ['json-field', { defaultValue: '{"k": "${params.k}"}' }, { k: 'x' }],
];

let root: Root | undefined;
let container: HTMLDivElement | undefined;
let ctx: PageContextState | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  ctx = null;
});

function Greifer() {
  ctx = usePageContext();
  return null;
}

function render(type: string, config: Record<string, unknown>, params: Record<string, string>) {
  const element = {
    id: 1,
    app_id: 1,
    page_id: 1,
    element_type: type,
    ref_name: 'feld',
    config,
    data_source: null,
    sort_order: 1,
    is_active: true,
  } as unknown as PageElement;
  const tree: ReactElement = createElement(PageContextProvider, {
    initialContext: {
      params,
      page: { PAGE_ID: 1, PAGE_NAME: 'T', PAGE_SLUG: 't', elements: {} },
      user: {},
      app: { APP_ID: 1 },
      sys: {},
      flow: {},
    } as unknown as ContextTree,
    children: createElement(ReloadContext.Provider, {
      value: {
        liveData: {},
        reloadingIds: new Set<number>(),
        elementErrors: {},
        triggerReload: vi.fn(),
        triggerReloadMany: vi.fn(),
        reloadAll: vi.fn(),
      },
      children: [
        createElement(Greifer, { key: 'g' }),
        createElement(komponenten[type]!, {
          key: 'e',
          element,
          initialData: [],
          appId: 1,
          pageId: 1,
        }),
      ],
    }),
  });
  const div = document.createElement('div');
  document.body.appendChild(div);
  container = div;
  const r = createRoot(div);
  root = r;
  act(() => r.render(tree));
}

describe('Anfangswert im Browser = Vorbelegung auf dem Server', () => {
  it('jeder Typ mit Anfangswert wird hier auch gerendert', () => {
    expect(Object.keys(komponenten).sort()).toEqual([...ELEMENT_TYPES_WITH_INITIAL_VALUE].sort());
  });

  it.each(faelle)('%s mit %j (Parameter %j)', (type, config, params) => {
    render(type, config, params);
    const registriert = ctx!.getTree().page.elements['feld'];
    expect(registriert).toEqual(initialElementValue(type, config, (t) => ctx!.resolve(t)));
  });
});
