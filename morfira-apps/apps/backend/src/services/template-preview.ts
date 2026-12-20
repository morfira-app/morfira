import type { TemplateBundle } from '@morfira/zod-schemas';
import { localizedText } from './localized-text.js';

/**
 * Preview of a template — **derived from the bundle**, not maintained as a second data source.
 *
 * Until 2026-08-11 the gallery showed only name and description. That made it impossible to tell what a
 * template brings along at all — and whoever instantiated it landed, in the worst case, in front of two
 * empty boxes (the shipped "KPI-Dashboard" consisted of one KPI tile and one chart,
 * both without a data source).
 *
 * Deliberately **no** new columns on `app_template`: every field that maintains the preview twice
 * drifts away from the bundle as soon as someone changes the template. Everything here is a pure function of the
 * bundle — by construction it cannot go stale. A screenshot would need render infrastructure
 * and go stale at the first theme change; the frontend draws the layout sketch instead from
 * `layoutSketch`.
 */

export interface TemplatePreviewPage {
  slug: string;
  title: string;
  /** Element types of this page in layout order (duplicates kept — they show weight). */
  elementTypes: string[];
}

export interface TemplateSketchItem {
  /** Grid coordinates from the bundle layout (columns 0…gridCols-1). */
  x: number;
  y: number;
  w: number;
  h: number;
  elementType: string;
}

export interface TemplatePreview {
  pageCount: number;
  pages: TemplatePreviewPage[];
  /** Element types used, deduplicated and sorted — the "Bausteine" (building blocks) row of the card. */
  elementTypes: string[];
  actionCount: number;
  workflowStepHint: boolean;
  collections: string[];
  /** Number of sample records supplied across all collections (0 = empty shell). */
  sampleRecordCount: number;
  /** Grid sketch of the first page for the card preview (empty if no layout is stored). */
  layoutSketch: { gridCols: number; items: TemplateSketchItem[] };
}

const EMPTY_SKETCH = { gridCols: 12, items: [] as TemplateSketchItem[] };

/**
 * Sketch of the first page: grid positions + element type per tile. Uses the default layout
 * (`layouts.default`, otherwise the first one stored); without a layout the sketch stays empty instead of
 * showing an invented arrangement.
 */
function buildSketch(bundle: TemplateBundle): TemplatePreview['layoutSketch'] {
  const page = bundle.pages[0];
  if (!page) return EMPTY_SKETCH;

  const layouts = page.layouts ?? {};
  const layout = layouts['default'] ?? Object.values(layouts)[0];
  if (!layout) return EMPTY_SKETCH;

  const rawItems = Array.isArray(layout['items']) ? (layout['items'] as unknown[]) : [];
  const gridCols = typeof layout['gridCols'] === 'number' ? layout['gridCols'] : 12;

  const items: TemplateSketchItem[] = [];
  for (const raw of rawItems) {
    if (typeof raw !== 'object' || raw === null) continue;
    const item = raw as Record<string, unknown>;
    // In the bundle `elementId` is the **index** in `page.elements` (natural key instead of
    // DB id, so that the import can remap) — exactly what we need here.
    const index = typeof item['elementId'] === 'number' ? item['elementId'] : -1;
    const element = page.elements[index];
    if (!element) continue;
    items.push({
      x: typeof item['x'] === 'number' ? item['x'] : 0,
      y: typeof item['y'] === 'number' ? item['y'] : 0,
      w: typeof item['w'] === 'number' ? item['w'] : 1,
      h: typeof item['h'] === 'number' ? item['h'] : 1,
      elementType: element.element_type,
    });
  }
  return { gridCols, items };
}

/** Everything the gallery shows about a template — derived purely from the bundle. */
export function buildTemplatePreview(bundle: TemplateBundle, locale?: string): TemplatePreview {
  const pages: TemplatePreviewPage[] = bundle.pages.map((page) => ({
    slug: page.slug,
    title: localizedText(page.meta?.['title'], locale) || page.slug,
    elementTypes: page.elements.map((el) => el.element_type),
  }));

  const elementTypes = [...new Set(pages.flatMap((p) => p.elementTypes))].sort();

  // Collections come from two sources: the typed schema and the sample data. A
  // template can bring data without defining a schema (the record store is schema-free).
  const collections = [
    ...new Set([
      ...(bundle.recordSchemas ?? []).map((s) => s.collection),
      ...(bundle.sampleRecords ?? []).map((s) => s.collection),
    ]),
  ].sort();

  return {
    pageCount: bundle.pages.length,
    pages,
    elementTypes,
    actionCount: (bundle.actions ?? []).length,
    // Workflows are cross-app and do not travel in the bundle; a workflow element on a page
    // is the only hint the template can give about it.
    workflowStepHint: elementTypes.some((t) => t.startsWith('workflow-') || t === 'approval-inbox'),
    collections,
    sampleRecordCount: (bundle.sampleRecords ?? []).reduce((sum, s) => sum + s.rows.length, 0),
    layoutSketch: buildSketch(bundle),
  };
}
