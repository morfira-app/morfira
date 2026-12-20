import { Handle, Position, type NodeProps } from '@xyflow/react';

/**
 * Custom React Flow node for one table in the visual SQL canvas (MS-Access-style diagram pane).
 * Lists the table's columns; a checkbox toggles a column into the SELECT list, and each column row
 * exposes a handle on **both** sides (`l:<col>`, `r:<col>`) so a join can be drawn from either side;
 * the canvas runs React Flow in loose connection mode, so any handle may start or end a line. Which
 * side a join line actually uses is the edge's decision (`JoinEdge`, ADR 0209): the nearer one.
 * Pure presentation — every mutation is delegated to the callbacks supplied via `node.data`.
 *
 * Each handle sits **inside its own row** (the row is `relative`), so React Flow centres it on that
 * row by itself (`top: 50%`). An explicit `top` measured from the node's top edge — as it was
 * before — counted the header and the preceding rows twice: the line for
 * column *i* ended `HEADER_H + i·ROW_H` too low. Row heights stay fixed (`HEADER_H`/`ROW_H`).
 */
export const HEADER_H = 30;
export const ROW_H = 24;

export interface TableNodeData {
  table: string;
  alias?: string;
  columns: string[];
  selected: Set<string>;
  onToggle: (col: string) => void;
  onRemove: () => void;
  [key: string]: unknown;
}

const handleCls = '!h-2 !w-2 !bg-blue-400 !border-white';

export default function TableNode({ data, selected }: NodeProps) {
  const d = data as TableNodeData;
  const title = d.alias ? `${d.table} (${d.alias})` : d.table;

  return (
    <div
      className={[
        'rounded-md border bg-white dark:bg-gray-800 shadow-sm min-w-[170px] text-xs',
        selected ? 'border-blue-500 ring-2 ring-blue-200' : 'border-gray-300 dark:border-gray-600',
      ].join(' ')}
    >
      <div
        className="flex items-center justify-between gap-2 px-2 bg-gray-100 dark:bg-gray-700 border-b border-gray-200 dark:border-gray-700 rounded-t-md font-semibold text-gray-700 dark:text-gray-200"
        style={{ height: HEADER_H }}
      >
        <span className="truncate">{title}</span>
        <button
          type="button"
          onClick={d.onRemove}
          className="nodrag shrink-0 px-1 text-gray-400 dark:text-gray-500 hover:text-red-600 dark:hover:text-red-400 transition-colors"
          aria-label="remove"
        >
          ×
        </button>
      </div>

      <div className="py-0.5">
        {d.columns.length === 0 && (
          <div
            className="px-2 text-gray-400 dark:text-gray-500"
            style={{ height: ROW_H, lineHeight: `${ROW_H}px` }}
          >
            —
          </div>
        )}
        {d.columns.map((col) => {
          const isSelected = d.selected.has(col);
          return (
            <div
              key={col}
              className="relative flex items-center gap-1.5 px-2"
              style={{ height: ROW_H }}
            >
              <Handle
                type="source"
                id={`l:${col}`}
                position={Position.Left}
                className={handleCls}
              />
              <label className="nodrag flex items-center gap-1.5 cursor-pointer select-none w-full">
                <input
                  type="checkbox"
                  checked={isSelected}
                  onChange={() => d.onToggle(col)}
                  className="h-3 w-3 accent-blue-600"
                />
                <span
                  className={`truncate ${isSelected ? 'text-gray-800 dark:text-gray-100 font-medium' : 'text-gray-600 dark:text-gray-300'}`}
                >
                  {col}
                </span>
              </label>
              <Handle
                type="source"
                id={`r:${col}`}
                position={Position.Right}
                className={handleCls}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
