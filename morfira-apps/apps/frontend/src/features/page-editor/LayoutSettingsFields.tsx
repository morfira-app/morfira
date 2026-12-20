import { useTranslation } from 'react-i18next';
import { fillWeight } from '@morfira/builder-shared';
import { useEditorStore } from './editor-store.js';
import SegmentedToggle from './SegmentedToggle.js';

/**
 * Per-page grid settings (columns / row height / gap) for the active breakpoint, plus the page
 * height mode (ADR 0187): „Mit Inhalt wachsen" (default) or „Arbeitsfläche" — the page is exactly
 * as tall as the visible area and filling elements shrink instead of the page scrolling.
 * Bound to the editor store's {@link updateLayoutMeta}; the bounds mirror
 * `pageLayoutSchema` (gridCols 1–24, positive rowHeight, non-negative gap).
 */
export function LayoutSettingsFields() {
  const { t } = useTranslation();
  const layout = useEditorStore((s) => s.layouts[s.activeBreakpoint] ?? s.layouts.default);
  const activeBreakpoint = useEditorStore((s) => s.activeBreakpoint);
  const updateLayoutMeta = useEditorStore((s) => s.updateLayoutMeta);
  const fit = layout.fit === 'viewport' ? 'viewport' : 'scroll';
  const hasFill = layout.items.some((i) => fillWeight(i.fillY) > 0);

  const fields: Array<{
    label: string;
    value: number;
    min: number;
    max?: number;
    apply: (n: number) => void;
  }> = [
    {
      label: t('editor.layout.gridCols'),
      value: layout.gridCols,
      min: 1,
      max: 24,
      apply: (n) => updateLayoutMeta({ gridCols: n }),
    },
    {
      label: t('editor.layout.rowHeight'),
      value: layout.rowHeight,
      min: 10,
      apply: (n) => updateLayoutMeta({ rowHeight: n }),
    },
    {
      label: t('editor.layout.gap'),
      value: layout.gap,
      min: 0,
      apply: (n) => updateLayoutMeta({ gap: n }),
    },
  ];

  return (
    <div className="space-y-2 pt-2 border-t border-gray-100 dark:border-gray-700">
      <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">
        {t('editor.layout.title', { breakpoint: t(`editor.device.${activeBreakpoint}`) })}
      </p>
      <div className="space-y-2">
        {fields.map((f) => (
          <label key={f.label} className="flex items-center justify-between gap-2 text-xs">
            <span className="text-gray-600 dark:text-gray-300">{f.label}</span>
            <input
              type="number"
              min={f.min}
              {...(f.max !== undefined ? { max: f.max } : {})}
              value={f.value}
              onChange={(e) => {
                const n = parseInt(e.target.value, 10);
                if (Number.isNaN(n)) return;
                const clamped = Math.max(f.min, f.max !== undefined ? Math.min(n, f.max) : n);
                f.apply(clamped);
              }}
              className="w-20 px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-xs focus:outline-none focus:ring-1 focus:ring-blue-400"
            />
          </label>
        ))}
      </div>
      <SegmentedToggle
        label={t('editor.layout.fit')}
        labelClassName="shrink-0"
        options={[
          { value: 'scroll', label: t('editor.layout.fitScroll') },
          { value: 'viewport', label: t('editor.layout.fitViewport') },
        ]}
        value={fit}
        onChange={(v) => updateLayoutMeta({ fit: v })}
      />
      <p className="text-[11px] text-content-faint">
        {fit === 'viewport' ? t('editor.layout.fitHintViewport') : t('editor.layout.fitHintScroll')}
      </p>
      {fit === 'viewport' && !hasFill && (
        <p className="text-[11px] text-amber-700 dark:text-amber-300">
          {t('editor.layout.fitNoFill')}
        </p>
      )}
      <p className="text-xs text-gray-400 dark:text-gray-500">{t('editor.layout.hint')}</p>
    </div>
  );
}
