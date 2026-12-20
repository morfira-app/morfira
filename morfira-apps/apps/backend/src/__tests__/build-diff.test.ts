import { describe, it, expect } from 'vitest';
import type { AppBundle } from '@morfira/zod-schemas';
import { diffAppBundles } from '../services/ai/build-diff.js';

function bundle(overrides: Partial<AppBundle> = {}): AppBundle {
  return {
    morfiraExport: 1,
    application: { slug: 'app', name: 'App' },
    pages: [],
    ...overrides,
  } as AppBundle;
}

const page = (slug: string, elements: AppBundle['pages'][number]['elements'] = []) => ({
  slug,
  elements,
});
const el = (element_type: string, ref_name: string, config: Record<string, unknown> = {}) => ({
  element_type,
  ref_name,
  config,
});

describe('diffAppBundles', () => {
  it('reports no changes for identical bundles', () => {
    const b = bundle({ pages: [page('home', [el('text', 't')])] });
    const d = diffAppBundles(b, structuredClone(b));
    expect(d.hasChanges).toBe(false);
    expect(d.pages.added).toEqual([]);
    expect(d.elements).toEqual({ added: 0, removed: 0, changed: 0 });
  });

  it('detects an added page', () => {
    const before = bundle();
    const after = bundle({ pages: [page('home', [el('text', 't')])] });
    const d = diffAppBundles(before, after);
    expect(d.pages.added).toEqual(['home']);
    expect(d.elements.added).toBe(1);
    expect(d.hasChanges).toBe(true);
  });

  it('detects an added and a changed element on an existing page', () => {
    const before = bundle({ pages: [page('home', [el('text', 't', { value: 'a' })])] });
    const after = bundle({
      pages: [page('home', [el('text', 't', { value: 'b' }), el('kpi', 'k')])],
    });
    const d = diffAppBundles(before, after);
    expect(d.pages.changed).toEqual(['home']); // page JSON differs
    expect(d.elements.added).toBe(1); // kpi added
    expect(d.elements.changed).toBe(1); // text config changed
  });

  it('diffs actions and collections by natural key', () => {
    const before = bundle({ actions: [{ name: 'save', config: {} }] });
    const after = bundle({
      actions: [
        { name: 'save', config: { steps: [1] } },
        { name: 'delete', config: {} },
      ],
      recordSchemas: [{ collection: 'contacts', fields: [] }],
    });
    const d = diffAppBundles(before, after);
    expect(d.actions.added).toEqual(['delete']);
    expect(d.actions.changed).toEqual(['save']);
    expect(d.collections.added).toEqual(['contacts']);
  });

  it('is stable against object key order (canonical compare)', () => {
    const before = bundle({ pages: [page('home', [el('text', 't', { a: 1, b: 2 })])] });
    const after = bundle({ pages: [page('home', [el('text', 't', { b: 2, a: 1 })])] });
    expect(diffAppBundles(before, after).hasChanges).toBe(false);
  });
});
