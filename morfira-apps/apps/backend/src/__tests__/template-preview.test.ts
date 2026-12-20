import { describe, it, expect } from 'vitest';
import type { AppBundle } from '@morfira/zod-schemas';

import { buildTemplatePreview } from '../services/template-preview.js';

/**
 * Template preview (ADR 0067). The derivation is pure — it may depend only on the bundle, otherwise
 * the gallery display drifts away from what instantiating actually produces.
 */

function bundle(over: Partial<AppBundle> = {}): AppBundle {
  return {
    morfiraExport: 1,
    application: { slug: 'demo', name: 'Demo' },
    pages: [],
    ...over,
  } as AppBundle;
}

describe('buildTemplatePreview', () => {
  it('lists pages with their titles and element types', () => {
    const preview = buildTemplatePreview(
      bundle({
        pages: [
          {
            slug: 'start',
            meta: { title: 'Übersicht' },
            elements: [{ element_type: 'kpi' }, { element_type: 'table' }],
          },
        ],
      })
    );
    expect(preview.pageCount).toBe(1);
    expect(preview.pages[0]).toMatchObject({
      slug: 'start',
      title: 'Übersicht',
      elementTypes: ['kpi', 'table'],
    });
  });

  it('falls back to the slug when a page has no title', () => {
    const preview = buildTemplatePreview(
      bundle({ pages: [{ slug: 'ohne-titel', elements: [] }] })
    );
    expect(preview.pages[0]?.title).toBe('ohne-titel');
  });

  it('deduplicates and sorts element types across pages', () => {
    const preview = buildTemplatePreview(
      bundle({
        pages: [
          { slug: 'a', elements: [{ element_type: 'table' }, { element_type: 'kpi' }] },
          { slug: 'b', elements: [{ element_type: 'table' }, { element_type: 'chart' }] },
        ],
      })
    );
    expect(preview.elementTypes).toEqual(['chart', 'kpi', 'table']);
  });

  it('collects collections from schemas AND sample data', () => {
    const preview = buildTemplatePreview(
      bundle({
        recordSchemas: [{ collection: 'kontakte', fields: [] }],
        sampleRecords: [
          { collection: 'kontakte', rows: [{ name: 'A' }] },
          // The record store is schema-free — a template may bring data without a schema.
          { collection: 'notizen', rows: [{ text: 'x' }] },
        ],
        pages: [],
      })
    );
    expect(preview.collections).toEqual(['kontakte', 'notizen']);
    expect(preview.sampleRecordCount).toBe(2);
  });

  it('reports zero sample records for an empty shell (the honest signal)', () => {
    const preview = buildTemplatePreview(bundle({ pages: [{ slug: 'a', elements: [] }] }));
    expect(preview.sampleRecordCount).toBe(0);
  });

  it('counts actions and flags workflow elements', () => {
    const preview = buildTemplatePreview(
      bundle({
        actions: [
          { name: 'speichern', config: {} },
          { name: 'löschen', config: {} },
        ],
        pages: [{ slug: 'a', elements: [{ element_type: 'approval-inbox' }] }],
      })
    );
    expect(preview.actionCount).toBe(2);
    expect(preview.workflowStepHint).toBe(true);
  });

  it('builds a sketch from the default layout, mapping layout index → element type', () => {
    const preview = buildTemplatePreview(
      bundle({
        pages: [
          {
            slug: 'start',
            elements: [{ element_type: 'kpi' }, { element_type: 'table' }],
            layouts: {
              default: {
                version: 3,
                gridCols: 12,
                items: [
                  { elementId: 0, x: 0, y: 0, w: 4, h: 2 },
                  { elementId: 1, x: 0, y: 2, w: 12, h: 6 },
                ],
              },
            },
          },
        ],
      })
    );
    expect(preview.layoutSketch.gridCols).toBe(12);
    expect(preview.layoutSketch.items).toEqual([
      { x: 0, y: 0, w: 4, h: 2, elementType: 'kpi' },
      { x: 0, y: 2, w: 12, h: 6, elementType: 'table' },
    ]);
  });

  it('returns an empty sketch when the page has no layout (no invented arrangement)', () => {
    const preview = buildTemplatePreview(
      bundle({ pages: [{ slug: 'start', elements: [{ element_type: 'kpi' }] }] })
    );
    expect(preview.layoutSketch.items).toEqual([]);
  });

  it('skips layout items pointing at a missing element', () => {
    const preview = buildTemplatePreview(
      bundle({
        pages: [
          {
            slug: 'start',
            elements: [{ element_type: 'kpi' }],
            layouts: {
              default: {
                version: 3,
                gridCols: 12,
                items: [
                  { elementId: 0, x: 0, y: 0, w: 4, h: 2 },
                  { elementId: 9, x: 4, y: 0, w: 4, h: 2 },
                ],
              },
            },
          },
        ],
      })
    );
    expect(preview.layoutSketch.items).toHaveLength(1);
  });

  it('handles a bundle with no pages at all', () => {
    const preview = buildTemplatePreview(bundle());
    expect(preview).toMatchObject({ pageCount: 0, elementTypes: [], sampleRecordCount: 0 });
    expect(preview.layoutSketch.items).toEqual([]);
  });
});
