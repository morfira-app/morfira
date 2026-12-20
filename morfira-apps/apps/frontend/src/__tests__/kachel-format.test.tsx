import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PageElement } from '@morfira/types';

import KpiElement from '../features/elements/kpi/KpiElement.js';
import type { ElementProps } from '../features/elements/registry.js';

/**
 * ADR 0496 (follow-up App-Optik C2): the tile takes a cell format like the table and the metrics
 * of the key-figures group. Before, it showed money only as “12.341” (with `suffix: " €"` without cents); without a
 * format it stays as it was.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));

const element = (config: Record<string, unknown>): PageElement =>
  ({
    id: 7,
    app_id: 1,
    page_id: 1,
    element_type: 'kpi',
    ref_name: 'umsatz',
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

function wert(config: Record<string, unknown>, zeile: Record<string, unknown>): string {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const props = { element: element(config), initialData: [zeile] } as unknown as ElementProps;
  act(() => root!.render(createElement(KpiElement as never, props as never)));
  return (container.querySelector('.font-bold')?.textContent ?? '').replace(/\s/g, ' ');
}

describe('Kachel mit Format', () => {
  it('Geld: Währung und Cent in der Schreibweise der Sprache', () => {
    expect(
      wert({ label: 'Umsatz', valueColumn: 'v', formatter: { type: 'money' } }, { v: 12340.5 })
    ).toBe('12.340,50 €');
  });

  it('Geld ohne Cent über precision, andere Währung über currency', () => {
    expect(
      wert(
        {
          label: 'Umsatz',
          valueColumn: 'v',
          formatter: { type: 'money', params: { precision: 0, currency: 'CHF' } },
        },
        { v: 12340.5 }
      )
    ).toBe('12.341 CHF');
  });

  it('Prozent: ein Anteil wird zu Prozent', () => {
    expect(
      wert({ label: 'Quote', valueColumn: 'v', formatter: { type: 'percent' } }, { v: 0.42 })
    ).toBe('42,0 %');
  });

  it('ohne Format — und mit leerem Typ aus dem Editor — bleibt die Zahl wie bisher', () => {
    expect(wert({ label: 'Umsatz', valueColumn: 'v', suffix: ' €' }, { v: 12340.5 })).toBe(
      '12.341 €'
    );
    expect(
      wert({ label: 'Umsatz', valueColumn: 'v', formatter: { type: '' } }, { v: 12340.5 })
    ).toBe('12.341');
  });
});
