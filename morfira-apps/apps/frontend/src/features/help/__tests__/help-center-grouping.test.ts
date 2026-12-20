// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { HELP_CATEGORIES } from '@morfira/zod-schemas';

import { CATEGORY_ORDER, groupHelpIndex } from '../HelpCenterPage.js';
import type { HelpIndexEntry } from '../use-help-doc.js';

/**
 * Catalog rules of the Help center. The index from `GET /api/help` contains **all** rows of the
 * `help_doc` table — also placeholders without content. They must not get into the catalog,
 * otherwise a click leads to an empty page.
 */

function entry(over: Partial<HelpIndexEntry>): HelpIndexEntry {
  return {
    category: 'element',
    type_key: 'table',
    lang: 'de',
    title: 'Tabelle',
    updated_at: null,
    updated_by: null,
    has_content: true,
    ...over,
  };
}

describe('groupHelpIndex', () => {
  it('groups entries by category', () => {
    const grouped = groupHelpIndex([
      entry({ category: 'element', type_key: 'table' }),
      entry({ category: 'element', type_key: 'kpi' }),
      entry({ category: 'action_step', type_key: 'send_email' }),
    ]);
    expect(grouped.get('element')).toHaveLength(2);
    expect(grouped.get('action_step')).toHaveLength(1);
  });

  it('drops entries without content', () => {
    const grouped = groupHelpIndex([
      entry({ type_key: 'table', has_content: true }),
      entry({ type_key: 'kpi', has_content: false }),
    ]);
    expect(grouped.get('element')?.map((e) => e.type_key)).toEqual(['table']);
  });

  it('omits a category entirely when all its docs are empty', () => {
    const grouped = groupHelpIndex([
      entry({ category: 'report_block', type_key: 'heading', has_content: false }),
    ]);
    expect(grouped.has('report_block')).toBe(false);
  });

  it('preserves the incoming order within a category (backend sorts by type_key)', () => {
    const grouped = groupHelpIndex([
      entry({ type_key: 'chart' }),
      entry({ type_key: 'kpi' }),
      entry({ type_key: 'table' }),
    ]);
    expect(grouped.get('element')?.map((e) => e.type_key)).toEqual(['chart', 'kpi', 'table']);
  });

  it('returns an empty map for an empty index', () => {
    expect(groupHelpIndex([]).size).toBe(0);
  });
});

describe('CATEGORY_ORDER', () => {
  it('covers every help category exactly once', () => {
    // Check against the ONE source of categories instead of a copy — the copy promptly drifted
    // apart with the design extension (ADR 0088).
    expect([...CATEGORY_ORDER].sort()).toEqual([...HELP_CATEGORIES].sort());
  });
});
