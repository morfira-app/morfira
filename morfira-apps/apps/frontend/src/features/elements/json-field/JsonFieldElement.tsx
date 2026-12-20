import { lazy, Suspense, useEffect, useState } from 'react';
import { usePageContext } from '../../page-context/use-page-context.js';
import { useReloadContext } from '../../page-viewer/reload-context.js';
import { resolveDefaultValue } from '../input/default-value.js';
import { jsonError } from '../../json-editor/JsonEditor.js';
import type { ElementProps } from '../registry.js';

// Load the editor lazily — CodeMirror is heavy (rule 28), and the field is rarely needed.
const JsonEditor = lazy(() => import('../../json-editor/JsonEditor.js'));

interface JsonFieldConfig {
  label?: string;
  helpText?: string;
  defaultValue?: string;
  height?: string;
  /** Reload dependents on change (default false — JSON editors are usually read by an action). */
  autoApply?: boolean;
  placeholder?: string;
}

// Editable JSON/code field (E1): a CodeMirror JSON editor that publishes its text under the element's
// ref_name (`${page.elements.<ref>.value}`) so an action (e.g. a Core-config PUT) can consume it.
// Shows an inline parse error; the raw text is published either way (validation is advisory here).
export default function JsonFieldElement({ element }: ElementProps) {
  const config = element.config as JsonFieldConfig;
  const ctx = usePageContext();
  const { triggerReload } = useReloadContext();
  const refName = element.ref_name;

  const resolvedDefault = resolveDefaultValue(ctx, config.defaultValue);
  const [text, setText] = useState(resolvedDefault);
  const error = jsonError(text);

  useEffect(() => {
    if (!refName) return;
    ctx.register(refName, { value: text, _type: 'json' });
    return () => {
      ctx.unregister(refName);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleChange = (next: string) => {
    setText(next);
    if (!refName) return;
    ctx.register(refName, { value: next, _type: 'json' });
    if (config.autoApply === true && jsonError(next) === null) {
      triggerReload(refName, ctx.getTree().page.elements);
    }
  };

  return (
    <div className="flex flex-col gap-1">
      {config.label && (
        <label className="text-sm font-medium text-gray-700 dark:text-gray-200">
          {config.label}
        </label>
      )}
      <Suspense
        fallback={
          <div className="h-40 rounded border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800" />
        }
      >
        <JsonEditor
          value={text}
          onChange={handleChange}
          height={config.height ?? '160px'}
          {...(config.placeholder !== undefined ? { placeholder: config.placeholder } : {})}
        />
      </Suspense>
      {error ? (
        <p className="text-xs text-red-500 dark:text-red-400">{error}</p>
      ) : (
        config.helpText && (
          <p className="text-xs text-gray-400 dark:text-gray-500">{config.helpText}</p>
        )
      )}
    </div>
  );
}
