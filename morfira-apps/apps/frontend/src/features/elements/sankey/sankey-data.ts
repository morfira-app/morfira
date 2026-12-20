/**
 * Pure helper for the `sankey` element: turn flat (source, target, value) rows
 * into the `{ nodes, links }` shape Recharts' Sankey expects (links reference
 * nodes by index). Kept separate so the index mapping is unit-testable.
 */

export interface SankeyInput {
  rows: Record<string, unknown>[];
  sourceField: string;
  targetField: string;
  valueField?: string;
}

export interface SankeyData {
  nodes: Array<{ name: string }>;
  links: Array<{ source: number; target: number; value: number }>;
}

function toValue(value: unknown): number {
  if (typeof value === 'number') return value;
  const n = parseFloat(String(value ?? ''));
  return Number.isFinite(n) && n > 0 ? n : 1;
}

export function buildSankey(input: SankeyInput): SankeyData {
  const { rows, sourceField, targetField, valueField } = input;
  const index = new Map<string, number>();
  const nodes: Array<{ name: string }> = [];

  const nodeIndex = (name: string): number => {
    const existing = index.get(name);
    if (existing !== undefined) return existing;
    const idx = nodes.length;
    index.set(name, idx);
    nodes.push({ name });
    return idx;
  };

  const links: SankeyData['links'] = [];
  for (const row of rows) {
    const source = String(row[sourceField] ?? '');
    const target = String(row[targetField] ?? '');
    if (!source || !target || source === target) continue;
    links.push({
      source: nodeIndex(source),
      target: nodeIndex(target),
      value: valueField ? toValue(row[valueField]) : 1,
    });
  }

  return { nodes, links };
}
