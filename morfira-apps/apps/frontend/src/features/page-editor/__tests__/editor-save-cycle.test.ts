import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { AdminPageResponse, PageLayout } from '@morfira/types';

const putMock = vi.fn();
vi.mock('../../../lib/api-client.js', () => ({
  api: { put: (...args: unknown[]) => putMock(...args) },
}));

const { useEditorStore, isLoadedPageState, applySavedToCache, carrySelection } =
  await import('../editor-store.js');

/**
 * The save cycle of the page builder.
 *
 * The occasion was a failure that looked like a conflict but was not one: insert a table on a new page,
 * save — message "This object was changed by someone else in the
 * meantime". The table was saved anyway (visible in the viewer), but had vanished
 * in the builder. Cause: the editor query runs with `staleTime: Infinity` and nobody refreshed the
 * cache after the save. Whoever switched the page and came back got the state BEFORE the save
 * back into the editor — including the old `updated_at`, with which the next save inevitably returned 409.
 *
 * Plus the second, silent part: after the save the device layouts (tablet/mobile) kept the
 * virtual IDs that no longer exist after the save.
 */

const layout = (ids: number[]): PageLayout => ({
  version: 3,
  gridCols: 12,
  rowHeight: 60,
  gap: 8,
  items: ids.map((elementId, i) => ({ elementId, x: 0, y: i * 6, w: 6, h: 6 })),
});

const seite = (updatedAt: string, elementIds: number[] = []): AdminPageResponse =>
  ({
    page: {
      id: 42,
      app_id: 7,
      slug: 'neu',
      parent_id: null,
      meta: { title: 'Neu', pageType: 'standard' },
      is_active: true,
      sort_order: 0,
      updated_at: updatedAt,
    },
    elements: elementIds.map((id) => ({
      id,
      app_id: 7,
      page_id: 42,
      element_type: 'table',
      ref_name: `table_${id}`,
      config: {},
      data_source: null,
      sort_order: 0,
      is_active: true,
    })),
    layout: layout(elementIds),
    breakpointLayouts: {},
  }) as unknown as AdminPageResponse;

beforeEach(() => {
  putMock.mockReset();
  useEditorStore.setState({
    appId: null,
    pageId: null,
    baseUpdatedAt: null,
    elements: [],
    selectedElementId: null,
    isDirty: false,
  });
});

describe('Speichern hebt den Editor auf den bestätigten Stand', () => {
  it('zieht alle drei Breakpoint-Layouts auf die echten IDs — nicht nur den Default', async () => {
    useEditorStore.getState().load(7, seite('2026-08-16T17:00:00.000Z'));
    useEditorStore.getState().addElement('table', { x: 0, y: 0, w: 6, h: 6 });
    const tempId = useEditorStore.getState().elements[0]!.id;
    expect(tempId).toBeLessThan(0); // virtual ID before the save

    putMock.mockResolvedValueOnce({
      data: {
        elements: [{ ...useEditorStore.getState().elements[0], id: 8000 }],
        layout: layout([8000]),
        breakpointLayouts: { tablet: layout([8000]), mobile: layout([8000]) },
        version: 1,
        updated_at: '2026-08-16T17:05:00.000Z',
      },
    });

    await useEditorStore.getState().save();
    const { layouts, baseUpdatedAt } = useEditorStore.getState();

    for (const bp of ['default', 'tablet', 'mobile'] as const) {
      expect(
        layouts[bp].items.map((i) => i.elementId),
        `${bp} zeigt auf eine tote ID`
      ).toEqual([8000]);
    }
    expect(baseUpdatedAt).toBe('2026-08-16T17:05:00.000Z');
    expect(useEditorStore.getState().isDirty).toBe(false);
  });

  it('gibt den gespeicherten Stand zurück, damit der Aufrufer den Query-Cache nachziehen kann', async () => {
    useEditorStore.getState().load(7, seite('2026-08-16T17:00:00.000Z'));
    useEditorStore.getState().addElement('table', { x: 0, y: 0, w: 6, h: 6 });

    putMock.mockResolvedValueOnce({
      data: {
        elements: [{ ...useEditorStore.getState().elements[0], id: 8000 }],
        layout: layout([8000]),
        breakpointLayouts: { tablet: layout([8000]), mobile: layout([8000]) },
        version: 1,
        updated_at: '2026-08-16T17:05:00.000Z',
      },
    });

    const saved = await useEditorStore.getState().save();

    expect(saved).not.toBeNull();
    expect(saved!.page.updated_at).toBe('2026-08-16T17:05:00.000Z');
    expect(saved!.elements.map((e) => e.id)).toEqual([8000]);
    expect(saved!.layouts.default.items.map((i) => i.elementId)).toEqual([8000]);
    expect(saved!.layouts.tablet.items.map((i) => i.elementId)).toEqual([8000]);
  });

  it('schickt beim zweiten Save keine toten Verweise mehr mit', async () => {
    useEditorStore.getState().load(7, seite('2026-08-16T17:00:00.000Z'));
    useEditorStore.getState().addElement('table', { x: 0, y: 0, w: 6, h: 6 });

    putMock.mockResolvedValueOnce({
      data: {
        elements: [{ ...useEditorStore.getState().elements[0], id: 8000 }],
        layout: layout([8000]),
        breakpointLayouts: { tablet: layout([8000]), mobile: layout([8000]) },
        version: 1,
        updated_at: '2026-08-16T17:05:00.000Z',
      },
    });
    await useEditorStore.getState().save();

    putMock.mockResolvedValueOnce({
      data: {
        elements: [{ ...useEditorStore.getState().elements[0] }],
        layout: layout([8000]),
        breakpointLayouts: { tablet: layout([8000]), mobile: layout([8000]) },
        version: 2,
        updated_at: '2026-08-16T17:06:00.000Z',
      },
    });
    await useEditorStore.getState().save();

    // The server maps index → new DB id; everything else it passes through unchanged. If values other
    // than indices arrive here, dead references end up in the database.
    const zweiterBody = putMock.mock.calls[1]![1] as {
      layout: PageLayout;
      breakpointLayouts: { tablet: PageLayout; mobile: PageLayout };
    };
    expect(zweiterBody.layout.items.map((i) => i.elementId)).toEqual([0]);
    expect(zweiterBody.breakpointLayouts.tablet.items.map((i) => i.elementId)).toEqual([0]);
    expect(zweiterBody.breakpointLayouts.mobile.items.map((i) => i.elementId)).toEqual([0]);
  });
});

describe('Der Fehlerhergang: speichern, Seite wechseln, zurückkommen', () => {
  it('bringt den Editor auf den gespeicherten Stand statt auf den davor', async () => {
    // 1. Load a new page — the query cache holds this state (staleTime: Infinity).
    const beimOeffnen = seite('2026-08-16T17:00:00.000Z');
    let cache: { data: AdminPageResponse } | undefined = { data: beimOeffnen };
    useEditorStore.getState().load(7, beimOeffnen);

    // 2. Insert a table and save.
    useEditorStore.getState().addElement('table', { x: 0, y: 0, w: 6, h: 6 });
    putMock.mockResolvedValueOnce({
      data: {
        elements: [{ ...useEditorStore.getState().elements[0], id: 8000 }],
        layout: layout([8000]),
        breakpointLayouts: { tablet: layout([8000]), mobile: layout([8000]) },
        version: 1,
        updated_at: '2026-08-16T17:05:00.000Z',
      },
    });
    const saved = await useEditorStore.getState().save();
    cache = applySavedToCache(cache, saved!); // this is what EditorShell.handleSave does

    // 3. Switch to a different page — the editor store now points elsewhere.
    useEditorStore
      .getState()
      .load(7, {
        ...seite('2026-08-16T16:00:00.000Z'),
        page: { ...seite('2026-08-16T16:00:00.000Z').page, id: 99 },
      } as AdminPageResponse);
    expect(useEditorStore.getState().pageId).toBe(99);

    // 4. Back to the first page: TanStack serves the cache entry without refetching.
    const data = cache!.data;
    expect(isLoadedPageState(useEditorStore.getState(), data)).toBe(false); // andere Seite → laden
    useEditorStore.getState().load(7, data);

    // The table is there and the concurrency token is right — before, both were the 17:00 state,
    // i.e. an empty page and a token with which the next save inevitably returned 409.
    expect(useEditorStore.getState().elements.map((e) => e.id)).toEqual([8000]);
    expect(useEditorStore.getState().baseUpdatedAt).toBe('2026-08-16T17:05:00.000Z');
    expect(useEditorStore.getState().layouts.default.items.map((i) => i.elementId)).toEqual([8000]);
  });

  it('lässt einen leeren Cache in Ruhe — was nicht drin liegt, wird ohnehin frisch geholt', () => {
    const saved = {
      page: {
        meta: { title: 'X', pageType: 'standard' as const },
        updated_at: '2026-08-16T17:05:00.000Z',
      },
      elements: [],
      layouts: { default: layout([]), tablet: layout([]), mobile: layout([]) },
    };
    expect(applySavedToCache(undefined, saved)).toBeUndefined();
  });
});

describe('isLoadedPageState — wann ein eintreffender Stand übernommen wird', () => {
  it('lädt nicht neu, wenn Seite und Zeitstempel schon im Editor stehen', () => {
    const data = seite('2026-08-16T17:05:00.000Z', [8000]);
    expect(isLoadedPageState({ pageId: 42, baseUpdatedAt: '2026-08-16T17:05:00.000Z' }, data)).toBe(
      true
    );
  });

  it('lädt eine andere Seite', () => {
    const data = seite('2026-08-16T17:05:00.000Z', [8000]);
    expect(isLoadedPageState({ pageId: 43, baseUpdatedAt: '2026-08-16T17:05:00.000Z' }, data)).toBe(
      false
    );
  });

  it('übernimmt einen fremden Stand derselben Seite — sonst arbeitet man gegen Veraltetes weiter', () => {
    const data = seite('2026-08-16T17:09:00.000Z', [8000]);
    expect(isLoadedPageState({ pageId: 42, baseUpdatedAt: '2026-08-16T17:05:00.000Z' }, data)).toBe(
      false
    );
  });

  it('lädt in den leeren Editor', () => {
    const data = seite('2026-08-16T17:05:00.000Z', [8000]);
    expect(isLoadedPageState({ pageId: null, baseUpdatedAt: null }, data)).toBe(false);
  });
});

describe('Die Auswahl überlebt das Speichern', () => {
  /**
   * On saving, the server re-creates every element — even those saved long ago get
   * a new ID. The selection kept the old one, and the sidebar then showed the properties
   * of the page instead of those of the element just saved.
   */
  it('wandert mit dem gespeicherten Element auf dessen neue ID', async () => {
    useEditorStore.getState().load(7, seite('2026-08-16T17:00:00.000Z', [500, 501, 502]));
    useEditorStore.getState().selectElement(501);

    const vorher = useEditorStore.getState().elements;
    putMock.mockResolvedValueOnce({
      data: {
        elements: vorher.map((e, i) => ({ ...e, id: 900 + i, sort_order: i })),
        layout: layout([900, 901, 902]),
        version: 2,
        updated_at: '2026-08-16T17:05:00.000Z',
      },
    });

    await useEditorStore.getState().save();
    expect(useEditorStore.getState().selectedElementId).toBe(901);
  });

  it('trägt auch ein neues Element mit virtueller ID über das Speichern', async () => {
    useEditorStore.getState().load(7, seite('2026-08-16T17:00:00.000Z', [500]));
    useEditorStore.getState().addElement('table', { x: 0, y: 6, w: 6, h: 6 });
    const neu = useEditorStore.getState().elements[1]!.id;
    useEditorStore.getState().selectElement(neu);

    const vorher = useEditorStore.getState().elements;
    putMock.mockResolvedValueOnce({
      data: {
        elements: vorher.map((e, i) => ({ ...e, id: 910 + i, sort_order: i })),
        layout: layout([910, 911]),
        version: 2,
        updated_at: '2026-08-16T17:05:00.000Z',
      },
    });

    await useEditorStore.getState().save();
    expect(useEditorStore.getState().selectedElementId).toBe(911);
  });

  it('bleibt leer, wenn nichts gewählt war', () => {
    expect(carrySelection(null, new Map([[1, 0]]), [])).toBeNull();
  });
});
