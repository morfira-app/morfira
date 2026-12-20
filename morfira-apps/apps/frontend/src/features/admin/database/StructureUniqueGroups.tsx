import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, X } from 'lucide-react';

import type { SchemaDraft } from '../schema-editor/schema-draft.js';

const knopfCls =
  'flex items-center gap-1 rounded border border-edge px-2 py-1 text-xs text-content hover:bg-surface-muted disabled:opacity-40';

interface Props {
  draft: SchemaDraft;
  onChange: (uniqueGroups: string[][]) => void;
}

/**
 * Unique field combinations in the “Struktur” (structure) tab (ADR 0302): “one time entry per employee, day
 * and order”. A combination hangs on the fields' rows, not on their names — after a rename
 * it persists, a removed field drops out. Saving goes through the impact check
 * like any other change; duplicates in the existing data block saving there.
 */
export default function StructureUniqueGroups({ draft, onChange }: Props) {
  const { t } = useTranslation();
  const [auswahl, setAuswahl] = useState<string[]>([]);
  const benannt = draft.fields.filter((f) => f.name.trim());
  const nameOf = new Map(benannt.map((f) => [f.rowId, f.name.trim()]));

  const gruppen = draft.uniqueGroups
    .map((ids, index) => ({ index, ids: ids.filter((id) => nameOf.has(id)) }))
    .filter((g) => g.ids.length > 0);

  const umschalten = (rowId: string) =>
    setAuswahl((a) => (a.includes(rowId) ? a.filter((x) => x !== rowId) : [...a, rowId]));

  const anlegen = () => {
    onChange([...draft.uniqueGroups, auswahl]);
    setAuswahl([]);
  };

  return (
    <section data-testid="structure-unique-groups" className="space-y-2">
      <h3 className="text-sm font-medium text-content">{t('database.structure.uniqueGroups')}</h3>
      <p className="text-xs text-content-subtle">{t('database.structure.uniqueGroupsHint')}</p>

      {gruppen.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {gruppen.map((g) => (
            <li
              key={g.index}
              data-testid="structure-unique-group"
              className="flex items-center gap-1 rounded border border-edge bg-surface-muted px-2 py-1 text-xs text-content"
            >
              <span className="font-mono">{g.ids.map((id) => nameOf.get(id)).join(' + ')}</span>
              {g.ids.length < 2 && (
                <span className="text-amber-700 dark:text-amber-400">
                  {t('database.structure.uniqueGroupTooSmall')}
                </span>
              )}
              <button
                type="button"
                aria-label={t('database.structure.uniqueGroupRemove')}
                title={t('database.structure.uniqueGroupRemove')}
                className="rounded p-0.5 text-content-muted hover:bg-surface hover:text-content"
                onClick={() => onChange(draft.uniqueGroups.filter((_g, i) => i !== g.index))}
              >
                <X className="h-3 w-3" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {benannt.map((f) => (
          <label key={f.rowId} className="flex items-center gap-1 text-xs text-content">
            <input
              type="checkbox"
              data-testid={`structure-unique-pick-${f.name.trim()}`}
              checked={auswahl.includes(f.rowId)}
              onChange={() => umschalten(f.rowId)}
            />
            <span className="font-mono">{f.name.trim()}</span>
          </label>
        ))}
        <button
          type="button"
          data-testid="structure-unique-add"
          className={knopfCls}
          disabled={auswahl.length < 2}
          onClick={anlegen}
        >
          <Plus className="h-3 w-3" />
          {t('database.structure.uniqueGroupAdd')}
        </button>
      </div>
    </section>
  );
}
