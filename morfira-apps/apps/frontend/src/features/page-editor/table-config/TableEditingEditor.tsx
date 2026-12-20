import { useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { collectAddRowIssues } from '../../elements/table/add-row-check.js';
import { useEditorStore } from '../editor-store.js';
import { ActionPicker, Labeled, INPUT_CLS, type ActionTarget } from './action-fields.js';
import { applyAddRowFix, type ColumnLike, type ConfigFix } from './add-row-fix.js';
import AddRowIssues from './AddRowIssues.js';
import { useColumnFocusStore } from './column-focus-store.js';
import { patchDraft } from './patch-draft.js';
import {
  useAppCollections,
  useCollectionChoices,
  useCheckedColumns,
  useCollectionSchema,
  useDerivedColumns,
  useLocalSqlQuery,
  useReadsFromRecordSource,
  useTableCollection,
} from './use-table-config.js';
import { collectWriteTargetIssues, suggestTargetFromSql } from './write-target.js';

/** How a new row is captured (runtime: `AddRowMode` in the table element). */
const ADD_ROW_MODES = ['dialog', 'inline', 'page'] as const;
type AddRowMode = (typeof ADD_ROW_MODES)[number];

interface AddRowConfig {
  mode?: AddRowMode;
  actionId?: number;
  builtin?: string;
  title?: string;
  url?: string;
  position?: 'top' | 'bottom';
  label?: string;
  /** Remote control via the bus (ADR 0494, A7). */
  openEvent?: string;
  /** `false`: no own button in the bar. */
  showButton?: boolean;
}

interface EditingConfig {
  saveActionId?: number;
  saveBuiltin?: string;
  addRow?: AddRowConfig;
  /** Write target for a non-`record` source (ADR 0228), see `tableWriteCollection`. */
  targetCollection?: string;
}

/** A draft may carry explicit `undefined` (cleaned out before storing). */
type EditingDraft = {
  saveActionId?: number | undefined;
  saveBuiltin?: string | undefined;
  addRow?: AddRowConfig | undefined;
  targetCollection?: string | undefined;
};

/** Sets an action target so that both origins never remain side by side. */
function targetFields(next: ActionTarget): { actionId?: number; builtin?: string } {
  if (next.builtin) return { builtin: next.builtin };
  if (next.actionId !== undefined) return { actionId: next.actionId };
  return {};
}

/**
 * The findings of the creation or write-target check, directly below the setting they
 * refer to; `prefix` is the i18n branch of their codes.
 *
 * **Advisory, not blocking** (like the "Probleme" (problems) panel, ADR 0041): an error means "no entry can
 * ever arise this way", a warning "it arises, but is useless". Both can be saved
 * — a table may be incomplete while being built, it just must not stay so **unnoticed**.
 */
function IssueList({
  issues,
  prefix,
}: {
  issues: ReadonlyArray<{ level: 'error' | 'warning'; code: string; fields?: string[] }>;
  prefix: string;
}) {
  const { t } = useTranslation();
  if (issues.length === 0) return null;
  return (
    <div className="space-y-1">
      {issues.map((issue, i) => (
        <p
          key={i}
          className={`rounded border px-1.5 py-1 text-[10px] leading-relaxed ${
            issue.level === 'error'
              ? 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-300'
              : 'border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
          }`}
        >
          {t(`${prefix}.${issue.code}`, {
            fields: (issue.fields ?? []).join(', '),
          })}
        </p>
      ))}
    </div>
  );
}

/**
 * "Schreibt in Tabelle" (writes to table; ADR 0228): if the table reads via SQL (or API, static), the
 * standard actions lack their target. It is chosen here — never set from the SQL text, only
 * **suggested** from there if a table of the data model follows the first `FROM`.
 */
function TargetCollectionField({
  value,
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  const { t } = useTranslation();
  const collections = useAppCollections(true);
  const choices = useCollectionChoices(true, 'write');
  const sql = useLocalSqlQuery();
  const columns = useCheckedColumns();
  const schema = useCollectionSchema();
  const suggestion = value === '' && collections ? suggestTargetFromSql(sql, collections) : null;
  const issues = collectWriteTargetIssues({
    sql,
    target: value,
    columns,
    targetFields: schema?.fields.map((f) => f.name),
  });
  // A stored choice whose table no longer exists stays visible instead of silently "none".
  const unknown = value !== '' && collections !== undefined && !collections.includes(value);

  return (
    <Labeled label={t('tableEditing.targetCollection')}>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${INPUT_CLS} bg-white dark:bg-gray-800`}
      >
        <option value="">{t('tableEditing.targetCollectionNone')}</option>
        {(choices?.own ?? []).map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
        {/* Tables of other apps with write release (ADR 0236), grouped by app. */}
        {(choices?.foreign ?? []).map((g) => (
          <optgroup key={g.app} label={t('tableEditing.targetCollectionForeign', { app: g.app })}>
            {g.collections.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </optgroup>
        ))}
        {unknown && (
          <option value={value}>
            {t('tableEditing.targetCollectionUnknown', { name: value })}
          </option>
        )}
      </select>
      <p className="mt-0.5 text-[10px] leading-relaxed text-gray-400 dark:text-gray-500">
        {t('tableEditing.targetCollectionHint')}
      </p>
      {suggestion && (
        <button
          type="button"
          onClick={() => onChange(suggestion)}
          className="mt-1 rounded border border-blue-200 dark:border-blue-900 px-1.5 py-0.5 text-[10px] text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
        >
          {t('tableEditing.targetCollectionSuggest', { name: suggestion })}
        </button>
      )}
      <div className="mt-1">
        <IssueList issues={issues} prefix="tableEditing.targetIssue" />
      </div>
    </Labeled>
  );
}

/**
 * Editor for `options.editing` (T4): cell saving and "Neue Zeile" (new row) — for a table that
 * does not read from a `record` source, plus the write target (ADR 0228).
 *
 * Both run through a chosen target — a **standard action** (the finished record-store path,
 * ADR 0070) or a self-built action; the table never writes by itself (ADR 0013).
 * For "Neue Zeile" the question **how it is captured** is added (ADR 0071): as a window, as a
 * draft row in the table, or on a page of its own. Per mode the editor shows only the
 * fields that have an effect there — a dialog title on a page capture would be a setting
 * leading nowhere.
 */
export default function TableEditingEditor({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (val: unknown) => void;
}) {
  const { t } = useTranslation();
  const editing = (value && typeof value === 'object' ? value : {}) as EditingConfig;
  const addRow = editing.addRow;
  const mode: AddRowMode = addRow?.mode ?? 'dialog';

  // Runs anew on every change (pure, no network) — the finding is there as soon as the cause is.
  const columns = useCheckedColumns();
  const collection = useTableCollection();
  const readsRecord = useReadsFromRecordSource();
  const schema = useCollectionSchema();
  const derived = useDerivedColumns();
  const selectedElementId = useEditorStore((s) => s.selectedElementId);
  const updateConfig = useEditorStore((s) => s.updateConfig);
  const focusColumn = useColumnFocusStore((s) => s.focus);
  const appSlug = (useParams({ strict: false }) as { appSlug?: string }).appSlug ?? '';
  const issues = addRow
    ? collectAddRowIssues({
        columns,
        mode,
        collection,
        ...(addRow.actionId !== undefined ? { actionId: addRow.actionId } : {}),
        ...(addRow.builtin !== undefined ? { builtin: addRow.builtin } : {}),
        ...(addRow.url !== undefined ? { url: addRow.url } : {}),
        ...(schema ? { schema } : {}),
      })
    : [];

  const update = (next: EditingDraft) => {
    const cleaned: EditingConfig = {};
    if (next.saveBuiltin) cleaned.saveBuiltin = next.saveBuiltin;
    else if (next.saveActionId !== undefined) cleaned.saveActionId = next.saveActionId;
    if (next.addRow) cleaned.addRow = next.addRow;
    if (next.targetCollection) cleaned.targetCollection = next.targetCollection;
    onChange(Object.keys(cleaned).length === 0 ? undefined : cleaned);
  };

  const patchAddRow = (patch: Partial<AddRowConfig>, remove: (keyof AddRowConfig)[] = []) =>
    update({ ...editing, addRow: patchDraft(addRow, patch, remove) });

  /**
   * Take a way out of a finding (ADR 0258). Column ways change `config.columns` — a different
   * field of the properties panel, hence via the editor store — and afterwards jump to the column.
   */
  const applyFix = (fix: ConfigFix) => {
    const effect = applyAddRowFix(fix, {
      columns: columns as unknown as ColumnLike[],
      schema,
      derived,
    });
    if (effect.kind === 'addRow') {
      patchAddRow(effect.patch as Partial<AddRowConfig>, effect.remove as (keyof AddRowConfig)[]);
      return;
    }
    if (selectedElementId === null) return;
    updateConfig(selectedElementId, { columns: effect.columns });
    if (effect.focus) focusColumn({ elementId: selectedElementId, ...effect.focus });
  };

  /** Clearing a field means: remove the key, not store `''`. */
  const setText = (key: 'title' | 'url' | 'label' | 'openEvent', text: string) =>
    text === '' ? patchAddRow({}, [key]) : patchAddRow({ [key]: text });

  return (
    <div className="space-y-2">
      {!readsRecord && (
        <TargetCollectionField
          value={editing.targetCollection ?? ''}
          onChange={(next) => update({ ...editing, targetCollection: next || undefined })}
        />
      )}

      <Labeled label={t('tableEditing.saveAction')}>
        <ActionPicker
          value={{ actionId: editing.saveActionId, builtin: editing.saveBuiltin }}
          slot="cell-save"
          onChange={(next) => {
            const { actionId, builtin } = targetFields(next);
            update({ ...editing, saveActionId: actionId, saveBuiltin: builtin });
          }}
        />
        <p className="mt-0.5 text-[10px] text-gray-400 dark:text-gray-500">
          {editing.saveBuiltin
            ? t('tableEditing.saveBuiltinHint')
            : t('tableEditing.saveActionHint')}
        </p>
      </Labeled>

      <label className="flex cursor-pointer items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300">
        <input
          type="checkbox"
          checked={!!addRow}
          onChange={(e) =>
            update({
              ...editing,
              ...(e.target.checked ? { addRow: { mode: 'dialog' } } : { addRow: undefined }),
            })
          }
          className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400"
        />
        {t('tableEditing.enableAddRow')}
      </label>

      {addRow && (
        <div className="space-y-1.5 rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-2 py-2">
          <AddRowIssues
            issues={issues}
            appSlug={appSlug}
            collection={collection}
            onApply={applyFix}
          />

          <Labeled label={t('tableEditing.addRowMode')}>
            <select
              value={mode}
              onChange={(e) => patchAddRow({ mode: e.target.value as AddRowMode })}
              className={`${INPUT_CLS} bg-white dark:bg-gray-800`}
            >
              {ADD_ROW_MODES.map((m) => (
                <option key={m} value={m}>
                  {t(`tableEditing.addRowModeKind.${m}`)}
                </option>
              ))}
            </select>
            <p className="mt-0.5 text-[10px] leading-relaxed text-gray-400 dark:text-gray-500">
              {t(`tableEditing.addRowModeHint.${mode}`)}
            </p>
          </Labeled>

          {mode === 'page' ? (
            <Labeled label={t('tableEditing.addRowUrl')}>
              <input
                value={addRow.url ?? ''}
                onChange={(e) => setText('url', e.target.value)}
                placeholder="/${app.APP_SLUG}/erfassen?kunde=${params.KUNDE}"
                className={INPUT_CLS}
              />
              <p className="mt-0.5 text-[10px] leading-relaxed text-gray-400 dark:text-gray-500">
                {t('tableEditing.addRowUrlHint')}
              </p>
            </Labeled>
          ) : (
            <>
              <Labeled label={t('tableEditing.addRowAction')}>
                <ActionPicker
                  value={{ actionId: addRow.actionId, builtin: addRow.builtin }}
                  slot="add-row"
                  onChange={(next) => patchAddRow(targetFields(next), ['actionId', 'builtin'])}
                />
              </Labeled>

              {mode === 'dialog' ? (
                <Labeled label={t('tableEditing.addRowTitle')}>
                  <input
                    value={addRow.title ?? ''}
                    onChange={(e) => setText('title', e.target.value)}
                    className={INPUT_CLS}
                  />
                </Labeled>
              ) : (
                <Labeled label={t('tableEditing.addRowPosition')}>
                  <select
                    value={addRow.position ?? 'top'}
                    onChange={(e) => patchAddRow({ position: e.target.value as 'top' | 'bottom' })}
                    className={`${INPUT_CLS} bg-white dark:bg-gray-800`}
                  >
                    <option value="top">{t('tableEditing.addRowPositionTop')}</option>
                    <option value="bottom">{t('tableEditing.addRowPositionBottom')}</option>
                  </select>
                </Labeled>
              )}
            </>
          )}

          <Labeled label={t('tableEditing.addRowLabel')}>
            <input
              value={addRow.label ?? ''}
              onChange={(e) => setText('label', e.target.value)}
              placeholder={t('table.addRow')}
              className={INPUT_CLS}
            />
          </Labeled>

          <Labeled label={t('tableEditing.addRowOpenEvent')}>
            <input
              value={addRow.openEvent ?? ''}
              onChange={(e) => setText('openEvent', e.target.value)}
              placeholder="neuer-eintrag"
              className={INPUT_CLS}
            />
            <p className="mt-0.5 text-[10px] leading-relaxed text-gray-400 dark:text-gray-500">
              {t('tableEditing.addRowOpenEventHint')}
            </p>
          </Labeled>

          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300">
            <input
              type="checkbox"
              checked={addRow.showButton !== false}
              // A set checkmark is the default: the key is dropped instead of storing `true`.
              onChange={(e) =>
                e.target.checked
                  ? patchAddRow({}, ['showButton'])
                  : patchAddRow({ showButton: false })
              }
              className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400"
            />
            {t('tableEditing.addRowShowButton')}
          </label>
        </div>
      )}
    </div>
  );
}
