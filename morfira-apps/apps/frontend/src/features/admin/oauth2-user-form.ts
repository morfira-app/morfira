import { useState } from 'react';
import type { TFunction } from 'i18next';
import type { OAuth2UserAuth } from '@morfira/zod-schemas';

import { CLIENT_AUTHS, type ClientAuth } from './oauth2-client-form.js';

export { CLIENT_AUTHS, type ClientAuth };

/**
 * The form state of a login with a connected account (`oauth2_user`, ADR 0442). The
 * presentation lives in `OAuth2UserFields.tsx`; connecting itself does not belong in the form,
 * but under the saved connector in the list (`OAuth2UserConnection.tsx`).
 */

const SECRET_REF_ONLY = /^\$\{secret:[^}]+\}$/;

function jsonText(v: Record<string, string> | undefined): string {
  return v ? JSON.stringify(v, null, 2) : '';
}

export interface OAuth2UserForm {
  authorizeUrl: string;
  setAuthorizeUrl: (v: string) => void;
  tokenUrl: string;
  setTokenUrl: (v: string) => void;
  revocationUrl: string;
  setRevocationUrl: (v: string) => void;
  issuer: string;
  setIssuer: (v: string) => void;
  clientIdRef: string;
  setClientIdRef: (v: string) => void;
  clientSecretRef: string;
  setClientSecretRef: (v: string) => void;
  scope: string;
  setScope: (v: string) => void;
  authorizeParams: string;
  setAuthorizeParams: (v: string) => void;
  tokenParams: string;
  setTokenParams: (v: string) => void;
  clientAuth: ClientAuth;
  setClientAuth: (v: ClientAuth) => void;
  reset: (auth: OAuth2UserAuth | undefined) => void;
  /** The login for the server — or a translated error before anything is sent. */
  build: () => OAuth2UserAuth;
}

export function useOAuth2UserForm(
  initial: OAuth2UserAuth | undefined,
  t: TFunction
): OAuth2UserForm {
  const [authorizeUrl, setAuthorizeUrl] = useState(initial?.authorizeUrl ?? '');
  const [tokenUrl, setTokenUrl] = useState(initial?.tokenUrl ?? '');
  const [revocationUrl, setRevocationUrl] = useState(initial?.revocationUrl ?? '');
  const [issuer, setIssuer] = useState(initial?.issuer ?? '');
  const [clientIdRef, setClientIdRef] = useState(initial?.clientIdRef ?? '');
  const [clientSecretRef, setClientSecretRef] = useState(initial?.clientSecretRef ?? '');
  const [scope, setScope] = useState(initial?.scope ?? '');
  const [authorizeParams, setAuthorizeParams] = useState(jsonText(initial?.authorizeParams));
  const [tokenParams, setTokenParams] = useState(jsonText(initial?.tokenParams));
  const [clientAuth, setClientAuth] = useState<ClientAuth>(
    initial?.clientAuth ?? 'client_secret_post'
  );

  const parse = (text: string, fehlerKey: string): Record<string, string> | undefined => {
    if (!text.trim()) return undefined;
    try {
      return JSON.parse(text) as Record<string, string>;
    } catch {
      throw new Error(t(fehlerKey));
    }
  };

  return {
    authorizeUrl,
    setAuthorizeUrl,
    tokenUrl,
    setTokenUrl,
    revocationUrl,
    setRevocationUrl,
    issuer,
    setIssuer,
    clientIdRef,
    setClientIdRef,
    clientSecretRef,
    setClientSecretRef,
    scope,
    setScope,
    authorizeParams,
    setAuthorizeParams,
    tokenParams,
    setTokenParams,
    clientAuth,
    setClientAuth,
    reset(auth) {
      setAuthorizeUrl(auth?.authorizeUrl ?? '');
      setTokenUrl(auth?.tokenUrl ?? '');
      setRevocationUrl(auth?.revocationUrl ?? '');
      setIssuer(auth?.issuer ?? '');
      setClientIdRef(auth?.clientIdRef ?? '');
      setClientSecretRef(auth?.clientSecretRef ?? '');
      setScope(auth?.scope ?? '');
      setAuthorizeParams(jsonText(auth?.authorizeParams));
      setTokenParams(jsonText(auth?.tokenParams));
      setClientAuth(auth?.clientAuth ?? 'client_secret_post');
    },
    build() {
      const secret = clientSecretRef.trim();
      // Empty means public client — but an entered value must be a reference.
      if (secret && !SECRET_REF_ONLY.test(secret)) {
        throw new Error(t('httpConnectors.clientSecretRefInvalid'));
      }
      const aParams = parse(authorizeParams, 'connectorOAuth.authorizeParamsInvalid');
      const tParams = parse(tokenParams, 'httpConnectors.tokenParamsInvalid');
      return {
        kind: 'oauth2_user',
        authorizeUrl: authorizeUrl.trim(),
        tokenUrl: tokenUrl.trim(),
        ...(revocationUrl.trim() ? { revocationUrl: revocationUrl.trim() } : {}),
        ...(issuer.trim() ? { issuer: issuer.trim() } : {}),
        clientIdRef: clientIdRef.trim(),
        ...(secret ? { clientSecretRef: secret } : {}),
        ...(scope.trim() ? { scope: scope.trim() } : {}),
        ...(aParams ? { authorizeParams: aParams } : {}),
        ...(tParams ? { tokenParams: tParams } : {}),
        ...(secret && clientAuth !== 'client_secret_post' ? { clientAuth } : {}),
      };
    },
  };
}
