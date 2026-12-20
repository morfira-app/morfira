import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { UiRule } from '@morfira/types';

/**
 * ADR 0473: The “Regeln” (rules) tab on the element showed all rules of the page, although its header names the
 * element. Now it shows the rules that name the element — the page view stays.
 */
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, p?: Record<string, unknown>) => (p ? `${key}:${JSON.stringify(p)}` : key),
    i18n: { language: 'de' },
  }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

const regeln: UiRule[] = [
  {
    name: 'Filme laden',
    trigger: { type: 'value_change', sourceRef: 'suche' },
    conditions: [],
    actions: [{ type: 'reload_data', targetRef: 'filme' }],
  },
  {
    name: 'Knopf zeigen',
    trigger: { type: 'page_load' },
    conditions: [{ sourceRef: 'rolle', operator: '==', value: 'admin' }],
    actions: [{ type: 'show', targetRef: 'knopf' }],
  },
  {
    name: 'Titel übernehmen',
    trigger: { type: 'value_change', sourceRef: 'filme' },
    conditions: [],
    actions: [
      {
        type: 'set_value',
        targetRef: 'titel',
        params: { value: '${page.elements.filme.value.titel}' },
      },
    ],
  },
];

const put = vi.fn(async () => ({}));
vi.mock('../lib/api-client.js', () => ({
  api: {
    get: vi.fn(async () => ({
      data: regeln.map((rule, i) => ({ id: i + 1, rule, sort_order: i })),
    })),
    put: (...a: unknown[]) => put(...(a as [])),
  },
  ApiClientError: class extends Error {},
}));

const { UiRuleEditor } = await import('../features/page-editor/UiRuleEditor.js');
const { useEditorStore } = await import('../features/page-editor/editor-store.js');

let container: HTMLDivElement;
let root: Root;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  put.mockClear();
});

async function zeige(props: { elementRef?: string | null }) {
  useEditorStore.setState({ pageId: 7 });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      createElement(QueryClientProvider, {
        client,
        children: createElement(UiRuleEditor as never, props),
      })
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const zeilen = () =>
  [...container.querySelectorAll('[data-testid="regel-zeile"]')].map((z) => z.textContent ?? '');
const knopf = (text: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent === text)!;

describe('Reiter „Regeln“ am Element', () => {
  it('zeigt nur die Regeln, die das Element nennen, mit ihren Fundstellen', async () => {
    await zeige({ elementRef: 'filme' });
    const z = zeilen();
    expect(z).toHaveLength(2);
    expect(z[0]).toContain('Filme laden');
    expect(z[0]).toContain('editor.rules.roleAction');
    expect(z[1]).toContain('Titel übernehmen');
    expect(z[1]).toContain('editor.rules.roleTrigger · editor.rules.roleToken');
    // The trigger is shown translated, not as the key `value_change`.
    expect(z[1]).toContain('editor.rules.triggerValueChange');
    expect(z.join()).not.toContain('Knopf zeigen');
  });

  it('schaltet auf alle Regeln der Seite um und zurück', async () => {
    await zeige({ elementRef: 'filme' });
    expect(container.textContent).toContain('editor.rules.scopeElement:{"ref":"filme"}');
    const um = container.querySelector<HTMLButtonElement>('[data-testid="regeln-umschalten"]')!;
    expect(um.textContent).toBe('editor.rules.showAll:{"count":3}');
    await act(async () => um.click());
    expect(zeilen()).toHaveLength(3);
    // Both notice texts insert the ref — without a parameter “{{ref}}” would appear literally.
    expect(container.textContent).toContain('editor.rules.scopeAll:{"ref":"filme"}');
    await act(async () => um.click());
    expect(zeilen()).toHaveLength(2);
  });

  it('sagt es, wenn keine Regel das Element nennt', async () => {
    await zeige({ elementRef: 'leer' });
    expect(zeilen()).toHaveLength(0);
    expect(container.textContent).toContain('editor.rules.noRulesForElement:{"ref":"leer"}');
  });

  it('ohne Referenznamen: Hinweis und alle Regeln', async () => {
    await zeige({ elementRef: null });
    expect(zeilen()).toHaveLength(3);
    expect(container.textContent).toContain('editor.rules.elementNoRef');
    expect(container.querySelector('[data-testid="regeln-umschalten"]')).toBeNull();
  });

  it('Gut-Fall: die Seitenansicht bleibt ungefiltert und ohne Hinweis', async () => {
    await zeige({});
    expect(zeilen()).toHaveLength(3);
    expect(container.querySelector('[data-testid="regeln-element-bezug"]')).toBeNull();
  });

  it('eine neue Regel beginnt mit dem Element als Auslöser', async () => {
    await zeige({ elementRef: 'filme' });
    await act(async () => knopf('editor.rules.add').click());
    const ref = container.querySelector<HTMLInputElement>(
      'input[placeholder="editor.rules.refPlaceholder"]'
    )!;
    expect(ref.value).toBe('filme');
  });

  it('nennt eine gespeicherte Regel das Element nicht, wechselt die Liste auf alle Regeln', async () => {
    await zeige({ elementRef: 'filme' });
    await act(async () => knopf('editor.rules.add').click());
    const ref = container.querySelector<HTMLInputElement>(
      'input[placeholder="editor.rules.refPlaceholder"]'
    )!;
    // React-controlled field: value via the native setter, then an input event.
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(ref, '');
      ref.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => knopf('common.save').click());
    expect(put).toHaveBeenCalledTimes(1);
    const um = container.querySelector<HTMLButtonElement>('[data-testid="regeln-umschalten"]')!;
    expect(um.textContent).toBe('editor.rules.showElementOnly:{"ref":"filme"}');
  });
});
