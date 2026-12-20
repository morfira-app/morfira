import { useTranslation } from 'react-i18next';

import { CLIENT_AUTHS, type ClientAuth, type OAuth2UserForm } from './oauth2-user-form.js';

const inputCls =
  'w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
const monoCls = `${inputCls} font-mono`;
const labelCls = 'block text-sm font-medium text-content-strong mb-1';

/**
 * The fields of a sign-in with a connected account (`oauth2_user`, ADR 0442). Connecting happens not
 * here, but after saving, under the connector in the list — that is also where the
 * callback address that is entered at the provider is shown.
 */
export default function OAuth2UserFields({ form }: { form: OAuth2UserForm }) {
  const { t } = useTranslation();
  const feld = (
    label: string,
    value: string,
    set: (v: string) => void,
    placeholder: string,
    hint?: string,
    testId?: string
  ) => (
    <div>
      <label className={labelCls}>{label}</label>
      <input
        type="text"
        value={value}
        onChange={(e) => set(e.target.value)}
        placeholder={placeholder}
        className={monoCls}
        {...(testId ? { 'data-testid': testId } : {})}
      />
      {hint && <p className="mt-1 text-xs text-content-faint">{hint}</p>}
    </div>
  );
  return (
    <div className="space-y-3 rounded-lg border border-edge p-3" data-testid="oauth2-user-fields">
      <p className="text-xs text-content-faint">{t('connectorOAuth.hint')}</p>
      {feld(
        t('connectorOAuth.authorizeUrlLabel'),
        form.authorizeUrl,
        form.setAuthorizeUrl,
        'https://login.example.com/oauth2/authorize',
        t('connectorOAuth.authorizeUrlHint'),
        'oauth2-user-authorize-url'
      )}
      {feld(
        t('httpConnectors.tokenUrlLabel'),
        form.tokenUrl,
        form.setTokenUrl,
        'https://login.example.com/oauth2/token',
        undefined,
        'oauth2-user-token-url'
      )}
      {feld(
        t('httpConnectors.clientIdRefLabel'),
        form.clientIdRef,
        form.setClientIdRef,
        '00000000-0000-0000-0000-000000000000',
        t('connectorOAuth.clientIdHint'),
        'oauth2-user-client-id'
      )}
      {feld(
        t('connectorOAuth.clientSecretRefLabel'),
        form.clientSecretRef,
        form.setClientSecretRef,
        '${secret:db:api_client_secret}',
        t('connectorOAuth.clientSecretRefHint'),
        'oauth2-user-client-secret'
      )}
      {feld(
        t('httpConnectors.scopeLabel'),
        form.scope,
        form.setScope,
        'openid profile offline_access',
        t('connectorOAuth.scopeHint'),
        'oauth2-user-scope'
      )}
      {form.clientSecretRef.trim() !== '' && (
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
      )}
      <details>
        <summary className="text-xs text-content-subtle cursor-pointer">
          {t('connectorOAuth.more')}
        </summary>
        <div className="mt-2 space-y-3">
          <div>
            <label className={labelCls}>{t('connectorOAuth.authorizeParamsLabel')}</label>
            <textarea
              value={form.authorizeParams}
              onChange={(e) => form.setAuthorizeParams(e.target.value)}
              rows={2}
              placeholder={'{ "access_type": "offline", "prompt": "consent" }'}
              className={`${monoCls} text-xs`}
            />
            <p className="mt-1 text-xs text-content-faint">
              {t('connectorOAuth.authorizeParamsHint')}
            </p>
          </div>
          <div>
            <label className={labelCls}>{t('httpConnectors.tokenParamsLabel')}</label>
            <textarea
              value={form.tokenParams}
              onChange={(e) => form.setTokenParams(e.target.value)}
              rows={2}
              placeholder={'{ "resource": "https://api.example.com" }'}
              className={`${monoCls} text-xs`}
            />
          </div>
          {feld(
            t('connectorOAuth.revocationUrlLabel'),
            form.revocationUrl,
            form.setRevocationUrl,
            'https://login.example.com/oauth2/revoke',
            t('connectorOAuth.revocationUrlHint'),
            'oauth2-user-revocation-url'
          )}
          {feld(
            t('connectorOAuth.issuerLabel'),
            form.issuer,
            form.setIssuer,
            'https://login.example.com',
            t('connectorOAuth.issuerHint'),
            'oauth2-user-issuer'
          )}
        </div>
      </details>
    </div>
  );
}
