import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formateAusDatenmodell, type FormateErgebnis } from '@morfira/builder-shared';
import type { ColumnDraft } from './column-draft.js';
import { useCollectionSchema, useReadsFromRecordSource } from './use-table-config.js';

/**
 * Button "Formate aus dem Datenmodell übernehmen" (adopt formats from the data model) in the column editor (ADR 0477).
 *
 * It calculates with the same rule as the build assistant (`formateAusDatenmodell` from
 * `@morfira/builder-shared`) and **first shows what it would change** — column by column, plus what
 * the data model does not provide (option values that look like IDs, without a label). Only
 * "Übernehmen" (apply) writes into the page draft; saving happens as always with the page. A
 * format that is already set stays as it is.
 *
 * Only for a `record` source: an SQL column does not know its field, and nothing is guessed.
 */
interface Props {
  columns: ColumnDraft[];
  onApply: (next: ColumnDraft[]) => void;
}

const KNOPF =
  'text-xs text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 border border-gray-200 dark:border-gray-700 rounded px-2 py-1 transition-colors disabled:opacity-50';

export default function FormateAusDatenmodell({ columns, onApply }: Props) {
  const { t } = useTranslation();
  const ausRecord = useReadsFromRecordSource();
  const schema = useCollectionSchema();
  const [vorschau, setVorschau] = useState<FormateErgebnis<ColumnDraft> | null>(null);
  const [meldung, setMeldung] = useState<string | null>(null);

  if (!ausRecord) return null;

  const titelVon = (feld: string): string => {
    const spalte = columns.find((c) => c.field === feld);
    return spalte?.title || feld;
  };

  const pruefen = () => {
    setMeldung(null);
    const r = formateAusDatenmodell(columns, schema?.fields ?? []);
    if (r.ergaenzt.length === 0 && r.hinweise.length === 0) {
      setVorschau(null);
      setMeldung(t('columnsEditor.formats.nothing'));
      return;
    }
    setVorschau(r);
  };

  const uebernehmen = () => {
    if (!vorschau) return;
    onApply(vorschau.spalten);
    setMeldung(t('columnsEditor.formats.applied', { count: vorschau.ergaenzt.length }));
    setVorschau(null);
  };

  return (
    <>
      <button
        type="button"
        onClick={pruefen}
        disabled={!schema}
        className={KNOPF}
        data-testid="formate-uebernehmen"
        title={t('columnsEditor.formats.buttonHint')}
      >
        {t('columnsEditor.formats.button')}
      </button>
      {vorschau && (
        <div
          className="basis-full rounded border border-gray-200 dark:border-gray-700 p-2 space-y-1.5"
          data-testid="formate-vorschau"
        >
          {vorschau.ergaenzt.length > 0 && (
            <>
              <p className="text-[11px] text-gray-500 dark:text-gray-400">
                {t('columnsEditor.formats.preview', { count: vorschau.ergaenzt.length })}
              </p>
              <ul className="space-y-0.5">
                {vorschau.ergaenzt.map((e, i) => (
                  <li key={`${e.feld}-${i}`} className="text-xs text-gray-700 dark:text-gray-200">
                    <span className="font-medium">{titelVon(e.feld)}</span>
                    {' → '}
                    {t(`columnsEditor.formats.art.${e.format}`, { defaultValue: e.format })}
                  </li>
                ))}
              </ul>
            </>
          )}
          {vorschau.hinweise.map((h) => (
            <p
              key={h.feld}
              className="text-[11px] text-amber-700 dark:text-amber-300"
              data-testid="formate-hinweis"
            >
              {t(`columnsEditor.formats.hint.${h.art}`, {
                field: titelVon(h.feld),
                values: (h.werte ?? []).join(', '),
              })}
            </p>
          ))}
          <div className="flex gap-1.5">
            {vorschau.ergaenzt.length > 0 && (
              <button
                type="button"
                onClick={uebernehmen}
                className="text-xs text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-900 rounded px-2 py-1"
                data-testid="formate-anwenden"
              >
                {t('columnsEditor.formats.apply')}
              </button>
            )}
            <button
              type="button"
              onClick={() => setVorschau(null)}
              className="text-xs text-gray-500 dark:text-gray-400 rounded px-2 py-1"
            >
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}
      {meldung && (
        <p className="basis-full text-[11px] text-gray-500 dark:text-gray-400">{meldung}</p>
      )}
    </>
  );
}
