import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
import type { PageContextState } from '../features/page-context/page-context-state.js';

/**
 * Default values from URL parameters (finding F3 of the Core Console, 2026-09-17).
 *
 * The version view of templates, skills, agents and setups hung on a field with
 * `defaultValue: "${params.vid}"`. Without a parameter `${params.vid}` stood in the field, and after clicking
 * “Versionen” (sets `?vid=` without a rebuild) it stood there **still**. What is checked is therefore on the
 * rendered element: first empty, then it follows the parameter and reports to the dependents.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined }),
}));
vi.mock('../lib/api-client.js', () => ({ api: { post: vi.fn() } }));

const { withoutMissingParams } = await import('@morfira/builder-shared');
const { default: TextInputElement } =
  await import('../features/elements/input/TextInputElement.js');
const { default: DropdownElement } = await import('../features/elements/input/DropdownElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { usePageContext } = await import('../features/page-context/use-page-context.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');

describe('withoutMissingParams', () => {
  it('entfernt fehlende URL-Parameter, sonst nichts', () => {
    expect(withoutMissingParams('${params.vid}')).toBe('');
    expect(withoutMissingParams('Kunde ${params.k}')).toBe('Kunde ');
    // An unknown token of another origin stays standing: that is more likely a typo.
    expect(withoutMissingParams('${page.elements.tippfehler.value}')).toBe(
      '${page.elements.tippfehler.value}'
    );
    expect(withoutMissingParams('abc-123')).toBe('abc-123');
  });
});

let container: HTMLDivElement | undefined;
let root: Root | undefined;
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
  vi.useRealTimers();
});

function Greifer() {
  ctx = usePageContext();
  return null;
}

function render(element: PageElement, params: Record<string, string>) {
  const triggerReload = vi.fn();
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
        triggerReload,
        triggerReloadMany: vi.fn(),
        reloadAll: vi.fn(),
      },
      children: [
        createElement(Greifer, { key: 'g' }),
        createElement(element.element_type === 'dropdown' ? DropdownElement : TextInputElement, {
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
  return { triggerReload };
}

const feld = (config: Record<string, unknown>, type = 'input'): PageElement =>
  ({
    id: 3,
    app_id: 1,
    page_id: 1,
    element_type: type,
    ref_name: 'agents_vid',
    config,
    data_source: null,
    sort_order: 1,
    is_active: true,
  }) as unknown as PageElement;

const wert = () => (container!.querySelector('input, select') as HTMLInputElement).value;

describe('Eingabefeld mit Vorgabe aus URL-Parameter', () => {
  it('bleibt leer, wenn die Seite ohne Parameter geöffnet wird', () => {
    render(feld({ defaultValue: '${params.vid}' }), {});
    expect(wert()).toBe('');
    expect(ctx!.getTree().page.elements['agents_vid']?.value).toBe('');
  });

  it('übernimmt den Parameter beim Öffnen mit ?vid=', () => {
    render(feld({ defaultValue: '${params.vid}' }), { vid: 'a1' });
    expect(wert()).toBe('a1');
  });

  it('folgt einem neuen Parameter ohne Neuaufbau und lädt die Abhängigen', () => {
    vi.useFakeTimers();
    const { triggerReload } = render(feld({ defaultValue: '${params.vid}' }), {});
    act(() => ctx!.setParams({ vid: 'b2' }));
    expect(wert()).toBe('b2');
    expect(ctx!.getTree().page.elements['agents_vid']?.value).toBe('b2');
    act(() => vi.advanceTimersByTime(500));
    expect(triggerReload).toHaveBeenCalledWith('agents_vid', expect.anything());

    // Second click on “Versionen” of another row.
    act(() => ctx!.setParams({ vid: 'c3' }));
    expect(wert()).toBe('c3');
  });

  it('lässt eine Eingabe unberührt, wenn die Vorgabe nicht an Parametern hängt', () => {
    render(feld({ defaultValue: 'fest' }), {});
    const input = container!.querySelector('input') as HTMLInputElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'getippt');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => ctx!.setParams({ vid: 'x' }));
    expect(wert()).toBe('getippt');
  });

  it('gilt genauso für die Auswahl', () => {
    render(
      feld(
        {
          defaultValue: '${params.fenster}',
          staticData: [
            { value: '1h', label: '1 Stunde' },
            { value: '7d', label: '7 Tage' },
          ],
        },
        'dropdown'
      ),
      {}
    );
    expect(wert()).toBe('');
    act(() => ctx!.setParams({ fenster: '7d' }));
    expect(wert()).toBe('7d');
  });
});
