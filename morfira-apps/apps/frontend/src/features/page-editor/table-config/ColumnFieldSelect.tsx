import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { INPUT_CLS } from './action-fields.js';
import type { DataSourceField } from './use-data-source-fields.js';

/**
 * Marker value of the option "anderes Feld" (other field). A real field of this name is not to be expected in any data source;
 * should it occur anyway, the only consequence would be an additionally visible text field.
 */
const CUSTOM = '__custom__';

const optionLabel = (f: DataSourceField) =>
  f.label && f.label !== f.name ? `${f.label} (${f.name})` : f.name;

/**
 * Field name of a column: **choose** from the fields of the data source instead of typing.
 *
 * The free-text field remains reachable and is no carelessness — a computed column
 * (`computed`), an SQL alias or a field loaded later via `resolveReferences` has no
 * entry in the data source. If the editor knows no fields (API source, empty table, no data
 * source yet), it stays a plain text field: an empty dropdown would be a dead end.
 */
export default function ColumnFieldSelect({
  value,
  fields,
  isLoading,
  onChange,
}: {
  value: string;
  fields: DataSourceField[];
  isLoading: boolean;
  onChange: (field: string) => void;
}) {
  const { t } = useTranslation();
  const [freeText, setFreeText] = useState(false);

  const known = fields.some((f) => f.name === value);
  // A value the data source does not know is still shown as text — otherwise the dropdown
  // would swallow it on first render.
  const showText = fields.length === 0 || freeText || (value !== '' && !known);

  if (fields.length === 0) {
    return (
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={isLoading ? t('common.loading') : undefined}
        className={INPUT_CLS}
      />
    );
  }

  return (
    <div className="space-y-1">
      <select
        value={showText ? CUSTOM : value}
        onChange={(e) => {
          if (e.target.value === CUSTOM) {
            setFreeText(true);
            return;
          }
          setFreeText(false);
          onChange(e.target.value);
        }}
        className={`${INPUT_CLS} bg-white dark:bg-gray-800`}
      >
        <option value="">{t('columnsEditor.fieldPick')}</option>
        {fields.map((f) => (
          <option key={f.name} value={f.name}>
            {optionLabel(f)}
          </option>
        ))}
        <option value={CUSTOM}>{t('columnsEditor.fieldCustom')}</option>
      </select>
      {showText && (
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={t('columnsEditor.fieldCustomPlaceholder')}
          className={INPUT_CLS}
        />
      )}
      {showText && value.includes('.') && !known ? (
        // Final round K4: a dotted path the source does not know stayed silently empty — only what the
        // operation names under "Felder einer Zeile" (fields of a row) is delivered flat.
        <p
          className="text-[11px] text-amber-700 dark:text-amber-400"
          data-testid="feld-punkt-hinweis"
        >
          {t('columnsEditor.dottedNotDeclared', { field: value })}
        </p>
      ) : null}
    </div>
  );
}
