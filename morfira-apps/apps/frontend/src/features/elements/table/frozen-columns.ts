/**
 * Pure offset maths for frozen (sticky) table columns (T6). Kept out of the DataTable render
 * so it stays unit-testable: given the columns + whether a multi-select checkbox column leads,
 * it returns the cumulative left/right pixel offsets per frozen column id (and whether the
 * checkbox column itself freezes). Widths fall back to FROZEN_FALLBACK_WIDTH when unset.
 */
export const FROZEN_FALLBACK_WIDTH = 150;
export const CHECKBOX_COL_WIDTH = 32;

export interface FrozenColumnInput {
  id: string;
  frozen?: 'left' | 'right';
  width?: number;
}

export interface FrozenOffsets {
  left: Record<string, number>;
  right: Record<string, number>;
  /** The leading checkbox column freezes to left:0 once any data column is frozen left. */
  checkbox: boolean;
}

export function computeFrozenOffsets(
  columns: FrozenColumnInput[],
  multiSelect: boolean
): FrozenOffsets {
  const left: Record<string, number> = {};
  const right: Record<string, number> = {};
  const checkbox = multiSelect && columns.some((c) => c.frozen === 'left');

  let lacc = checkbox ? CHECKBOX_COL_WIDTH : 0;
  for (const c of columns) {
    if (c.frozen === 'left') {
      left[c.id] = lacc;
      lacc += c.width ?? FROZEN_FALLBACK_WIDTH;
    }
  }

  let racc = 0;
  for (let i = columns.length - 1; i >= 0; i--) {
    const c = columns[i]!;
    if (c.frozen === 'right') {
      right[c.id] = racc;
      racc += c.width ?? FROZEN_FALLBACK_WIDTH;
    }
  }

  return { left, right, checkbox };
}

/** Whether a column is frozen (pure) — then the table needs an opaque base. */
export function hatFesteSpalte(offsets: {
  left: Record<string, number>;
  right: Record<string, number>;
}): boolean {
  return Object.keys(offsets.left).length > 0 || Object.keys(offsets.right).length > 0;
}
