import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { AdminPageResponse } from '@morfira/types';

vi.mock('../../../lib/api-client.js', () => ({ api: { put: vi.fn() } }));

const { useEditorStore } = await import('../editor-store.js');

/**
 * Undo/redo in the page builder (README limitation, fixed 2026-12):
 * - Ctrl+Z right after opening a page brought back the page that was open before;
 * - “Redo” never became available, because every set() — also `isDirty` after an undo — was
 *   recorded and emptied the redo list.
 */

const page = (id: number, title: string): AdminPageResponse =>
  ({
    page: {
      id,
      app_id: 7,
      slug: `p${id}`,
      parent_id: null,
      meta: { title, pageType: 'standard' },
      is_active: true,
      sort_order: 0,
      updated_at: '2026-12-16T08:00:00.000Z',
    },
    elements: [],
    layout: { version: 3, gridCols: 12, rowHeight: 60, gap: 8, items: [] },
    breakpointLayouts: {},
  }) as unknown as AdminPageResponse;

const temporal = () => useEditorStore.temporal.getState();

beforeEach(() => {
  temporal().clear();
});

describe('page builder history', () => {
  it('starts empty after loading a page, so undo cannot bring back the previous page', () => {
    useEditorStore.getState().load(7, page(1, 'Erste'));
    useEditorStore.getState().updateMeta({ title: 'Erste, geändert' });
    useEditorStore.getState().load(7, page(2, 'Zweite'));

    expect(temporal().pastStates).toHaveLength(0);
    temporal().undo();
    expect(useEditorStore.getState().meta.title).toBe('Zweite');
  });

  it('does not record selection or dirty flag, and keeps redo after an undo', () => {
    useEditorStore.getState().load(7, page(1, 'A'));
    useEditorStore.getState().updateMeta({ title: 'B' });
    useEditorStore.getState().selectElement(null);
    expect(temporal().pastStates).toHaveLength(1);

    temporal().undo();
    // What EditorShell does right after an undo.
    useEditorStore.setState({ isDirty: true });
    expect(useEditorStore.getState().meta.title).toBe('A');
    expect(temporal().futureStates).toHaveLength(1);

    temporal().redo();
    expect(useEditorStore.getState().meta.title).toBe('B');
  });
});
