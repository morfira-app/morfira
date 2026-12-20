// @vitest-environment node
import { describe, it, expect } from 'vitest';

import { buildPathTree } from '../build-tree.js';

/**
 * Tree from path strings. Unlike parent references, there are no folder
 * rows here: a folder exists because a path names it. Exactly this derivation is tested —
 * including the spellings that come from real inputs.
 */
const labels = (nodes: ReturnType<typeof buildPathTree>): unknown =>
  nodes.map((n) => (n.children.length ? { [n.label]: labels(n.children) } : n.label));

describe('buildPathTree', () => {
  const base = { pathField: 'folder', labelField: 'title' };

  it('legt Notizen ohne Pfad in die Wurzel', () => {
    const rows = [{ id: '1', title: 'Lose Notiz' }];
    expect(labels(buildPathTree({ ...base, rows }))).toEqual(['Lose Notiz']);
  });

  it('leitet Ordner aus dem Pfad ab', () => {
    const rows = [{ id: '1', title: 'Plan', folder: 'Projekte/2026' }];
    expect(labels(buildPathTree({ ...base, rows }))).toEqual([
      { Projekte: [{ '2026': ['Plan'] }] },
    ]);
  });

  it('teilt sich Ordner zwischen Geschwistern', () => {
    const rows = [
      { id: '1', title: 'A', folder: 'Projekte' },
      { id: '2', title: 'B', folder: 'Projekte' },
    ];
    // Only ONE folder node, not two.
    const tree = buildPathTree({ ...base, rows });
    expect(tree).toHaveLength(1);
    expect(tree[0]?.children.map((c) => c.label)).toEqual(['A', 'B']);
  });

  it('verzweigt gemeinsame Präfixe korrekt', () => {
    const rows = [
      { id: '1', title: 'A', folder: 'Projekte/2026' },
      { id: '2', title: 'B', folder: 'Projekte/2025' },
    ];
    const tree = buildPathTree({ ...base, rows });
    expect(tree).toHaveLength(1);
    expect(tree[0]?.children.map((c) => c.label)).toEqual(['2026', '2025']);
  });

  it('ignoriert überzählige, führende und nachlaufende Trenner', () => {
    const rows = [{ id: '1', title: 'A', folder: '/Projekte//2026/' }];
    expect(labels(buildPathTree({ ...base, rows }))).toEqual([
      { Projekte: [{ '2026': ['A'] }] },
    ]);
  });

  it('mischt Wurzel- und Ordnerinhalte', () => {
    const rows = [
      { id: '1', title: 'Oben' },
      { id: '2', title: 'Drin', folder: 'Ordner' },
    ];
    expect(labels(buildPathTree({ ...base, rows }))).toEqual(['Oben', { Ordner: ['Drin'] }]);
  });

  it('reicht die Zeile am Blatt durch', () => {
    const row = { id: '7', title: 'A', folder: 'X' };
    const leaf = buildPathTree({ ...base, rows: [row] })[0]?.children[0];
    expect(leaf?.row).toBe(row);
    expect(leaf?.id).toBe('7');
  });

  it('kommt mit einem anderen Trenner zurecht', () => {
    const rows = [{ id: '1', title: 'A', folder: 'a\\b' }];
    expect(labels(buildPathTree({ ...base, rows, separator: '\\' }))).toEqual([
      { a: [{ b: ['A'] }] },
    ]);
  });

  it('überspringt Zeilen ohne Kennung und Beschriftung', () => {
    expect(buildPathTree({ ...base, rows: [{ folder: 'X' }] })).toEqual([]);
  });
});
