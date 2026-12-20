import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminPageResponse } from '@morfira/types';

/**
 * Page builder (README limitations, fixed 2026-12):
 * - unsaved changes survive an expired login as a local draft and can be restored;
 * - if someone else saved the page in the meantime, the editor asks whether to save anyway
 *   instead of only reporting the conflict.
 */

const putMock = vi.fn();
vi.mock('../../../lib/api-client.js', async (orig) => ({
  ...(await orig<typeof import('../../../lib/api-client.js')>()),
  api: { put: (...a: unknown[]) => putMock(...a) },
}));

const { useEditorStore } = await import('../editor-store.js');
const { clearDraft, draftDiffers, readDraft, writeDraft } = await import('../editor-draft.js');
const { speichernMitRueckfrage, istVeraltet } = await import('../speichern-mit-rueckfrage.js');
const { ApiClientError } = await import('../../../lib/api-client.js');

const seite = (title: string, updatedAt = '2026-12-16T08:00:00.000Z') =>
  ({
    page: {
      id: 7,
      app_id: 1,
      slug: 's',
      parent_id: null,
      meta: { title, pageType: 'standard' },
      is_active: true,
      sort_order: 0,
      updated_at: updatedAt,
    },
    elements: [],
    layout: { version: 3, gridCols: 12, rowHeight: 60, gap: 8, items: [] },
    breakpointLayouts: {},
  }) as unknown as AdminPageResponse;

const veraltet = () =>
  new ApiClientError({ code: 'CONFLICT', message: 'x', details: { reason: 'stale' } }, 409);

beforeEach(() => {
  localStorage.clear();
  putMock.mockReset();
});

describe('local draft', () => {
  it('round-trips through localStorage and is gone after clearing', () => {
    useEditorStore.getState().load(1, seite('A'));
    const s = useEditorStore.getState();
    writeDraft({
      pageId: 7,
      baseUpdatedAt: s.baseUpdatedAt,
      meta: { ...s.meta, title: 'Entwurf' },
      elements: s.elements,
      layouts: s.layouts,
      savedAt: 1,
    });
    const draft = readDraft(7)!;
    expect(draft.meta.title).toBe('Entwurf');
    expect(draftDiffers(draft, useEditorStore.getState())).toBe(true);
    clearDraft(7);
    expect(readDraft(7)).toBeNull();
  });

  it('restoring puts the draft back as unsaved work with its own token and no history', () => {
    useEditorStore.getState().load(1, seite('Server', '2026-12-16T09:00:00.000Z'));
    const s = useEditorStore.getState();
    useEditorStore.getState().restoreDraft({
      pageId: 7,
      baseUpdatedAt: '2026-12-16T08:00:00.000Z',
      meta: { ...s.meta, title: 'Mein Entwurf' },
      elements: s.elements,
      layouts: s.layouts,
      savedAt: 1,
    });
    const nach = useEditorStore.getState();
    expect(nach.meta.title).toBe('Mein Entwurf');
    expect(nach.isDirty).toBe(true);
    expect(nach.baseUpdatedAt).toBe('2026-12-16T08:00:00.000Z');
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(0);
  });
});

describe('save conflict', () => {
  it('overwrite sends no concurrency token', async () => {
    useEditorStore.getState().load(1, seite('A'));
    putMock.mockResolvedValue({ data: { elements: [], layout: seite('A').layout } });
    await useEditorStore.getState().save({ overwrite: true });
    expect(putMock.mock.calls[0]![1]).not.toHaveProperty('baseUpdatedAt');
    await useEditorStore.getState().save();
    expect(putMock.mock.calls[1]![1]).toHaveProperty('baseUpdatedAt');
  });

  it('asks on a stale conflict and saves again without the token when confirmed', async () => {
    const speichern = vi.fn(async (ueberschreiben: boolean) => {
      if (!ueberschreiben) throw veraltet();
    });
    const fragen = vi.fn(async () => true);
    expect(await speichernMitRueckfrage(speichern, fragen)).toBeNull();
    expect(fragen).toHaveBeenCalledTimes(1);
    expect(speichern.mock.calls).toEqual([[false], [true]]);
  });

  it('declined, the conflict stays the error to show', async () => {
    const fehler = veraltet();
    const speichern = vi.fn(async () => {
      throw fehler;
    });
    expect(await speichernMitRueckfrage(speichern, async () => false)).toBe(fehler);
    expect(speichern).toHaveBeenCalledTimes(1);
  });

  it('does not ask for other errors', async () => {
    const fragen = vi.fn(async () => true);
    const anderer = new ApiClientError(
      { code: 'CONFLICT', message: 'x', details: { reason: 'taken' } },
      409
    );
    expect(
      await speichernMitRueckfrage(async () => {
        throw anderer;
      }, fragen)
    ).toBe(anderer);
    expect(fragen).not.toHaveBeenCalled();
    expect(istVeraltet(new Error('x'))).toBe(false);
  });
});
