import { useState, useEffect, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { usePageContext } from '../../page-context/use-page-context.js';
import { useReloadContext, childRows } from '../../page-viewer/reload-context.js';
import ElementChild from '../ElementChild.js';
import { FlaechenBereich } from '../abschnitt.js';
import { fachKinder, kindSpans, layoutFach } from '../fach-raster.js';
import { FormContext } from './form-context.js';
import { useAkzent } from '../akzent.js';
import type { ElementProps } from '../registry.js';

interface FormConfig {
  title?: string;
  layout?: 'row' | 'column' | 'grid';
  gap?: number;
  gridCols?: number;
  children?: number[]; // element IDs of the grouped input children
  applyLabel?: string;
  showReset?: boolean;
  resetLabel?: string;
}

const LAYOUT_CLASSES: Record<string, string> = {
  row: 'flex flex-row flex-wrap items-end',
  column: 'flex flex-col',
  grid: 'grid',
};

/**
 * Form / Filter element (Phase 12). Groups input children (looked up by ID from
 * `config.children`, same mechanism as the container) and applies their values
 * together. Children registered inside the {@link FormContext} defer their own
 * reload; "Anwenden" reloads every element that depends on any child ref in a
 * single batched request. The filter itself is expressed through the existing
 * token system (`${page.elements.<ref>.value}` in dependent data sources) — the
 * form only batches the apply, it builds no WHERE clause of its own.
 */
export default function FormElement({ element, appId, pageId }: ElementProps) {
  const cfg = element.config as unknown as FormConfig;
  const { t } = useTranslation();
  const akzent = useAkzent();
  const ctx = usePageContext();
  const reload = useReloadContext();
  const { triggerReloadMany } = reload;

  const childIds = useMemo(() => cfg.children ?? [], [cfg.children]);
  const layout = cfg.layout && LAYOUT_CLASSES[cfg.layout] ? cfg.layout : 'row';
  const gap = cfg.gap ?? 12;
  const fach = layoutFach(
    layout,
    LAYOUT_CLASSES[layout]!,
    kindSpans(childIds),
    {
      gapPx: gap,
      gridCols: cfg.gridCols ?? 3,
    },
    fachKinder(childIds)
  );

  const [resetNonce, setResetNonce] = useState(0);
  const [pendingApply, setPendingApply] = useState(false);

  const childRefNames = useCallback((): string[] => {
    const elements = (window as unknown as Record<string, unknown>)['__appHubPageElements'] as
      | Array<{ id: number; ref_name: string | null }>
      | undefined;
    return childIds
      .map((id) => elements?.find((e) => e.id === id)?.ref_name)
      .filter((r): r is string => typeof r === 'string' && r.length > 0);
  }, [childIds]);

  const apply = useCallback(() => {
    triggerReloadMany(childRefNames(), ctx.getTree().page.elements);
    // Signal the submit so UI rules with a `form_submit` trigger can react (R1).
    if (element.ref_name) ctx.bus.emit('element:form-submit', { refName: element.ref_name });
  }, [triggerReloadMany, childRefNames, ctx, element.ref_name]);

  const handleReset = () => {
    setResetNonce((n) => n + 1); // remounts children → they re-register their defaults
    setPendingApply(true);
  };

  // After a reset remount, the children's mount effects have already re-registered
  // their default values (child effects run before this parent effect), so apply now.
  useEffect(() => {
    if (!pendingApply) return;
    setPendingApply(false);
    apply();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetNonce]);

  return (
    <FormContext.Provider value={{ resetNonce }}>
      <div className="flex flex-col gap-3 p-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900">
        {cfg.title && (
          <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-200">{cfg.title}</h3>
        )}

        <div
          key={resetNonce}
          className={fach.className}
          style={{
            gap: `${gap}px`,
            ...(cfg.layout === 'grid'
              ? { gridTemplateColumns: `repeat(${cfg.gridCols ?? 3}, minmax(0, 1fr))` }
              : {}),
          }}
        >
          {childIds.length === 0 && (
            <div className="flex-1 flex items-center justify-center py-4 text-xs text-gray-400 dark:text-gray-500 border-2 border-dashed border-gray-200 dark:border-gray-700 rounded-lg">
              {t('elements.formEmpty')}
            </div>
          )}
          {/* The form container is a surface of its own — no card in it (ADR 0479). */}
          <FlaechenBereich>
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

        <div className="flex gap-2">
          <button
            type="button"
            onClick={apply}
            className={`px-4 py-2 ${akzent('knopf')} text-sm rounded-lg transition-colors`}
          >
            {cfg.applyLabel ?? t('form.apply')}
          </button>
          {cfg.showReset && (
            <button
              type="button"
              onClick={handleReset}
              className="px-4 py-2 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 text-sm rounded-lg border border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
            >
              {cfg.resetLabel ?? t('form.reset')}
            </button>
          )}
        </div>
      </div>
    </FormContext.Provider>
  );
}
