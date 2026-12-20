import { useMemo } from 'react';
import type { ElementProps } from '../registry.js';
import { useElementValue, useResolvedTemplate } from '../../page-context/use-element-value.js';
import { computeLineDiff, diffStats, pickPath, toDiffText } from './diff.js';
import DiffLines from './DiffLines.js';
import ElementGearSlot from '../ElementGearSlot.js';

interface DiffConfig {
  title?: string;
  /** Ref of an element/result var for the left (old) side; otherwise `before`. */
  beforeRef?: string;
  afterRef?: string;
  /** Direct text/token for the respective side (if no ref). */
  before?: string;
  after?: string;
  /** Dot path into the ref value before the comparison (e.g. `body.snapshot` for the action envelope). */
  beforePath?: string;
  afterPath?: string;
  /**
   * Column of the **own** data source for the respective side (first row). That way the
   * element compares two fields of one response — e.g. an earlier version of a note with the current one
   * (ADR 0225), without a helper element that would first have to provide the value.
   */
  beforeField?: string;
  afterField?: string;
}

/**
 * Shows a line diff (unified) of two values. Each side comes from an element ref
 * (`beforeRef`/`afterRef`, reactive via `useElementValue` — e.g. an action result via
 * `resultMappings`) or from a token text (`before`/`after`). Objects are compared as pretty JSON.
 * Read-only; no external diff package (pure LCS).
 */
export default function DiffElement({ element, initialData }: ElementProps) {
  const config = element.config as unknown as DiffConfig;
  const firstRow = (initialData?.[0] ?? {}) as Record<string, unknown>;
  const beforeVal = useElementValue(config.beforeRef ?? null);
  const afterVal = useElementValue(config.afterRef ?? null);
  const beforeText = useResolvedTemplate(config.before ?? '');
  const afterText = useResolvedTemplate(config.after ?? '');

  const before = config.beforeField
    ? toDiffText(firstRow[config.beforeField])
    : config.beforeRef
      ? toDiffText(pickPath(beforeVal?.value, config.beforePath))
      : beforeText;
  const after = config.afterField
    ? toDiffText(firstRow[config.afterField])
    : config.afterRef
      ? toDiffText(pickPath(afterVal?.value, config.afterPath))
      : afterText;

  const lines = useMemo(() => computeLineDiff(before, after), [before, after]);
  const { added, removed } = useMemo(() => diffStats(lines), [lines]);

  return (
    <div className="h-full overflow-auto rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900">
      <div className="flex items-center gap-2 px-3 py-1.5 text-xs border-b border-gray-200 dark:border-gray-700">
        <span className="font-medium text-gray-700 dark:text-gray-200">
          {config.title ?? 'Diff'}
        </span>
        <span className="ml-auto font-mono">
          <span className="text-green-600 dark:text-green-400">+{added}</span>{' '}
          <span className="text-red-600 dark:text-red-400">−{removed}</span>
        </span>
        <ElementGearSlot />
      </div>
      <DiffLines lines={lines} />
    </div>
  );
}
