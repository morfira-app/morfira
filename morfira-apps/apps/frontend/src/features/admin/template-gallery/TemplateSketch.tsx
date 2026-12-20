import { useTranslation } from 'react-i18next';
import { elementLabel } from '../../elements/element-label.js';

export interface SketchItem {
  x: number;
  y: number;
  w: number;
  h: number;
  elementType: string;
}

interface Props {
  gridCols: number;
  items: SketchItem[];
}

/**
 * Layout sketch of a template: the grid positions of the first page as boxes with the name of the building block.
 *
 * Deliberately **not** a screenshot. A real image would need render infrastructure in the backend, would be
 * an additionally maintained artifact per template and would go stale at the first theme change. The sketch
 * is drawn from the same bundle that the import creates (`layoutSketch`, ADR 0067) — it
 * shows less, but can therefore never show anything wrong.
 */
export default function TemplateSketch({ gridCols, items }: Props) {
  const { t } = useTranslation();

  if (items.length === 0) {
    return (
      <div className="flex h-24 items-center justify-center rounded border border-dashed border-gray-200 text-[11px] text-gray-400 dark:border-gray-700 dark:text-gray-500">
        {t('templates.noSketch')}
      </div>
    );
  }

  const rows = Math.max(...items.map((i) => i.y + i.h));
  const cols = Math.max(gridCols, 1);

  return (
    <div
      aria-hidden
      className="grid h-24 gap-1 overflow-hidden rounded bg-gray-50 p-1 dark:bg-gray-900/60"
      style={{
        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${Math.max(rows, 1)}, minmax(0, 1fr))`,
      }}
    >
      {items.map((item, i) => (
        <div
          key={i}
          className="flex min-w-0 items-center justify-center overflow-hidden rounded-sm bg-blue-100/70 px-1 dark:bg-blue-900/40"
          style={{
            gridColumn: `${item.x + 1} / span ${Math.min(item.w, cols - item.x)}`,
            gridRow: `${item.y + 1} / span ${item.h}`,
          }}
        >
          <span className="truncate text-[9px] font-medium text-blue-700 dark:text-blue-300">
            {elementLabel(t, item.elementType)}
          </span>
        </div>
      ))}
    </div>
  );
}
