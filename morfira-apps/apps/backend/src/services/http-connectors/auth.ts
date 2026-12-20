import type { HttpConnectorAuth, OAuth2ClientAuth, OAuth2UserAuth } from '@morfira/zod-schemas';
import type { OAuth2ClientRequest, OAuth2Token } from './oauth2-client.js';
import { OAuth2TokenError } from './oauth2-error.js';

/**
 * The sign-in of a request that carries a **fetched** token (`oauth2_client`, ADR 0435). The
 * sender calls `beforeSend` before **every** request (next page, retry) — so the token that is valid now
 * always goes out (cheap from the store, renewed shortly before expiry) — and after a
 * **401** `onUnauthorized`. What is judged is always **the most recently sent** token.
 */
export interface AuthSession {
  beforeSend(): Promise<Record<string, string>>;
  /**
   * The counterpart rejected the most recently sent token with 401. Returns the headers with
   * a fresh token if a retry can change something and `retry` allows it — otherwise
   * `null` (the incident is noted anyway: a token from the store discarded, a freshly
   * fetched one as "frisch abgelehnt" (freshly rejected)).
   */
  onUnauthorized(retry: boolean): Promise<Record<string, string> | null>;
}

/** Headers + query parameters that an auth declaration adds to a request. */
export interface AppliedAuth {
  headers: Record<string, string>;
  query: Record<string, string>;
  /** Only for a fetched token (`oauth2_client`). */
  session?: AuthSession;
  /**
   * The resolved credentials of the static kinds (key, token, password) — so that the build
   * can scrub them from every display, even if a reference was not a `${secret:…}` (ADR 0437).
   * A fetched token is not part of it: it travels only as a header and changes.
   */
  credentials: string[];
}

/**
 * Where a fetched token comes from — injected so that `applyAuth` stays pure. In operation the
 * cache from `oauth2-client.ts` (bound to connector and host approval), in the test run
 * a source that fetches nothing, in a test a stub.
 */
export interface OAuth2TokenSource {
  token(req: OAuth2TokenRequest): Promise<OAuth2Token>;
  /** The interface rejected `sent` with 401: renew or keep (`reportRejectedOAuth2Token`). */
  rejected(req: OAuth2TokenRequest, sent: OAuth2Token): 'renew' | 'keep';
}

/**
 * The resolved fields of an `oauth2_user` sign-in (ADR 0442), as they are needed for the
 * **renewal**. Unlike client credentials, it is not this request that is the key of the
 * token, but the connection of the connector — the fields serve to check that the
 * renewal token goes only to the token address and the client it was issued for.
 */
export interface OAuth2UserRequest {
  grant: 'oauth2_user';
  tokenUrl: string;
  clientId: string;
  /** Missing for a public client (PKCE only). */
  clientSecret?: string;
  /** The reference `clientSecret` comes from — bound when connecting (ADR 0442, N1). */
  clientSecretRef?: string;
  clientAuth: 'client_secret_post' | 'client_secret_basic';
  tokenParams?: Record<string, string>;
}

/** What a token source answers: client credentials (ADR 0435) or a connected account (ADR 0442). */
export type OAuth2TokenRequest = OAuth2ClientRequest | OAuth2UserRequest;

export function isOAuth2UserRequest(req: OAuth2TokenRequest): req is OAuth2UserRequest {
  return 'grant' in req && req.grant === 'oauth2_user';
}

export interface ApplyAuthDeps {
  oauth2?: OAuth2TokenSource;
}

/** The placeholders a field of the token request may contain (ADR 0435). */
const PLATZHALTER_RE = /\$\{([^}]*)\}/g;
const APP_RE = /^app\.[^}|\s]+$/;
const SECRET_RE = /^secret:[^}]+$/;

/**
 * Resolves a field of the token request — and substitutes **only** `${app.…}` and (where allowed) `${secret:…}`.
 * The fields determine where the client secret goes and what accompanies it; a placeholder from
 * the runtime context (`${params.…}`, `${vars.…}`, `${user.…}`) would let a viewer of the page steer the
 * host of the token address. The schema rejects such placeholders; here additionally every
 * allowed placeholder is substituted **individually**, so the resolver never gets to see another one
 * (in case a configuration got into the database past the schema).
 */
async function nurErlaubte(
  template: string,
  feld: string,
  resolveRef: (ref: string) => Promise<string>,
  mitGeheimnis: boolean
): Promise<string> {
  let out = '';
  let last = 0;
  for (const m of template.matchAll(PLATZHALTER_RE)) {
    const inner = (m[1] ?? '').trim();
    out += template.slice(last, m.index);
    if (APP_RE.test(inner) || (mitGeheimnis && SECRET_RE.test(inner))) {
      out += await resolveRef(m[0]);
    } else {
      throw new OAuth2TokenError(
        `OAuth2: ${feld} may only use \${app.…}${mitGeheimnis ? ' and ${secret:…}' : ''} placeholders`,
        { grund: 'placeholder', status: 0, ref: feld }
      );
    }
    last = (m.index ?? 0) + m[0].length;
  }
  return out + template.slice(last);
}

/**
 * Resolve an **address** of a connected account (ADR 0442, finding M2): the origin (scheme, host,
 * port) must be literally in the template, every substituted value is encoded for its place
 * (`encodeURIComponent` — a `/`, `?` or `@` in the value stays text), and the finished address must have
 * exactly this origin. Otherwise an app variable could switch the host.
 */
export async function resolveOAuth2Url(
  template: string,
  feld: string,
  resolveRef: (ref: string) => Promise<string>,
  mitGeheimnis: boolean
): Promise<string> {
  const m = /^(https?):\/\/([^/?#]*)/i.exec(template);
  const authority = m?.[2] ?? '';
  const fehler = () =>
    new OAuth2TokenError(
      `OAuth2: ${feld} must spell out scheme, host and port — placeholders only in the path or query`,
      { grund: 'placeholder', status: 0, ref: feld }
    );
  if (!m || !authority || authority.includes('${') || authority.includes('@')) throw fehler();
  const ursprung = new URL(`${m[1]}://${authority}`).origin;
  const kodiert = (ref: string) => resolveRef(ref).then((v) => encodeURIComponent(v));
  const out = await nurErlaubte(template, feld, kodiert, mitGeheimnis);
  let fertig: URL;
  try {
    fertig = new URL(out);
  } catch {
    throw fehler();
  }
  if (fertig.origin !== ursprung) throw fehler();
  return out;
}

/** Resolve a field of an OAuth2 sign-in — only `${app.…}` and (where allowed) `${secret:…}`. */
export function resolveOAuth2Field(
  template: string,
  feld: string,
  resolveRef: (ref: string) => Promise<string>,
  mitGeheimnis: boolean
): Promise<string> {
  return nurErlaubte(template, feld, resolveRef, mitGeheimnis);
}

/** If a reference resolved to nothing, nothing goes out — the message names the reference, never a value. */
export function mussWertHaben(wert: string, ref: string, feld: string): void {
  if (wert.trim() === '' || wert.includes('${')) {
    throw new OAuth2TokenError(`OAuth2: ${feld} '${ref}' resolved to nothing — nothing was sent`, {
      grund: 'empty_reference',
      status: 0,
      ref,
    });
  }
}

/**
 * Resolves the fields of an OAuth2 sign-in into the token request — with the rules from ADR 0435: only
 * `${app.…}`/`${secret:…}` (additional fields only `${app.…}`), and an empty reference sends nothing.
 * Shared by the HTTP connector (`applyAuth`) and the mail inbox (ADR 0438) so that the rules live in
 * **one** place.
 */
export async function resolveOAuth2ClientRequest(
  auth: OAuth2ClientAuth,
  resolveRef: (ref: string) => Promise<string>
): Promise<OAuth2ClientRequest> {
  const tokenParams: Record<string, string> = {};
  for (const [k, v] of Object.entries(auth.tokenParams ?? {})) {
    tokenParams[k] = await nurErlaubte(v, `tokenParams.${k}`, resolveRef, false);
  }
  const scope = auth.scope ? await nurErlaubte(auth.scope, 'scope', resolveRef, true) : '';
  const clientId = await nurErlaubte(auth.clientIdRef, 'clientIdRef', resolveRef, true);
  mussWertHaben(clientId, auth.clientIdRef, 'clientIdRef');
  const clientSecret = await nurErlaubte(auth.clientSecretRef, 'clientSecretRef', resolveRef, true);
  mussWertHaben(clientSecret, auth.clientSecretRef, 'clientSecretRef');
  return {
    tokenUrl: await nurErlaubte(auth.tokenUrl, 'tokenUrl', resolveRef, true),
    clientId,
    clientSecret,
    ...(scope ? { scope } : {}),
    ...(Object.keys(tokenParams).length > 0 ? { tokenParams } : {}),
    clientAuth: auth.clientAuth ?? 'client_secret_post',
  };
}

/**
 * Resolves the fields of an `oauth2_user` sign-in for the token address (ADR 0442) — the same
 * rules as client credentials: token address and secret `${app.…}`/`${secret:…}`, client ID
 * and additional fields only `${app.…}` (the ID is also in the address in the browser), an empty
 * reference sends nothing.
 */
export async function resolveOAuth2UserRequest(
  auth: OAuth2UserAuth,
  resolveRef: (ref: string) => Promise<string>
): Promise<OAuth2UserRequest> {
  const tokenParams: Record<string, string> = {};
  for (const [k, v] of Object.entries(auth.tokenParams ?? {})) {
    tokenParams[k] = await nurErlaubte(v, `tokenParams.${k}`, resolveRef, false);
  }
  const clientId = await nurErlaubte(auth.clientIdRef, 'clientIdRef', resolveRef, false);
  mussWertHaben(clientId, auth.clientIdRef, 'clientIdRef');
  let clientSecret: string | undefined;
  if (auth.clientSecretRef !== undefined) {
    clientSecret = await nurErlaubte(auth.clientSecretRef, 'clientSecretRef', resolveRef, true);
    mussWertHaben(clientSecret, auth.clientSecretRef, 'clientSecretRef');
  }
  return {
    grant: 'oauth2_user',
    tokenUrl: await resolveOAuth2Url(auth.tokenUrl, 'tokenUrl', resolveRef, true),
    clientId,
    ...(clientSecret !== undefined ? { clientSecret } : {}),
    ...(auth.clientSecretRef !== undefined ? { clientSecretRef: auth.clientSecretRef } : {}),
    clientAuth: auth.clientAuth ?? 'client_secret_post',
    ...(Object.keys(tokenParams).length > 0 ? { tokenParams } : {}),
  };
}

/**
 * The token side of a sign-in, independent of the transport — whether the token travels as
 * `Authorization: Bearer …` (connector) or in a SASL `XOAUTH2` sign-in (mail, ADR 0438).
 * What is judged is always **the most recently delivered** token (ADR 0435, section 5).
 */
export interface OAuth2TokenSession {
  /** The token fetched on opening — for a request that needs its headers already at build time. */
  readonly initial: string;
  /** The token for the next attempt: first the one fetched on opening, afterwards from the source. */
  next(): Promise<string>;
  /**
   * The counterpart rejected the most recently delivered token. Returns a fresh token if
   * a retry can change something and `retry` allows it — otherwise `null`. The incident is noted
   * in any case (from the store ⇒ discarded, freshly fetched ⇒ "frisch abgelehnt" (freshly rejected)).
   */
  rejected(retry: boolean): Promise<string | null>;
}

/** Opens a token session: fetches the first token immediately (a token error occurs before any send). */
export async function openOAuth2Session(
  req: OAuth2TokenRequest,
  source: OAuth2TokenSource
): Promise<OAuth2TokenSession> {
  // The token fetched on opening goes out with the first attempt (along with the knowledge whether it was just
  // freshly fetched); every further one takes it from the source.
  const erster = await source.token(req);
  let vorrat: OAuth2Token | null = erster;
  let gesendet: OAuth2Token | null = null;
  return {
    initial: erster.accessToken,
    async next() {
      const t = vorrat ?? (await source.token(req));
      vorrat = null;
      gesendet = t;
      return t.accessToken;
    },
    async rejected(retry) {
      const t = gesendet;
      if (!t) return null;
      // Note first (discard or "frisch abgelehnt" (freshly rejected)), then decide about the retry.
      if (source.rejected(req, t) === 'keep' || !retry) return null;
      const neu = await source.token(req);
      if (neu.accessToken === t.accessToken) return null;
      gesendet = neu;
      return neu.accessToken;
    },
  };
}

/**
 * Translates an auth declaration into header/query — **pure**: the secret `*Ref` templates are
 * resolved via the injected `resolveRef` (in operation `resolveSecretRefs`, in a test a stub), and
 * a fetched token comes from the injected `oauth2` source — there is no DB, secrets or
 * network access in here. New auth kind = new `kind` branch (closed union).
 *
 * If the token source is missing for `oauth2_client`, the call fails instead of sending without sign-in:
 * an entry point that forgets the dependency is noticed immediately (ADR 0435).
 */
export async function applyAuth(
  auth: HttpConnectorAuth,
  resolveRef: (ref: string) => Promise<string>,
  deps: ApplyAuthDeps = {}
): Promise<AppliedAuth> {
  switch (auth.kind) {
    case 'none':
      return { headers: {}, query: {}, credentials: [] };
    case 'bearer': {
      const token = await resolveRef(auth.tokenRef);
      return { headers: { Authorization: `Bearer ${token}` }, query: {}, credentials: [token] };
    }
    case 'header': {
      const value = await resolveRef(auth.valueRef);
      return { headers: { [auth.name]: value }, query: {}, credentials: [value] };
    }
    case 'query': {
      const value = await resolveRef(auth.valueRef);
      return { headers: {}, query: { [auth.name]: value }, credentials: [value] };
    }
    case 'basic': {
      const user = await resolveRef(auth.userRef);
      const password = await resolveRef(auth.passwordRef);
      const encoded = Buffer.from(`${user}:${password}`).toString('base64');
      return {
        headers: { Authorization: `Basic ${encoded}` },
        query: {},
        credentials: [password, encoded],
      };
    }
    case 'oauth2_client':
    case 'oauth2_user': {
      // Both kinds carry a fetched token (ADR 0435, 0442) — they differ only in
      // where it comes from; the token source at the request decides that.
      const source = deps.oauth2;
      if (!source) {
        throw new Error(`${auth.kind}: no token source wired for this request (ADR 0435)`);
      }
      const req =
        auth.kind === 'oauth2_client'
          ? await resolveOAuth2ClientRequest(auth, resolveRef)
          : await resolveOAuth2UserRequest(auth, resolveRef);
      const tokens = await openOAuth2Session(req, source);
      const kopf = (t: string) => ({ Authorization: `Bearer ${t}` });
      const session: AuthSession = {
        beforeSend: async () => kopf(await tokens.next()),
        async onUnauthorized(retry) {
          const neu = await tokens.rejected(retry);
          return neu === null ? null : kopf(neu);
        },
      };
      // The first token belongs to the credentials of this request; every further one (renewal,
      // next page) is noted by the build via the session (ADR 0437).
      return {
        headers: kopf(tokens.initial),
        query: {},
        session,
        credentials: [tokens.initial],
      };
    }
  }
}
