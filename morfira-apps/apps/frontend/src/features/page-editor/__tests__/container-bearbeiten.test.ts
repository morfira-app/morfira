import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { AdminPageResponse, PageLayout } from '@morfira/types';

vi.mock('../../../lib/api-client.js', () => ({ api: { put: vi.fn() } }));

const { useEditorStore } = await import('../editor-store.js');
const { faecher, elternVon, kindEinfuegen, darfHinein, nachkommen, kachelBeschriftung } =
  await import('../container-bearbeiten.js');

/**
 * Container children in the editor (ADR 0362): the one calculation behind the slot editor and the stage.
 *
 * The occasion was the page "Bücher": the tab "Neues Buch" had eleven children that could not be
 * seen anywhere in the editor and could only be maintained as `[{"label":…,"children":[19964,…]}]`.
 */

type El = AdminPageResponse['elements'][number];
const el = (id: number, element_type: string, config: Record<string, unknown> = {}): El => ({
  id,
  app_id: 7,
  page_id: 42,
  element_type,
  ref_name: `${element_type}_${id}`,
  config,
  data_source: null,
  sort_order: id,
  is_active: true,
});

const layout = (ids: number[]): PageLayout => ({
  version: 3,
  gridCols: 12,
  rowHeight: 60,
  gap: 8,
  items: ids.map((elementId, i) => ({ elementId, x: 0, y: i * 2, w: 6, h: 2 })),
});

// Page: tab 1 (list: 2 | form: 3, 4), text 5 and container 6 (empty) in the grid.
const seite = (): AdminPageResponse =>
  ({
    page: { id: 42, app_id: 7, slug: 'buecher', meta: { title: 'Bücher' }, updated_at: 'a' },
    elements: [
      el(1, 'tabs', {
        tabs: [
          { label: 'Liste', children: [2], icon: 'list' },
          { label: 'Maske', children: [3, 4] },
        ],
      }),
      el(2, 'table'),
      el(3, 'input', { label: 'ISBN' }),
      el(4, 'button', { label: 'Speichern' }),
      el(5, 'text', { content: '<b>Kopf</b> der Seite' }),
      el(6, 'container', { children: [] }),
    ],
    layout: layout([1, 5, 6]),
  }) as unknown as AdminPageResponse;

const store = () => useEditorStore.getState();
const element = (id: number) => store().elements.find((e) => e.id === id);
const kinder = (id: number) => faecher(element(id)!).map((f) => f.children);
const imRaster = (id: number) =>
  (['default', 'tablet', 'mobile'] as const).some((bp) =>
    store().layouts[bp].items.some((i) => i.elementId === id)
  );

beforeEach(() => store().load(7, seite()));

describe('Fächer lesen und schreiben', () => {
  it('liest Reiter mit Zusatzschlüsseln und das eine Fach eines Containers', () => {
    const reiter = faecher(element(1)!);
    expect(reiter.map((f) => [f.label, f.children])).toEqual([
      ['Liste', [2]],
      ['Maske', [3, 4]],
    ]);
    expect(reiter[0]?.rest).toEqual({ icon: 'list' });
    expect(faecher(element(6)!)).toEqual([{ label: null, children: [], rest: {} }]);
    expect(faecher(element(5)!)).toEqual([]);
  });

  it('findet Eltern und Nachkommen', () => {
    expect(elternVon(store().elements, 4)).toEqual({ containerId: 1, fach: 1, index: 1 });
    expect(elternVon(store().elements, 5)).toBeNull();
    expect([...nachkommen(store().elements, 1)].sort()).toEqual([2, 3, 4]);
  });

  it('verschiebt im selben Fach nach dem Herausnehmen richtig', () => {
    const nach = kindEinfuegen(store().elements, 3, { containerId: 1, fach: 1, index: 2 });
    expect(faecher(nach!.find((e) => e.id === 1)!)[1]?.children).toEqual([4, 3]);
  });

  it('sperrt Zyklen: kein Container in sich selbst oder in einen Nachkommen', () => {
    expect(darfHinein(store().elements, 1, 1)).toBe(false);
    expect(store().placeInContainer(6, { containerId: 1, fach: 0, index: 0 })).toBe(true);
    expect(darfHinein(store().elements, 1, 6)).toBe(false);
    expect(darfHinein(store().elements, 5, 2)).toBe(false); // table is not a container
  });

  it('erhält Zusatzschlüssel eines Reiters beim Zurückschreiben', () => {
    store().placeInContainer(5, { containerId: 1, fach: 0, index: 1 });
    expect((element(1)!.config['tabs'] as Array<Record<string, unknown>>)[0]).toEqual({
      icon: 'list',
      label: 'Liste',
      children: [2, 5],
    });
  });

  it('kürzt die Kachel-Beschriftung und lässt HTML weg', () => {
    expect(kachelBeschriftung(element(5)!)).toBe('Kopf der Seite');
    expect(kachelBeschriftung(element(2)!)).toBeNull();
  });
});

describe('Store-Aktionen', () => {
  it('legt ein Rasterelement in einen Reiter — es verlässt alle Breakpoints', () => {
    expect(store().placeInContainer(5, { containerId: 1, fach: 1, index: 0 })).toBe(true);
    expect(kinder(1)).toEqual([[2], [5, 3, 4]]);
    expect(imRaster(5)).toBe(false);
  });

  it('legt ein neues Element direkt als Kind an, ohne Layout-Eintrag', () => {
    const id = store().addElementToContainer('input', { containerId: 1, fach: 1, index: 2 });
    expect(id).toBeLessThan(0);
    expect(kinder(1)).toEqual([[2], [3, 4, id]]);
    expect(imRaster(id!)).toBe(false);
    expect(store().selectedElementId).toBe(id);
  });

  it('nimmt ein Kind heraus und legt es unter alles ins Raster', () => {
    store().takeOutOfContainer(3);
    expect(kinder(1)).toEqual([[2], [4]]);
    const item = store().layouts.default.items.find((i) => i.elementId === 3);
    expect(item).toMatchObject({ x: 0, y: 6, w: 6, h: 2 });
  });

  it('löscht ein Kind samt Verweis — keine tote Kennung im Reiter', () => {
    store().removeElement(3);
    expect(kinder(1)).toEqual([[2], [4]]);
  });

  it('löscht einen Container mit seinen Kindern (E5)', () => {
    store().removeElement(1);
    expect(store().elements.map((e) => e.id)).toEqual([5, 6]);
  });

  it('entfernt einen Reiter und legt seine Kinder auf die Seite — ein Undo-Schritt', () => {
    const vorher = useEditorStore.temporal.getState().pastStates.length;
    store().removeFach(1, 1, 'seite');
    expect(kinder(1)).toEqual([[2]]);
    expect(imRaster(3) && imRaster(4)).toBe(true);
    expect(useEditorStore.temporal.getState().pastStates.length).toBe(vorher + 1);
  });

  it('entfernt einen Reiter samt Kindern', () => {
    store().removeFach(1, 1, 'loeschen');
    expect(store().elements.map((e) => e.id)).toEqual([1, 2, 5, 6]);
  });

  it('dupliziert einen Container mit eigenen Kindern (E7)', () => {
    store().duplicateElement(1);
    const kopie = store().elements.find((e) => e.ref_name === 'tabs_1_copy')!;
    const kopieKinder = faecher(kopie).flatMap((f) => f.children);
    expect(kopieKinder).toHaveLength(3);
    expect(kopieKinder.every((k) => k < 0)).toBe(true);
    expect(kopieKinder.map((k) => element(k)?.ref_name)).toEqual([
      'table_2_copy',
      'input_3_copy',
      'button_4_copy',
    ]);
    expect(kinder(1)).toEqual([[2], [3, 4]]);
  });
});
