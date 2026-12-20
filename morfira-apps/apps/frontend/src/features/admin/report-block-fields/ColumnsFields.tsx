import { useTranslation } from 'react-i18next';
import type { ReportBlock, ReportBlockType } from '@morfira/zod-schemas';

import { COLUMN_CHILD_TYPES, moveBlock, newBlock } from '../report-blocks.js';
import { NumberField, inputCls, type BlockOf, type ReportBlockFieldsProps } from './shared.js';

/**
 * Fields of the `columns` block: column count, gap and, per column, the list of child blocks
 * (add, sort, remove, select). The only block type that contains others —
 * nested columns are deliberately not provided for (the union would otherwise stay recursive).
 */
export default function ColumnsFields({
  block,
  update,
  onSelectBlock,
}: ReportBlockFieldsProps<BlockOf<'columns'>>) {
  const { t } = useTranslation();
  // The child arrays are leaf blocks; treat them as the wider union here for the editor helpers.
  const cols = block.columns as unknown as ReportBlock[][];
  const setCols = (next: ReportBlock[][]) => update({ columns: next });

  const addChild = (ci: number, type: ReportBlockType) => {
    const child = newBlock(type);
    setCols(cols.map((c, i) => (i === ci ? [...c, child] : c)));
    onSelectBlock?.(child.id);
  };
  const moveChild = (ci: number, idx: number, delta: number) =>
    setCols(cols.map((c, i) => (i === ci ? moveBlock(c, idx, delta) : c)));
  const removeChild = (ci: number, id: string) =>
    setCols(cols.map((c, i) => (i === ci ? c.filter((b) => b.id !== id) : c)));

  return (
    <>
      <div className="flex items-center gap-2">
        <span className="text-xs text-gray-500 dark:text-gray-400">
          {t('reports.field.columnCount', { count: cols.length })}
        </span>
        <button
          onClick={() => cols.length < 4 && setCols([...cols, []])}
          className="rounded border border-gray-300 dark:border-gray-600 px-2 text-sm hover:bg-gray-100 dark:hover:bg-gray-700"
        >
          +
        </button>
        <button
          onClick={() => cols.length > 1 && setCols(cols.slice(0, -1))}
          className="rounded border border-gray-300 dark:border-gray-600 px-2 text-sm hover:bg-gray-100 dark:hover:bg-gray-700"
        >
          −
        </button>
      </div>
      <NumberField
        label={t('reports.field.gap')}
        value={block.gap}
        onChange={(v) => update({ gap: v })}
        className="w-28"
      />
      {cols.map((col, ci) => (
        <div key={ci} className="rounded border border-gray-200 dark:border-gray-700 p-2">
          <p className="mb-1 text-xs font-medium text-gray-500 dark:text-gray-400">
            {t('reports.field.column', { n: ci + 1 })}
          </p>
          <div className="space-y-1">
            {col.map((child, idx) => (
              <div key={child.id} className="flex items-center gap-1 text-sm">
                <button
                  onClick={() => onSelectBlock?.(child.id)}
                  className="flex-1 truncate rounded px-1 py-0.5 text-left text-gray-700 dark:text-gray-200 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                >
                  {t(`reports.blockType.${child.type}`)}
                </button>
                <button
                  onClick={() => moveChild(ci, idx, -1)}
                  className="px-1 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                  aria-label="up"
                >
                  ↑
                </button>
                <button
                  onClick={() => moveChild(ci, idx, 1)}
                  className="px-1 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                  aria-label="down"
                >
                  ↓
                </button>
                <button
                  onClick={() => removeChild(ci, child.id)}
                  className="px-1 text-red-400 hover:text-red-600 dark:hover:text-red-400"
                  aria-label="remove"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
          <select
            value=""
            onChange={(e) => {
              if (e.target.value) addChild(ci, e.target.value as ReportBlockType);
            }}
            className={`${inputCls} mt-1`}
          >
            <option value="">+ {t('reports.field.addBlock')}</option>
            {COLUMN_CHILD_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`reports.blockType.${type}`)}
              </option>
            ))}
          </select>
        </div>
      ))}
    </>
  );
}
