import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDraggable } from '@dnd-kit/core';
import type { ReportBlockType } from '@morfira/zod-schemas';

import { BLOCK_TYPES } from '../report-blocks.js';
import type { ReportDragData } from './ReportDndContext.js';
import {
  PALETTE_GRID_CLASS,
  PALETTE_TILE_CLASS,
  PALETTE_TILE_TONE,
  PaletteTileContent,
} from '../../builder-shell/palette.js';

const BLOCK_EMOJI: Record<ReportBlockType, string> = {
  heading: '🔠',
  text: '📝',
  table: '▦',
  image: '🖼',
  kpi: '📈',
  spacer: '↕',
  divider: '➖',
  pageBreak: '⤓',
  keyValue: '🗂',
  list: '☰',
  callout: '💬',
  signature: '✍',
  watermark: '🌫',
  chart: '📊',
  qrcode: '🔳',
  columns: '▥',
};

/**
 * Block palette strip below the canvas (analogous to the page builder's EditorToolbox):
 * drag a card onto the canvas to insert the block, or click it to append at the end.
 */
export default function BlockPalette({ onAdd }: { onAdd: (type: ReportBlockType) => void }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  // Search over label + type — identical to the EditorToolbox/FlowEditor palette (rule 19a).
  const visible = q
    ? BLOCK_TYPES.filter(
        (type) =>
          t(`reports.blockType.${type}`).toLowerCase().includes(q) || type.toLowerCase().includes(q)
      )
    : BLOCK_TYPES;
  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 space-y-1.5 border-b border-gray-100 dark:border-gray-700 px-3 py-1.5">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
          {t('reports.blocks')}
        </h3>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('editor.toolbox.search')}
          className="w-full px-2 py-1.5 text-xs border border-gray-200 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-400"
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        <div className={PALETTE_GRID_CLASS}>
          {visible.map((type) => (
            <PaletteItem key={type} type={type} onAdd={onAdd} />
          ))}
        </div>
      </div>
    </div>
  );
}

function PaletteItem({
  type,
  onAdd,
}: {
  type: ReportBlockType;
  onAdd: (type: ReportBlockType) => void;
}) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `palette-${type}`,
    data: { kind: 'palette', blockType: type } satisfies ReportDragData,
  });

  return (
    <button
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      onClick={() => onAdd(type)}
      style={{ opacity: isDragging ? 0.5 : 1 }}
      title={t('reports.paletteItemTitle', { label: t(`reports.blockType.${type}`) })}
      className={`${PALETTE_TILE_CLASS} ${PALETTE_TILE_TONE}`}
    >
      <PaletteTileContent icon={BLOCK_EMOJI[type]} label={t(`reports.blockType.${type}`)} />
    </button>
  );
}
