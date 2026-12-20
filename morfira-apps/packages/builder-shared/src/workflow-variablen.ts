import type { BuilderProblem, FlowProblemConfig } from './builder-problems.js';

/**
 * The data contract of a workflow: which variables a
 * step writes, which it reads, and which are available before it.
 *
 * Until now `resultKey` was a free text field, and no checker knew the variables — a
 * typo (`${vars.angbot}`) was noticed only at runtime, as an empty value. Now the
 * builder computes them from the graph: the context inspector names them, and the Problems panel reports a
 * read access that is almost certainly wrong. **Advisory**: start values (from the trigger element, from an
 * event, from `invoke_workflow`) are not known to the graph.
 */

/** Fields under which a step stores its result. */
const SCHREIB_FELDER = ['resultKey', 'outputKey', 'errorKey'] as const;
/** Fields that name a variable (dot path) that the step reads. */
const LESE_FELDER = ['sourceKey', 'inputKey', 'listKey', 'rowsKey'] as const;

const VARS_TOKEN = /\$\{vars\.([A-Za-z_][A-Za-z0-9_]*)/g;

type Knoten = Record<string, unknown> & { id: string; type: string };

function wurzel(pfad: unknown): string | null {
  if (typeof pfad !== 'string' || !pfad.trim()) return null;
  const teil = pfad.trim().split('.')[0] ?? '';
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(teil) ? teil : null;
}

/** The variables that a step writes. */
export function writtenVars(node: Record<string, unknown>): string[] {
  const out = new Set<string>();
  for (const f of SCHREIB_FELDER) {
    const w = wurzel(node[f]);
    if (w) out.add(w);
  }
  if (node['type'] === 'set_variable') {
    const w = wurzel(node['key']);
    if (w) out.add(w);
  }
  // A task without `outputKey` stores under `inputKey` or `interactionResult` (ADR 0037/0415).
  if (node['type'] === 'user_interaction' && !wurzel(node['outputKey'])) {
    const hatVertrag = Array.isArray(node['fields']) && node['fields'].length > 0;
    out.add((!hatVertrag && wurzel(node['inputKey'])) || 'interactionResult');
  }
  if (Array.isArray(node['branches'])) {
    for (const b of node['branches']) {
      const w = wurzel((b as Record<string, unknown> | null)?.['resultKey']);
      if (w) out.add(w);
    }
  }
  return [...out];
}

function sammleTokens(v: unknown, out: Set<string>): void {
  if (typeof v === 'string') {
    for (const m of v.matchAll(VARS_TOKEN)) if (m[1]) out.add(m[1]);
  } else if (Array.isArray(v)) {
    for (const x of v) sammleTokens(x, out);
  } else if (v && typeof v === 'object') {
    for (const x of Object.values(v)) sammleTokens(x, out);
  }
}

/** The variables that a step reads — tokens `${vars.x}` and the read fields. */
export function readVars(node: Record<string, unknown>): string[] {
  const out = new Set<string>();
  sammleTokens(node, out);
  for (const f of LESE_FELDER) {
    const w = wurzel(node[f]);
    if (w) out.add(w);
  }
  if (node['type'] === 'user_interaction' && Array.isArray(node['fields'])) {
    for (const f of node['fields'] as Array<Record<string, unknown>>) {
      if (f?.['mode'] === 'fill' && !f['from']) continue;
      const w = wurzel(f?.['from'] ?? f?.['key']);
      if (w) out.add(w);
    }
  }
  // What a step writes itself, it does not read "from before" (`for_each` with `itemVar`).
  const eigene = new Set([...writtenVars(node), wurzel(node['itemVar'])].filter(Boolean));
  return [...out].filter((v) => !eigene.has(v));
}

/** All predecessors of a node in the graph (transitive). */
function vorgaenger(config: FlowProblemConfig, nodeId: string): Set<string> {
  const davor = new Map<string, string[]>();
  for (const e of config.edges) davor.set(e.target, [...(davor.get(e.target) ?? []), e.source]);
  const out = new Set<string>();
  const stapel = [...(davor.get(nodeId) ?? [])];
  while (stapel.length > 0) {
    const id = stapel.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    stapel.push(...(davor.get(id) ?? []));
  }
  return out;
}

/** The variables that a step has set before a node (via any path). */
export function varsBefore(config: FlowProblemConfig, nodeId: string): string[] {
  const ids = vorgaenger(config, nodeId);
  const out = new Set<string>();
  for (const n of config.nodes as Knoten[]) {
    if (ids.has(n.id)) for (const v of writtenVars(n)) out.add(v);
  }
  return [...out].sort();
}

/** All variables that any step of the workflow sets. */
export function allWrittenVars(config: FlowProblemConfig): string[] {
  const out = new Set<string>();
  for (const n of config.nodes as Knoten[]) for (const v of writtenVars(n)) out.add(v);
  return [...out].sort();
}

/** Edit distance of two short names (for the typo hint). */
function abstand(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i]![j] = Math.min(
        d[i - 1]![j]! + 1,
        d[i]![j - 1]! + 1,
        d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
  }
  return d[a.length]![b.length]!;
}

/**
 * Advisory, and only where the finding is almost certainly an error: a step reads a variable
 * that is set only **after** it (`varSetLater`), or one that is set nowhere but looks
 * confusingly similar to a set one (`varTypo`). A variable that is set nowhere and resembles none
 * is usually a start value (trigger, event) — the checker stays silent on that;
 * a message on every event-driven workflow would get it switched off.
 */
export function collectWorkflowVarProblems(config: FlowProblemConfig): BuilderProblem[] {
  const problems: BuilderProblem[] = [];
  const ueberall = allWrittenVars(config);
  for (const n of config.nodes as Knoten[]) {
    if (n.type === 'start') continue;
    const davor = new Set(varsBefore(config, n.id));
    const node = (n['name'] as string | undefined) || n.type;
    for (const v of readVars(n)) {
      if (davor.has(v)) continue;
      if (ueberall.includes(v)) {
        problems.push({
          id: `var-later:${n.id}:${v}`,
          severity: 'warning',
          messageKey: 'problems.varSetLater',
          messageParams: { node, variable: v },
          targetId: n.id,
        });
        continue;
      }
      const aehnlich = ueberall.find((w) => v.length >= 4 && abstand(v, w) <= 2);
      if (aehnlich) {
        problems.push({
          id: `var-typo:${n.id}:${v}`,
          severity: 'warning',
          messageKey: 'problems.varTypo',
          messageParams: { node, variable: v, suggestion: aehnlich },
          targetId: n.id,
        });
      }
    }
  }
  return problems;
}
