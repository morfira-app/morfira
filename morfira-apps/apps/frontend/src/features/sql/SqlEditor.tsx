import { useMemo } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { sql, type SQLDialect, type SQLNamespace } from '@codemirror/lang-sql';
import type { Extension } from '@codemirror/state';
import { useTranslation } from 'react-i18next';
import { useThemeStore } from '../../stores/theme-store.js';
import { codeMirrorPhrases } from '../shared/codemirror-phrases.js';

interface Props {
  value: string;
  onChange: (value: string) => void;
  dialect: SQLDialect;
  /** CodeMirror namespace (schema → table → columns) for schema-aware autocomplete. */
  schema?: SQLNamespace;
  /** Schema whose tables complete without prefix — the chosen one (ADR 0215). */
  defaultSchema?: string;
  /** Extra extensions injected by callers (e.g. the editor's `${…}` token completion). */
  extraExtensions?: Extension[];
  height?: string;
  readOnly?: boolean;
}

/**
 * Dialect-capable CodeMirror SQL text editor. Deliberately editor-agnostic: every additional extension
 * (token autocomplete of the page editor) is injected via prop — no import from `page-editor`,
 * so that the page viewer may use this shared widget (editor/viewer isolation).
 */
export default function SqlEditor({
  value,
  onChange,
  dialect,
  schema,
  defaultSchema,
  extraExtensions,
  height = '120px',
  readOnly = false,
}: Props) {
  const { t } = useTranslation();
  const extensions = useMemo<Extension[]>(
    () => [
      sql({ dialect, ...(schema ? { schema } : {}), ...(defaultSchema ? { defaultSchema } : {}) }),
      codeMirrorPhrases(t),
      ...(extraExtensions ?? []),
    ],
    [dialect, schema, defaultSchema, extraExtensions, t]
  );

  // Dark mode throughout (rule 19b): CodeMirror follows the global theme store, otherwise the
  // light editor with light syntax text on a dark ground would be unreadable.
  const theme = useThemeStore((s) => s.theme);

  return (
    <div className="border border-gray-200 dark:border-gray-700 rounded overflow-hidden">
      <CodeMirror
        value={value}
        onChange={onChange}
        extensions={extensions}
        height={height}
        theme={theme === 'dark' ? 'dark' : 'light'}
        editable={!readOnly}
        basicSetup={{ lineNumbers: false, foldGutter: false }}
        style={{ fontSize: '12px' }}
      />
    </div>
  );
}
