/**
 * Pure helper that turns a flat adjacency list (id / parentId rows) into a nested
 * tree. Used by the `tree` element; kept separate so the (cycle-safe) build is
 * unit-testable.
 */

export interface TreeInput {
  rows: Record<string, unknown>[];
  idField: string;
  parentField: string;
  labelField: string;
}

export interface TreeNode {
  id: string;
  label: string;
  children: TreeNode[];
  /**
   * The row that produced the node — with parent references every node, in path mode the
   * leaves (folders are derived and have none).
   */
  row?: Record<string, unknown>;
}

export interface PathTreeInput {
  rows: Record<string, unknown>[];
  /** Field with the path, e.g. "Projekte/2026" — empty/missing means root. */
  pathField: string;
  labelField: string;
  separator?: string;
}

/**
 * Builds a tree from **path strings** instead of parent references: "Projekte/2026" produces the
 * folder nodes "Projekte" and "2026", with the row hanging below as a leaf.
 *
 * Meant for existing data that keeps its hierarchy like a file system (note folders, categories) —
 * there is no parent row a `parentField` could point to. Folders are derived: they exist because a
 * path names them, not as records of their own.
 *
 * Pure and tolerant: repeated, leading and trailing separators are ignored, rows without a path
 * end up in the root, and the order of the input is preserved.
 */
export function buildPathTree(input: PathTreeInput): TreeNode[] {
  const { rows, pathField, labelField, separator = '/' } = input;
  const roots: TreeNode[] = [];
  const folders = new Map<string, TreeNode>();

  const folderNode = (segments: string[]): TreeNode | undefined => {
    let parentChildren = roots;
    let node: TreeNode | undefined;
    let key = '';
    for (const segment of segments) {
      key = key ? `${key}${separator}${segment}` : segment;
      let existing = folders.get(key);
      if (!existing) {
        existing = { id: `folder:${key}`, label: segment, children: [] };
        folders.set(key, existing);
        parentChildren.push(existing);
      }
      node = existing;
      parentChildren = existing.children;
    }
    return node;
  };

  for (const row of rows) {
    const segments = String(row[pathField] ?? '')
      .split(separator)
      .map((s) => s.trim())
      .filter(Boolean);
    const leaf: TreeNode = {
      id: String(row['id'] ?? row[labelField] ?? ''),
      label: String(row[labelField] ?? ''),
      children: [],
      row,
    };
    if (!leaf.id && !leaf.label) continue;
    const parent = folderNode(segments);
    (parent ? parent.children : roots).push(leaf);
  }

  return roots;
}

export function buildTree(input: TreeInput): TreeNode[] {
  const { rows, idField, parentField, labelField } = input;
  const nodes = new Map<string, TreeNode>();

  // First pass: create every node.
  for (const r of rows) {
    const id = String(r[idField] ?? '');
    if (!id) continue;
    nodes.set(id, { id, label: String(r[labelField] ?? id), children: [], row: r });
  }

  const roots: TreeNode[] = [];

  // Second pass: link children to parents. Unknown/empty/self parent → root.
  for (const r of rows) {
    const id = String(r[idField] ?? '');
    const node = nodes.get(id);
    if (!node) continue;
    const parentId = String(r[parentField] ?? '');
    const parent = parentId && parentId !== id ? nodes.get(parentId) : undefined;
    if (parent) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }

  // Cycle guard: a pure cycle (A→B→A) has no root, so its nodes would be lost.
  // Promote any node unreachable from the collected roots to a root of its own.
  const reachable = new Set<string>();
  const stack = [...roots];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || reachable.has(node.id)) continue;
    reachable.add(node.id);
    stack.push(...node.children);
  }
  for (const [id, node] of nodes) {
    if (!reachable.has(id)) roots.push(node);
  }

  return roots;
}
