import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import type { ElementProps } from '../registry.js';
import EmptyState, { emptyReason } from '../EmptyState.js';
import { usePageContext } from '../../page-context/use-page-context.js';
import { useResolvedTemplate } from '../../page-context/use-element-value.js';
import { executeElementAction } from '../element-action.js';
import { resolveRowTemplate } from '../table/formatters.js';
import { buildPathTree, buildTree, type TreeNode } from './build-tree.js';

interface TreeConfig {
  idField?: string;
  parentField?: string;
  labelField?: string;
  defaultExpanded?: boolean;
  /** Alternative to the parent column: path field like "Projekte/2026" — folders are derived. */
  pathField?: string;
  pathSeparator?: string;
  /**
   * Target on clicking an entry with a row of its own, e.g. `?note_id=${row.id}` (ADR 0191).
   * `${row.<field>}` comes from the row, other tokens from the page. Without it the tree is a pure
   * display as before.
   */
  itemUrl?: string;
  /**
   * Identifier of the entry currently open (token, e.g. `${params.note_id}`) — it is highlighted.
   * Compared with `idField`, in path mode with `id`.
   */
  currentValue?: string;
  /** Text of its own if the data source returns nothing (ADR 0197) — instead of the build hint. */
  emptyText?: string;
}

/** The identifier of a row that `currentValue` is compared with (pure). */
export function rowKey(row: Record<string, unknown> | undefined, idField: string): string {
  const v = row?.[idField];
  return v === null || v === undefined ? '' : String(v);
}

interface NodeInteraction {
  onOpen: ((row: Record<string, unknown>) => void) | undefined;
  current: string;
  idField: string;
}

function TreeNodeView({
  node,
  depth,
  expandAll,
  interaction,
}: {
  node: TreeNode;
  depth: number;
  expandAll: boolean;
  interaction: NodeInteraction;
}) {
  const [open, setOpen] = useState(expandAll);
  const hasChildren = node.children.length > 0;
  const { onOpen, current, idField } = interaction;
  const isCurrent = current !== '' && rowKey(node.row, idField) === current;

  return (
    <li>
      <div
        className="flex items-center gap-1 py-0.5 text-sm text-gray-700 dark:text-gray-200"
        style={{ paddingLeft: `${depth * 16}px` }}
      >
        {hasChildren ? (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="w-4 text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 shrink-0"
          >
            {open ? '▾' : '▸'}
          </button>
        ) : (
          <span className="w-4 text-gray-300 dark:text-gray-600 shrink-0">•</span>
        )}
        {onOpen && node.row ? (
          <button
            type="button"
            onClick={() => onOpen(node.row!)}
            aria-current={isCurrent ? 'page' : undefined}
            className={`min-w-0 truncate rounded px-1 text-left hover:bg-gray-100 dark:hover:bg-gray-700 ${
              isCurrent
                ? 'bg-blue-50 dark:bg-blue-950/40 font-medium text-blue-700 dark:text-blue-300'
                : ''
            }`}
          >
            {node.label}
          </button>
        ) : (
          <span className={isCurrent ? 'font-medium text-blue-700 dark:text-blue-300' : ''}>
            {node.label}
          </span>
        )}
      </div>
      {hasChildren && open && (
        <ul>
          {node.children.map((child) => (
            <TreeNodeView
              key={child.id}
              node={child}
              depth={depth + 1}
              expandAll={expandAll}
              interaction={interaction}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * Hierarchical tree from a flat adjacency list (id / parentId / label columns).
 * Build logic lives in the pure, tested `build-tree.ts`. With `itemUrl` it becomes navigation: a
 * click on an entry with a row of its own jumps there (ADR 0191).
 */
export default function TreeElement({ element, initialData }: ElementProps) {
  const config = element.config as unknown as TreeConfig;
  const rows = initialData as Record<string, unknown>[];
  const ctx = usePageContext();
  const navigate = useNavigate();
  const current = useResolvedTemplate(config.currentValue ?? '');
  // An unresolved token (no note open) highlights nothing.
  const currentKey = current.includes('${') ? '' : current;
  const itemUrl = config.itemUrl;
  const onOpen = useCallback(
    (row: Record<string, unknown>) => {
      if (!itemUrl) return;
      void executeElementAction(
        { type: 'navigate', url: resolveRowTemplate(itemUrl, row) },
        {
          ctx,
          navigate: (o) => navigate(o as never),
          ...(element.ref_name ? { source: element.ref_name } : {}),
          payload: row,
        }
      );
    },
    [itemUrl, ctx, navigate, element.ref_name]
  );
  // Two sources for the hierarchy: parent references (default) or a path field like
  // "Projekte/2026" — the latter for existing data that keeps its order like a file system and
  // has no parent row a parentField could point to.
  const pathMode = Boolean(config.pathField);

  const roots = useMemo(() => {
    if (!config.labelField) return [];
    if (pathMode) {
      return buildPathTree({
        rows,
        pathField: config.pathField as string,
        labelField: config.labelField,
        ...(config.pathSeparator ? { separator: config.pathSeparator } : {}),
      });
    }
    if (!config.idField) return [];
    return buildTree({
      rows,
      idField: config.idField,
      parentField: config.parentField ?? 'parent_id',
      labelField: config.labelField,
    });
  }, [
    rows,
    pathMode,
    config.idField,
    config.parentField,
    config.labelField,
    config.pathField,
    config.pathSeparator,
  ]);

  if (!config.labelField || (!pathMode && !config.idField)) {
    return (
      <div className="h-full flex items-center justify-center text-xs text-gray-400 dark:text-gray-500 bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 p-4 text-center">
        Baum — Beschriftungs-Feld setzen, dazu ein ID-Feld (Eltern-Bezüge) oder ein Pfad-Feld
      </div>
    );
  }

  return (
    <div className="h-full overflow-auto bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 shadow-sm p-3">
      {roots.length === 0 ? (
        <EmptyState
          reason={emptyReason(element)}
          element={element}
          {...(config.emptyText && emptyReason(element) === 'no-rows'
            ? { message: config.emptyText }
            : {})}
        />
      ) : (
        <ul>
          {roots.map((node) => (
            <TreeNodeView
              key={node.id}
              node={node}
              depth={0}
              expandAll={config.defaultExpanded !== false}
              interaction={{
                onOpen: itemUrl ? onOpen : undefined,
                current: currentKey,
                idField: pathMode ? 'id' : (config.idField ?? 'id'),
              }}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
