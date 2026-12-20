import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ElementProps } from '../registry.js';
import { useElementValue } from '../../page-context/use-element-value.js';
import EmptyState, { emptyReason } from '../EmptyState.js';

interface JsonConfig {
  /** Show the whole data array (default) or only the first row. */
  source?: 'rows' | 'first-row';
  /** Render collapsed (single-line preview) until expanded. */
  collapsed?: boolean;
  /**
   * If set, pretty-print the live value registered under this element ref (e.g. an action
   * result routed here via a run_action `resultMappings`) instead of the element's own data
   * source — the read-only display target for row-action results (MCP test/discover and others).
   */
  valueRef?: string;
  /** Optional dot-path into the `valueRef` value before printing (e.g. `body.security_findings`). */
  valuePath?: string;
}

/** Descend a dot-path into a value (undefined on a missing segment / non-object). */
function descend(value: unknown, path: string | undefined): unknown {
  if (!path) return value;
  let cur = value;
  for (const seg of path.split('.')) {
    cur = cur && typeof cur === 'object' ? (cur as Record<string, unknown>)[seg] : undefined;
  }
  return cur;
}

/**
 * Does the field have anything to show? (ADR 0457, P4) Not without a value (`null`/`undefined`) and —
 * for the row source — without rows: then a dark box “Noch kein Ergebnis.” (no result yet) stood
 * at full height on the page. An empty array from a value reference, by contrast, is a result.
 */
export function jsonOhneWert(value: unknown, zeilenQuelle: boolean): boolean {
  if (value === null || value === undefined) return true;
  return zeilenQuelle && Array.isArray(value) && value.length === 0;
}

/**
 * Pretty-prints the element's resolved data as JSON. Useful for debugging data
 * sources or showing a raw record. With `valueRef` it instead shows a reactive
 * element value (e.g. an action result), optionally narrowed by `valuePath`. Read-only.
 */
export default function JsonElement({ element, initialData }: ElementProps) {
  const config = element.config as unknown as JsonConfig;
  const { t } = useTranslation();
  const [open, setOpen] = useState(!config.collapsed);
  const registered = useElementValue(config.valueRef ?? null);

  const value = config.valueRef
    ? descend(registered?.value ?? null, config.valuePath)
    : config.source === 'first-row'
      ? (initialData[0] ?? null)
      : initialData;

  const text = useMemo(() => {
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return `/* ${t('jsonElement.notSerializable')} */`;
    }
  }, [value, t]);

  const badge = Array.isArray(value) ? t('jsonElement.rows', { count: value.length }) : '';

  // Without a value, a calm empty state in page color instead of the dark box (ADR 0457, P4): a
  // value reference before the first result says “Noch kein Ergebnis” (no result yet), a data source says its reason.
  if (jsonOhneWert(value, !config.valueRef && config.source !== 'first-row')) {
    return (
      <div data-json-leer="" className="px-3 py-2">
        {config.valueRef ? (
          <EmptyState reason="no-rows" message={t('jsonElement.noResult')} compact />
        ) : (
          <EmptyState reason={emptyReason(element)} element={element} compact />
        )}
      </div>
    );
  }

  return (
    <div className="h-full overflow-auto bg-gray-900 rounded-lg border border-gray-800">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-gray-300 dark:text-gray-600 hover:text-white border-b border-gray-800"
      >
        <span className="text-gray-500 dark:text-gray-400">{open ? '▼' : '▶'}</span>
        JSON
        <span className="ml-auto text-gray-500 dark:text-gray-400">{badge}</span>
      </button>
      {open && (
        <pre className="px-3 py-2 text-xs font-mono text-green-300 whitespace-pre-wrap break-words">
          {text}
        </pre>
      )}
    </div>
  );
}
