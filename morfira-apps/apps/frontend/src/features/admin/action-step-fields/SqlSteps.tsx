import { useTranslation } from 'react-i18next';

import { sqlTouchesAllRows } from '@morfira/zod-schemas';

import { dialectOf } from '../../sql/dialect.js';
import SqlPopupField from '../../sql/SqlPopupField.js';
import { Field, Sql, inputCls, monoCls, type ActionStepFieldsProps } from './shared.js';

/**
 * Shared fields of the SQL steps `query`/`write` (backend: `steps.ts`).
 * `query` reads (connector selectable, with visual builder), `write` always runs on the local pool.
 */
export default function SqlSteps({ step, appId, connectors, update }: ActionStepFieldsProps) {
  const { t } = useTranslation();

  if (step.type === 'write') {
    // Action queries (ADR 0220): query type in the draft, preview “n rows”, and what hits all rows
    // is confirmed only explicitly — the step rejects it otherwise.
    const touchesAll = sqlTouchesAllRows(step.query);
    return (
      <>
        <Field label={t('actions.step.query')}>
          <SqlPopupField
            appId={appId}
            value={step.query}
            onChange={(v) => update({ query: v })}
            builder
            actions
            allowSaveQuery={false}
            onActionApply={(query, allRows) => update({ query, allRows })}
          />
        </Field>
        {touchesAll && (
          <label
            className="flex items-start gap-2 rounded border border-red-200 bg-red-50 px-2 py-1.5 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
            data-testid="write-all-rows"
          >
            <input
              type="checkbox"
              checked={step.allRows}
              onChange={(e) => update({ allRows: e.target.checked })}
              className="mt-0.5 h-3.5 w-3.5 accent-red-600"
            />
            {t('actions.step.allRows')}
          </label>
        )}
        <Field label={t('actions.step.resultKeyOptional')}>
          <input
            type="text"
            value={step.resultKey}
            onChange={(e) => update({ resultKey: e.target.value })}
            placeholder="rowCount"
            className={monoCls}
          />
        </Field>
      </>
    );
  }

  // The dialect of the connection — for `remote` from its configuration, not from the type (ADR 0205).
  const connType = dialectOf(connectors.find((c) => String(c.id) === step.connectorId));
  const connId = step.connectorId ? Number(step.connectorId) : undefined;
  return (
    <>
      <Sql
        label={t('actions.step.query')}
        value={step.query}
        onChange={(v) => update({ query: v })}
        appId={appId}
        builder
        {...(connType ? { connectorType: connType } : {})}
        {...(connId ? { connectorId: connId } : {})}
      />
      <div className="flex gap-2">
        <Field label={t('actions.step.resultKey')} className="flex-1">
          <input
            type="text"
            value={step.resultKey}
            onChange={(e) => update({ resultKey: e.target.value })}
            placeholder="rows"
            className={monoCls}
          />
        </Field>
        <Field label={t('actions.step.connector')} className="flex-1">
          <select
            value={step.connectorId}
            onChange={(e) => update({ connectorId: e.target.value })}
            className={inputCls}
          >
            <option value="">{t('actions.step.connectorLocal')}</option>
            {connectors.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
    </>
  );
}
