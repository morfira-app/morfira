import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import EmptyState, { SourceFailedContext } from '../EmptyState.js';

/**
 * ADR 0277: An empty element with a failed source does **not** show its empty text. In the
 * roofer demo, under the error bar stood “Nichts zum Abrechnen – alles erledigt.” — an
 * error that looked like good news.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => () => undefined,
  useParams: () => ({}),
}));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement | undefined;
let root: Root | undefined;

function mount(node: ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  const r = createRoot(container);
  root = r;
  act(() => r.render(node));
  return container;
}

afterEach(() => {
  const r = root;
  if (r) act(() => r.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

const leer = () =>
  createElement(EmptyState, {
    reason: 'no-rows',
    message: 'Nichts zum Abrechnen – alles erledigt.',
  });

describe('EmptyState bei gescheiterter Quelle', () => {
  it('zeigt ohne Fehler den eigenen Leertext', () => {
    const c = mount(leer());
    expect(c.textContent).toContain('Nichts zum Abrechnen');
  });

  it('verschweigt den Leertext, wenn die Quelle gescheitert ist', () => {
    const c = mount(createElement(SourceFailedContext.Provider, { value: true }, leer()));
    expect(c.textContent).not.toContain('Nichts zum Abrechnen');
    expect(c.textContent).toContain('emptyState.failed.title');
    expect(c.textContent).toContain('emptyState.failed.hint');
  });

  it('gilt auch in der kompakten Form (KPI-Kachel)', () => {
    const c = mount(
      createElement(
        SourceFailedContext.Provider,
        { value: true },
        createElement(EmptyState, { reason: 'no-rows', message: 'Alles erledigt', compact: true })
      )
    );
    expect(c.textContent).toBe('emptyState.failed.title');
  });
});
