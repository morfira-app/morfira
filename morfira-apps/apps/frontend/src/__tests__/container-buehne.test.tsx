import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { AdminPageResponse } from '@morfira/types';
import type { CollisionDetection } from '@dnd-kit/core';

/**
 * The container as a stage on the canvas (ADR 0363).
 *
 * On the page “Bücher” the tab block in the editor was an empty box with the word “Reiter” (tab);
 * its eleven children were not visible anywhere. Now the card shows tab bar and tiles, a click
 * selects the child, and a child does not additionally stand in the grid — not even on a legacy page
 * that still carries a layout entry for it.
 */

vi.mock('../lib/api-client.js', () => ({ api: { put: vi.fn(), get: vi.fn() } }));

const i18n = (await import('../lib/i18n.js')).default;
await i18n.changeLanguage('de');
const { useEditorStore } = await import('../features/page-editor/editor-store.js');
const { EditorCanvas } = await import('../features/page-editor/EditorCanvas.js');
const { EditorDndContext, buehneZuerst } =
  await import('../features/page-editor/EditorDndContext.js');

const el = (id: number, element_type: string, config: Record<string, unknown> = {}) => ({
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

const seite = {
  page: { id: 42, app_id: 7, slug: 'buecher', meta: { title: 'Bücher' }, updated_at: 'a' },
  elements: [
    el(1, 'tabs', {
      tabs: [
        { label: 'Bücherliste', children: [2] },
        { label: 'Neues Buch', children: [3, 4] },
      ],
    }),
    el(2, 'table'),
    el(3, 'input', { label: 'ISBN oder EAN scannen' }),
    el(4, 'button', { label: 'Daten laden' }),
    el(5, 'text', { content: 'Kopf' }),
  ],
  layout: {
    version: 3,
    gridCols: 12,
    rowHeight: 60,
    gap: 8,
    items: [
      { elementId: 1, x: 0, y: 0, w: 12, h: 8 },
      { elementId: 5, x: 0, y: 8, w: 12, h: 1 },
      // Legacy page: the child still carries a layout entry (common before ADR 0355).
      { elementId: 3, x: 0, y: 9, w: 6, h: 1 },
    ],
  },
} as unknown as AdminPageResponse;

let host: HTMLDivElement;
let root: Root;
const store = () => useEditorStore.getState();
const finde = (testid: string) => host.querySelector(`[data-testid="${testid}"]`);

beforeEach(async () => {
  store().load(7, seite);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root.render(createElement(EditorDndContext, null, createElement(EditorCanvas)))
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('Bühne auf der Leinwand', () => {
  it('zeigt die Reiterleiste und die Kacheln des aktiven Reiters', async () => {
    const buehne = finde('buehne-tabs_1')!;
    expect(buehne.textContent).toContain('Bücherliste');
    expect(buehne.textContent).toContain('Neues Buch');
    expect(finde('buehne-kachel-table_2')).not.toBeNull();
    expect(finde('buehne-kachel-input_3')).toBeNull();

    const neuesBuch = Array.from(buehne.querySelectorAll('button')).find((b) =>
      b.textContent?.startsWith('Neues Buch')
    )!;
    await act(async () => neuesBuch.click());
    expect(finde('buehne-kachel-input_3')?.textContent).toContain('ISBN oder EAN scannen');
    expect(finde('buehne-kachel-button_4')).not.toBeNull();
    expect(store().aktivesFach[1]).toBe(1);
  });

  it('ein Klick auf die Kachel wählt das Kind, nicht den Container', async () => {
    await act(async () => (finde('buehne-kachel-table_2') as HTMLElement).click());
    expect(store().selectedElementId).toBe(2);
  });

  it('ein Kind steht nicht zusätzlich als Rasterkarte da (Alt-Seite)', () => {
    const karten = Array.from(host.querySelectorAll('[data-element-id]')).map((n) =>
      Number(n.getAttribute('data-element-id'))
    );
    // 1 and 5 as grid cards, 2 as a tile — 3 nowhere twice.
    expect(karten.filter((id) => id === 3).length).toBeLessThanOrEqual(1);
    expect(host.querySelectorAll('[data-element-id="3"]').length).toBe(0);
  });

  it('löscht ein Kind über die Kachel samt Verweis', async () => {
    const kachel = finde('buehne-kachel-table_2')!;
    await act(async () =>
      (kachel.querySelector('button[aria-label="Entfernen"]') as HTMLButtonElement)?.click()
    );
    const tabs = store().elements.find((e) => e.id === 1)!.config['tabs'] as Array<{
      children: number[];
    }>;
    expect(tabs[0]?.children).toEqual([]);
  });
});

describe('Kollision: Bühnen-Ziele vor Rasterzellen', () => {
  const rect = (left: number, top: number, width: number, height: number) => ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
  });
  const container = (id: string, data: unknown, r: ReturnType<typeof rect>) => ({
    id,
    key: id,
    data: { current: data },
    disabled: false,
    node: { current: null },
    rect: { current: r },
  });
  const zelle = container('cell-0-0', { x: 0, y: 0 }, rect(0, 0, 100, 100));
  const kachel = container(
    'vor-3',
    { ziel: { containerId: 1, fach: 1, index: 0 } },
    rect(10, 10, 80, 20)
  );
  const args = (x: number, y: number) =>
    ({
      active: { id: 'kachel-4', data: { current: {} }, rect: { current: {} } },
      collisionRect: rect(x - 5, y - 5, 10, 10),
      droppableRects: new Map([
        ['cell-0-0', zelle.rect.current],
        ['vor-3', kachel.rect.current],
      ]),
      droppableContainers: [zelle, kachel],
      pointerCoordinates: { x, y },
    }) as unknown as Parameters<CollisionDetection>[0];

  it('der Zeiger auf einer Kachel trifft die Kachel, nicht die Zelle darunter', () => {
    expect(buehneZuerst(args(50, 20)).map((c) => c.id)).toEqual(['vor-3']);
  });

  it('außerhalb der Bühne gilt die Rasterzelle', () => {
    expect(buehneZuerst(args(50, 80)).map((c) => c.id)).toEqual(['cell-0-0']);
  });
});
