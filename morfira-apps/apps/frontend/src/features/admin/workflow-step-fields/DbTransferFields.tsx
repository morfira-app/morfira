import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../../lib/api-client.js';
import {
  Field,
  inputCls,
  monoCls,
  type NamedOption,
  type WorkflowStepFieldsProps,
} from './shared.js';

/**
 * Fields of the `db_transfer` step (ADR 0242): import from an external database into a table
 * of the target app. It is conveniently set up via “Regelmäßig abgleichen” (sync regularly) in the import dialog; here
 * it can be changed afterwards. The source is a table **or** a query (then it applies).
 */
export default function DbTransferFields({ step, apps, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  const targetAppId = step.targetAppId ? Number(step.targetAppId) : null;
  const { data: connectors } = useQuery({
    queryKey: ['admin-connectors', targetAppId],
    queryFn: () => api.get<{ data: NamedOption[] }>(`/api/admin/apps/${targetAppId}/connectors`),
    select: (r) => r.data,
    enabled: targetAppId !== null,
  });
  return (
    <>
      <div className="flex gap-2">
        <Field label={t('workflows.step.targetApp')} className="min-w-0 flex-1">
          <select
            value={step.targetAppId}
            onChange={(e) => update({ targetAppId: e.target.value, connectorId: '' })}
            className={inputCls}
          >
            <option value="">{t('workflows.step.selectApp')}</option>
            {apps.map((a) => (
              <option key={a.id} value={String(a.id)}>
                {a.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('actions.step.collection')} className="min-w-0 flex-1">
          <input
            type="text"
            value={step.collection}
            onChange={(e) => update({ collection: e.target.value })}
            placeholder="kunden"
            className={monoCls}
          />
        </Field>
      </div>
      {/* The editor's sidebar is narrow — source on its own row, schema + table below it. */}
      <Field label={t('workflows.transfer.connector')}>
        <select
          value={step.connectorId}
          onChange={(e) => update({ connectorId: e.target.value })}
          disabled={targetAppId === null}
          className={`${inputCls} disabled:bg-gray-100 dark:disabled:bg-gray-700`}
        >
          <option value="">{t('workflows.transfer.pickConnector')}</option>
          {connectors?.map((c) => (
            <option key={c.id} value={String(c.id)}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      <div className="flex gap-2">
        <Field label={t('workflows.transfer.sourceSchema')} className="w-24 shrink-0">
          <input
            type="text"
            value={step.sourceSchema}
            onChange={(e) => update({ sourceSchema: e.target.value })}
            placeholder="public"
            disabled={step.query.trim() !== ''}
            className={`${monoCls} disabled:bg-gray-100 dark:disabled:bg-gray-700`}
          />
        </Field>
        <Field label={t('workflows.transfer.sourceTable')} className="min-w-0 flex-1">
          <input
            type="text"
            value={step.sourceTable}
            onChange={(e) => update({ sourceTable: e.target.value })}
            disabled={step.query.trim() !== ''}
            className={`${monoCls} disabled:bg-gray-100 dark:disabled:bg-gray-700`}
          />
        </Field>
      </div>
      <Field label={t('workflows.transfer.sourceQuery')}>
        <textarea
          value={step.query}
          onChange={(e) => update({ query: e.target.value })}
          rows={3}
          placeholder="SELECT id, name FROM kunden WHERE aktiv = 1"
          className={`${monoCls} resize-y`}
          spellCheck={false}
        />
      </Field>
      <Field label={t('workflows.transfer.mapping')}>
        <textarea
          value={step.transferMapping}
          onChange={(e) => update({ transferMapping: e.target.value })}
          rows={4}
          placeholder='[{ "column": "Name", "field": "name" }]'
          className={`${monoCls} resize-y`}
          spellCheck={false}
        />
      </Field>
      <Field label={t('workflows.transfer.mode')}>
        <select
          value={step.transferMode}
          onChange={(e) => update({ transferMode: e.target.value as 'upsert' | 'replace' })}
          className={inputCls}
        >
          <option value="upsert">{t('database.transferModeUpsert')}</option>
          <option value="replace">{t('database.transferModeReplace')}</option>
        </select>
      </Field>
      <div className="flex gap-2">
        <Field label={t('workflows.transfer.keyColumn')} className="min-w-0 flex-1">
          <input
            type="text"
            value={step.keyColumn}
            onChange={(e) => update({ keyColumn: e.target.value })}
            placeholder="id"
            className={monoCls}
          />
        </Field>
        <Field label={t('actions.step.resultKey')} className="min-w-0 flex-1">
          <input
            type="text"
            value={step.resultKey}
            onChange={(e) => update({ resultKey: e.target.value })}
            placeholder="abgleich"
            className={monoCls}
          />
        </Field>
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400">{t('workflows.transfer.hint')}</p>
    </>
  );
}
