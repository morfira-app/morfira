import { useMemo } from 'react';
import { safeCssColor } from '@morfira/builder-shared';
import type { ElementProps } from '../registry.js';
import EmptyState, { hasDataSource } from '../EmptyState.js';

interface KanbanConfig {
  groupColumn?: string;
  titleColumn?: string;
  descriptionColumn?: string;
  colorColumn?: string;
  /** Explicit, ordered column keys; otherwise derived from the data (first-seen). */
  columns?: string[];
}

/**
 * Read-only Kanban board: groups rows into columns by `groupColumn`. Drag-to-move
 * persistence is intentionally out of scope for v1 (would require a write endpoint);
 * this is a board *view* over a data source.
 */
export default function KanbanElement({ element, initialData }: ElementProps) {
  const config = element.config as unknown as KanbanConfig;
  const rows = initialData as Record<string, unknown>[];
  const groupColumn = config.groupColumn ?? 'status';
  const titleColumn = config.titleColumn ?? 'title';

  const { columns, byColumn } = useMemo(() => {
    const map = new Map<string, Record<string, unknown>[]>();
    const order: string[] = [];
    for (const row of rows) {
      const key = String(row[groupColumn] ?? '—');
      if (!map.has(key)) {
        map.set(key, []);
        order.push(key);
      }
      map.get(key)!.push(row);
    }
    const cols = config.columns && config.columns.length > 0 ? config.columns : order;
    return { columns: cols, byColumn: map };
  }, [rows, groupColumn, config.columns]);

  // Rule 17: all hooks first, then guards. Only the build state is intercepted —
  // without a configured data source nothing was ever requested. The element still
  // shows an empty result set as an empty structure (a calendar without
  // appointments should show its month).
  if (!hasDataSource(element)) {
    return <EmptyState reason="no-source" element={element} />;
  }

  if (!config.groupColumn) {
    return (
      <div className="h-full flex items-center justify-center text-xs text-gray-400 dark:text-gray-500 bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 p-4 text-center">
        Kanban — Gruppierungs-Spalte in der Konfiguration setzen
      </div>
    );
  }

  return (
    <div className="h-full overflow-auto">
      <div className="flex gap-3 h-full min-h-0">
        {columns.map((col) => {
          const cards = byColumn.get(col) ?? [];
          return (
            <div
              key={col}
              className="w-64 shrink-0 flex flex-col bg-gray-50 dark:bg-gray-900 rounded-lg border border-gray-100 dark:border-gray-700"
            >
              <div className="flex items-center justify-between px-3 py-2 border-b border-gray-200 dark:border-gray-700">
                <span className="text-sm font-semibold text-gray-700 dark:text-gray-200 truncate">
                  {col}
                </span>
                <span className="text-xs text-gray-400 dark:text-gray-500 bg-white dark:bg-gray-800 rounded-full px-2 py-0.5">
                  {cards.length}
                </span>
              </div>
              <div className="flex-1 overflow-auto p-2 flex flex-col gap-2">
                {cards.map((card, i) => {
                  const color = config.colorColumn ? String(card[config.colorColumn] ?? '') : '';
                  const desc = config.descriptionColumn
                    ? String(card[config.descriptionColumn] ?? '')
                    : '';
                  return (
                    <div
                      key={i}
                      className="bg-white dark:bg-gray-800 rounded-md border border-gray-100 dark:border-gray-700 shadow-sm p-2 border-l-4"
                      style={{ borderLeftColor: safeCssColor(color) ?? '#3b82f6' }}
                    >
                      <p className="text-sm font-medium text-gray-800 dark:text-gray-100">
                        {String(card[titleColumn] ?? '')}
                      </p>
                      {desc && (
                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{desc}</p>
                      )}
                    </div>
                  );
                })}
                {cards.length === 0 && (
                  <p className="text-xs text-gray-300 dark:text-gray-600 text-center py-4">Leer</p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
