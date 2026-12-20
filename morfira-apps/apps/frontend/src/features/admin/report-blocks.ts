import type { ReportBlock, ReportBlockType, ReportConfig } from '@morfira/zod-schemas';

/**
 * Editor helpers for report blocks. Blocks are edited directly in their persisted `ReportBlock`
 * shape (no separate stringified mirror like action steps — the fields map cleanly to controlled
 * inputs); the backend Zod `reportConfigSchema` stays the validating authority. A new block type is
 * data: a `newBlock` branch + a `ReportBlockFields` branch + a `ReportBlockView` branch + a mapper
 * branch in `@morfira/report-renderer` — no canvas/engine special-case.
 */

export const BLOCK_TYPES: ReportBlockType[] = [
  'heading',
  'text',
  'keyValue',
  'list',
  'table',
  'chart',
  'kpi',
  'image',
  'qrcode',
  'callout',
  'divider',
  'spacer',
  'signature',
  'columns',
  'watermark',
  'pageBreak',
];

/** Block types that may live inside a `columns` container (no nested columns / full-page blocks). */
export const COLUMN_CHILD_TYPES: ReportBlockType[] = [
  'heading',
  'text',
  'keyValue',
  'list',
  'kpi',
  'image',
  'qrcode',
  'callout',
  'divider',
  'spacer',
];

let counter = 0;
/** Stable-enough unique id for a new block (canvas keys + data map keys). */
export function newBlockId(): string {
  counter += 1;
  return `b_${Date.now().toString(36)}_${counter}`;
}

export function newBlock(type: ReportBlockType): ReportBlock {
  const id = newBlockId();
  switch (type) {
    case 'heading':
      return { id, type, content: '', level: 1, align: 'left', color: '#111827' };
    case 'text':
      return {
        id,
        type,
        content: '',
        fontSize: 11,
        bold: false,
        italic: false,
        align: 'left',
        color: '#111827',
      };
    case 'table':
      return { id, type, columns: [], fontSize: 9, striped: true, showSummary: false };
    case 'image':
      return { id, type, src: '', align: 'left' };
    case 'kpi':
      return { id, type, label: '', value: '', color: '#2563eb' };
    case 'spacer':
      return { id, type, height: 16 };
    case 'divider':
      return { id, type, color: '#d1d5db' };
    case 'pageBreak':
      return { id, type };
    case 'keyValue':
      return { id, type, rows: [], labelWidth: 120, fontSize: 10, color: '#111827' };
    case 'list':
      return { id, type, items: [], ordered: false, fontSize: 11, color: '#111827' };
    case 'callout':
      return {
        id,
        type,
        title: '',
        content: '',
        background: '#eff6ff',
        borderColor: '#3b82f6',
        color: '#1e3a8a',
        fontSize: 10,
      };
    case 'signature':
      return { id, type, label: '', align: 'left', width: 220 };
    case 'watermark':
      return { id, type, text: 'ENTWURF', color: '#e5e7eb', fontSize: 72, rotate: -45 };
    case 'chart':
      return {
        id,
        type,
        chartType: 'bar',
        labelField: 'label',
        valueField: 'value',
        color: '#2563eb',
        height: 180,
        title: '',
      };
    case 'qrcode':
      return { id, type, value: '', size: 120, align: 'left', color: '#000000' };
    case 'columns':
      return { id, type, columns: [[], []], gap: 12 };
  }
}

/** The default config for a fresh report (mirrors the DB column default). */
export function emptyReportConfig(): ReportConfig {
  return {
    page: {
      size: 'A4',
      orientation: 'portrait',
      margin: { top: 40, right: 40, bottom: 40, left: 40 },
    },
    blocks: [],
  };
}

/** Move the block at `index` by `delta` positions, returning a new block array (clamped, pure). */
export function moveBlock(blocks: ReportBlock[], index: number, delta: number): ReportBlock[] {
  const target = index + delta;
  if (index < 0 || index >= blocks.length || target < 0 || target >= blocks.length) return blocks;
  const next = [...blocks];
  const [moved] = next.splice(index, 1);
  if (moved) next.splice(target, 0, moved);
  return next;
}

// ── Recursive block tree helpers ────────────────────────────────────────────────
// Block ids are globally unique, so the selected id may name a top-level block OR a child inside a
// `columns` container. These pure helpers find/update/delete by id across that one level of nesting.
// (`col as ReportBlock[]` casts widen the leaf-block array to the full union for recursion; v1 has no
// nested columns, so a single descent level is exhaustive.)

export function findBlock(blocks: ReportBlock[], id: string): ReportBlock | null {
  for (const b of blocks) {
    if (b.id === id) return b;
    if (b.type === 'columns') {
      for (const col of b.columns) {
        const found = findBlock(col as ReportBlock[], id);
        if (found) return found;
      }
    }
  }
  return null;
}

export function updateBlockById(
  blocks: ReportBlock[],
  id: string,
  patch: Record<string, unknown>
): ReportBlock[] {
  return blocks.map((b) => {
    if (b.id === id) return { ...b, ...patch } as ReportBlock;
    if (b.type === 'columns') {
      return {
        ...b,
        columns: b.columns.map(
          (col) => updateBlockById(col as ReportBlock[], id, patch) as typeof col
        ),
      };
    }
    return b;
  });
}

export function deleteBlockById(blocks: ReportBlock[], id: string): ReportBlock[] {
  return blocks
    .filter((b) => b.id !== id)
    .map((b) => {
      if (b.type === 'columns') {
        return {
          ...b,
          columns: b.columns.map((col) => deleteBlockById(col as ReportBlock[], id) as typeof col),
        };
      }
      return b;
    });
}
