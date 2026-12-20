import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api-client.js';
import { useEditorStore } from './editor-store.js';
import { refRolesInRule, type RuleRefRole } from '@morfira/builder-shared';
import type { UiRule, RuleCondition, RuleAction } from '@morfira/types';

// ── Types ─────────────────────────────────────────────────────────────────────

interface DbUiRule {
  id: number;
  rule: UiRule;
  sort_order: number;
}

const ROLE_LABEL_KEYS: Record<RuleRefRole, string> = {
  trigger: 'editor.rules.roleTrigger',
  condition: 'editor.rules.roleCondition',
  action: 'editor.rules.roleAction',
  token: 'editor.rules.roleToken',
};

// ── Main component ────────────────────────────────────────────────────────────

interface UiRuleEditorProps {
  /**
   * Set when the tab sits on an element: its ref name, `null` = it has none.
   * Rules belong to the page (ADR 0023); on the element the tab shows those that name it (ADR 0473).
   * If the value is missing, it is the page view with all rules.
   */
  elementRef?: string | null;
}

export function UiRuleEditor({ elementRef }: UiRuleEditorProps = {}) {
  const { t } = useTranslation();
  const { pageId } = useEditorStore();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<UiRule | null>(null);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);
  const amElement = elementRef !== undefined;

  const { data: dbRules = [], isLoading } = useQuery({
    queryKey: ['ui-rules', pageId],
    queryFn: () => api.get<{ data: DbUiRule[] }>(`/api/admin/pages/${pageId!}/ui-rules`),
    select: (r) => r.data,
    enabled: pageId !== null,
  });

  const saveMutation = useMutation({
    mutationFn: (rules: UiRule[]) =>
      api.put(`/api/admin/pages/${pageId!}/ui-rules`, {
        rules: rules.map((r, i) => ({ rule: r, sort_order: i })),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['ui-rules', pageId] });
      // The viewer gets the rules with the page load (ADR 0178) — without this it would see the
      // saved change only after the cache expires.
      void qc.invalidateQueries({ queryKey: ['page'] });
    },
  });

  const rules = dbRules.map((d) => d.rule);
  // The index stays the one in the page list — edit and delete work on it.
  const entries = rules.map((rule, index) => ({
    rule,
    index,
    roles: elementRef ? refRolesInRule(rule, elementRef) : [],
  }));
  const filtered = Boolean(elementRef) && !showAll;
  const visible = filtered ? entries.filter((e) => e.roles.length > 0) : entries;

  const handleSave = (rule: UiRule) => {
    const next =
      editingIndex !== null
        ? rules.map((r, i) => (i === editingIndex ? rule : r))
        : [...rules, rule];
    saveMutation.mutate(next);
    setEditing(null);
    setEditingIndex(null);
    // If the stored rule no longer names the element, it would vanish from the filtered
    // list — as if it were lost. Better to show all rules of the page then.
    if (filtered && elementRef && refRolesInRule(rule, elementRef).length === 0) setShowAll(true);
  };

  const handleDelete = (idx: number) => {
    saveMutation.mutate(rules.filter((_, i) => i !== idx));
  };

  const handleAdd = () => {
    setEditingIndex(null);
    setEditing({
      name: '',
      // On the element, a new rule starts with it as the trigger — it visibly belongs there.
      trigger: elementRef
        ? { type: 'value_change', sourceRef: elementRef }
        : { type: 'value_change' },
      conditions: [],
      conditionLogic: 'AND',
      actions: [],
    });
  };

  const handleEdit = (idx: number) => {
    setEditingIndex(idx);
    setEditing(rules[idx] ?? null);
  };

  if (isLoading)
    return (
      <div className="p-3 text-xs text-gray-400 dark:text-gray-500">
        {t('editor.rules.loading')}
      </div>
    );

  return (
    <div className="p-3 space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">
          {t('editor.rules.title')}
        </p>
        <button
          onClick={handleAdd}
          className="px-2 py-1 text-xs bg-blue-600 text-white rounded hover:bg-blue-700"
        >
          {t('editor.rules.add')}
        </button>
      </div>
      {/* ADR 0178: rules act in the browser of every viewer — and are precisely for that reason not a lock. */}
      <p className="text-xs text-gray-500 dark:text-gray-400">{t('editor.rules.notSecurity')}</p>

      {amElement && (
        <div
          data-testid="regeln-element-bezug"
          className="rounded border border-gray-200 dark:border-gray-700 px-2 py-1.5 text-xs text-gray-600 dark:text-gray-300 space-y-1"
        >
          {elementRef ? (
            <>
              <p>
                {showAll
                  ? t('editor.rules.scopeAll', { ref: elementRef })
                  : t('editor.rules.scopeElement', { ref: elementRef })}
              </p>
              <button
                data-testid="regeln-umschalten"
                onClick={() => setShowAll((v) => !v)}
                className="text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
              >
                {showAll
                  ? t('editor.rules.showElementOnly', { ref: elementRef })
                  : t('editor.rules.showAll', { count: rules.length })}
              </button>
            </>
          ) : (
            <p>{t('editor.rules.elementNoRef')}</p>
          )}
        </div>
      )}

      <div className="space-y-1">
        {visible.map(({ rule, index: i, roles }) => (
          <div
            key={i}
            data-testid="regel-zeile"
            className="flex items-center gap-2 px-2 py-1.5 rounded border border-gray-100 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 text-xs"
          >
            <div className="flex-1 min-w-0">
              <p className="font-medium text-gray-700 dark:text-gray-200 truncate">
                {rule.name || t('editor.rules.unnamed')}
              </p>
              <p className="text-[11px] text-gray-400 dark:text-gray-500 truncate">
                {roles.length > 0 && (
                  <span className="text-blue-600 dark:text-blue-400">
                    {roles.map((r) => t(ROLE_LABEL_KEYS[r])).join(' · ')}
                    {' — '}
                  </span>
                )}
                {triggerLabel(t, rule.trigger.type)}
              </p>
            </div>
            <button
              onClick={() => handleEdit(i)}
              className="text-blue-500 hover:text-blue-700 dark:hover:text-blue-300"
            >
              ✏
            </button>
            <button
              onClick={() => handleDelete(i)}
              className="shrink-0 text-red-400 hover:text-red-600 dark:hover:text-red-400"
            >
              ✕
            </button>
          </div>
        ))}
        {rules.length === 0 && (
          <p className="text-xs text-gray-400 dark:text-gray-500 text-center py-3">
            {t('editor.rules.noRules')}
          </p>
        )}
        {rules.length > 0 && visible.length === 0 && (
          <p className="text-xs text-gray-400 dark:text-gray-500 text-center py-3">
            {t('editor.rules.noRulesForElement', { ref: elementRef ?? '' })}
          </p>
        )}
      </div>

      {editing && (
        <RuleForm
          rule={editing}
          onSave={handleSave}
          onCancel={() => {
            setEditing(null);
            setEditingIndex(null);
          }}
        />
      )}
    </div>
  );
}

// ── Rule form ─────────────────────────────────────────────────────────────────

interface RuleFormProps {
  rule: UiRule;
  onSave: (r: UiRule) => void;
  onCancel: () => void;
}

const TRIGGER_TYPES: Array<{ value: string; labelKey: string }> = [
  { value: 'value_change', labelKey: 'editor.rules.triggerValueChange' },
  { value: 'page_load', labelKey: 'editor.rules.triggerPageLoad' },
  { value: 'data_loaded', labelKey: 'editor.rules.triggerDataLoaded' },
  { value: 'form_submit', labelKey: 'editor.rules.triggerFormSubmit' },
  { value: 'interval', labelKey: 'editor.rules.triggerInterval' },
  { value: 'keyboard', labelKey: 'editor.rules.triggerKeyboard' },
  { value: 'custom_event', labelKey: 'editor.rules.triggerCustomEvent' },
];

/** Label of the trigger; an unknown type (e.g. `click` from a bundle) stays raw. */
function triggerLabel(t: (key: string) => string, type: string): string {
  const entry = TRIGGER_TYPES.find((tt) => tt.value === type);
  return entry ? t(entry.labelKey) : type;
}

// Symbol operators keep their glyph; word operators carry a translation key.
const OPERATORS: Array<{ value: string; label?: string; labelKey?: string }> = [
  { value: '==', label: '=' },
  { value: '!=', label: '≠' },
  { value: '>', label: '>' },
  { value: '<', label: '<' },
  { value: 'in', label: 'in' },
  { value: 'not_in', labelKey: 'editor.rules.opNotIn' },
  { value: 'empty', labelKey: 'editor.rules.opEmpty' },
  { value: 'not_empty', labelKey: 'editor.rules.opNotEmpty' },
  { value: 'contains', labelKey: 'editor.rules.opContains' },
  { value: 'matches_regex', labelKey: 'editor.rules.opMatchesRegex' },
  { value: 'role_is', labelKey: 'editor.rules.opRoleIs' },
  { value: 'row_count', labelKey: 'editor.rules.opRowCount' },
];

const ACTION_TYPES: Array<{ value: string; labelKey: string }> = [
  { value: 'show', labelKey: 'editor.rules.actShow' },
  { value: 'hide', labelKey: 'editor.rules.actHide' },
  { value: 'enable', labelKey: 'editor.rules.actEnable' },
  { value: 'disable', labelKey: 'editor.rules.actDisable' },
  { value: 'set_value', labelKey: 'editor.rules.actSetValue' },
  { value: 'set_param', labelKey: 'editor.rules.actSetParam' },
  { value: 'reload_data', labelKey: 'editor.rules.actReloadData' },
  { value: 'navigate', labelKey: 'editor.rules.actNavigate' },
  { value: 'scroll_to', labelKey: 'editor.rules.actScrollTo' },
  { value: 'focus', labelKey: 'editor.rules.actFocus' },
  { value: 'open_modal', labelKey: 'editor.rules.actOpenModal' },
  { value: 'emit_event', labelKey: 'editor.rules.actEmitEvent' },
];

function RuleForm({ rule, onSave, onCancel }: RuleFormProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<UiRule>({ ...rule });

  const addCondition = () => {
    setDraft((d) => ({
      ...d,
      conditions: [...d.conditions, { sourceRef: '', operator: '==', value: '' }],
    }));
  };

  const updateCondition = (i: number, patch: Partial<RuleCondition>) => {
    setDraft((d) => ({
      ...d,
      conditions: d.conditions.map((c, idx) => (idx === i ? { ...c, ...patch } : c)),
    }));
  };

  const removeCondition = (i: number) => {
    setDraft((d) => ({ ...d, conditions: d.conditions.filter((_, idx) => idx !== i) }));
  };

  const addAction = () => {
    setDraft((d) => ({
      ...d,
      actions: [...d.actions, { type: 'show', targetRef: '' }],
    }));
  };

  const updateAction = (i: number, patch: Partial<RuleAction>) => {
    setDraft((d) => ({
      ...d,
      actions: d.actions.map((a, idx) => (idx === i ? { ...a, ...patch } : a)),
    }));
  };

  const removeAction = (i: number) => {
    setDraft((d) => ({ ...d, actions: d.actions.filter((_, idx) => idx !== i) }));
  };

  return (
    <div className="border border-blue-200 dark:border-blue-900 rounded-lg p-3 bg-blue-50 dark:bg-blue-950/40 text-xs space-y-3">
      <div>
        <label className="block font-medium text-gray-600 dark:text-gray-300 mb-0.5">
          {t('editor.rules.name')}
        </label>
        <input
          type="text"
          value={draft.name}
          onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
          placeholder={t('editor.rules.namePlaceholder')}
          className="w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded focus:outline-none focus:ring-1 focus:ring-blue-400 bg-white dark:bg-gray-800"
        />
      </div>

      {/* Trigger */}
      <div>
        <label className="block font-medium text-gray-600 dark:text-gray-300 mb-0.5">
          {t('editor.rules.trigger')}
        </label>
        <div className="flex gap-2">
          <select
            value={draft.trigger.type}
            onChange={(e) =>
              setDraft((d) => ({
                ...d,
                trigger: { ...d.trigger, type: e.target.value as UiRule['trigger']['type'] },
              }))
            }
            className="flex-1 min-w-0 px-2 py-1 border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
          >
            {TRIGGER_TYPES.map((tt) => (
              <option key={tt.value} value={tt.value}>
                {t(tt.labelKey)}
              </option>
            ))}
          </select>
          {(draft.trigger.type === 'value_change' ||
            draft.trigger.type === 'data_loaded' ||
            draft.trigger.type === 'form_submit') && (
            <input
              type="text"
              value={draft.trigger.sourceRef ?? ''}
              onChange={(e) =>
                setDraft((d) => ({ ...d, trigger: { ...d.trigger, sourceRef: e.target.value } }))
              }
              placeholder={t('editor.rules.refPlaceholder')}
              className="flex-1 min-w-0 px-2 py-1 border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
            />
          )}
          {draft.trigger.type === 'interval' && (
            <input
              type="number"
              min={5000}
              step={1000}
              value={draft.trigger.interval ?? 30000}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  trigger: { ...d.trigger, interval: Number(e.target.value) },
                }))
              }
              placeholder={t('editor.rules.intervalMs')}
              className="flex-1 min-w-0 px-2 py-1 border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
            />
          )}
          {draft.trigger.type === 'keyboard' && (
            <input
              type="text"
              value={draft.trigger.keyCombo ?? ''}
              onChange={(e) =>
                setDraft((d) => ({ ...d, trigger: { ...d.trigger, keyCombo: e.target.value } }))
              }
              placeholder={t('editor.rules.keyCombo')}
              className="flex-1 min-w-0 px-2 py-1 border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
            />
          )}
          {draft.trigger.type === 'custom_event' && (
            <input
              type="text"
              value={draft.trigger.eventName ?? ''}
              onChange={(e) =>
                setDraft((d) => ({ ...d, trigger: { ...d.trigger, eventName: e.target.value } }))
              }
              placeholder={t('editor.rules.eventName')}
              className="flex-1 min-w-0 px-2 py-1 border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
            />
          )}
        </div>
      </div>

      {/* Conditions */}
      <div>
        <div className="flex items-center justify-between mb-1">
          <label className="font-medium text-gray-600 dark:text-gray-300">
            {t('editor.rules.conditions')}
          </label>
          <div className="flex gap-2 items-center">
            <select
              value={draft.conditionLogic ?? 'AND'}
              onChange={(e) =>
                setDraft((d) => ({ ...d, conditionLogic: e.target.value as 'AND' | 'OR' }))
              }
              className="px-1 py-0.5 border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 text-xs"
            >
              <option value="AND">{t('editor.rules.and')}</option>
              <option value="OR">{t('editor.rules.or')}</option>
            </select>
            <button
              onClick={addCondition}
              className="text-blue-500 hover:text-blue-700 dark:hover:text-blue-300"
            >
              {t('editor.rules.addCondition')}
            </button>
          </div>
        </div>
        <div className="space-y-1">
          {draft.conditions.map((cond, i) => (
            <div key={i} className="flex gap-1 items-center">
              <input
                type="text"
                value={cond.sourceRef}
                onChange={(e) => updateCondition(i, { sourceRef: e.target.value })}
                placeholder={t('editor.rules.condRef')}
                className="flex-1 min-w-0 px-1.5 py-1 border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
              />
              <select
                value={cond.operator}
                onChange={(e) =>
                  updateCondition(i, { operator: e.target.value as RuleCondition['operator'] })
                }
                className="shrink-0 px-1 py-1 border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none"
              >
                {OPERATORS.map((op) => (
                  <option key={op.value} value={op.value}>
                    {op.labelKey ? t(op.labelKey) : op.label}
                  </option>
                ))}
              </select>
              {!['empty', 'not_empty'].includes(cond.operator) && (
                <input
                  type="text"
                  value={String(cond.value)}
                  onChange={(e) => updateCondition(i, { value: e.target.value })}
                  placeholder={t('editor.rules.value')}
                  className="flex-1 min-w-0 px-1.5 py-1 border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
                />
              )}
              <button
                onClick={() => removeCondition(i)}
                className="shrink-0 text-red-400 hover:text-red-600 dark:hover:text-red-400"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Actions */}
      <div>
        <div className="flex items-center justify-between mb-1">
          <label className="font-medium text-gray-600 dark:text-gray-300">
            {t('editor.rules.actions')}
          </label>
          <button
            onClick={addAction}
            className="text-blue-500 hover:text-blue-700 dark:hover:text-blue-300"
          >
            {t('editor.rules.addAction')}
          </button>
        </div>
        <div className="space-y-1">
          {draft.actions.map((action, i) => {
            const hasParams =
              action.type === 'set_value' ||
              action.type === 'navigate' ||
              action.type === 'set_param' ||
              action.type === 'open_modal';
            return (
              <div key={i} className="space-y-1">
                <div className="flex gap-1 items-center">
                  <select
                    value={action.type}
                    onChange={(e) =>
                      updateAction(i, { type: e.target.value as RuleAction['type'] })
                    }
                    className="shrink-0 px-1 py-1 border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none"
                  >
                    {ACTION_TYPES.map((a) => (
                      <option key={a.value} value={a.value}>
                        {t(a.labelKey)}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={action.targetRef}
                    onChange={(e) => updateAction(i, { targetRef: e.target.value })}
                    placeholder={t('editor.rules.targetRef')}
                    className="min-w-0 flex-1 px-1.5 py-1 border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
                  />
                  <button
                    onClick={() => removeAction(i)}
                    className="shrink-0 text-red-400 hover:text-red-600 dark:hover:text-red-400"
                  >
                    ✕
                  </button>
                </div>
                {/* Extra values on their own row — in the narrow side panel they do not fit next to type and target. */}
                {hasParams && (
                  <div className="flex gap-1 items-center pl-3">
                    {(action.type === 'set_value' || action.type === 'navigate') && (
                      <input
                        type="text"
                        value={String(action.params?.['value'] ?? action.params?.['url'] ?? '')}
                        onChange={(e) =>
                          updateAction(i, {
                            params:
                              action.type === 'navigate'
                                ? { url: e.target.value }
                                : { value: e.target.value },
                          })
                        }
                        placeholder={
                          action.type === 'navigate'
                            ? t('editor.rules.url')
                            : t('editor.rules.value')
                        }
                        className="min-w-0 flex-1 px-1.5 py-1 border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
                      />
                    )}
                    {action.type === 'set_param' && (
                      <>
                        <input
                          type="text"
                          value={String(action.params?.['param'] ?? '')}
                          onChange={(e) =>
                            updateAction(i, { params: { ...action.params, param: e.target.value } })
                          }
                          placeholder={t('editor.rules.paramName')}
                          className="min-w-0 flex-1 px-1.5 py-1 border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
                        />
                        <input
                          type="text"
                          value={String(action.params?.['value'] ?? '')}
                          onChange={(e) =>
                            updateAction(i, { params: { ...action.params, value: e.target.value } })
                          }
                          placeholder={t('editor.rules.value')}
                          className="min-w-0 flex-1 px-1.5 py-1 border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
                        />
                      </>
                    )}
                    {action.type === 'open_modal' && (
                      <>
                        <input
                          type="text"
                          value={String(action.params?.['title'] ?? '')}
                          onChange={(e) =>
                            updateAction(i, { params: { ...action.params, title: e.target.value } })
                          }
                          placeholder={t('editor.rules.modalTitle')}
                          className="min-w-0 flex-1 px-1.5 py-1 border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
                        />
                        <input
                          type="text"
                          value={String(action.params?.['content'] ?? '')}
                          onChange={(e) =>
                            updateAction(i, {
                              params: { ...action.params, content: e.target.value },
                            })
                          }
                          placeholder={t('editor.rules.modalContent')}
                          className="min-w-0 flex-1 px-1.5 py-1 border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
                        />
                      </>
                    )}
                    {/* Placeholder the width of the ✕ — the row ends flush with the target field above. */}
                    <span aria-hidden className="shrink-0 invisible">
                      ✕
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex justify-end gap-2">
        <button
          onClick={onCancel}
          className="px-3 py-1 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded"
        >
          {t('common.cancel')}
        </button>
        <button
          onClick={() => onSave(draft)}
          className="px-3 py-1 bg-blue-600 text-white rounded hover:bg-blue-700"
        >
          {t('common.save')}
        </button>
      </div>
    </div>
  );
}
