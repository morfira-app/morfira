import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
// Side-effect: initialize the global i18n instance so `useTranslation()` works in jsdom.
import '../lib/i18n.js';
import SqlResult from '../features/sql/SqlResult.js';
import type { SqlRunResult } from '../features/sql/use-sql-runner.js';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;

function mount(node: ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(node));
}

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const result: SqlRunResult = {
  columns: ['id', 'meta'],
  rows: [{ id: 122, meta: { theme: { accent: '#fff' }, foo: 'bar' } }],
  rowCount: 1,
  truncated: false,
};

describe('SqlResult — object cell popup (the "meta" column)', () => {
  it('renders the object cell as a JSON preview, not "[object Object]"', () => {
    mount(createElement(SqlResult, { result, error: null }));
    expect(container.textContent).not.toContain('[object Object]');
    // The compact in-cell preview is single-line JSON.
    expect(container.textContent).toContain('"foo":"bar"');
  });

  it('opens a popup with pretty-printed JSON when the object cell is clicked', () => {
    mount(createElement(SqlResult, { result, error: null }));

    // No detail popup before clicking.
    expect(container.querySelector('pre')).toBeNull();

    const cellButton = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('"foo":"bar"')
    );
    expect(cellButton).toBeTruthy();

    act(() => cellButton!.click());

    // The popup renders the value as indented, multi-line JSON.
    const pre = container.querySelector('pre');
    expect(pre).toBeTruthy();
    expect(pre!.textContent).toContain('"foo": "bar"'); // pretty form has a space after the colon
    expect(pre!.textContent).toContain('"accent": "#fff"');
    expect(pre!.textContent).toContain('\n'); // multi-line
  });
});
