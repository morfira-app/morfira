import { useTranslation } from 'react-i18next';

import {
  ketteEinschalten,
  schrittUmschalten,
  type SchemaDraft,
} from '../schema-editor/schema-draft.js';

interface Props {
  draft: SchemaDraft;
  onChange: (transitions: SchemaDraft['transitions']) => void;
}

/**
 * Status chains in the “Struktur” (structure) tab (ADR 0406) — one table “von ↓ nach →” (from ↓ to →) per choice field. The first
 * row holds the initial values (none selected = free start), a row without a tick is a
 * final state. The chain hangs on the field's row, not on the name: renaming moves along.
 */
export default function StructureTransitions({ draft, onChange }: Props) {
  const { t } = useTranslation();
  const auswahl = draft.fields.filter((f) => f.name.trim() && f.type === 'select');

  return (
    <section data-testid="structure-transitions" className="space-y-3">
      <h3 className="text-sm font-medium text-content">{t('database.structure.transitions')}</h3>
      <p className="text-xs text-content-subtle">{t('database.structure.transitionsHint')}</p>
      {auswahl.length === 0 && (
        <p className="text-xs text-content-subtle">{t('database.structure.transitionsNoField')}</p>
      )}
      {auswahl.map((feld) => {
        const name = feld.name.trim();
        const kette = draft.transitions[feld.rowId];
        const werte = feld.options ?? [];
        const an = kette !== undefined;
        return (
          <div key={feld.rowId} className="space-y-2">
            <label className="flex items-center gap-2 text-xs text-content">
              <input
                type="checkbox"
                data-testid={`structure-transitions-on-${name}`}
                checked={an}
                onChange={(e) => {
                  if (e.target.checked) onChange(ketteEinschalten(draft.transitions, feld));
                  else {
                    const rest = { ...draft.transitions };
                    delete rest[feld.rowId];
                    onChange(rest);
                  }
                }}
              />
              <span className="font-medium">
                {t('database.structure.transitionsOn', { field: name })}
              </span>
            </label>
            {an && werte.length === 0 && (
              <p className="ml-6 text-xs text-content-subtle">
                {t('database.structure.transitionsNoOptions')}
              </p>
            )}
            {an && werte.length > 0 && (
              <div className="ml-6 overflow-x-auto">
                <table
                  data-testid={`structure-transitions-${name}`}
                  className="border-collapse text-xs"
                >
                  <thead>
                    <tr>
                      <th className="px-2 py-1 text-left font-normal text-content-subtle">
                        {t('database.structure.transitionsFromTo')}
                      </th>
                      {werte.map((w) => (
                        <th key={w} className="px-2 py-1 font-mono font-normal text-content">
                          {w}
                        </th>
                      ))}
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {['', ...werte].map((von) => {
                      const ziele = kette[von] ?? [];
                      return (
                        <tr key={von || '—'} className="border-t border-edge">
                          <th
                            scope="row"
                            className={`px-2 py-1 text-left font-normal ${
                              von ? 'font-mono text-content' : 'italic text-content-muted'
                            }`}
                          >
                            {von || t('database.structure.transitionsStart')}
                          </th>
                          {werte.map((nach) => (
                            <td key={nach} className="px-2 py-1 text-center">
                              {von === nach ? (
                                <span className="text-content-subtle">·</span>
                              ) : (
                                <input
                                  type="checkbox"
                                  data-testid={`structure-step-${name}-${von || 'start'}-${nach}`}
                                  aria-label={t('database.structure.transitionsStep', {
                                    from: von || t('database.structure.transitionsStart'),
                                    to: nach,
                                  })}
                                  checked={ziele.includes(nach)}
                                  onChange={() =>
                                    onChange(
                                      schrittUmschalten(draft.transitions, feld.rowId, von, nach)
                                    )
                                  }
                                />
                              )}
                            </td>
                          ))}
                          <td className="px-2 py-1 text-content-subtle">
                            {von && ziele.length === 0 && t('database.structure.transitionsEnd')}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {(kette[''] ?? []).length === 0 && (
                  <p className="mt-1 text-xs text-content-subtle">
                    {t('database.structure.transitionsStartFree')}
                  </p>
                )}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
