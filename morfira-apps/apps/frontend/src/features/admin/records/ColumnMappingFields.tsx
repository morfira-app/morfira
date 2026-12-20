import { useTranslation } from 'react-i18next';
import { ArrowRight } from 'lucide-react';

import type { ColumnMapping, TargetField } from './import-options.js';

/**
 * Which column of the file goes into which field of the data model.
 *
 * Without this mapping the **file** had to fit the model: an Excel list with the header row
 * `Nr, Titel, Kategorie` met the fields `nr`, `titel`, `kategorie` — it was read
 * flawlessly, but every value landed under an unknown key, and the required field `nr`
 * stayed empty. The user would have had to rewrite their source to get it into their own
 * model.
 *
 * The pre-fill works via field name **and label** (the suggestion comes from the server, so that preview
 * and import use the same rule) — “Nr” is exactly the label of `nr`, so it matches by
 * itself. It stays visible anyway: the pre-fill is guessed, what is written is what stands
 * here.
 */

const selectCls =
  'rounded border border-edge bg-surface px-2 py-1 text-sm text-content focus:outline-none focus:ring-1 focus:ring-blue-400';

interface Props {
  sourceFields: string[];
  targetFields: TargetField[];
  mapping: ColumnMapping;
  onChange: (column: string, target: string) => void;
}

export default function ColumnMappingFields({
  sourceFields,
  targetFields,
  mapping,
  onChange,
}: Props) {
  const { t } = useTranslation();
  if (sourceFields.length === 0 || targetFields.length === 0) return null;

  /** Gray out targets already taken elsewhere — a field can only come from one column. */
  const takenBy = new Map<string, string>();
  for (const column of sourceFields) {
    const target = mapping[column];
    if (target) takenBy.set(target, column);
  }

  return (
    <fieldset className="rounded border border-edge px-3 py-2">
      <legend className="px-1 text-xs text-content-subtle">{t('records.mappingTitle')}</legend>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {sourceFields.map((column) => (
          <label key={column} className="flex items-center gap-2 text-sm">
            <span className="w-2/5 truncate font-mono text-xs text-content" title={column}>
              {column}
            </span>
            <ArrowRight className="h-3 w-3 shrink-0 text-content-subtle" />
            <select
              value={mapping[column] ?? ''}
              aria-label={t('records.mappingFor', { column })}
              onChange={(e) => onChange(column, e.target.value)}
              className={`${selectCls} min-w-0 flex-1`}
            >
              <option value="">{t('records.mappingSkip')}</option>
              {targetFields.map((field) => {
                const owner = takenBy.get(field.name);
                return (
                  <option
                    key={field.name}
                    value={field.name}
                    disabled={owner !== undefined && owner !== column}
                  >
                    {field.label ? `${field.label} (${field.name})` : field.name}
                    {field.required ? ' *' : ''}
                  </option>
                );
              })}
            </select>
          </label>
        ))}
      </div>
      <p className="mt-2 text-xs text-content-subtle">{t('records.mappingHint')}</p>
    </fieldset>
  );
}
