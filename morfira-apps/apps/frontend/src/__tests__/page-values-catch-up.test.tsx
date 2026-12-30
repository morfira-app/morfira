import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { createElement, act, useEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree } from '@morfira/types';
import { PageContextProvider } from '../features/page-context/PageContextProvider.js';
import { usePageContext } from '../features/page-context/use-page-context.js';
import {
  useElementOverride,
  useElementValue,
  useResolvedTemplate,
} from '../features/page-context/use-element-value.js';
import ElementTitle from '../features/elements/ElementTitle.js';

/**
 * Whoever reads a page value also gets what changed before they listened (ADR 0639).
 *
 * A component reads the tree while rendering and subscribes in its effect. The effect of a sibling
 * further up runs earlier — its registration reached nobody. On a freshly loaded page a detail
 * table therefore kept a "selection" that did not exist.
 */

const context = {
  params: {},
  page: {
    PAGE_ID: 1,
    PAGE_NAME: 'Test',
    PAGE_SLUG: 'test',
    // What the frame of a table publishes until the table itself has loaded: its first row.
    elements: { liste: { value: { name: 'Erste Zeile' }, _type: 'data' } },
  },
  user: { USERNAME: 'tester', DISPLAY_NAME: 'Tester', USER_ID: '1' },
  app: { APP_ID: 1, APP_NAME: 'Test' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(children: ReactNode): string {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(createElement(PageContextProvider, { initialContext: context, children })));
  return container.textContent ?? '';
}

/** Like the list above: it registers in its effect that nothing is selected. */
function ListAbove() {
  const ctx = usePageContext();
  useEffect(() => {
    ctx.register('liste', { value: null, _type: 'table' });
    ctx.setOverride('liste', { hidden: true });
  }, [ctx]);
  return null;
}

const TEMPLATE = '${page.elements.liste.value.name|nichts gewählt}';

function ReadsTemplate() {
  return createElement('p', null, useResolvedTemplate(TEMPLATE));
}
function ReadsValue() {
  const row = useElementValue('liste')?.value as { name: string } | null | undefined;
  return createElement('p', null, row?.name ?? 'nichts gewählt');
}
function ReadsOverride() {
  return createElement('p', null, useElementOverride('liste')?.hidden ? 'versteckt' : 'sichtbar');
}

describe('a reader catches up on changes from before its subscription', () => {
  it('a resolved template', () => {
    expect(
      render([createElement(ListAbove, { key: 1 }), createElement(ReadsTemplate, { key: 2 })])
    ).toBe('nichts gewählt');
  });

  it('a single element value', () => {
    expect(
      render([createElement(ListAbove, { key: 1 }), createElement(ReadsValue, { key: 2 })])
    ).toBe('nichts gewählt');
  });

  it('a rule override', () => {
    expect(
      render([createElement(ListAbove, { key: 1 }), createElement(ReadsOverride, { key: 2 })])
    ).toBe('versteckt');
  });

  it('a heading with a placeholder', () => {
    expect(
      render([
        createElement(ListAbove, { key: 1 }),
        createElement(ElementTitle, { key: 2, children: `Positionen: ${TEMPLATE}` }),
      ])
    ).toBe('Positionen: nichts gewählt');
  });

  it('without a change in between the first rendering stays', () => {
    let count = 0;
    function Counts() {
      count++;
      return createElement('p', null, useResolvedTemplate(TEMPLATE));
    }
    expect(render(createElement(Counts))).toBe('Erste Zeile');
    expect(count).toBe(1);
  });
});
