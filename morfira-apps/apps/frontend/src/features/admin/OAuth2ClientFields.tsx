import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { CLIENT_AUTHS, type ClientAuth, type OAuth2ClientForm } from './oauth2-client-form.js';

const inputCls =
  'w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
const monoCls = `${inputCls} font-mono`;
const labelCls = 'block text-sm font-medium text-content-strong mb-1';

/**
 * The fields of an OAuth2 sign-in (client credentials) — one presentation for the REST API
 * (ADR 0435) and the document intake via IMAP (ADR 0438). What distinguishes the two comes in as text:
 * the hint (where the token goes) and the example for the scope.
 */
export default function OAuth2ClientFields({
  form,
  hint,
  scopePlaceholder,
  children,
}: {
  form: OAuth2ClientForm;
  hint: string;
  scopePlaceholder: string;
  /** Additional fields at the end of the block (e.g. the approval of a token address in the internal network). */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-3 rounded-lg border border-edge p-3">
      <p className="text-xs text-content-faint">{hint}</p>
      <div>
        <label className={labelCls}>{t('httpConnectors.tokenUrlLabel')}</label>
        <input
          type="text"
          value={form.tokenUrl}
          onChange={(e) => form.setTokenUrl(e.target.value)}
          placeholder="https://login.example.com/oauth2/token"
          className={monoCls}
        />
      </div>
      <div>
        <label className={labelCls}>{t('httpConnectors.clientIdRefLabel')}</label>
        <input
          type="text"
          value={form.clientIdRef}
          onChange={(e) => form.setClientIdRef(e.target.value)}
          placeholder="${secret:db:api_client_id}"
          className={monoCls}
        />
      </div>
      <div>
        <label className={labelCls}>{t('httpConnectors.clientSecretRefLabel')}</label>
        <input
          type="text"
          value={form.clientSecretRef}
          onChange={(e) => form.setClientSecretRef(e.target.value)}
          placeholder="${secret:db:api_client_secret}"
          className={monoCls}
        />
        <p className="mt-1 text-xs text-content-faint">{t('httpConnectors.clientSecretRefHint')}</p>
      </div>
      <div>
        <label className={labelCls}>{t('httpConnectors.scopeLabel')}</label>
        <input
          type="text"
          value={form.scope}
          onChange={(e) => form.setScope(e.target.value)}
          placeholder={scopePlaceholder}
          className={monoCls}
        />
      </div>
      <div>
        <label className={labelCls}>{t('httpConnectors.clientAuthLabel')}</label>
        <select
          value={form.clientAuth}
          onChange={(e) => form.setClientAuth(e.target.value as ClientAuth)}
          className={inputCls}
        >
          {CLIENT_AUTHS.map((k) => (
            <option key={k} value={k}>
              {t(`httpConnectors.clientAuth.${k}`)}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className={labelCls}>{t('httpConnectors.tokenParamsLabel')}</label>
        <textarea
          value={form.tokenParams}
          onChange={(e) => form.setTokenParams(e.target.value)}
          rows={2}
          placeholder={'{ "audience": "https://api.example.com" }'}
          className={`${monoCls} text-xs`}
        />
        <p className="mt-1 text-xs text-content-faint">{t('httpConnectors.tokenParamsHint')}</p>
      </div>
      {children}
    </div>
  );
}
