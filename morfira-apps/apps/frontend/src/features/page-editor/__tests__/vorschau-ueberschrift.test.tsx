import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * GUARD for ADR 0495: the editor preview shows the page heading
 * **once**. The renderer sets it itself (`meta.heading`, from look generation 2 also the page title);
 * for generation 1 it stood in front of it a second time in the preview.
 *
 * The renderer here is a stand-in that, like the real one, sets an `<h1>` for a stored `meta.heading` —
 * what is checked is what the preview itself adds.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'de' } }),
}));
vi.mock('../../../lib/api-client.js', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  ApiClientError: class extends Error {},
}));
vi.mock('../../page-viewer/PageRenderer.js', () => ({
  PageRenderer: () => createElement('h1', { 'data-testid': 'renderer-titel' }, 'Aufträge'),
}));

const { EditorPreview } = await import('../EditorPreview.js');
const { useEditorStore } = await import('../editor-store.js');
const { OptikGenerationBereich } = await import('../../shell/optik-generation.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root;
let container: HTMLElement;
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function zeige(generation: number) {
  useEditorStore.setState({
    appId: 5,
    pageSlug: 'auftraege',
    meta: { title: 'Aufträge', heading: 'Aufträge' },
    activeBreakpoint: 'default',
  } as never);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      createElement(OptikGenerationBereich, { generation, children: createElement(EditorPreview) })
    );
  });
}

describe('Editor-Vorschau: die Überschrift steht einmal (B7)', () => {
  for (const generation of [1, 2]) {
    it(`Generation ${generation}`, () => {
      zeige(generation);
      const titel = [...container.querySelectorAll('h1')].filter(
        (h) => h.textContent === 'Aufträge'
      );
      expect(titel).toHaveLength(1);
      expect(titel[0]!.getAttribute('data-testid')).toBe('renderer-titel');
    });
  }
});
