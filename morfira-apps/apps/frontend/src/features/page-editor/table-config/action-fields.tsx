import { useTranslation } from 'react-i18next';
import {
  listBuiltinTableActions,
  type BuiltinActionSlot,
} from '../../elements/table/builtin-actions.js';
import '../../elements/table/builtin-actions-record.js';
import type { RowFormatRule } from '../../elements/table/row-format.js';
import { ACTION_PLACEMENTS, type ActionPlacement } from '../../elements/table/table-actions.js';
import IconPicker from '../../icons/IconPicker.js';
import RuleListEditor from './RuleListEditor.js';
import { useAppActions, useTableCollection, useTableColumns } from './use-table-config.js';

/** Editor-side shape of a table row/header action (mirrors the runtime TableActionDef). */
export interface ActionConfig {
  type?: 'navigate' | 'run_action' | 'emit_event' | 'reload_data';
  label?: string;
  icon?: string;
  /** Show only the icon; the label remains a hint and screen-reader name (ADR 0266). */
  iconOnly?: boolean;
  /** Hint on hover; may contain `${row.<field>}`. */
  hint?: string;
  url?: string;
  eventName?: string;
  actionId?: number;
  /** Standard action instead of a self-built action (overrides `actionId`, see `isBuiltinTarget`). */
  builtin?: string;
  params?: Record<string, string>;
  /** run_action: result var → element ref; values feed back into the page after the run. */
  resultMappings?: Record<string, string>;
  /** reload_data: ref names of the elements to be reloaded (comma list); empty ⇒ all. */
  targetRefs?: string;
  /** run_action: after a successful run reload these elements (list or comma text, ADR 0189). */
  reloadRefs?: string[] | string;
  /** `true` = default question, otherwise own texts (empty ⇒ default), see `normalizeConfirm`. */
  confirm?: boolean | { title?: string; text?: string };
  variant?: 'default' | 'primary' | 'danger';
  bulk?: boolean;
  /** Toolbar actions: header or footer, left or right (ADR 0201); without a setting header right. */
  placement?: ActionPlacement;
  /** Conditions per row: hide or visibly lock (grammar of conditional formatting). */
  visibleIf?: RowFormatRule[];
  disabledIf?: RowFormatRule[];
  /** Icon per row value; without a match `icon` applies. */
  iconMap?: { field: string; map: Record<string, string> };
}

export const INPUT_CLS =
  'w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-xs focus:outline-none focus:ring-1 focus:ring-blue-400';

export function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <span className="mb-0.5 block text-[10px] font-medium text-gray-400 dark:text-gray-500">
        {label}
      </span>
      {children}
    </div>
  );
}

/** The chosen target of an action field: a standard action **or** a built action. */
export interface ActionTarget {
  actionId?: number | undefined;
  builtin?: string | undefined;
}

const BUILTIN_PREFIX = 'builtin:';

/**
 * One action field, two origins: on top the **standard actions** — ready-made write operations on
 * the table of the data model that nobody has to create —, below them the self-built actions
 * of this app. The `slot` determines which standard actions fit here at all (delete belongs
 * on the row, create on "Neue Zeile" (new row)).
 *
 * A stale `actionId` stays visible as an entry of its own instead of silently falling back to "nothing chosen"
 * — otherwise a broken link would vanish without a trace on the next save.
 */
export function ActionPicker({
  value,
  onChange,
  slot,
}: {
  value: ActionTarget;
  onChange: (next: ActionTarget) => void;
  slot: BuiltinActionSlot;
}) {
  const { t } = useTranslation();
  const { actions, isLoading } = useAppActions();
  const collection = useTableCollection();
  const builtins = listBuiltinTableActions(slot);
  const known = actions.some((a) => a.id === value.actionId);
  const selected = value.builtin ? `${BUILTIN_PREFIX}${value.builtin}` : (value.actionId ?? '');
  const builtinNeedsCollection =
    !!value.builtin &&
    collection === '' &&
    builtins.some((b) => b.key === value.builtin && b.needsCollection);

  const pick = (raw: string) => {
    if (raw === '') onChange({});
    else if (raw.startsWith(BUILTIN_PREFIX))
      onChange({ builtin: raw.slice(BUILTIN_PREFIX.length) });
    else onChange({ actionId: Number(raw) });
  };

  return (
    <div>
      <select
        value={selected}
        onChange={(e) => pick(e.target.value)}
        className={`${INPUT_CLS} bg-white dark:bg-gray-800`}
      >
        <option value="">{isLoading ? t('common.loading') : t('tableActions.pickAction')}</option>
        {builtins.length > 0 && (
          <optgroup label={t('tableBuiltin.group')}>
            {builtins.map((b) => (
              <option key={b.key} value={`${BUILTIN_PREFIX}${b.key}`}>
                {t(b.labelKey)}
              </option>
            ))}
          </optgroup>
        )}
        <optgroup label={t('tableBuiltin.groupCustom')}>
          {actions.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
          {value.actionId !== undefined && !known && !isLoading && (
            <option value={value.actionId}>
              {t('tableActions.unknownAction', { id: value.actionId })}
            </option>
          )}
        </optgroup>
      </select>
      {builtinNeedsCollection && (
        <p className="mt-0.5 text-[10px] text-amber-600 dark:text-amber-400">
          {t('tableBuiltin.needsCollection')}
        </p>
      )}
    </div>
  );
}

/**
 * Generic key/value record editor — shared by action params, result mappings and the `api`
 * data source's query parameters (ADR 0113). Exported instead of built a second time: it is
 * the same control, and two copies drift.
 */
export function RecordEditor({
  label,
  keyPlaceholder,
  valuePlaceholder,
  addLabel,
  record,
  onChange,
}: {
  label: string;
  keyPlaceholder: string;
  valuePlaceholder: string;
  addLabel: string;
  record: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
}) {
  const { t } = useTranslation();
  const entries = Object.entries(record);

  const setKey = (oldKey: string, newKey: string) => {
    const next: Record<string, string> = {};
    for (const [k, v] of entries) next[k === oldKey ? newKey : k] = v;
    onChange(next);
  };
  const setVal = (key: string, val: string) => onChange({ ...record, [key]: val });
  const remove = (key: string) => {
    const next = { ...record };
    delete next[key];
    onChange(next);
  };

  return (
    <Labeled label={label}>
      <div className="space-y-1">
        {entries.map(([key, val], i) => (
          <div key={i} className="flex items-center gap-1">
            <input
              value={key}
              onChange={(e) => setKey(key, e.target.value)}
              placeholder={keyPlaceholder}
              className={`${INPUT_CLS} flex-1`}
            />
            <span className="text-gray-300 dark:text-gray-600">=</span>
            <input
              value={val}
              onChange={(e) => setVal(key, e.target.value)}
              placeholder={valuePlaceholder}
              className={`${INPUT_CLS} flex-1`}
            />
            <button
              type="button"
              onClick={() => remove(key)}
              className="px-1 text-gray-400 dark:text-gray-500 hover:text-red-600 dark:hover:text-red-400"
              aria-label={t('common.delete')}
            >
              ✕
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() => onChange({ ...record, '': '' })}
          className="text-[11px] text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
        >
          {addLabel}
        </button>
      </div>
    </Labeled>
  );
}

/**
 * Icon per row value. Without this mapping a status button is left with one of two options:
 * several actions with opposite conditions — or no feedback at all on the state the
 * row is currently in. The value list stays freely typeable: a status often comes from an
 * SQL query whose pool of values the editor does not know.
 */
function IconMapEditor({
  value,
  columns,
  onChange,
}: {
  value: { field: string; map: Record<string, string> } | undefined;
  columns: { field: string; title?: string }[];
  onChange: (next: { field: string; map: Record<string, string> } | undefined) => void;
}) {
  const { t } = useTranslation();
  const entries = Object.entries(value?.map ?? {});

  const setField = (field: string) => {
    if (field === '') onChange(undefined);
    else onChange({ field, map: value?.map ?? {} });
  };
  const setMap = (map: Record<string, string>) => {
    if (!value?.field) return;
    onChange({ field: value.field, map });
  };
  /** Rename a key without losing the order (a new object would otherwise re-sort). */
  const renameKey = (index: number, key: string) =>
    setMap(Object.fromEntries(entries.map(([k, v], i) => (i === index ? [key, v] : [k, v]))));

  return (
    <Labeled label={t('tableActions.iconMap')}>
      <div className="space-y-1">
        <select
          value={value?.field ?? ''}
          onChange={(e) => setField(e.target.value)}
          className={`${INPUT_CLS} bg-white dark:bg-gray-800`}
        >
          <option value="">{t('tableActions.iconMapNoField')}</option>
          {columns.map((c) => (
            <option key={c.field} value={c.field}>
              {c.title && c.title !== c.field ? `${c.title} (${c.field})` : c.field}
            </option>
          ))}
        </select>
        {value?.field &&
          entries.map(([key, icon], i) => (
            <div key={i} className="flex items-center gap-1">
              <input
                value={key}
                onChange={(e) => renameKey(i, e.target.value)}
                placeholder={t('tableActions.iconMapValue')}
                className={`${INPUT_CLS} w-1/3`}
              />
              <div className="flex-1">
                <IconPicker value={icon} onChange={(v) => setMap({ ...value.map, [key]: v })} />
              </div>
              <button
                type="button"
                onClick={() => setMap(Object.fromEntries(entries.filter((_, j) => j !== i)))}
                className="px-1 text-gray-400 dark:text-gray-500 hover:text-red-600 dark:hover:text-red-400"
                aria-label={t('common.delete')}
              >
                ✕
              </button>
            </div>
          ))}
        {value?.field && (
          <button
            type="button"
            onClick={() => setMap({ ...value.map, '': '' })}
            disabled={Object.hasOwn(value.map, '')}
            className="text-[11px] text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 disabled:opacity-40"
          >
            {t('tableActions.iconMapAdd')}
          </button>
        )}
      </div>
    </Labeled>
  );
}

export interface ActionFieldsProps {
  action: ActionConfig;
  onChange: (patch: Partial<ActionConfig>, remove?: (keyof ActionConfig)[]) => void;
  allowedTypes: NonNullable<ActionConfig['type']>[];
  /** Determines which standard actions are offered in the action field. */
  slot: BuiltinActionSlot;
  showLabel?: boolean;
  showIcon?: boolean;
  showParams?: boolean;
  showConfirm?: boolean;
  showVariant?: boolean;
  showBulk?: boolean;
  /** Position in the toolbars (header/footer, left/right) — only for toolbar actions. */
  showPlacement?: boolean;
  /** Show conditions + icon mapping (row and header actions, not the row click). */
  showConditions?: boolean;
}

/**
 * Shared sub-form for one action object — used by the row/header action editor and
 * the row-click editor. Surfaces the relevant inputs per action type (URL with
 * `${row.*}` support for navigate, an action picker for run_action, an event name
 * for emit_event) plus optional label/icon/params/confirm/variant/bulk.
 */
export default function ActionFields({
  action,
  onChange,
  allowedTypes,
  slot,
  showLabel,
  showIcon,
  showParams,
  showConfirm,
  showVariant,
  showBulk,
  showPlacement,
  showConditions,
}: ActionFieldsProps) {
  const { t } = useTranslation();
  const columns = useTableColumns();
  const type = action.type ?? allowedTypes[0];
  // A standard action brings its target along: it knows neither action parameters nor
  // result variables, and its label/confirmation are preset.
  const isBuiltin = !!action.builtin;
  const confirmTexts = typeof action.confirm === 'object' ? action.confirm : {};

  return (
    <div className="space-y-2">
      {(showLabel || showIcon) && (
        <div className="grid grid-cols-2 gap-1.5">
          {showLabel && (
            <Labeled label={t('tableActions.label')}>
              <input
                value={action.label ?? ''}
                onChange={(e) => onChange({ label: e.target.value })}
                className={INPUT_CLS}
              />
            </Labeled>
          )}
          {showIcon && (
            <Labeled label={t('tableActions.icon')}>
              <IconPicker
                value={action.icon ?? ''}
                onChange={(v) => (v ? onChange({ icon: v }) : onChange({}, ['icon']))}
              />
            </Labeled>
          )}
        </div>
      )}

      {showLabel && showIcon && (
        <>
          <Labeled label={t('tableActions.hint')}>
            <input
              value={action.hint ?? ''}
              onChange={(e) =>
                e.target.value ? onChange({ hint: e.target.value }) : onChange({}, ['hint'])
              }
              placeholder={t('tableActions.hintPlaceholder')}
              className={INPUT_CLS}
            />
          </Labeled>
          <label className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300 cursor-pointer">
            <input
              type="checkbox"
              checked={action.iconOnly === true}
              onChange={(e) =>
                e.target.checked ? onChange({ iconOnly: true }) : onChange({}, ['iconOnly'])
              }
              className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400"
            />
            {t('tableActions.iconOnly')}
          </label>
          {action.iconOnly && !action.icon && !action.iconMap && !isBuiltin && (
            <p className="text-[10px] text-amber-600 dark:text-amber-400">
              {t('tableActions.iconOnlyNeedsIcon')}
            </p>
          )}
        </>
      )}

      <Labeled label={t('tableActions.type')}>
        <select
          value={type}
          onChange={(e) => onChange({ type: e.target.value as NonNullable<ActionConfig['type']> })}
          className={`${INPUT_CLS} bg-white dark:bg-gray-800`}
        >
          {allowedTypes.map((at) => (
            <option key={at} value={at}>
              {t(`tableActions.actionType.${at}`)}
            </option>
          ))}
        </select>
      </Labeled>

      {type === 'navigate' && (
        <Labeled label={t('tableActions.url')}>
          <input
            value={action.url ?? ''}
            onChange={(e) => onChange({ url: e.target.value })}
            placeholder="/app/orders/${row.id}"
            className={INPUT_CLS}
          />
        </Labeled>
      )}

      {type === 'run_action' && (
        <>
          <Labeled label={t('tableActions.action')}>
            <ActionPicker
              value={{ actionId: action.actionId, builtin: action.builtin }}
              slot={slot}
              onChange={(next) => {
                // Always set both fields anew: a leftover second choice would be a
                // silent state that the form no longer shows.
                if (next.builtin) onChange({ builtin: next.builtin }, ['actionId']);
                else if (next.actionId !== undefined)
                  onChange({ actionId: next.actionId }, ['builtin']);
                else onChange({}, ['actionId', 'builtin']);
              }}
            />
            {isBuiltin && (
              <p className="mt-0.5 text-[10px] text-gray-400 dark:text-gray-500">
                {t('tableBuiltin.presetHint')}
              </p>
            )}
          </Labeled>
          {!isBuiltin && (
            <Labeled label={t('tableActions.reloadRefs')}>
              <input
                value={
                  Array.isArray(action.reloadRefs)
                    ? action.reloadRefs.join(', ')
                    : (action.reloadRefs ?? '')
                }
                onChange={(e) =>
                  e.target.value.trim() === ''
                    ? onChange({}, ['reloadRefs'])
                    : onChange({ reloadRefs: e.target.value })
                }
                placeholder="notizliste, ordnerbaum"
                className={INPUT_CLS}
              />
              <p className="mt-0.5 text-[10px] text-gray-400 dark:text-gray-500">
                {t('tableActions.reloadRefsHint')}
              </p>
            </Labeled>
          )}
          {!isBuiltin && (
            <RecordEditor
              label={t('tableActions.resultMappings')}
              keyPlaceholder={t('tableActions.resultVarKey')}
              valuePlaceholder={t('tableActions.resultTargetRef')}
              addLabel={t('tableActions.addResultMapping')}
              record={action.resultMappings ?? {}}
              onChange={(m) =>
                Object.keys(m).length > 0
                  ? onChange({ resultMappings: m })
                  : onChange({}, ['resultMappings'])
              }
            />
          )}
        </>
      )}

      {type === 'reload_data' && !isBuiltin && (
        <Labeled label={t('tableActions.targetRefs')}>
          <input
            value={action.targetRefs ?? ''}
            onChange={(e) => onChange({ targetRefs: e.target.value })}
            placeholder="treffer, details"
            className={INPUT_CLS}
          />
          <p className="mt-0.5 text-[10px] text-gray-400 dark:text-gray-500">
            {t('tableActions.targetRefsHint')}
          </p>
        </Labeled>
      )}

      {type === 'emit_event' && (
        <Labeled label={t('tableActions.eventName')}>
          <input
            value={action.eventName ?? ''}
            onChange={(e) => onChange({ eventName: e.target.value })}
            placeholder="row-selected"
            className={INPUT_CLS}
          />
        </Labeled>
      )}

      {showParams && type !== 'reload_data' && !isBuiltin && (
        <RecordEditor
          label={t('tableActions.params')}
          keyPlaceholder={t('tableActions.paramKey')}
          valuePlaceholder="${row.id}"
          addLabel={t('tableActions.addParam')}
          record={action.params ?? {}}
          onChange={(p) => onChange({ params: p })}
        />
      )}

      {showVariant && (
        <Labeled label={t('tableActions.variant')}>
          <select
            value={action.variant ?? 'default'}
            onChange={(e) =>
              onChange({ variant: e.target.value as NonNullable<ActionConfig['variant']> })
            }
            className={`${INPUT_CLS} bg-white dark:bg-gray-800`}
          >
            <option value="default">{t('tableActions.variantDefault')}</option>
            <option value="primary">{t('tableActions.variantPrimary')}</option>
            <option value="danger">{t('tableActions.variantDanger')}</option>
          </select>
        </Labeled>
      )}

      {showConditions && (
        <div className="space-y-2 rounded border border-dashed border-gray-200 dark:border-gray-700 p-1.5">
          <Labeled label={t('tableActions.visibleIf')}>
            <RuleListEditor
              value={action.visibleIf}
              onChange={(v) =>
                v === undefined
                  ? onChange({}, ['visibleIf'])
                  : onChange({ visibleIf: v as RowFormatRule[] })
              }
              showStyle={false}
            />
          </Labeled>
          <Labeled label={t('tableActions.disabledIf')}>
            <RuleListEditor
              value={action.disabledIf}
              onChange={(v) =>
                v === undefined
                  ? onChange({}, ['disabledIf'])
                  : onChange({ disabledIf: v as RowFormatRule[] })
              }
              showStyle={false}
            />
          </Labeled>
          <IconMapEditor
            value={action.iconMap}
            columns={columns}
            onChange={(next) =>
              next === undefined ? onChange({}, ['iconMap']) : onChange({ iconMap: next })
            }
          />
        </div>
      )}

      {showPlacement && (
        <Labeled label={t('tableActions.placement')}>
          <select
            value={action.placement ?? 'top-right'}
            onChange={(e) =>
              // The default is not stored: "not set" is header right.
              e.target.value === 'top-right'
                ? onChange({}, ['placement'])
                : onChange({ placement: e.target.value as ActionPlacement })
            }
            className={`${INPUT_CLS} bg-white dark:bg-gray-800`}
          >
            {ACTION_PLACEMENTS.map((p) => (
              <option key={p} value={p}>
                {t(`tableActions.placementKind.${p}`)}
              </option>
            ))}
          </select>
        </Labeled>
      )}

      {showBulk && (
        <label className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300 cursor-pointer">
          <input
            type="checkbox"
            checked={action.bulk === true}
            onChange={(e) => onChange({ bulk: e.target.checked })}
            className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400"
          />
          {t('tableActions.bulk')}
        </label>
      )}

      {showConfirm && (
        <div>
          <label className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300 cursor-pointer">
            <input
              type="checkbox"
              checked={!!action.confirm}
              onChange={(e) =>
                e.target.checked
                  ? onChange({ confirm: { title: '', text: '' } })
                  : onChange({}, ['confirm'])
              }
              className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400"
            />
            {t('tableActions.confirm')}
          </label>
          {action.confirm && (
            <div className="mt-1 grid grid-cols-1 gap-1.5">
              {/* The short form `true` (bundle, assistant) shows empty fields: empty means default text —
                  only whoever types creates own texts. Before, the field read `true.title` and wrote
                  an object without `text` on the first character. */}
              <input
                value={confirmTexts.title ?? ''}
                onChange={(e) => onChange({ confirm: { ...confirmTexts, title: e.target.value } })}
                placeholder={t('tableActions.confirmTitle')}
                className={INPUT_CLS}
              />
              <input
                value={confirmTexts.text ?? ''}
                onChange={(e) => onChange({ confirm: { ...confirmTexts, text: e.target.value } })}
                placeholder={t('tableActions.confirmText')}
                className={INPUT_CLS}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
