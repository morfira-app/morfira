import type { ElementProps } from '../registry.js';
import { containerHatFlaeche, safeCssColor, safeCssLength } from '@morfira/builder-shared';
import { useReloadContext, childRows } from '../../page-viewer/reload-context.js';
import ElementChild from '../ElementChild.js';
import { FlaechenBereich } from '../abschnitt.js';
import { fachKinder, kindSpans, layoutFach } from '../fach-raster.js';

interface ContainerConfig {
  layout: 'row' | 'column' | 'grid';
  gap?: number;
  gridCols?: number;
  children?: number[]; // element IDs of children
  padding?: string;
  background?: string;
  borderRadius?: string;
  border?: string;
}

const LAYOUT_CLASSES: Record<string, string> = {
  row: 'flex flex-row flex-wrap',
  column: 'flex flex-col',
  grid: 'grid',
};

export default function ContainerElement({ element, appId, pageId }: ElementProps) {
  const cfg = element.config as unknown as ContainerConfig;
  const reload = useReloadContext();

  const layout = cfg.layout && LAYOUT_CLASSES[cfg.layout] ? cfg.layout : 'column';
  const gap = cfg.gap ?? 8;

  // Children are element IDs stored in config.children
  // We re-render them inline using the registry
  const childIds = cfg.children ?? [];
  const fach = layoutFach(
    layout,
    LAYOUT_CLASSES[layout]!,
    kindSpans(childIds),
    {
      gapPx: gap,
      gridCols: cfg.gridCols ?? 2,
    },
    fachKinder(childIds)
  );

  return (
    <div
      className={`${fach.className} h-full w-full`}
      style={{
        gap: `${gap}px`,
        padding: cfg.padding ?? undefined,
        // Both values come from the config and until ADR 0094 went **unchecked** into the style —
        // `borderRadius` was even a free-text field. `undefined` means “set nothing”.
        background: safeCssColor(cfg.background) ?? undefined,
        borderRadius: safeCssLength(cfg.borderRadius) ?? undefined,
        border: cfg.border ?? undefined,
        ...(cfg.layout === 'grid'
          ? {
              gridTemplateColumns: `repeat(${cfg.gridCols ?? 2}, minmax(0, 1fr))`,
            }
          : {}),
      }}
    >
      {childIds.length === 0 && (
        <div className="flex-1 flex items-center justify-center text-xs text-gray-400 dark:text-gray-500 border-2 border-dashed border-gray-200 dark:border-gray-700 rounded-lg">
          Container (leer)
        </div>
      )}
      {/* A container is transparent — its children get their section card as in the grid.
          If it carries a background or border itself, they already stand on a surface (ADR 0479). */}
      <FlaechenBereich aktiv={containerHatFlaeche(element.config as Record<string, unknown>)}>
        {childIds.map((childId, i) => (
          <ElementChild
            key={childId}
            elementId={childId}
            childData={childRows(reload, childId)}
            appId={appId}
            pageId={pageId}
            huelle={fach.kinder[i]}
          />
        ))}
      </FlaechenBereich>
    </div>
  );
}
