import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LayoutItem } from '@morfira/types';
import {
  HOEHE_AUS_INHALT_ELEMENT_TYPES,
  NACH_INHALT_ELEMENT_TYPES,
  nimmtInhaltshoehe,
  seiteWaechstNachInhalt,
} from '@morfira/builder-shared';
import { useEditorStore, type LayoutItemPatch } from './editor-store.js';
import { resolveLayoutChange, widthToEdge } from './layout-geometry.js';
import SegmentedToggle from './SegmentedToggle.js';

interface Props {
  elementId: number;
  /** Look generation of the app (ADR 0474) — from 2 on, tables without a setting grow with their content (ADR 0476). */
  optikGeneration?: number;
}

type SizeLimitKey = 'minW' | 'maxW' | 'minH' | 'maxH';

/**
 * Precise position/size fields for the selected element plus an optional
 * advanced section for per-element size limits (minW/minH/maxW/maxH). Geometry
 * writes go through {@link resolveLayoutChange} so the same grid-clamp +
 * collision + limit rules apply as for drag, resize and arrow-key nudging.
 * Position is shown 1-based (column/row) for the user.
 *
 * Above the numbers, per axis, sits the size mode (ADR 0187): width "Spalten | Bis zum Rand" (columns |
 * to the edge), height "Zeilen | Rest füllen" (rows | fill the rest). If the element fills downward, the height
 * field is called "Min.-Höhe" (min. height) — which is exactly what `h` then is.
 */
export function ElementGeometryFields({ elementId, optikGeneration = 1 }: Props) {
  const { t } = useTranslation();
  const [showLimits, setShowLimits] = useState(false);
  const layout = useEditorStore((s) => s.layouts[s.activeBreakpoint] ?? s.layouts.default);
  const updateLayoutItem = useEditorStore((s) => s.updateLayoutItem);
  const setLayoutFill = useEditorStore((s) => s.setLayoutFill);
  const activeBreakpoint = useEditorStore((s) => s.activeBreakpoint);
  const elementTyp = useEditorStore(
    (s) => s.elements.find((e) => e.id === elementId)?.element_type
  );
  const item = layout.items.find((i) => i.elementId === elementId);
  if (!item) return null;

  const fillsX = item.fillX === true;
  const fillsY = item.fillY !== undefined && item.fillY !== false && item.fillY !== 0;
  // From look generation 2 on, a table without its own setting on a scrolling page without a
  // filling element grows with its rows (ADR 0476) — the group shows what the page does, and "Zeilen"
  // (rows) then explicitly holds the fixed height (`fitContent: false`).
  const listeMitVorgabe =
    optikGeneration >= 2 && elementTyp !== undefined && NACH_INHALT_ELEMENT_TYPES.has(elementTyp);
  const nachInhaltAlsVorgabe =
    listeMitVorgabe && seiteWaechstNachInhalt(layout) && nimmtInhaltshoehe(item, elementTyp);
  // The page header always measures its height by its content (ADR 0482) — "Zeilen" (rows) and "Rest füllen" (fill the rest) would have
  // no effect; the group shows what applies instead of offering a choice that does nothing.
  const immerNachInhalt =
    !fillsY && elementTyp !== undefined && HOEHE_AUS_INHALT_ELEMENT_TYPES.has(elementTyp);
  const heightMode = fillsY
    ? 'fill'
    : immerNachInhalt || item.fitContent === true || nachInhaltAlsVorgabe
      ? 'content'
      : 'rows';
  const toEdgeBlocked = !fillsX && widthToEdge(layout.items, item, layout.gridCols) === null;

  const commit = (patch: Partial<Pick<LayoutItem, 'x' | 'y' | 'w' | 'h'>>) => {
    const next = resolveLayoutChange(
      layout.items,
      item,
      { x: item.x, y: item.y, w: item.w, h: item.h, ...patch },
      layout.gridCols
    );
    if (next) updateLayoutItem(elementId, next);
  };

  // Set/clear a size limit, then re-clamp the current size so it immediately
  // respects the new bound (e.g. shrinking maxW below the current width).
  const setLimit = (key: SizeLimitKey, raw: string) => {
    const parsed = parseInt(raw, 10);
    const value = Number.isNaN(parsed) || parsed <= 0 ? undefined : parsed;

    const limited: LayoutItem = { ...item };
    if (value === undefined) delete limited[key];
    else limited[key] = value;

    const next = resolveLayoutChange(
      layout.items,
      limited,
      { x: item.x, y: item.y, w: item.w, h: item.h },
      layout.gridCols
    );
    const patch: LayoutItemPatch = next ? { ...next } : {};
    patch[key] = value;
    updateLayoutItem(elementId, patch);
  };

  const fields: Array<{
    label: string;
    value: number;
    apply: (n: number) => void;
    min: number;
    disabled?: boolean;
  }> = [
    {
      label: t('editor.geometry.column'),
      value: item.x + 1,
      apply: (n) => commit({ x: n - 1 }),
      min: 1,
    },
    {
      label: t('editor.geometry.row'),
      value: item.y + 1,
      apply: (n) => commit({ y: n - 1 }),
      min: 1,
    },
    {
      label: t('editor.geometry.width'),
      value: item.w,
      apply: (n) => commit({ w: n }),
      min: 1,
      disabled: fillsX,
    },
    {
      label: fillsY ? t('editor.geometry.minHeight') : t('editor.geometry.height'),
      value: item.h,
      apply: (n) => commit({ h: n }),
      min: 1,
    },
  ];

  const limitFields: Array<{ label: string; key: SizeLimitKey; value: number | undefined }> = [
    { label: t('editor.geometry.minW'), key: 'minW', value: item.minW },
    { label: t('editor.geometry.maxW'), key: 'maxW', value: item.maxW },
    { label: t('editor.geometry.minH'), key: 'minH', value: item.minH },
    { label: t('editor.geometry.maxH'), key: 'maxH', value: item.maxH },
  ];

  return (
    <div className="px-3 py-2 border-b border-gray-100 dark:border-gray-700">
      <p className="text-xs font-medium text-gray-600 dark:text-gray-300 mb-1">
        {t('editor.geometry.title')}
      </p>
      <div className="mb-2 space-y-1.5">
        <SegmentedToggle
          label={t('editor.geometry.widthMode')}
          options={[
            { value: 'columns', label: t('editor.geometry.widthColumns') },
            {
              value: 'edge',
              label: t('editor.geometry.widthToEdge'),
              ...(toEdgeBlocked ? { disabledTitle: t('editor.geometry.toEdgeBlocked') } : {}),
            },
          ]}
          value={fillsX ? 'edge' : 'columns'}
          onChange={(v) => setLayoutFill(elementId, { fillX: v === 'edge' })}
        />
        <SegmentedToggle
          label={t('editor.geometry.heightMode')}
          options={[
            {
              value: 'rows',
              label: t('editor.geometry.heightRows'),
              ...(immerNachInhalt ? { disabledTitle: t('editor.geometry.contentAlways') } : {}),
            },
            {
              value: 'fill',
              label: t('editor.geometry.heightFill'),
              ...(immerNachInhalt ? { disabledTitle: t('editor.geometry.contentAlways') } : {}),
            },
            { value: 'content', label: t('editor.geometry.heightContent') },
          ]}
          value={heightMode}
          onChange={(v) =>
            setLayoutFill(elementId, {
              fillY: v === 'fill',
              fitContent: v === 'content',
              ...(v === 'rows' && listeMitVorgabe ? { festeHoehe: true } : {}),
            })
          }
        />
        {heightMode === 'content' && immerNachInhalt && (
          <p className="text-[11px] text-content-faint">{t('editor.geometry.contentAlways')}</p>
        )}
        {heightMode === 'content' && !immerNachInhalt && (
          <p className="text-[11px] text-content-faint">
            {nachInhaltAlsVorgabe && <>{t('editor.geometry.contentDefaultHint')} </>}
            {t('editor.geometry.contentHint')}
            {activeBreakpoint === 'default' && <> {t('editor.geometry.fillAllDevices')}</>}
          </p>
        )}
        {fillsY && (
          <p className="text-[11px] text-content-faint">
            {t('editor.geometry.fillHint')}
            {activeBreakpoint === 'default' && <> {t('editor.geometry.fillAllDevices')}</>}
          </p>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {fields.map((f) => (
          <label
            key={f.label}
            className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400"
          >
            <span className="w-12 shrink-0">{f.label}</span>
            <input
              type="number"
              min={f.min}
              value={f.value}
              disabled={f.disabled}
              onChange={(e) => {
                const n = parseInt(e.target.value, 10);
                if (!Number.isNaN(n)) f.apply(n);
              }}
              className="w-full px-1.5 py-1 border border-gray-200 dark:border-gray-700 rounded text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 disabled:opacity-50"
            />
          </label>
        ))}
      </div>
      <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">{t('editor.geometry.hint')}</p>

      <button
        type="button"
        onClick={() => setShowLimits((v) => !v)}
        className="mt-2 text-xs text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300"
      >
        {showLimits ? '▾ ' : '▸ '}
        {t('editor.geometry.sizeLimits')}
      </button>
      {showLimits && (
        <div className="mt-1 grid grid-cols-2 gap-2">
          {limitFields.map((f) => (
            <label
              key={f.key}
              className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400"
            >
              <span className="w-12 shrink-0">{f.label}</span>
              <input
                type="number"
                min={1}
                value={f.value ?? ''}
                placeholder="—"
                onChange={(e) => setLimit(f.key, e.target.value)}
                className="w-full px-1.5 py-1 border border-gray-200 dark:border-gray-700 rounded text-xs focus:outline-none focus:ring-1 focus:ring-blue-400"
              />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
