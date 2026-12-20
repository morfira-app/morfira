import { useState } from 'react';
import type { TFunction } from 'i18next';
import type { OAuth2ClientAuth } from '@morfira/zod-schemas';

/**
 * The form state of an OAuth2 login (client credentials) — shared by the REST API
 * (ADR 0435) and the document intake via IMAP (ADR 0438), so that both have the same fields and the same
 * checks before sending. The presentation lives in `OAuth2ClientFields.tsx`.
 */

export type ClientAuth = 'client_secret_post' | 'client_secret_basic';
export const CLIENT_AUTHS: readonly ClientAuth[] = ['client_secret_post', 'client_secret_basic'];

/** A whole secret reference — the same rule as in the schema (ADR 0435). */
const SECRET_REF_ONLY = /^\$\{secret:[^}]+\}$/;
/** `host:port` (IPv6 in square brackets, port included). */
const HOST_MIT_PORT = /^(\[[^\]]+\]|[^:\s]+):\d+$/;

/** The additional token fields of an OAuth2 login as text for the form (JSON). */
function tokenParamsText(auth: OAuth2ClientAuth | undefined): string {
  return auth?.tokenParams ? JSON.stringify(auth.tokenParams, null, 2) : '';
}

export interface OAuth2ClientForm {
  tokenUrl: string;
  setTokenUrl: (v: string) => void;
  clientIdRef: string;
  setClientIdRef: (v: string) => void;
  clientSecretRef: string;
  setClientSecretRef: (v: string) => void;
  scope: string;
  setScope: (v: string) => void;
  tokenParams: string;
  setTokenParams: (v: string) => void;
  clientAuth: ClientAuth;
  setClientAuth: (v: ClientAuth) => void;
  /** Fills the fields from a login (editing, scaffolder); empty without a login. */
  reset: (auth: OAuth2ClientAuth | undefined) => void;
  /**
   * The login for the server — or a **translated** error before anything is sent:
   * the secret in plain text instead of a reference, no valid JSON in the additional fields.
   */
  build: () => OAuth2ClientAuth;
}

export function useOAuth2ClientForm(
  initial: OAuth2ClientAuth | undefined,
  t: TFunction
): OAuth2ClientForm {
  const [tokenUrl, setTokenUrl] = useState(initial?.tokenUrl ?? '');
  const [clientIdRef, setClientIdRef] = useState(initial?.clientIdRef ?? '');
  const [clientSecretRef, setClientSecretRef] = useState(initial?.clientSecretRef ?? '');
  const [scope, setScope] = useState(initial?.scope ?? '');
  const [tokenParams, setTokenParams] = useState(tokenParamsText(initial));
  const [clientAuth, setClientAuth] = useState<ClientAuth>(
    initial?.clientAuth ?? 'client_secret_post'
  );

  return {
    tokenUrl,
    setTokenUrl,
    clientIdRef,
    setClientIdRef,
    clientSecretRef,
    setClientSecretRef,
    scope,
    setScope,
    tokenParams,
    setTokenParams,
    clientAuth,
    setClientAuth,
    reset(auth) {
      setTokenUrl(auth?.tokenUrl ?? '');
      setClientIdRef(auth?.clientIdRef ?? '');
      setClientSecretRef(auth?.clientSecretRef ?? '');
      setScope(auth?.scope ?? '');
      setTokenParams(tokenParamsText(auth));
      setClientAuth(auth?.clientAuth ?? 'client_secret_post');
    },
    build() {
      // The most obvious mistake: the secret itself instead of the reference. The server rejects it —
      // here the form says beforehand what to do instead.
      if (!SECRET_REF_ONLY.test(clientSecretRef.trim())) {
        throw new Error(t('httpConnectors.clientSecretRefInvalid'));
      }
      let params: Record<string, string> | undefined;
      if (tokenParams.trim()) {
        try {
          params = JSON.parse(tokenParams) as Record<string, string>;
        } catch {
          throw new Error(t('httpConnectors.tokenParamsInvalid'));
        }
      }
      return {
        kind: 'oauth2_client',
        tokenUrl: tokenUrl.trim(),
        clientIdRef: clientIdRef.trim(),
        clientSecretRef: clientSecretRef.trim(),
        ...(scope.trim() ? { scope: scope.trim() } : {}),
        ...(params ? { tokenParams: params } : {}),
        ...(clientAuth !== 'client_secret_post' ? { clientAuth } : {}),
      };
    },
  };
}

/**
 * The list of allowed private hosts from the form text (one per line or comma-separated). The
 * grant compares host names — an entry with a port (`127.0.0.1:8080`) would never match; the
 * form reports that, not the schema (saved configurations must stay readable).
 */
export function parseAllowHosts(text: string, t: TFunction): string[] {
  const hosts = text
    .split(/[\n,]/)
    .map((h) => h.trim())
    .filter((h) => h.length > 0);
  const mitPort = hosts.find((h) => HOST_MIT_PORT.test(h));
  if (mitPort) throw new Error(t('httpConnectors.allowHostsPort', { host: mitPort }));
  return hosts;
}
