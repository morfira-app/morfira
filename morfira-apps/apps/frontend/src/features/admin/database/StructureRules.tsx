import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import type { BuilderProblem } from '@morfira/builder-shared';

import {
  newRule,
  patchRule,
  regelTexte,
  type DraftRule,
  type SchemaDraft,
} from '../schema-editor/schema-draft.js';

const inputCls =
  'w-full rounded border border-edge bg-surface px-2 py-1 text-xs text-content placeholder:text-content-subtle focus:outline-none focus:ring-1 focus:ring-accent';

interface Props {
  draft: SchemaDraft;
  problems: readonly BuilderProblem[];
  onChange: (rules: DraftRule[]) => void;
}

/**
 * Rules on the record in the “Struktur” (structure) tab (ADR 0405) — formulas that must hold for every row; the
 * database enforces them as `CHECK`. The formulas appear with the current field names: whoever
 * renames a field sees the rule move along (`regelTexte`). Complaints appear under the rule — the same
 * type check as when saving, only already while typing.
 */
export default function StructureRules({ draft, problems, onChange }: Props) {
  const { t } = useTranslation();
  const benannt = draft.fields.filter((f) => f.name.trim());
  const patch = (rowId: string, p: Parameters<typeof patchRule>[2]) =>
    onChange(patchRule(draft, rowId, p));

  return (
    <section data-testid="structure-rules" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-content">{t('database.structure.rules')}</h3>
        <button
          type="button"
          data-testid="structure-rule-add"
          onClick={() => onChange([...draft.rules, newRule(draft)])}
          className="flex items-center gap-1 rounded border border-edge px-2 py-1 text-xs text-content hover:bg-surface-muted"
        >
          <Plus className="h-3.5 w-3.5" />
          {t('database.structure.ruleAdd')}
        </button>
      </div>
      <p className="text-xs text-content-subtle">{t('database.structure.rulesHint')}</p>

      {draft.rules.map((rule, i) => {
        const texte = regelTexte(draft.fields, rule);
        const eigene = problems.filter((p) => p.targetId === `rule:${rule.rowId}`);
        return (
          <div
            key={rule.rowId}
            data-rule-row={rule.rowId}
            data-testid={`structure-rule-${i}`}
            className="space-y-2 rounded border border-edge p-3"
          >
            <div className="flex flex-wrap items-end gap-2">
              <label className="w-48">
                <span className="mb-1 block text-xs text-content-muted">
                  {t('database.structure.ruleName')}
                </span>
                <input
                  data-testid={`structure-rule-${i}-name`}
                  className={`${inputCls} font-mono`}
                  value={rule.name}
                  onChange={(e) => patch(rule.rowId, { name: e.target.value })}
                />
              </label>
              <label className="w-48">
                <span className="mb-1 block text-xs text-content-muted">
                  {t('database.structure.ruleField')}
                </span>
                <select
                  data-testid={`structure-rule-${i}-field`}
                  className={inputCls}
                  value={rule.fieldRowId}
                  onChange={(e) => patch(rule.rowId, { fieldRowId: e.target.value })}
                >
                  <option value="">{t('database.structure.ruleFieldAuto')}</option>
                  {benannt.map((f) => (
                    <option key={f.rowId} value={f.rowId}>
                      {f.name.trim()}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                onClick={() => onChange(draft.rules.filter((r) => r.rowId !== rule.rowId))}
                aria-label={t('database.structure.ruleRemove')}
                title={t('database.structure.ruleRemove')}
                className="ml-auto rounded p-1 text-content-subtle hover:bg-surface-muted hover:text-red-600"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            <label className="block">
              <span className="mb-1 block text-xs text-content-muted">
                {t('database.structure.ruleWhen')}
              </span>
              <input
                data-testid={`structure-rule-${i}-when`}
                className={`${inputCls} font-mono`}
                value={texte.when}
                placeholder={t('database.structure.ruleWhenPlaceholder')}
                onChange={(e) => patch(rule.rowId, { when: e.target.value })}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-content-muted">
                {t('database.structure.ruleCheck')}
              </span>
              <input
                data-testid={`structure-rule-${i}-check`}
                className={`${inputCls} font-mono`}
                value={texte.check}
                placeholder={t('database.structure.ruleCheckPlaceholder')}
                onChange={(e) => patch(rule.rowId, { check: e.target.value })}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-content-muted">
                {t('database.structure.ruleMessage')}
              </span>
              <input
                data-testid={`structure-rule-${i}-message`}
                className={inputCls}
                value={rule.message}
                placeholder={t('database.structure.ruleMessagePlaceholder')}
                onChange={(e) => patch(rule.rowId, { message: e.target.value })}
              />
            </label>
            {eigene.length > 0 && (
              <ul className="space-y-0.5 text-xs text-red-700 dark:text-red-300">
                {eigene.map((p) => (
                  <li key={p.id}>{t(p.messageKey, p.messageParams ?? {})}</li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </section>
  );
}
