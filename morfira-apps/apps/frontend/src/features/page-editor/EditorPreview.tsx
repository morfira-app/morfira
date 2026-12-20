import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditorStore, type Breakpoint } from './editor-store.js';
import { PageRenderer } from '../page-viewer/PageRenderer.js';
import {
  SEITENGRUND,
  optikGenerationAttribut,
  useOptikGeneration,
} from '../shell/optik-generation.js';

// Simulate device width in preview so the active breakpoint is visually reflected.
const BREAKPOINT_WIDTHS: Record<Breakpoint, string> = {
  default: '100%',
  tablet: '768px',
  mobile: '375px',
};

export function EditorPreview({ stilVars }: { stilVars?: CSSProperties | undefined } = {}) {
  const { t } = useTranslation();
  const { appId, pageSlug, activeBreakpoint } = useEditorStore();
  // The generation of the app (the editor sets it around the preview, ADR 0474) — as an attribute for tokens.
  const optikGen = useOptikGeneration();

  if (!appId || !pageSlug) {
    return (
      <div className="flex-1 flex items-center justify-center text-gray-400 dark:text-gray-500 text-sm">
        {t('editor.previewPanel.noPage')}
      </div>
    );
  }

  const maxWidth = BREAKPOINT_WIDTHS[activeBreakpoint];

  return (
    <div
      // From look generation 2 on, the same page background as in the app (ADR 0479).
      className={`flex-1 overflow-auto p-6 ${optikGen >= 2 ? SEITENGRUND : 'bg-gray-50 dark:bg-gray-900'}`}
      style={stilVars}
      {...optikGenerationAttribut(optikGen)}
    >
      {/* Flex column with minimum height: a filling page (ADR 0187) grows in it down to the
          bottom edge of the preview, as it does in the app down to the window edge. */}
      <div className="mx-auto flex min-h-full flex-col transition-all" style={{ maxWidth }}>
        <div className="mb-4 flex items-center gap-2 text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-lg px-3 py-2">
          <span>⚠</span>
          <span>{t('editor.previewPanel.notice')}</span>
        </div>

        {/* The renderer sets the heading — in every look generation the same as in the app
            (`meta.heading`, from generation 2 also the page title, ADR 0478). Here it stood for
            generation 1 a second time (ADR 0495). */}
        {/* The device view comes from the editor, not from the window width: the preview
            only narrows its column, the window stays wide. */}
        <PageRenderer appId={appId} pageSlug={pageSlug} breakpoint={activeBreakpoint} />
      </div>
    </div>
  );
}
