import { useTranslation } from 'react-i18next';
import {
  HTTP_METHODS,
  RESPONSE_AS_MODES,
  type HttpMethod,
  type ResponseAs,
} from '../action-steps.js';
import { useHttpConnectors } from '../use-http-connectors.js';
import { Field, inputCls, monoCls, type WorkflowStepFieldsProps } from './shared.js';

/** Fields of the `http_request` workflow step (extracted from WorkflowStepFields.tsx). */
export default function HttpRequestFields({ step, apps, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  // Without a target app the editor sees exactly what the server sees when executing: only the
  // instance-wide connectors. Showing more would mean offering a choice that fails at runtime.
  const { data: alleConnectoren = [] } = useHttpConnectors(
    step.targetAppId ? Number(step.targetAppId) : undefined
  );
  // Switched-off ones are in the list (the problems panel names them), but they are not offered.
  const connectorOptions = alleConnectoren.filter((c) => c.isActive);
  return (
    <>
      <div className="flex gap-2">
        <Field label={t('actions.step.method')} className="w-32">
          <select
            value={step.method}
            onChange={(e) => update({ method: e.target.value as HttpMethod })}
            className={inputCls}
          >
            {HTTP_METHODS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('actions.step.url')} className="flex-1">
          <input
            type="text"
            value={step.url}
            onChange={(e) => update({ url: e.target.value })}
            placeholder="https://api.example.com/${vars.id}"
            className={monoCls}
          />
        </Field>
      </div>
      <Field label={t('actions.step.headers')}>
        <textarea
          value={step.headers}
          onChange={(e) => update({ headers: e.target.value })}
          rows={2}
          placeholder='{ "Authorization": "Bearer …" }'
          className={`${monoCls} resize-y`}
        />
      </Field>
      <Field label={t('actions.step.httpBody')}>
        <textarea
          value={step.body}
          onChange={(e) => update({ body: e.target.value })}
          rows={2}
          className={`${monoCls} resize-y`}
        />
      </Field>
      <div className="flex gap-2">
        <Field label={t('workflows.step.targetAppOptional')} className="flex-1">
          <select
            value={step.targetAppId}
            onChange={(e) => update({ targetAppId: e.target.value, httpConnectorId: '' })}
            className={inputCls}
          >
            <option value="">{t('actions.step.httpConnectorGlobalOnly')}</option>
            {apps.map((a) => (
              <option key={a.id} value={String(a.id)}>
                {a.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('actions.step.httpConnector')} className="flex-1">
          <select
            value={step.httpConnectorId}
            onChange={(e) => update({ httpConnectorId: e.target.value })}
            className={inputCls}
          >
            <option value="">{t('actions.step.httpConnectorNone')}</option>
            {connectorOptions.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.isGlobal ? `${c.name} (${t('actions.step.httpConnectorGlobal')})` : c.name}
              </option>
            ))}
          </select>
        </Field>
        <label className="flex items-end gap-2 pb-1.5 text-sm text-gray-600 dark:text-gray-300">
          <input
            type="checkbox"
            checked={step.expectOk}
            onChange={(e) => update({ expectOk: e.target.checked })}
          />
          {t('actions.step.expectOk')}
        </label>
      </div>
      <div className="flex gap-2">
        <Field label={t('actions.step.responseAs')} className="w-40">
          <select
            value={step.responseAs}
            onChange={(e) => update({ responseAs: e.target.value as ResponseAs })}
            className={inputCls}
          >
            {RESPONSE_AS_MODES.map((m) => (
              <option key={m} value={m}>
                {t(`actions.step.responseAsMode.${m}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('actions.step.resultKeyOptional')} className="flex-1">
          <input
            type="text"
            value={step.resultKey}
            onChange={(e) => update({ resultKey: e.target.value })}
            placeholder="response"
            className={monoCls}
          />
        </Field>
      </div>
      <Field label={t('actions.step.paginate')}>
        <textarea
          value={step.paginate}
          onChange={(e) => update({ paginate: e.target.value })}
          rows={3}
          placeholder={
            '{ "mode": "page", "pageParam": "page", "itemsPath": "data", "maxPages": 20 }'
          }
          className={`${monoCls} resize-y`}
        />
      </Field>
      {step.httpConnectorId ? (
        <p className="text-xs text-gray-400 dark:text-gray-500">
          {t('actions.step.httpConnectorHint')}
        </p>
      ) : null}
      {step.paginate.trim() ? (
        <p className="text-xs text-gray-400 dark:text-gray-500">{t('actions.step.paginateHint')}</p>
      ) : null}
    </>
  );
}
