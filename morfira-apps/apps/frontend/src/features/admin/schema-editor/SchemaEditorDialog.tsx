import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Sparkles, Wand2, X } from 'lucide-react';

import ErrorNotice from '../ErrorNotice.js';
import SchemaFieldTable from './SchemaFieldTable.js';
import SchemaInferPanel, { type InferenceResult } from './SchemaInferPanel.js';
import SchemaPreview from './SchemaPreview.js';
import SchemaNextSteps from './SchemaNextSteps.js';
import SchemaFocusPanel from './SchemaFocusPanel.js';
import SchemaSaveDialogs from './SchemaSaveDialogs.js';
import SchemaSuggestNotice from './SchemaSuggestNotice.js';
import {
  applySchemaFocusStep,
  schemaFocusGuide,
  type SchemaFocus,
  type SchemaFocusStep,
} from './schema-focus.js';
import {
  entscheideVorschlag,
  draftFromInference,
  moveField,
  newField,
  patchField,
  removeField,
} from './schema-draft.js';
import { useSchemaEditor } from './use-schema-editor.js';

/**
 * Edit the data model of **one** table — as a dialog above the data page.
 *
 * Before, this was a builder of its own under `/…/admin/schema` with a table column on the left. That
 * was a second selection next to the one you had just made: you marked a table on the
 * data page, landed on a different screen and had to find the same table there a
 * second time — with a freely writable name field next to it that silently turned a typo into a
 * **second** table. Now the rule is: the dialog belongs to the row it was
 * opened from; the name is fixed and only free when creating.
 *
 * The draft core (`schema-draft.ts`, pure) and the panels are the same as before — the rebuild
 * concerns the shell, not the substance. Loading, checking and saving the dialog shares since ADR 0264
 * with the “Struktur” (structure) tab (`useSchemaEditor`); for existing tables the tab is the place,
 * the dialog stays for creating and for the jump from the creation check.
 */

interface Props {
  appId: number;
  appSlug?: string;
  /** Table in question. Empty = new table, then the name can be entered. */
  collection: string;
  /** Records of the table — only controls texts (“Und jetzt?” (and now?)). */
  recordCount?: number;
  onClose: () => void;
  /** After a successful save: name of the table (for a new one, the one just assigned). */
  onSaved: (collection: string) => void;
  onMessage: (text: string, ok: boolean) => void;
  /**
   * Field and reason when the dialog comes from a finding of the creation check (ADR 0258): the field
   * is highlighted, above it are the steps that resolve the reason.
   */
  focus?: SchemaFocus | null;
}

export default function SchemaEditorDialog({
  appId,
  appSlug,
  collection,
  recordCount = 0,
  onClose,
  onSaved,
  onMessage,
  focus = null,
}: Props) {
  const { t } = useTranslation();
  const editor = useSchemaEditor({
    appId,
    collection,
    onSaved: (saved) => {
      onSaved(saved);
      onClose();
    },
  });
  const { draft, setDraft, loaded, problems, dirty, blocking, busy, isNew } = editor;

  const [highlightRowId, setHighlightRowId] = useState<string | null>(null);
  const [showInfer, setShowInfer] = useState(false);
  const [notes, setNotes] = useState<InferenceResult['notes']>([]);

  const guide = useMemo(() => (focus ? schemaFocusGuide(draft, focus) : null), [draft, focus]);
  const bodyRef = useRef<HTMLDivElement>(null);

  /** Highlight a row and scroll to it; `input` additionally sets focus in its default value field. */
  const revealRow = useCallback((rowId: string, input?: 'default') => {
    setHighlightRowId(rowId);
    requestAnimationFrame(() => {
      const row = bodyRef.current?.querySelector(`[data-row-id="${rowId}"]`);
      row?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      if (input) row?.querySelector<HTMLElement>(`[data-focus="${input}"]`)?.focus();
    });
  }, []);

  // Opened from a finding: highlight the field once, as soon as the draft is loaded.
  const revealed = useRef(false);
  const focusRowId = guide?.field?.rowId;
  useEffect(() => {
    if (revealed.current || !focusRowId || loaded === null) return;
    revealed.current = true;
    revealRow(focusRowId);
  }, [focusRowId, loaded, revealRow]);

  const onFocusStep = (step: SchemaFocusStep) => {
    if (!focus) return;
    if (step === 'setDefault' && focusRowId) {
      revealRow(focusRowId, 'default');
      return;
    }
    setDraft((current) => applySchemaFocusStep(current, focus, step));
    // The auto value's settings appear below the field row — direct the gaze there.
    if (step === 'autoValue' && focusRowId) revealRow(focusRowId);
  };

  const applyInference = useCallback(
    (result: InferenceResult) => {
      setDraft((current) => draftFromInference(current.collection, result.fields, current));
      setNotes(result.notes);
      setShowInfer(false);
    },
    [setDraft]
  );

  return (
    <>
      <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4">
        <div className="flex max-h-[90vh] w-full max-w-5xl flex-col rounded-xl border border-edge bg-surface shadow-2xl">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-edge px-5 py-3">
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-content">
                {isNew ? t('schemaEditor.dialogTitleNew') : t('schemaEditor.dialogTitle')}
              </h2>
              {isNew ? (
                <input
                  type="text"
                  autoFocus
                  value={draft.collection}
                  placeholder={t('schemaEditor.collectionPlaceholder')}
                  aria-label={t('schemaEditor.collection')}
                  onChange={(e) =>
                    setDraft((current) => ({ ...current, collection: e.target.value }))
                  }
                  className="mt-1 w-64 rounded border border-edge bg-surface px-2 py-1 font-mono text-sm text-content focus:border-edge-strong focus:outline-none"
                />
              ) : (
                // The name is the reference to the marked row — if it were changeable, it would be a way
                // to accidentally create a second table (the endpoint cannot rename).
                <p className="mt-0.5 font-mono text-sm text-content-muted">{draft.collection}</p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!draft.collection.trim() || editor.suggest.pending}
                onClick={editor.suggest.run}
                title={t('schemaEditor.suggestMeaningHint')}
                className="flex items-center gap-1 rounded border border-edge px-2 py-1 text-sm text-content hover:bg-surface-muted disabled:opacity-50"
              >
                <Wand2 className="h-4 w-4" />
                {editor.suggest.pending
                  ? t('schemaEditor.suggestMeaningBusy')
                  : t('schemaEditor.suggestMeaning')}
              </button>
              <button
                type="button"
                onClick={() => setShowInfer((v) => !v)}
                className="flex items-center gap-1 rounded border border-edge px-2 py-1 text-sm text-content hover:bg-surface-muted"
              >
                <Sparkles className="h-4 w-4" />
                {t('schemaEditor.infer')}
              </button>
              <button
                type="button"
                aria-label={t('common.close')}
                onClick={onClose}
                className="rounded p-1 text-content-subtle hover:bg-surface-muted hover:text-content"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </header>

          <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {focus && guide && (
              <SchemaFocusPanel focus={focus} guide={guide} onStep={onFocusStep} />
            )}

            {showInfer && (
              <SchemaInferPanel
                appId={appId}
                collection={draft.collection}
                onApply={applyInference}
                onClose={() => setShowInfer(false)}
              />
            )}

            {notes.length > 0 && (
              <div className="mb-4 rounded border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-700 dark:bg-amber-900/20">
                <p className="mb-1 font-semibold text-amber-900 dark:text-amber-200">
                  {t('schemaEditor.notesTitle')}
                </p>
                <ul className="list-inside list-disc space-y-1 text-amber-900 dark:text-amber-200">
                  {notes.map((note, i) => (
                    <li key={i}>
                      {note.field ? <span className="font-mono">{note.field}: </span> : null}
                      {note.messageKey
                        ? t(note.messageKey, { ...note.messageParams })
                        : note.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* The draft's complaints appear BEFORE the table: the save button is
                blocked as long as an error is open — without the reason next to it that would be a
                dead end without explanation. */}
            {problems.length > 0 && (
              <ul className="mb-4 space-y-1 rounded border border-edge bg-surface-sunken p-3 text-sm">
                {problems.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() =>
                        setHighlightRowId(typeof p.targetId === 'string' ? p.targetId : null)
                      }
                      className={
                        p.severity === 'error'
                          ? 'text-left text-red-700 dark:text-red-300'
                          : 'text-left text-amber-700 dark:text-amber-300'
                      }
                    >
                      {t(p.messageKey, p.messageParams ?? {})}
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <SchemaSuggestNotice editor={editor} />

            {/* Meaning of the table (ADR 0245): what a row is and what users
                call the table. The AI reads it in every overview. */}
            <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-3">
              <label className="md:col-span-2">
                <span className="mb-1 block text-xs font-medium text-content-muted">
                  {t('schemaEditor.tableDescription')}
                </span>
                <textarea
                  rows={2}
                  value={draft.description}
                  placeholder={t('schemaEditor.tableDescriptionPlaceholder')}
                  onChange={(e) => setDraft((c) => ({ ...c, description: e.target.value }))}
                  className="w-full rounded border border-edge bg-surface px-2 py-1 text-sm text-content placeholder:text-content-subtle focus:border-edge-strong focus:outline-none"
                />
              </label>
              <label>
                <span className="mb-1 block text-xs font-medium text-content-muted">
                  {t('schemaEditor.tableSynonyms')}
                </span>
                <input
                  value={draft.synonyms.join(',')}
                  placeholder={t('schemaEditor.meaningSynonymsPlaceholder')}
                  onChange={(e) => setDraft((c) => ({ ...c, synonyms: e.target.value.split(',') }))}
                  className="w-full rounded border border-edge bg-surface px-2 py-1 text-sm text-content placeholder:text-content-subtle focus:border-edge-strong focus:outline-none"
                />
              </label>
            </div>

            <SchemaFieldTable
              fields={draft.fields}
              keyField={draft.keyField}
              highlightRowId={highlightRowId}
              hasRecords={recordCount > 0}
              onPatch={(rowId, patch) =>
                setDraft((c) => ({ ...c, fields: patchField(c.fields, rowId, patch) }))
              }
              onRemove={(rowId) =>
                setDraft((c) => ({ ...c, fields: removeField(c.fields, rowId) }))
              }
              onMove={(rowId, delta) =>
                setDraft((c) => ({ ...c, fields: moveField(c.fields, rowId, delta) }))
              }
              onEntscheide={(rowId, ziel, annehmen) =>
                setDraft((c) => ({
                  ...c,
                  fields: entscheideVorschlag(c.fields, rowId, ziel, annehmen),
                }))
              }
              onKeyFieldChange={(name) =>
                setDraft((c) => ({ ...c, keyField: c.keyField === name ? '' : name }))
              }
            />

            <button
              type="button"
              onClick={() => setDraft((c) => ({ ...c, fields: [...c.fields, newField()] }))}
              className="mt-3 flex items-center gap-1 rounded border border-edge px-2 py-1 text-sm text-content hover:bg-surface-muted"
            >
              <Plus className="h-4 w-4" />
              {t('schemaEditor.addField')}
            </button>

            {draft.loadedFrom && (
              <>
                <SchemaPreview appId={appId} collection={draft.loadedFrom} fields={draft.fields} />
                <SchemaNextSteps
                  appId={appId}
                  {...(appSlug ? { appSlug } : {})}
                  collection={draft.loadedFrom}
                  fields={draft.fields}
                  hasRecords={recordCount > 0}
                  onMessage={onMessage}
                />
              </>
            )}
          </div>

          <footer className="space-y-3 border-t border-edge px-5 py-3">
            <ErrorNotice error={editor.saveError} />
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-content-subtle">
                {dirty ? t('editor.unsavedChanges') : ''}
              </span>
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg px-4 py-2 text-sm text-content-muted hover:bg-surface-muted"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  onClick={editor.save}
                  disabled={!dirty || blocking || busy}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {busy ? t('common.saving') : t('common.save')}
                </button>
              </div>
            </div>
          </footer>
        </div>
      </div>

      <SchemaSaveDialogs flow={editor.saveFlow} />
    </>
  );
}
