// @vitest-environment node
import { describe, it, expect } from 'vitest';

import {
  badgeCount,
  applyChoices,
  initialCollapsed,
  isCollapsible,
  openAncestors,
  parentIds,
  toggleCollapsed,
  visibleNodes,
  type NavNode,
} from '../nav-collapse.js';

/**
 * Collapse logic of the navigation menu. The rule that is easily built wrong: an entry
 * disappears as soon as **any ancestor** is collapsed — not just the direct parent.
 * If one checks only one level, a grandchild stays in the menu while its grandparent is closed,
 * and then stands there without a recognizable relation.
 */

/** a(1) ─ b(2) ─ c(3);  d(4) allein. */
const TREE: NavNode[] = [
  { id: 1, depth: 0, parentId: null, collapseMode: 'collapsed' },
  { id: 2, depth: 1, parentId: 1, collapseMode: 'expanded' },
  { id: 3, depth: 2, parentId: 2 },
  { id: 4, depth: 0, parentId: null },
];

describe('parentIds', () => {
  it('collects every id that has at least one child', () => {
    expect([...parentIds(TREE)].sort()).toEqual([1, 2]);
  });

  it('is empty for a flat menu', () => {
    expect(parentIds([{ id: 1, parentId: null }]).size).toBe(0);
  });
});

describe('isCollapsible', () => {
  const parents = parentIds(TREE);

  it('is true for a parent with a collapse mode', () => {
    expect(isCollapsible(TREE[0]!, parents)).toBe(true);
  });

  it('is false for a leaf, even with a mode set', () => {
    // A collapse arrow on a leaf would be a promise without content.
    expect(
      isCollapsible({ id: 4, depth: 0, parentId: null, collapseMode: 'collapsed' }, parents)
    ).toBe(false);
  });

  it('is false for a parent explicitly set to none', () => {
    expect(isCollapsible({ id: 1, depth: 0, parentId: null, collapseMode: 'none' }, parents)).toBe(
      false
    );
  });

  it('is false for a parent without a mode (the default stays as before)', () => {
    expect(isCollapsible({ id: 1, depth: 0, parentId: null }, parents)).toBe(false);
  });
});

describe('initialCollapsed', () => {
  it('closes exactly the parents configured as collapsed', () => {
    expect([...initialCollapsed(TREE)]).toEqual([1]);
  });

  it('leaves expanded parents open', () => {
    expect(initialCollapsed(TREE).has(2)).toBe(false);
  });

  it('ignores a collapsed mode on a leaf', () => {
    const leafOnly: NavNode[] = [{ id: 9, depth: 0, parentId: null, collapseMode: 'collapsed' }];
    expect(initialCollapsed(leafOnly).size).toBe(0);
  });
});

describe('visibleNodes', () => {
  it('returns everything when nothing is collapsed', () => {
    expect(visibleNodes(TREE, new Set()).map((n) => n.id)).toEqual([1, 2, 3, 4]);
  });

  it('hides direct children of a collapsed node', () => {
    expect(visibleNodes(TREE, new Set([2])).map((n) => n.id)).toEqual([1, 2, 4]);
  });

  it('hides GRANDchildren too — the whole ancestor chain counts', () => {
    // Without the chain, node 3 would stay although its grandparent 1 is closed.
    expect(visibleNodes(TREE, new Set([1])).map((n) => n.id)).toEqual([1, 4]);
  });

  it('keeps the collapsed node itself visible', () => {
    expect(visibleNodes(TREE, new Set([1])).some((n) => n.id === 1)).toBe(true);
  });

  it('terminates on a cyclic parent chain instead of hanging', () => {
    const cyclic: NavNode[] = [
      { id: 1, depth: 0, parentId: 2 },
      { id: 2, depth: 0, parentId: 1 },
    ];
    expect(visibleNodes(cyclic, new Set([99])).map((n) => n.id)).toEqual([1, 2]);
  });
});

describe('toggleCollapsed', () => {
  it('adds and removes without mutating the input', () => {
    const before = new Set([1]);
    const opened = toggleCollapsed(before, 1);
    expect(opened.has(1)).toBe(false);
    expect(before.has(1)).toBe(true);
    expect(toggleCollapsed(opened, 2).has(2)).toBe(true);
  });
});

/** Menu of the Core console in miniature: two collapsed groups, one with a grandchild. */
const SLUGGED = [
  { id: 10, slug: 'models', depth: 0, parentId: null, collapseMode: 'collapsed' as const },
  { id: 11, slug: 'budgets', depth: 1, parentId: 10, collapseMode: 'collapsed' as const },
  { id: 12, slug: 'budget-detail', depth: 2, parentId: 11 },
  { id: 20, slug: 'plugins', depth: 0, parentId: null, collapseMode: 'collapsed' as const },
  { id: 21, slug: 'tools', depth: 1, parentId: 20 },
  { id: 30, slug: 'settings', depth: 0, parentId: null },
];

describe('applyChoices', () => {
  it('lets a remembered choice override the configured start state', () => {
    const next = applyChoices(initialCollapsed(SLUGGED), SLUGGED, { models: false });
    expect(next.has(10)).toBe(false);
    expect(next.has(20)).toBe(true);
  });

  it('can close a group the configuration opens', () => {
    const open = SLUGGED.map((n) => ({ ...n, collapseMode: 'expanded' as const }));
    expect(applyChoices(initialCollapsed(open), open, { plugins: true }).has(20)).toBe(true);
  });

  it('keeps the configuration for groups without a choice (a group added later)', () => {
    expect(applyChoices(initialCollapsed(SLUGGED), SLUGGED, {}).has(20)).toBe(true);
  });

  it('ignores choices for pages that are no longer collapsible', () => {
  // `settings` has no subpages any more — an old decision must not hide it.
    expect(applyChoices(new Set(), SLUGGED, { settings: true, gone: true }).size).toBe(0);
  });
});

describe('openAncestors', () => {
  it('opens every collapsed ancestor of the active page, not only the direct parent', () => {
    const next = openAncestors(new Set([10, 11, 20]), SLUGGED, 12);
    expect([...next].sort()).toEqual([20]);
    expect(visibleNodes(SLUGGED, next).map((n) => n.id)).toContain(12);
  });

  it('returns the very same set when nothing has to open (no needless re-render)', () => {
    const collapsed = new Set([20]);
    expect(openAncestors(collapsed, SLUGGED, 11)).toBe(collapsed);
    expect(openAncestors(collapsed, SLUGGED, undefined)).toBe(collapsed);
  });

  it('does not open the active page itself — its own sub-pages stay as they are', () => {
    expect(openAncestors(new Set([10, 11]), SLUGGED, 11).has(11)).toBe(true);
  });

  it('does not mutate the input', () => {
    const before = new Set([10]);
    openAncestors(before, SLUGGED, 11);
    expect(before.has(10)).toBe(true);
  });

  it('terminates on a cyclic parent chain', () => {
    const cyclic: NavNode[] = [
      { id: 1, depth: 0, parentId: 2 },
      { id: 2, depth: 0, parentId: 1 },
    ];
    expect([...openAncestors(new Set([1, 2]), cyclic, 1)]).toEqual([]);
  });
});

describe('badgeCount — Zähler am Menü-Eintrag (ADR 0192)', () => {
  const nodes = [
    { id: 1, parentId: null },
    { id: 2, parentId: 1 },
    { id: 3, parentId: 2 },
  ];
  const counts = { 1: 1, 2: 2, 3: 4 };

  it('zeigt aufgeklappt nur den eigenen Zähler', () => {
    expect(badgeCount({ id: 1 }, nodes, counts, new Set())).toBe(1);
  });

  it('trägt zugeklappt die Zähler aller Nachfahren mit', () => {
    expect(badgeCount({ id: 1 }, nodes, counts, new Set([1]))).toBe(7);
  });

  it('übersteht einen Zyklus', () => {
    const zyklus = [
      { id: 1, parentId: 2 },
      { id: 2, parentId: 1 },
    ];
    expect(badgeCount({ id: 1 }, zyklus, { 1: 1, 2: 2 }, new Set([1]))).toBe(3);
  });
});
