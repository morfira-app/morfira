import { describe, it, expect } from 'vitest';

import { canonical, diffPages } from '../services/factory-state.js';
import type { AppBundle } from '@morfira/zod-schemas';

/**
 * Factory state (ADR 0066): the deviation report must fire **exactly when** the visible content of a
 * page has changed. A diff that fires without a real difference is ignored after the third false
 * alarm — then it may as well go.
 */
const page = (slug: string, over: Record<string, unknown> = {}) => ({
  slug,
  meta: { title: slug },
  elements: [{ element_type: 'text', ref_name: 'a', config: { text: 'hallo' }, sort_order: 0 }],
  layouts: {},
  uiRules: [],
  sortOrder: 0,
  ...over,
});
const bundle = (pages: unknown[]): AppBundle => ({ pages } as unknown as AppBundle);

describe('canonical', () => {
  it('macht Schlüssel-Reihenfolge bedeutungslos', () => {
    // Without sorting, two pages with identical content would look different just because the database
    // returned their JSONB fields in a different order — the most common cause of false alarms.
    expect(canonical({ a: 1, b: { c: 2, d: 3 } })).toBe(canonical({ b: { d: 3, c: 2 }, a: 1 }));
  });

  it('unterscheidet echte Wertunterschiede', () => {
    expect(canonical({ a: 1 })).not.toBe(canonical({ a: 2 }));
  });
});

describe('diffPages', () => {
  it('meldet eine unveränderte Seite als unverändert', () => {
    const d = diffPages(bundle([page('models')]), bundle([page('models')]));
    expect(d).toEqual([{ slug: 'models', title: 'models', status: 'unchanged' }]);
  });

  it('erkennt eine geänderte Element-Konfiguration', () => {
    const geaendert = page('models', {
      elements: [{ element_type: 'text', ref_name: 'a', config: { text: 'anders' }, sort_order: 0 }],
    });
    const d = diffPages(bundle([geaendert]), bundle([page('models')]));
    expect(d[0]?.status).toBe('changed');
  });

  it('ignoriert eine reine Verschiebung im Menü', () => {
    // Whoever only changes the order has not changed the page — a return-path offer for that
    // would be noise and would hide the real hits.
    const verschoben = page('models', { sortOrder: 99, parentSlug: 'betrieb' });
    const d = diffPages(bundle([verschoben]), bundle([page('models')]));
    expect(d[0]?.status).toBe('unchanged');
  });

  it('unterscheidet hinzugefügte von entfernten Seiten', () => {
    const d = diffPages(bundle([page('models'), page('eigen')]), bundle([page('models'), page('weg')]));
    const byslug = Object.fromEntries(d.map((p) => [p.slug, p.status]));
    expect(byslug).toEqual({ models: 'unchanged', eigen: 'added', weg: 'removed' });
  });

  it('nutzt den Seitentitel für die Anzeige, nicht nur den Slug', () => {
    const mitTitel = page('models', { meta: { title: 'Modelle' } });
    const d = diffPages(bundle([mitTitel]), bundle([mitTitel]));
    expect(d[0]?.title).toBe('Modelle');
  });

  it('liefert eine stabile Reihenfolge', () => {
    // The list ends up unchanged in the UI; rows jumping between two fetches
    // make it unusable.
    const d = diffPages(bundle([page('z'), page('a'), page('m')]), bundle([page('a')]));
    expect(d.map((p) => p.slug)).toEqual(['a', 'm', 'z']);
  });
});
