import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SelectOption } from '@morfira/types';
import DataTable, { type DataTableColumn } from '../../elements/table/DataTable.js';
import { isTableLook } from '../../elements/table/table-looks.js';

type Probe = { artikel: string; menge: number };

/**
 * The choice of the look (ADR 0202) — as a preview, not as a list of names.
 *
 * Each tile renders **the real table** with three sample rows, just scaled down. A specially
 * rebuilt miniature would look the same at first and drift apart with the first new token; this way
 * the tile shows what the page will show — including light/dark and the appearance of the app.
 *
 * "Standard" is not stored: without a look the table inherits the style from app and instance.
 *
 * The tiles are **collapsed** (ADR 0260): ten previews took up more space in the "Darstellung" (Appearance) group
 * than all the other fields together, and they are only needed when switching. When closed, the
 * name of the chosen look is shown with a button to change it; a choice collapses the tiles again.
 */
export default function TableLookPicker({
  value,
  options,
  onChange,
}: {
  value: unknown;
  options: SelectOption[];
  onChange: (val: unknown) => void;
}) {
  const { t } = useTranslation();
  const current = isTableLook(value) ? value : 'standard';
  const [open, setOpen] = useState(false);
  const currentLabel = options.find((o) => String(o.value) === current)?.label ?? current;

  const rows = useMemo<Probe[]>(
    () => [
      { artikel: t('tableLook.sampleA'), menge: 120 },
      { artikel: t('tableLook.sampleB'), menge: 8 },
      { artikel: t('tableLook.sampleC'), menge: 42 },
    ],
    [t]
  );
  const columns = useMemo<DataTableColumn<Probe>[]>(
    () => [
      { id: 'artikel', header: t('tableLook.colItem'), cell: (r) => r.artikel },
      { id: 'menge', header: t('tableLook.colQty'), cell: (r) => r.menge, align: 'right' },
    ],
    [t]
  );

  if (!open) {
    return (
      <div className="flex items-center justify-between gap-2 rounded border border-edge px-2 py-1">
        <span className="truncate text-sm text-content" data-look-current={current}>
          {currentLabel}
        </span>
        <button
          type="button"
          aria-expanded={false}
          onClick={() => setOpen(true)}
          className="shrink-0 text-xs text-blue-600 hover:underline dark:text-blue-400"
        >
          {t('tableLook.change')}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <div className="flex justify-end">
        <button
          type="button"
          aria-expanded={true}
          onClick={() => setOpen(false)}
          className="text-xs text-blue-600 hover:underline dark:text-blue-400"
        >
          {t('tableLook.collapse')}
        </button>
      </div>
      <div role="radiogroup" className="grid grid-cols-2 gap-1.5">
        {options.map((opt) => {
          const look = String(opt.value);
          const selected = look === current;
          return (
            <button
              key={look}
              type="button"
              role="radio"
              aria-checked={selected}
              data-look={look}
              onClick={() => {
                onChange(look === 'standard' ? undefined : look);
                setOpen(false);
              }}
              className={`overflow-hidden rounded border text-left transition-colors ${
                selected
                  ? 'border-blue-500 ring-1 ring-blue-500 dark:border-blue-400 dark:ring-blue-400'
                  : 'border-edge hover:border-edge-strong'
              }`}
            >
              {/* No interaction in the preview: it is an image, and a click selects the tile. */}
              <div className="pointer-events-none bg-surface p-1 [zoom:0.6]" aria-hidden="true">
                {/* Two columns: the tile holds no more, and two show lines and numbers. */}
                <DataTable
                  data={rows}
                  columns={columns}
                  look={look}
                  // The browser distributes the width: the tile is narrow, and measured
                  // column widths cut off the last column.
                  layoutMode="auto"
                  pagination={false}
                  className=""
                />
              </div>
              <span className="block truncate border-t border-edge px-1.5 py-0.5 text-[10px] text-content-muted">
                {opt.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
