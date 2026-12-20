import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { AdminPageResponse, LayoutItem, PageLayout } from '@morfira/types';

vi.mock('../../../lib/api-client.js', () => ({ api: { put: vi.fn() } }));

const { useEditorStore, applyFill } = await import('../editor-store.js');
const { resolveLayoutChange, widthToEdge } = await import('../layout-geometry.js');

/**
 * Filling elements in the editor (ADR 0187): "Bis zum Rand" (to the edge) is an intent, not a number — it must
 * survive moving and a changed column count, and it must never reach over another element.
 * "Rest füllen" (fill the rest) on the desktop view also applies to tablet and mobile (E4).
 */

const item = (elementId: number, x: number, y: number, w: number, h: number): LayoutItem => ({
  elementId,
  x,
  y,
  w,
  h,
});

const layout = (items: LayoutItem[]): PageLayout => ({
  version: 3,
  gridCols: 12,
  rowHeight: 60,
  gap: 8,
  items,
});

function ladeSeite(items: LayoutItem[]) {
  useEditorStore.getState().load(7, {
    page: {
      id: 42,
      app_id: 7,
      slug: 's',
      parent_id: null,
      meta: { title: 'S', pageType: 'standard' },
      is_active: true,
      sort_order: 0,
      updated_at: '2026-09-28T10:00:00Z',
    },
    elements: items.map((i) => ({
      id: i.elementId,
      app_id: 7,
      page_id: 42,
      element_type: 'table',
      ref_name: `t${i.elementId}`,
      config: {},
      data_source: null,
      sort_order: 0,
      is_active: true,
    })),
    layout: layout(items),
    breakpointLayouts: {},
  } as unknown as AdminPageResponse);
}

const itemIn = (bp: 'default' | 'tablet' | 'mobile', id: number) =>
  useEditorStore.getState().layouts[bp].items.find((i) => i.elementId === id);

describe('widthToEdge', () => {
  it('liefert den Rest bis zur letzten Spalte', () => {
    expect(widthToEdge([item(1, 2, 0, 4, 2)], item(1, 2, 0, 4, 2), 12)).toBe(10);
  });

  it('verweigert, wenn rechts ein Element im Weg steht', () => {
    const items = [item(1, 0, 0, 6, 2), item(2, 8, 1, 4, 2)];
    expect(widthToEdge(items, items[0]!, 12)).toBeNull();
  });

  it('respektiert eine gesetzte Höchstbreite', () => {
    expect(widthToEdge([], { ...item(1, 0, 0, 4, 2), maxW: 6 }, 12)).toBeNull();
  });
});

describe('resolveLayoutChange mit fillX', () => {
  it('behält „bis zum Rand" beim Verschieben', () => {
    const current = { ...item(1, 4, 0, 8, 2), fillX: true };
    expect(resolveLayoutChange([current], current, { x: 2, y: 0, w: 8, h: 2 }, 12)).toEqual({
      x: 2,
      y: 0,
      w: 10,
      h: 2,
    });
  });

  it('prüft die Kollision mit der Breite, die der Viewer zeigt', () => {
    const current = { ...item(1, 0, 4, 12, 2), fillX: true };
    const links = item(2, 0, 0, 3, 2);
    // Up next to an element on the left: with the stored width 12 it collides.
    expect(resolveLayoutChange([current, links], current, { x: 0, y: 0, w: 12, h: 2 }, 12)).toBe(
      null
    );
  });
});

describe('applyFill', () => {
  it('setzt fillX mit Breite bis zum Rand und entfernt den Schlüssel beim Ausschalten', () => {
    const an = applyFill(layout([item(1, 3, 0, 4, 2)]), 1, { fillX: true });
    expect(an.items[0]).toMatchObject({ fillX: true, w: 9 });
    const aus = applyFill(an, 1, { fillX: false });
    expect(aus.items[0]).not.toHaveProperty('fillX');
  });

  it('lässt fillX weg, wenn rechts etwas steht — statt das Nachbarelement zu überdecken', () => {
    const l = layout([item(1, 0, 0, 6, 2), item(2, 6, 0, 6, 2)]);
    expect(applyFill(l, 1, { fillX: true }).items[0]).toEqual(item(1, 0, 0, 6, 2));
  });

  it('speichert fillY als Schalter oder Anteil und entfernt ihn beim Ausschalten', () => {
    const l = layout([item(1, 0, 0, 12, 4)]);
    expect(applyFill(l, 1, { fillY: true }).items[0]?.fillY).toBe(true);
    expect(applyFill(l, 1, { fillY: 2 }).items[0]?.fillY).toBe(2);
    expect(
      applyFill(applyFill(l, 1, { fillY: true }), 1, { fillY: false }).items[0]
    ).not.toHaveProperty('fillY');
  });
});

describe('applyFill mit Höhe nach Inhalt (EL7)', () => {
  // The height selection sends both switches at once — exactly one applies afterwards.
  const l = layout([item(1, 0, 0, 12, 3)]);
  const wahl = (start: PageLayout, v: 'rows' | 'fill' | 'content') =>
    applyFill(start, 1, { fillY: v === 'fill', fitContent: v === 'content' }).items[0]!;

  it('„Nach Inhalt“ setzt fitContent und nimmt Füllen weg — und umgekehrt', () => {
    const gefuellt = applyFill(l, 1, { fillY: true });
    const inhalt = wahl(gefuellt, 'content');
    expect(inhalt.fitContent).toBe(true);
    expect(inhalt).not.toHaveProperty('fillY');
    const zurueck = wahl({ ...l, items: [inhalt] }, 'fill');
    expect(zurueck.fillY).toBe(true);
    expect(zurueck).not.toHaveProperty('fitContent');
  });

  it('„Zeilen“ entfernt beide Schalter', () => {
    const inhalt = wahl(l, 'content');
    const fest = wahl({ ...l, items: [inhalt] }, 'rows');
    expect(fest).not.toHaveProperty('fitContent');
    expect(fest).not.toHaveProperty('fillY');
  });

  it('„Zeilen“ mit Vorgabe nach Inhalt (Tabelle ab Generation 2, ADR 0476) schreibt fitContent: false', () => {
    const gefuellt = applyFill(l, 1, { fillY: true });
    const fest = applyFill(gefuellt, 1, { fillY: false, fitContent: false, festeHoehe: true })
      .items[0]!;
    expect(fest.fitContent).toBe(false);
    expect(fest).not.toHaveProperty('fillY');
    // Back to "Nach Inhalt" (by content) or "Rest füllen" (fill the rest) cancels the explicit false.
    expect(wahl({ ...l, items: [fest] }, 'content').fitContent).toBe(true);
    expect(wahl({ ...l, items: [fest] }, 'fill')).not.toHaveProperty('fitContent');
  });
});

describe('setLayoutFill im Store', () => {
  beforeEach(() => ladeSeite([item(1, 0, 0, 12, 2), item(2, 0, 2, 12, 4)]));

  it('überträgt einen Schalter der Desktop-Ansicht auf Tablet und Mobil (E4)', () => {
    useEditorStore.getState().setLayoutFill(2, { fillY: true });
    for (const bp of ['default', 'tablet', 'mobile'] as const) {
      expect(itemIn(bp, 2)?.fillY).toBe(true);
    }
    expect(useEditorStore.getState().isDirty).toBe(true);
  });

  it('ändert auf einer Geräteansicht nur diese', () => {
    useEditorStore.getState().setBreakpoint('mobile');
    useEditorStore.getState().setLayoutFill(2, { fillY: true });
    expect(itemIn('mobile', 2)?.fillY).toBe(true);
    expect(itemIn('default', 2)?.fillY).toBeUndefined();
    expect(itemIn('tablet', 2)?.fillY).toBeUndefined();
  });
});

describe('updateLayoutMeta', () => {
  beforeEach(() => ladeSeite([item(1, 2, 0, 10, 2)]));

  it('zieht „bis zum Rand" nach, wenn sich die Spaltenzahl ändert', () => {
    useEditorStore.getState().setLayoutFill(1, { fillX: true });
    useEditorStore.getState().updateLayoutMeta({ gridCols: 24 });
    expect(itemIn('default', 1)?.w).toBe(22);
  });

  it('speichert „Arbeitsfläche" und entfernt den Schlüssel beim Zurückschalten', () => {
    useEditorStore.getState().updateLayoutMeta({ fit: 'viewport' });
    expect(useEditorStore.getState().layouts.default.fit).toBe('viewport');
    useEditorStore.getState().updateLayoutMeta({ fit: 'scroll' });
    expect(useEditorStore.getState().layouts.default).not.toHaveProperty('fit');
  });
});
