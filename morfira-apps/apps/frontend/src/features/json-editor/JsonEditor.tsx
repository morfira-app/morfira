import { useMemo } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { json } from '@codemirror/lang-json';
import type { Extension } from '@codemirror/state';
import { useTranslation } from 'react-i18next';
import { useThemeStore } from '../../stores/theme-store.js';
import { codeMirrorPhrases } from '../shared/codemirror-phrases.js';

interface Props {
  value: string;
  onChange: (value: string) => void;
  height?: string;
  readOnly?: boolean;
  placeholder?: string;
}

/**
 * Shared CodeMirror JSON editor field (E1) — syntax highlighting + bracket matching. Deliberately
 * editor-agnostic (like `features/sql/SqlEditor`): a pure text-in/text-out widget without its own
 * validation, so that both the `json-field` element and the `record-form` `json` field type can
 * share it (editor/viewer isolation: no import from `page-editor`). The parse check + the
 * error display are provided by the consumers. Dark mode follows the theme store (rule 19b).
 */
export default function JsonEditor({
  value,
  onChange,
  height = '160px',
  readOnly = false,
  placeholder,
}: Props) {
  const { t } = useTranslation();
  const extensions = useMemo<Extension[]>(() => [json(), codeMirrorPhrases(t)], [t]);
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
        {...(placeholder !== undefined ? { placeholder } : {})}
        basicSetup={{ lineNumbers: true, foldGutter: true }}
        style={{ fontSize: '12px' }}
      />
    </div>
  );
}

/** Pure: checks whether a text is empty or valid JSON. Empty = valid (optional field). */
export function jsonError(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  try {
    JSON.parse(trimmed);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : 'Ungültiges JSON'; // error-text: ok (JSON.parse syntax message, not an API error)
  }
}
