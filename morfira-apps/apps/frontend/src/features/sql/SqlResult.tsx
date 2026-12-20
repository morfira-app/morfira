import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import DataTable, { type DataTableColumn } from '../elements/table/DataTable.js';
import type { SqlRunResult } from './use-sql-runner.js';
import { cellSortValue, cellValueView } from './cell-value.js';
import CellValueModal from './CellValueModal.js';

type Row = Record<string, unknown>;

interface Props {
  result: SqlRunResult | null;
  error: string | null;
}

/** Renders a SQL run result via the central DataTable (dynamic columns) or an error/empty hint. */
export default function SqlResult({ result, error }: Props) {
  const { t } = useTranslation();
  // The cell value being inspected in the detail popup (object/array or long text), or null.
  const [detail, setDetail] = useState<{ column: string; value: unknown } | null>(null);

  const columns = useMemo<DataTableColumn<Row>[]>(
    () =>
      (result?.columns ?? []).map((col) => ({
        id: col,
        header: col,
        // Accessor stringifies (incl. JSON) so sorting/header-filtering work on object cells too.
        accessor: (row) => cellSortValue(row[col]),
        cell: (row) => {
          const value = row[col];
          const { preview, expandable } = cellValueView(value);
          if (!expandable) return preview;
          // Objects/arrays and long/multiline text open a formatted detail popup on click.
          return (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setDetail({ column: col, value });
              }}
              title={t('sql.viewValue')}
              className="max-w-full truncate text-left font-mono text-[var(--accent-text)] hover:underline"
            >
              {preview}
            </button>
          );
        },
        sortable: true,
        filterable: true,
      })),
    [result?.columns, t]
  );

  if (error) {
    return (
      <div className="p-2 bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 text-xs font-mono rounded">
        {error}
      </div>
    );
  }
  if (!result) return null;
  if (result.rows.length === 0) {
    return <div className="p-2 text-xs text-gray-400 dark:text-gray-500">{t('sql.noRows')}</div>;
  }

  return (
    <div className="space-y-1">
      <DataTable data={result.rows} columns={columns} pagination pageSize={25} compact />
      {result.truncated && (
        <p className="text-xs text-gray-400 dark:text-gray-500">
          {t('sql.truncated', { count: result.rowCount })}
        </p>
      )}
      {detail && (
        <CellValueModal
          column={detail.column}
          value={detail.value}
          onClose={() => setDetail(null)}
        />
      )}
    </div>
  );
}
