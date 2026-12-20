import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * Move into another area (ADR 0506): first comes the preview, and only with it can
 * you move; saving happens beforehand; what points into nothing stands there.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const postMock = vi.fn();
vi.mock('../../../../lib/api-client.js', () => ({
  api: { get: vi.fn(), post: postMock, put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  ApiClientError: class extends Error {},
}));

const { default: NotebookMoveCollection } = await import('../NotebookMoveCollection.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;
const flush = vi.fn();
const onMoved = vi.fn();
const BERICHT = {
  from: 'wissen',
  to: 'projekte',
  folder: 'Kunden',
  incomingLeft: [{ id: 'x', title: 'Leser' }],
  incomingElsewhere: 0,
  outgoingUnresolved: ['Ziegel'],
  attachmentsMoved: null,
};

async function warte() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(async () => {
  postMock.mockReset().mockResolvedValue({ data: BERICHT });
  flush.mockReset().mockResolvedValue(undefined);
  onMoved.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(NotebookMoveCollection, {
        nbRef: { appId: 3, pageId: 9, elementId: 5 },
        note: { id: 'n1', title: 'Dach' },
        targets: ['projekte', 'archiv'],
        beforeRun: flush,
        onMoved,
        onClose: vi.fn(),
      })
    );
  });
  await warte();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('In anderen Bereich verschieben', () => {
  it('fragt zuerst die Vorschau für das erste Ziel und zeigt, was ins Leere zeigt', () => {
    expect(postMock).toHaveBeenCalledWith(
      '/api/apps/3/knowledge/notebook/notes/n1/move-collection',
      { pageId: 9, elementId: 5, collection: 'projekte', preview: true }
    );
    const bericht = container.querySelector('[data-testid="notebook-move-report"]');
    expect(bericht?.textContent).toContain('notebook.moveAreaOutgoing');
    expect(bericht?.textContent).toContain('notebook.moveAreaIncoming');
  });

  it('verschiebt nach dem Speichern — ohne Vorschau-Schalter und mit dem gewählten Ordner', async () => {
    const ordner = container.querySelector('input')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(ordner, 'Archiv/2026');
      ordner.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await warte();
    postMock.mockClear();
    await act(async () => {
      (container.querySelector('[data-testid="notebook-move-run"]') as HTMLElement).click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(flush).toHaveBeenCalled();
    expect(postMock).toHaveBeenCalledWith(
      '/api/apps/3/knowledge/notebook/notes/n1/move-collection',
      { pageId: 9, elementId: 5, collection: 'projekte', folder: 'Archiv/2026' }
    );
    expect(onMoved).toHaveBeenCalled();
    expect(container.querySelector('[data-testid="notebook-move-done"]')).not.toBeNull();
  });
});
