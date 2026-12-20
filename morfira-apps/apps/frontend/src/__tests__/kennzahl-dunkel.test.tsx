import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PageElement } from '@morfira/types';

import KpiElement from '../features/elements/kpi/KpiElement.js';
import MetricGroupElement from '../features/elements/metric-group/MetricGroupElement.js';
import type { ElementProps } from '../features/elements/registry.js';

/**
 * A metric without a threshold inherits the theme's text color (ADR 0348). Until 2026-10 `kpi`
 * and `metric-group` set `#111827` as an inline color — it overrode the dark variant, and the
 * number was dark on dark. Noticed in the walkthrough for Knowledge expansion M7 (care page);
 * the screenshots from M3 already showed it.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));

const element = (type: string, config: Record<string, unknown>): PageElement =>
  ({
    id: 7,
    app_id: 1,
    page_id: 1,
    element_type: type,
    ref_name: 'zahl',
    config,
    data_source: null,
    sort_order: 1,
    is_active: true,
  }) as unknown as PageElement;

let container: HTMLDivElement | undefined;
let root: Root | undefined;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

function render(component: (props: ElementProps) => unknown, props: Partial<ElementProps>) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(createElement(component as never, props as never)));
  return container;
}

/** The element that carries the number: the bold part. */
function zahl(c: HTMLElement): HTMLElement {
  return c.querySelector('.font-bold') as HTMLElement;
}

describe('Kennzahl im Dunkelmodus', () => {
  it('metric-group: ohne Schwelle keine Inline-Farbe, aber eine Dunkel-Variante', () => {
    const c = render(MetricGroupElement, {
      element: element('metric-group', { metrics: [{ label: 'Widersprüche', column: 'n' }] }),
      initialData: [{ n: 3 }],
    });
    expect(zahl(c).textContent).toBe('3');
    expect(zahl(c).style.color).toBe('');
    expect(zahl(c).className).toContain('dark:text-gray-100');
  });

  it('metric-group: eine getroffene Schwelle färbt weiter', () => {
    const c = render(MetricGroupElement, {
      element: element('metric-group', {
        metrics: [{ label: 'Offen', column: 'n', thresholds: [{ value: 1, color: '#dc2626' }] }],
      }),
      initialData: [{ n: 3 }],
    });
    expect(zahl(c).style.color).toBe('rgb(220, 38, 38)');
  });

  it('kpi: ohne Schwelle keine Inline-Farbe, aber eine Dunkel-Variante', () => {
    const c = render(KpiElement, {
      element: element('kpi', { label: 'Umsatz', valueColumn: 'value' }),
      initialData: [{ value: 42 }],
    });
    expect(zahl(c).style.color).toBe('');
    expect(zahl(c).className).toContain('dark:text-gray-100');
  });
});
