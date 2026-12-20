import type { PageElement } from '@morfira/types';
import { collectDataSourceRefs } from './collect-token-refs.js';

export interface DependencyGraph {
  /** changedRef → set of refNames that depend on it */
  dependents: Map<string, Set<string>>;
}

export function buildDependencyGraph(elements: PageElement[]): DependencyGraph {
  const dependents = new Map<string, Set<string>>();

  for (const el of elements) {
    if (!el.data_source || !el.ref_name) continue;

    for (const sourceRef of collectDataSourceRefs(el.data_source)) {
      if (!dependents.has(sourceRef)) dependents.set(sourceRef, new Set());
      dependents.get(sourceRef)!.add(el.ref_name);
    }
  }

  return { dependents };
}

/** BFS over transitive dependents starting from changedRef */
export function getAffectedRefNames(graph: DependencyGraph, changedRef: string): string[] {
  const affected = new Set<string>();
  const queue = [changedRef];

  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const dep of graph.dependents.get(current) ?? []) {
      if (!affected.has(dep)) {
        affected.add(dep);
        queue.push(dep);
      }
    }
  }

  return Array.from(affected);
}
