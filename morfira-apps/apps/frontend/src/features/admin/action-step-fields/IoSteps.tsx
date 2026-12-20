import { useTranslation } from 'react-i18next';

import {
  HTTP_METHODS,
  RESPONSE_AS_MODES,
  type HttpMethod,
  type ResponseAs,
} from '../action-steps.js';
import EmailAttachmentsField from '../EmailAttachmentsField.js';
import { useHttpConnectors } from '../use-http-connectors.js';
import { Field, Hint, inputCls, monoCls, type ActionStepFieldsProps } from './shared.js';

/** Actions attach what the run produced, and what is stored or in variables. */
const ACTION_ATTACHMENT_SOURCES = ['artifact', 'resource', 'var'] as const;

/**
 * Shared fields of the I/O steps `http_request`/`send_email`/`excel_export`/`pdf_export`
 * (backend: `steps-io.ts`) — everything the action carries outward.
 */
export default function IoSteps({ step, appId, update }: ActionStepFieldsProps) {
  const { t } = useTranslation();
  const { data: alleConnectoren = [] } = useHttpConnectors(appId);
  // Disabled ones are in the list (the problems panel names them), but they are not offered.
  const connectorOptions = alleConnectoren.filter((c) => c.isActive);

  if (step.type === 'http_request') {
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
        <Field label={t('actions.step.multipart')}>
          <textarea
            value={step.multipart}
            onChange={(e) => update({ multipart: e.target.value })}
            rows={3}
            placeholder={
              '{ "fileField": "file", "fileSourceKey": "datei" }   // Datei aus load_resource\n' +
              '{ "fileField": "file", "filename": "n.csv", "fileContent": "${vars.text}" }'
            }
            className={`${monoCls} resize-y`}
          />
        </Field>
        {step.multipart.trim() ? <Hint>{t('actions.step.multipartHint')}</Hint> : null}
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
        {step.httpConnectorId ? <Hint>{t('actions.step.httpConnectorHint')}</Hint> : null}
        {step.paginate.trim() ? <Hint>{t('actions.step.paginateHint')}</Hint> : null}
      </>
    );
  }

  if (step.type === 'send_email') {
    return (
      <>
        <div className="flex gap-2">
          <Field label={t('actions.step.to')} className="flex-1">
            <input
              type="text"
              value={step.to}
              onChange={(e) => update({ to: e.target.value })}
              placeholder="${user.USERNAME}@example.com"
              className={monoCls}
            />
          </Field>
          <Field label={t('actions.step.subject')} className="flex-1">
            <input
              type="text"
              value={step.subject}
              onChange={(e) => update({ subject: e.target.value })}
              className={inputCls}
            />
          </Field>
        </div>
        <Field label={t('actions.step.body')}>
          <textarea
            value={step.body}
            onChange={(e) => update({ body: e.target.value })}
            rows={3}
            className={`${inputCls} resize-y`}
          />
        </Field>
        <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
          <input
            type="checkbox"
            checked={step.html}
            onChange={(e) => update({ html: e.target.checked })}
          />
          {t('actions.step.emailHtml')}
        </label>
        <EmailAttachmentsField
          value={step.attachments}
          sources={ACTION_ATTACHMENT_SOURCES}
          onChange={(attachments) => update({ attachments })}
        />
        <Field label={t('actions.step.emailReceiptKey')}>
          <input
            type="text"
            value={step.resultKey}
            onChange={(e) => update({ resultKey: e.target.value })}
            placeholder="versand"
            className={monoCls}
          />
        </Field>
      </>
    );
  }

  // excel_export | pdf_export — the same source/file name pairing, PDF additionally carries a title.
  return (
    <>
      <div className="flex gap-2">
        <Field label={t('actions.step.sourceKey')} className="flex-1">
          <input
            type="text"
            value={step.sourceKey}
            onChange={(e) => update({ sourceKey: e.target.value })}
            placeholder="rows"
            className={monoCls}
          />
        </Field>
        <Field label={t('actions.step.filename')} className="flex-1">
          <input
            type="text"
            value={step.filename}
            onChange={(e) => update({ filename: e.target.value })}
            placeholder={step.type === 'excel_export' ? 'export.xlsx' : 'export.pdf'}
            className={monoCls}
          />
        </Field>
      </div>
      {step.type === 'pdf_export' && (
        <Field label={t('actions.step.title')}>
          <input
            type="text"
            value={step.title}
            onChange={(e) => update({ title: e.target.value })}
            className={inputCls}
          />
        </Field>
      )}
    </>
  );
}
