import { useMemo } from 'react';
import { currentFormatLocale } from '../../../lib/format-locale.js';
import type { ElementProps } from '../registry.js';
import EmptyState, { hasDataSource } from '../EmptyState.js';
import DataTable, { type DataTableColumn } from '../table/DataTable.js';
import { buildPivot, type PivotAgg } from './pivot-data.js';

interface PivotTableConfig {
  rowField?: string;
  colField?: string;
  valueField?: string;
  agg?: PivotAgg;
  showTotal?: boolean;
}

type PivotRow = { row: string; cells: Record<string, number>; total: number };

function formatNumber(n: number): string {
  return n.toLocaleString(currentFormatLocale(), { maximumFractionDigits: 2 });
}

/**
 * Pivots a flat result set into a cross-tab (row field × column field, aggregated
 * value). Renders through the shared DataTable so look & feel stays consistent.
 */
export default function PivotTableElement({ element, initialData }: ElementProps) {
  const config = element.config as unknown as PivotTableConfig;
  const rows = initialData as Record<string, unknown>[];

  const pivot = useMemo(() => {
    if (!config.rowField || !config.colField) return { columns: [], data: [] };
    return buildPivot({
      rows,
      rowField: config.rowField,
      colField: config.colField,
      ...(config.valueField ? { valueField: config.valueField } : {}),
      agg: config.agg ?? 'sum',
    });
  }, [rows, config.rowField, config.colField, config.valueField, config.agg]);

  // Rule 17: all hooks first, then guards. Only the build state is intercepted —
  // without a configured data source nothing was ever requested. The element still
  // shows an empty result set as an empty structure (a calendar without
  // appointments should show its month).
  if (!hasDataSource(element)) {
    return <EmptyState reason="no-source" element={element} />;
  }

  if (!config.rowField || !config.colField) {
    return (
      <div className="h-full flex items-center justify-center text-xs text-gray-400 dark:text-gray-500 bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 p-4 text-center">
        Pivot — Zeilen- und Spaltenfeld in der Konfiguration setzen
      </div>
    );
  }

  const columns: DataTableColumn<PivotRow>[] = [
    {
      id: '__row',
      header: config.rowField,
      cell: (r) => <span className="font-medium text-gray-700 dark:text-gray-200">{r.row}</span>,
      accessor: (r) => r.row,
      sortable: true,
    },
    ...pivot.columns.map<DataTableColumn<PivotRow>>((col) => ({
      id: col,
      header: col,
      cell: (r) => formatNumber(r.cells[col] ?? 0),
      accessor: (r) => r.cells[col] ?? 0,
      sortable: true,
      align: 'right',
    })),
    ...(config.showTotal !== false
      ? [
          {
            id: '__total',
            header: 'Summe',
            cell: (r: PivotRow) => <span className="font-semibold">{formatNumber(r.total)}</span>,
            accessor: (r: PivotRow) => r.total,
            sortable: true,
            align: 'right' as const,
          },
        ]
      : []),
  ];

  return <DataTable data={pivot.data} columns={columns} getRowId={(r) => r.row} />;
}
