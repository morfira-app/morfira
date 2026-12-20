import { Fragment, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronRight, Plus, Wand2 } from 'lucide-react';

import { api } from '../../../lib/api-client.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import ErrorNotice from '../ErrorNotice.js';
import SchemaSaveDialogs from '../schema-editor/SchemaSaveDialogs.js';
import SchemaSuggestNotice from '../schema-editor/SchemaSuggestNotice.js';
import { draftChanges, type FieldStatus } from '../schema-editor/schema-changes.js';
import {
  detectRenames,
  entscheideVorschlag,
  moveField,
  newField,
  patchField,
  removeField,
} from '../schema-editor/schema-draft.js';
import { useSchemaEditor, type StoredSchema } from '../schema-editor/use-schema-editor.js';
import StructureFieldForm, { type ReferenceTarget } from './StructureFieldForm.js';
import StructureProtection from './StructureProtection.js';
import StructureRowAccess from './StructureRowAccess.js';
import StructureRules from './StructureRules.js';
import StructureTransitions from './StructureTransitions.js';
import StructureGroupRules from './StructureGroupRules.js';
import StructureUniqueGroups from './StructureUniqueGroups.js';
import { fieldRules } from './database-model.js';

const th = 'px-2 py-1 text-left text-xs font-semibold uppercase text-content-subtle';
const td = 'px-2 py-1.5 text-content-muted';

const STATUS_CLS: Record<Exclude<FieldStatus, 'unchanged'>, string> = {
  new: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300',
  changed: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200',
};

interface Props {
  appId: number;
  collection: string;
  recordCount: number;
  onSaved: (collection: string) => void;
  /** Reports whether unsaved changes are open — the page then asks before switching. */
  onDirtyChange?: (dirty: boolean) => void;
}

/**
 * “Struktur” (structure) tab of an own table: the fields of the data model — **and** editing them
 * (ADR 0264).
 *
 * Until now the tab was a list to look at; changes were made in a dialog behind the button
 * “Datenmodell bearbeiten” (edit data model), which you had to look for above the tab bar — whoever did not find it wrote
 * DDL by hand in the “SQL” tab. Now the list is the place: a click on a field unfolds its
 * form, “Feld hinzufügen” (add field) is below it. Changes accumulate and only apply with
 * “Speichern” (save) — after the same check as in the dialog of what they do to the existing
 * records (`useSchemaEditor`, ADR 0212).
 */
export default function StructureEditor({
  appId,
  collection,
  recordCount,
  onSaved,
  onDirtyChange,
}: Props) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const editor = useSchemaEditor({ appId, collection, onSaved });
  const { draft, setDraft, loaded, problems, dirty, blocking, busy } = editor;
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [tableMeaningOpen, setTableMeaningOpen] = useState(false);

  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);

  // Targets of a reference: the app's tables with their fields — from the same cache the
  // draft comes from.
  const { data: schemas } = useQuery({
    queryKey: ['admin-records-schemas', appId],
    queryFn: () => api.get<{ data: StoredSchema[] }>(`/api/admin/apps/${appId}/records/schemas`),
    select: (r) => r.data,
  });
  const targets = useMemo<ReferenceTarget[]>(
    () =>
      (schemas ?? [])
        .map((s) => ({ collection: s.collection, fields: s.fields.map((f) => f.name) }))
        .sort((a, b) => a.collection.localeCompare(b.collection)),
    [schemas]
  );

  const changes = useMemo(() => draftChanges(draft, loaded), [draft, loaded]);
  const renamedFrom = useMemo(() => {
    const byRow = new Map(loaded?.fields.map((f) => [f.rowId, f.name]) ?? []);
    const renamed = new Set(detectRenames(draft, loaded).map((r) => r.from));
    return (rowId: string) => {
      const before = byRow.get(rowId);
      return before && renamed.has(before) ? before : undefined;
    };
  }, [draft, loaded]);

  if (!editor.ready) return <p className="text-sm text-content-subtle">{t('common.loading')}</p>;

  // A complaint leads to its place: a field unfolds, a rule moves into view.
  const springeZu = (targetId: unknown) => {
    if (typeof targetId !== 'string') return;
    if (targetId.startsWith('rule:')) {
      document
        .querySelector(`[data-rule-row="${targetId.slice(5)}"]`)
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } else setOpenRow(targetId);
  };

  const addField = () => {
    const field = newField();
    setDraft((c) => ({ ...c, fields: [...c.fields, field] }));
    setOpenRow(field.rowId);
  };

  const discard = async () => {
    const ok = await confirm({
      text: t('database.structure.discardConfirm', { collection }),
      confirmLabel: t('database.structure.discard'),
      tone: 'neutral',
    });
    if (ok) {
      editor.discard();
      setOpenRow(null);
    }
  };

  const summary = [
    changes.added.length > 0
      ? t('database.structure.pendingAdded', { count: changes.added.length })
      : '',
    changes.changed.length > 0
      ? t('database.structure.pendingChanged', { count: changes.changed.length })
      : '',
    changes.removed.length > 0
      ? t('database.structure.pendingRemoved', {
          count: changes.removed.length,
          names: changes.removed.join(', '),
        })
      : '',
    changes.reordered ? t('database.structure.pendingOrder') : '',
    changes.table ? t('database.structure.pendingTable') : '',
  ].filter(Boolean);

  return (
    <div data-testid="database-structure-editor" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-1 text-xs text-content-subtle">{t('database.structure.hint')}</p>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={editor.suggest.pending}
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
            onClick={addField}
            data-testid="structure-add-field"
            className="flex items-center gap-1 rounded border border-edge px-2 py-1 text-sm text-content hover:bg-surface-muted"
          >
            <Plus className="h-4 w-4" />
            {t('schemaEditor.addField')}
          </button>
        </div>
      </div>

      <SchemaSuggestNotice editor={editor} />

      {/* Meaning of the table (ADR 0245): collapsed because it changes nothing in the structure —
          but here, so that it does not have to be looked for on a second screen. */}
      <div>
        <button
          type="button"
          aria-expanded={tableMeaningOpen}
          onClick={() => setTableMeaningOpen((v) => !v)}
          className="flex items-center gap-1 text-sm text-content-muted hover:text-content"
        >
          {tableMeaningOpen ? (
            <ChevronDown className="h-4 w-4" />
          ) : (
            <ChevronRight className="h-4 w-4" />
          )}
          {t('database.structure.tableMeaning')}
          {draft.description.trim() && !tableMeaningOpen && (
            <span className="ml-1 truncate text-xs text-content-subtle">
              — {draft.description.trim()}
            </span>
          )}
        </button>
        {tableMeaningOpen && (
          <div className="mt-2 grid grid-cols-1 gap-3 md:grid-cols-3">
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
        )}
      </div>

      {/* Complaints before the list: as long as one is open, “Speichern” (save) is blocked — without the
          reason next to it that would be a dead end. A click opens the affected field. */}
      {problems.length > 0 && (
        <ul className="space-y-1 rounded border border-edge bg-surface-sunken p-3 text-sm">
          {problems.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => springeZu(p.targetId)}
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

      <table className="w-full border-collapse text-sm" data-testid="database-structure">
        <thead>
          <tr className="border-b border-edge">
            <th className="w-6" />
            <th className={th}>{t('database.colField')}</th>
            <th className={th}>{t('database.colLabel')}</th>
            <th className={th}>{t('database.colType')}</th>
            <th className={th}>{t('database.colRules')}</th>
            <th className="w-20" />
          </tr>
        </thead>
        <tbody>
          {draft.fields.map((field, index) => {
            const open = openRow === field.rowId;
            const status = changes.status.get(field.rowId) ?? 'unchanged';
            return (
              <Fragment key={field.rowId}>
                <tr
                  data-row-id={field.rowId}
                  onClick={() => setOpenRow(open ? null : field.rowId)}
                  className={`cursor-pointer border-b border-edge hover:bg-surface-muted ${
                    open ? 'bg-surface-muted' : ''
                  }`}
                >
                  <td className="px-1 text-content-subtle">
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-label={t('database.structure.editField', {
                        field: field.name || t('schemaEditor.namePlaceholder'),
                      })}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenRow(open ? null : field.rowId);
                      }}
                      className="rounded p-0.5 hover:text-content"
                    >
                      {open ? (
                        <ChevronDown className="h-4 w-4" />
                      ) : (
                        <ChevronRight className="h-4 w-4" />
                      )}
                    </button>
                  </td>
                  <td className={`${td} font-mono text-content`}>
                    {field.name || (
                      <span className="italic text-content-subtle">
                        {t('schemaEditor.namePlaceholder')}
                      </span>
                    )}
                  </td>
                  <td className={td}>{field.label ?? ''}</td>
                  <td className={td}>{t(`schemaEditor.type_${field.type}`)}</td>
                  <td className={td}>
                    {fieldRules(field, draft.keyField)
                      .map((r) => t(r.key, r.params ?? {}))
                      .join(' · ')}
                  </td>
                  <td className="px-2 py-1 text-right">
                    {status !== 'unchanged' && (
                      <span
                        data-testid={`structure-status-${status}`}
                        className={`rounded px-1.5 py-0.5 text-xs ${STATUS_CLS[status]}`}
                      >
                        {t(`database.structure.status_${status}`)}
                      </span>
                    )}
                  </td>
                </tr>
                {open && (
                  <tr className="border-b border-edge">
                    <td colSpan={6} className="p-0">
                      <StructureFieldForm
                        field={field}
                        keyField={draft.keyField}
                        renamedFrom={renamedFrom(field.rowId)}
                        targets={targets}
                        hasRecords={recordCount > 0}
                        isFirst={index === 0}
                        isLast={index === draft.fields.length - 1}
                        onPatch={(patch) =>
                          setDraft((c) => ({
                            ...c,
                            fields: patchField(c.fields, field.rowId, patch),
                          }))
                        }
                        onKeyFieldChange={(name) =>
                          setDraft((c) => ({ ...c, keyField: c.keyField === name ? '' : name }))
                        }
                        onMove={(delta) =>
                          setDraft((c) => ({
                            ...c,
                            fields: moveField(c.fields, field.rowId, delta),
                          }))
                        }
                        onRemove={() => {
                          setDraft((c) => ({ ...c, fields: removeField(c.fields, field.rowId) }));
                          setOpenRow(null);
                        }}
                        onEntscheide={(ziel, annehmen) =>
                          setDraft((c) => ({
                            ...c,
                            fields: entscheideVorschlag(c.fields, field.rowId, ziel, annehmen),
                          }))
                        }
                      />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>

      <StructureUniqueGroups
        draft={draft}
        onChange={(uniqueGroups) => setDraft((c) => ({ ...c, uniqueGroups }))}
      />

      <StructureRules
        draft={draft}
        problems={problems}
        onChange={(rules) => setDraft((c) => ({ ...c, rules }))}
      />

      <StructureTransitions
        draft={draft}
        onChange={(transitions) => setDraft((c) => ({ ...c, transitions }))}
      />

      <StructureGroupRules draft={draft} />

      <StructureProtection
        draft={draft}
        onChange={(patch) => setDraft((c) => ({ ...c, ...patch }))}
      />

      <StructureRowAccess
        appId={appId}
        draft={draft}
        onChange={(rowAccess) => setDraft((c) => ({ ...c, rowAccess }))}
      />

      {dirty && (
        <div
          data-testid="structure-pending"
          className="sticky -bottom-3 z-10 space-y-2 rounded border border-edge bg-surface p-3 shadow-lg"
        >
          <ErrorNotice error={editor.saveError} />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 flex-1 text-sm text-content">
              <span className="font-medium">{t('database.structure.pending')}</span>{' '}
              <span className="text-content-muted">{summary.join(' · ')}</span>
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void discard()}
                disabled={busy}
                className="rounded-lg px-3 py-1.5 text-sm text-content-muted hover:bg-surface-muted disabled:opacity-50"
              >
                {t('database.structure.discard')}
              </button>
              <button
                type="button"
                data-testid="structure-save"
                onClick={editor.save}
                disabled={blocking || busy}
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {busy ? t('common.saving') : t('common.save')}
              </button>
            </div>
          </div>
        </div>
      )}

      <SchemaSaveDialogs flow={editor.saveFlow} />
    </div>
  );
}
