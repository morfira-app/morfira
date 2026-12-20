import { useTranslation } from 'react-i18next';

import ErrorNotice from '../ErrorNotice.js';
import { nimmBelegteAn } from './schema-draft.js';
import type { SchemaEditor } from './use-schema-editor.js';

/**
 * Ergebnis von „Bedeutung vorschlagen" (ADR 0246/0247) über der Feldliste: wie viel übernommen wurde,
 * was noch eine Bestätigung braucht — und für Belegtes der Sammelknopf. Geratenes bleibt
 * Einzelentscheidung am Feld. Dialog und Reiter „Struktur" zeigen denselben Hinweis (ADR 0264).
 */
export default function SchemaSuggestNotice({ editor }: { editor: SchemaEditor }) {
  const { t } = useTranslation();
  const { suggest, wartend, setDraft } = editor;
  return (
    <>
      {suggest.error !== null && (
        <div className="mb-4">
          <ErrorNotice error={suggest.error} />
        </div>
      )}
      {suggest.result && (
        <div className="mb-4 space-y-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200">
          <p>
            {suggest.result.felder === 0 && !suggest.result.tabelle && wartend.offen === 0
              ? t('schemaEditor.suggestMeaningNone')
              : t('schemaEditor.suggestMeaningDone', { count: suggest.result.felder })}
          </p>
          {wartend.offen > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1">
                {t('schemaEditor.suggestPending', { count: wartend.offen })}
              </p>
              {wartend.belegt > 0 && (
                <button
                  type="button"
                  title={t('schemaEditor.suggestAcceptBelegtHint')}
                  onClick={() => setDraft((c) => ({ ...c, fields: nimmBelegteAn(c.fields) }))}
                  className="rounded border border-amber-400 bg-surface px-2 py-1 text-xs text-content hover:bg-surface-muted"
                >
                  {t('schemaEditor.suggestAcceptBelegt', { count: wartend.belegt })}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}
