import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Braces, CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react';

import ContextInspector, { type ContextInspectorConfig } from './ContextInspector.js';
import BuilderProblemsPanel from './BuilderProblemsPanel.js';
import type { BuilderProblem } from '@morfira/builder-shared';

/**
 * Shared shell of the four builder editors (page builder, actions, reports, workflows).
 *
 * Coding rule 19a demands that these editors offer the user **the same** UI experience
 * and stay visually congruent. This component does that **structurally** instead of by
 * convention: frame, toolbar chrome (title/control slot left · dirty indicator · identical
 * save button right), error bar and the column shells (manager bar left,
 * properties right) live **here** — a change to the chrome automatically affects all
 * four. The builders deliver only their specific controls (`toolbarStart`) and the
 * editor body (`children`).
 *
 * Styling via the semantic color tokens (rule 19b) — dark-mode-aware without explicit
 * `dark:` pairs.
 */

interface BuilderShellLayoutProps {
  /** Title at the far left of the toolbar (omitted in the page builder, which shows a back button there). */
  title?: ReactNode;
  /** Builder-specific controls between the title and the right-aligned save cluster. */
  toolbarStart?: ReactNode;
  isDirty: boolean;
  isSaving: boolean;
  /** Whether saving is allowed (default: `isDirty`). */
  canSave?: boolean;
  onSave: () => void;
  /** Error text below the toolbar (empty/undefined = no bar). */
  error?: string | null;
  /**
   * Context inspector “Verfügbare Variablen” (available variables) (ADR 0054): once set, the toolbar shows the
   * toggle and the editor body the right slide-in panel — identical in all builders.
   */
  inspector?: ContextInspectorConfig;
  /**
   * Live linter “Probleme” (problems) (addendum ADR 0041): problems collected by the builder; once set,
   * the toolbar shows the counter badge. `onSelectProblem` jumps to the affected object.
   */
  problems?: BuilderProblem[];
  onSelectProblem?: (problem: BuilderProblem) => void;
  /** Editor body — must fill the remaining height (flex-1). */
  children: ReactNode;
}

export default function BuilderShellLayout({
  title,
  toolbarStart,
  isDirty,
  isSaving,
  canSave,
  onSave,
  error,
  inspector,
  problems,
  onSelectProblem,
  children,
}: BuilderShellLayoutProps) {
  const { t } = useTranslation();
  const [activePanel, setActivePanel] = useState<'inspector' | 'problems' | null>(null);
  const togglePanel = (panel: 'inspector' | 'problems') =>
    setActivePanel((current) => (current === panel ? null : panel));
  const errorCount = problems?.filter((p) => p.severity === 'error').length ?? 0;
  // Hints (ADR 0486) do not count as a problem: The number on the button states errors and warnings; if
  // there are only hints, it shows them muted with its own symbol.
  const hinweise = problems?.filter((p) => p.severity === 'info').length ?? 0;
  const problemCount = (problems?.length ?? 0) - hinweise;
  const saveEnabled = (canSave ?? isDirty) && !isSaving;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-surface-sunken">
      {/* Toolbar (full width, identical across all builders) */}
      <div className="flex shrink-0 items-center gap-2 border-b border-edge bg-surface px-4 py-2">
        {title !== undefined && <h2 className="text-sm font-semibold text-content">{title}</h2>}
        {toolbarStart}
        <div className="flex-1" />
        {problems !== undefined && (
          <button
            onClick={() => togglePanel('problems')}
            title={t('problems.title')}
            aria-pressed={activePanel === 'problems'}
            className={[
              'flex items-center gap-1 rounded p-1.5 text-xs transition-colors',
              activePanel === 'problems'
                ? 'bg-gray-700 text-white'
                : 'text-content-muted hover:bg-surface-muted',
            ].join(' ')}
          >
            {problemCount === 0 && hinweise === 0 ? (
              <CircleCheck size={16} className="text-green-600 dark:text-green-400" />
            ) : errorCount > 0 ? (
              <CircleAlert size={16} className="text-red-500" />
            ) : problemCount > 0 ? (
              <TriangleAlert size={16} className="text-amber-600 dark:text-amber-400" />
            ) : (
              <Info size={16} className="text-content-muted" />
            )}
            {problemCount > 0 ? (
              <span>{problemCount}</span>
            ) : (
              hinweise > 0 && <span data-testid="builder-hint-count">{hinweise}</span>
            )}
          </button>
        )}
        {inspector !== undefined && (
          <button
            onClick={() => togglePanel('inspector')}
            title={t('inspector.title')}
            aria-pressed={activePanel === 'inspector'}
            className={[
              'rounded p-1.5 transition-colors',
              activePanel === 'inspector'
                ? 'bg-gray-700 text-white'
                : 'text-content-muted hover:bg-surface-muted',
            ].join(' ')}
          >
            <Braces size={16} />
          </button>
        )}
        {isDirty && !isSaving && (
          <span className="text-xs font-medium text-amber-600 dark:text-amber-400">
            {t('editor.unsavedChanges')}
          </span>
        )}
        <button
          data-testid="builder-save"
          onClick={onSave}
          disabled={!saveEnabled}
          className="rounded bg-blue-600 px-4 py-1.5 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isSaving ? t('common.saving') : t('common.save')}
        </button>
      </div>

      {error && (
        <p className="shrink-0 bg-red-50 px-4 py-1.5 text-xs text-red-500 dark:bg-red-950/40 dark:text-red-400">
          {error}
        </p>
      )}

      {/* Editor body; inspector/problems panel lay themselves as an overlay on the right edge. */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {children}
        {inspector !== undefined && activePanel === 'inspector' && (
          <ContextInspector {...inspector} onClose={() => setActivePanel(null)} />
        )}
        {problems !== undefined && activePanel === 'problems' && (
          <BuilderProblemsPanel
            problems={problems}
            {...(onSelectProblem ? { onSelect: onSelectProblem } : {})}
            onClose={() => setActivePanel(null)}
          />
        )}
      </div>
    </div>
  );
}

// ── Geteilte Chrome-Bausteine ───────────────────────────────────────────────────

/** Vertical divider in the toolbar. */
export function BuilderToolbarDivider() {
  return <div className="mx-1 h-4 w-px bg-edge" />;
}

interface BuilderToolbarToggleProps {
  active: boolean;
  onClick: () => void;
  /** `primary` = blue active state (preview/editor toggle), otherwise gray (history/debug). */
  variant?: 'primary' | 'neutral';
  title?: string;
  children: ReactNode;
}

/** Toolbar toggle with look identical across all builders. */
export function BuilderToolbarToggle({
  active,
  onClick,
  variant = 'neutral',
  title,
  children,
}: BuilderToolbarToggleProps) {
  const activeCls = variant === 'primary' ? 'bg-blue-600 text-white' : 'bg-gray-700 text-white';
  return (
    <button
      onClick={onClick}
      title={title}
      className={[
        'rounded px-3 py-1.5 text-sm font-medium transition-colors',
        active ? activeCls : 'text-content-muted hover:bg-surface-muted',
      ].join(' ')}
    >
      {children}
    </button>
  );
}

/** Editor body row: manager column | middle | properties. */
export function BuilderBody({ children }: { children: ReactNode }) {
  return <div className="flex min-h-0 flex-1 overflow-hidden">{children}</div>;
}

/** Linke Spalte (Objektliste / Manager-Bar). */
export function BuilderManagerColumn({ children }: { children: ReactNode }) {
  return (
    <div className="flex w-52 shrink-0 flex-col overflow-hidden border-r border-edge bg-surface">
      {children}
    </div>
  );
}

/** Rechte Spalte (Eigenschaften-Panel). */
export function BuilderPropertiesColumn({ children }: { children: ReactNode }) {
  return (
    <div className="w-72 shrink-0 overflow-y-auto border-l border-edge bg-surface p-3">
      {children}
    </div>
  );
}

/** Full-area panel instead of the editor body (e.g. version/preview view). */
export function BuilderFullBleedPanel({ children }: { children: ReactNode }) {
  return <div className="min-h-0 flex-1 overflow-hidden bg-surface">{children}</div>;
}
