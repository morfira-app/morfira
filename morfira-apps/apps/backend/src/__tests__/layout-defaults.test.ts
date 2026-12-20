import { describe, it, expect } from 'vitest';
import { placeElement, defaultSlotSize, GRID_COLS } from '../services/ai/layout-defaults.js';

/** Simulate sequential add_element calls: place, then append the slot to the items. */
function addSequentially(types: string[]): Array<{ x: number; y: number; w: number; h: number }> {
  const items: Array<Record<string, unknown>> = [];
  const slots: Array<{ x: number; y: number; w: number; h: number }> = [];
  for (const type of types) {
    const slot = placeElement(items, type);
    slots.push(slot);
    items.push({ ...slot });
  }
  return slots;
}

describe('layout defaults (type-aware agent placement, Phase 0)', () => {
  it('sizes known element types by role and falls back to 6×4 for unknown types', () => {
    expect(defaultSlotSize('table')).toEqual({ w: 12, h: 6 });
    expect(defaultSlotSize('kpi')).toEqual({ w: 3, h: 2 });
    expect(defaultSlotSize('record-form')).toMatchObject({ w: 8, centered: true });
    expect(defaultSlotSize('my-skill-element')).toEqual({ w: 6, h: 4 });
  });

  it('packs consecutive KPI tiles side by side into one row, wrapping when full', () => {
    const slots = addSequentially(['kpi', 'kpi', 'kpi', 'kpi', 'kpi']);
    expect(slots.slice(0, 4)).toEqual([
      { x: 0, y: 0, w: 3, h: 2 },
      { x: 3, y: 0, w: 3, h: 2 },
      { x: 6, y: 0, w: 3, h: 2 },
      { x: 9, y: 0, w: 3, h: 2 },
    ]);
    // The fifth tile no longer fits (4 × 3 = 12 columns) — it starts a new row.
    expect(slots[4]).toEqual({ x: 0, y: 2, w: 3, h: 2 });
  });

  it('gives the standard page anatomy clean rows: header, KPI row, full-width table', () => {
    const slots = addSequentially(['text', 'kpi', 'kpi', 'kpi', 'table']);
    expect(slots[0]).toEqual({ x: 0, y: 0, w: 12, h: 2 });
    // KPIs share one row below the header…
    expect(slots.slice(1, 4).map((s) => s.y)).toEqual([2, 2, 2]);
    // …and the table takes a full-width row below the KPIs (never packs into their row).
    expect(slots[4]).toEqual({ x: 0, y: 4, w: 12, h: 6 });
  });

  it('does not pack height-mismatched tiles into the same row', () => {
    const slots = addSequentially(['kpi', 'gauge']);
    expect(slots[0]).toEqual({ x: 0, y: 0, w: 3, h: 2 });
    // gauge is h3 — a mixed-height row reads as accidental, so it starts a new row.
    expect(slots[1]).toEqual({ x: 0, y: 2, w: 3, h: 3 });
  });

  it('centers forms on their own row instead of packing them', () => {
    const slots = addSequentially(['text', 'record-form']);
    expect(slots[1]).toEqual({ x: 2, y: 2, w: 8, h: 7 });
    expect(slots[1]!.x + slots[1]!.w).toBeLessThanOrEqual(GRID_COLS);
  });

  it('tolerates hand-built layouts with missing or malformed coordinates', () => {
    const slot = placeElement([{ elementId: 1 }, { x: '3', y: 2, w: 6, h: 4 }], 'table');
    // Malformed values normalize to 0; the new slot lands below everything, never overlapping.
    expect(slot).toEqual({ x: 0, y: 6, w: 12, h: 6 });
  });
});

describe('Eingabefelder sind niedrig (Demo-Befund L8/A9)', () => {
  it('input, number-input und toggle fallen nicht mehr auf die Rückfallgröße 6×4', () => {
    // In the `full` section a search field would otherwise become 12×4 — a good 260 px for one row.
    for (const typ of ['input', 'number-input', 'toggle']) {
      expect(defaultSlotSize(typ).h).toBeLessThanOrEqual(2);
    }
  });
});
