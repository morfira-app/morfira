import type { ReactNode } from 'react';

/**
 * Shared shape of the building-block palettes below the work area (page, report, flow builders;
 * rule 19a, ADR 0268). The palettes differ in their dragging technique (dnd-kit and native
 * drag & drop) and therefore remain separate components — but height, grid and tile structure come from
 * here, so that they do not drift apart again. Before, each class stood three times in the code.
 */

/**
 * Bar below the work area. At most 18.2rem — 30 % more than the former 14rem (`max-h-56`);
 * the work area above is `flex-1` and gives up the space.
 */
export const PALETTE_STRIP_CLASS =
  'flex max-h-[18.2rem] shrink-0 flex-col overflow-hidden border-t border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800';

/** Sieben Kacheln je Zeile. */
export const PALETTE_GRID_CLASS = 'grid grid-cols-7 gap-1';

/** Structure of a tile: image left, text right. The caller adds border and fill color. */
export const PALETTE_TILE_CLASS =
  'flex min-w-0 items-center gap-1.5 rounded-lg border px-1.5 py-1.5 text-left transition-colors select-none cursor-grab active:cursor-grabbing';

/** Default colors of a tile. */
export const PALETTE_TILE_TONE =
  'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40';

/**
 * Content of a tile. The text may wrap to two lines and hyphenates by syllable (`hyphens-auto`, the
 * document is `lang="de"`), so that long names stay readable at seven columns instead of breaking
 * in the middle of a word; the full name is in the tile's `title`.
 */
export function PaletteTileContent({
  icon,
  label,
  labelClassName = 'text-gray-700 dark:text-gray-200',
}: {
  icon: ReactNode;
  label: string;
  labelClassName?: string;
}) {
  return (
    <>
      <span className="shrink-0 text-base leading-none" aria-hidden>
        {icon}
      </span>
      <span
        className={`min-w-0 flex-1 line-clamp-2 hyphens-auto break-words text-xs font-medium leading-tight ${labelClassName}`}
      >
        {label}
      </span>
    </>
  );
}
