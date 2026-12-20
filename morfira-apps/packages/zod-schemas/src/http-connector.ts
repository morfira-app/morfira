import { z } from 'zod';

import { connectorOperationsSchema } from './connector-operation.js';
import { hatSteuerzeichen, istMethodenKopfzeile } from './methoden-ueberschreiber.js';

/**
 * HTTP connector descriptor (N1 — declarative connector architecture). A **reusable**,
 * admin-curated description record of an external REST API: base URL + default headers +
 * **auth declaration** + a self-testing `test` request. The `api` data source references it
 * via `httpConnectorId` (instead of maintaining URL/headers/auth anew per element).
 *
 * **Deliberately separate from the SQL `application_connector`** (the `registerDriver` seam is SQL-only + read-only,
 * `query(sqlText,values)→rows`; a REST connector does not fit into it semantically). The `api` data source
 * **reads** through it (without confirmation in the page context); calls with external effect run as a step
 * (`http_request` or `connector_call` on a named operation, ADR 0439/0440).
 *
 * **No plaintext secret** in the descriptor: the `*Ref` fields of the auth are `${secret:<provider>:<key>}`
 * templates, which are resolved server-side via `resolveSecretRefs` (ADR 0022, secrets provider seam).
 * Auth static (bearer/API-key header/query/basic) or as an application via OAuth2 client credentials
 * (`oauth2_client`, RFC 6749 section 4.4, ADR 0435) — the access token is then fetched and held
 * in the process, never stored.
 */

/** A whole value that consists only of a secret reference: `${secret:<provider>:<key>}`. */
const SECRET_REF_ONLY = /^\$\{secret:[^}]+\}$/;

/**
 * Form fields that the token request sets itself — an extra field must not override them
 * (otherwise e.g. the `grant_type` could be bent or the secret inserted a second time).
 */
export const OAUTH2_RESERVED_TOKEN_PARAMS = [
  'grant_type',
  'client_id',
  'client_secret',
  'scope',
  'client_assertion',
  'client_assertion_type',
  'refresh_token',
  'code',
  'username',
  'password',
] as const;

/**
 * Only `${app.…}` (and where allowed `${secret:…}`) as placeholders (ADR 0435). The fields of the
 * token request determine where the client secret goes — a placeholder from the runtime context
 * (`${params.…}`, `${vars.…}`, `${user.…}`) would let a viewer of the page steer the host. The
 * resolution (`applyAuth`) likewise inserts only these two.
 */
export function nurAppOderSecretPlatzhalter(value: string, mitGeheimnis = true): boolean {
  for (const m of value.matchAll(/\$\{([^}]*)\}/g)) {
    const inner = (m[1] ?? '').trim();
    if (/^app\.[^}|\s]+$/.test(inner)) continue;
    if (mitGeheimnis && /^secret:[^}]+$/.test(inner)) continue;
    return false;
  }
  return true;
}
const PLATZHALTER_MELDUNG = 'only ${app.…} and ${secret:…} placeholders are allowed here';

/** A token address: absolute http(s) — or a token template that is only fixed at runtime. */
const tokenUrlSchema = z
  .string()
  .min(1)
  .refine((v) => nurAppOderSecretPlatzhalter(v), { message: PLATZHALTER_MELDUNG })
  .refine(
    (v) => {
      if (v.includes('${')) return true;
      try {
        const u = new URL(v);
        return u.protocol === 'https:' || u.protocol === 'http:';
      } catch {
        return false;
      }
    },
    { message: 'tokenUrl must be an absolute http(s) address' }
  );

/**
 * OAuth2 client credentials (RFC 6749 section 4.4): Morfira logs in as an **application** at the
 * token address and sends the received access token as `Authorization: Bearer …` to the
 * interface. No callback address — so it also works on an instance without a public address.
 */
export const oauth2ClientAuthSchema = z.object({
  kind: z.literal('oauth2_client'),
  /** Token address of the authorization server (absolute, http/https; token templates allowed). */
  tokenUrl: tokenUrlSchema,
  /** Client identifier — template, may be a `${secret:…}` (not necessarily secret). */
  clientIdRef: z
    .string()
    .min(1)
    .refine((v) => nurAppOderSecretPlatzhalter(v), { message: PLATZHALTER_MELDUNG }),
  /** Client secret — **only** as `${secret:<provider>:<key>}`, never in plaintext in the descriptor. */
  clientSecretRef: z.string().regex(SECRET_REF_ONLY, {
    message: 'clientSecretRef must be a ${secret:<provider>:<key>} reference — never a plain value',
  }),
  /** Optional scopes, space-separated (e.g. `https://graph.microsoft.com/.default`). */
  scope: z
    .string()
    .refine((v) => nurAppOderSecretPlatzhalter(v), { message: PLATZHALTER_MELDUNG })
    .optional(),
  /**
   * Additional, **non-secret** form fields of the token request (`audience`, `resource`).
   * No `${secret:…}` (the secret belongs in `clientSecretRef`) and no fields that the request
   * sets itself.
   */
  tokenParams: z
    .record(z.string())
    .refine((p) => Object.values(p).every((v) => !v.includes('${secret:')), {
      message: 'tokenParams are not secret — put the secret into clientSecretRef',
    })
    .refine((p) => Object.values(p).every((v) => nurAppOderSecretPlatzhalter(v, false)), {
      message: 'tokenParams may only use ${app.…} placeholders',
    })
    .refine(
      (p) =>
        Object.keys(p).every(
          (k) => !(OAUTH2_RESERVED_TOKEN_PARAMS as readonly string[]).includes(k.toLowerCase())
        ),
      { message: 'tokenParams must not set a field the token request sets itself' }
    )
    .optional(),
  /**
   * How the client identifies itself at the token address: in the form (`client_secret_post`, default)
   * or as `Authorization: Basic …` (`client_secret_basic`, RFC 6749 section 2.3.1).
   */
  clientAuth: z.enum(['client_secret_post', 'client_secret_basic']).optional(),
});
export type OAuth2ClientAuth = z.infer<typeof oauth2ClientAuthSchema>;

/**
 * Fields of the authorization request that the connect flow sets itself (ADR 0442) — an
 * extra parameter must not override them (otherwise the callback address, the `state` or
 * the PKCE check could be bent).
 */
export const OAUTH2_RESERVED_AUTHORIZE_PARAMS = [
  'response_type',
  'client_id',
  'redirect_uri',
  'scope',
  'state',
  'code_challenge',
  'code_challenge_method',
  'response_mode',
  'request',
  'request_uri',
] as const;

/** Like `OAUTH2_RESERVED_TOKEN_PARAMS`, plus the fields of the code exchange (ADR 0442). */
const OAUTH2_USER_RESERVED_TOKEN_PARAMS: readonly string[] = [
  ...OAUTH2_RESERVED_TOKEN_PARAMS,
  'code_verifier',
  'redirect_uri',
];

/** Only `${app.…}` — for everything that ends up in the admin's browser (authorization address, scope …). */
const NUR_APP_MELDUNG =
  'only ${app.…} placeholders are allowed here — this value is shown in the browser';

/**
 * Is the origin (scheme, host, port) of an address present **verbatim**? Placeholders only from the path or
 * query on (ADR 0442): `https://${app.MANDANT}.login.example/…` would let an app variable change
 * the host (`boese.example/x?` as the value) — and with it the destination of code, verifier, secret and
 * refresh token. `https://login.microsoftonline.com/${app.TENANT}/oauth2/v2.0/token` stays possible.
 * Without credentials in the origin (`user@host`).
 */
export function ursprungIstWoertlich(v: string): boolean {
  const m = /^(https?):\/\/([^/?#]*)/i.exec(v);
  const authority = m?.[2] ?? '';
  if (!m || !authority || authority.includes('${') || authority.includes('@')) return false;
  try {
    return new URL(`${m[1]}://${authority}`).host.length > 0;
  } catch {
    return false;
  }
}

/** The verbatim origin of an address template (`https://host:port`) — `null` if none is present. */
export function ursprungVon(v: string): string | null {
  if (!ursprungIstWoertlich(v)) return null;
  const m = /^(https?):\/\/([^/?#]*)/i.exec(v)!;
  return new URL(`${m[1]}://${m[2]}`).origin;
}

/** The query of an address template — for the block list of the authorization parameters. */
function queryNamen(v: string): string[] {
  const q = v.split('#')[0]?.split('?')[1] ?? '';
  return [...new URLSearchParams(q).keys()].map((k) => k.toLowerCase());
}

const URSPRUNG_MELDUNG =
  'scheme, host and port must be written out — placeholders only in the path or query';

/** An address of a connected account (ADR 0442): http(s), origin verbatim, no fragment. */
function kontoUrlSchema(feld: string, mitGeheimnis: boolean) {
  return z
    .string()
    .min(1)
    .refine((v) => nurAppOderSecretPlatzhalter(v, mitGeheimnis), {
      message: mitGeheimnis ? PLATZHALTER_MELDUNG : NUR_APP_MELDUNG,
    })
    .refine((v) => ursprungIstWoertlich(v), { message: `${feld}: ${URSPRUNG_MELDUNG}` })
    .refine((v) => !v.includes('#'), { message: `${feld} must not carry a fragment` });
}

/** An address that is only opened in the browser: only `${app.…}`, no reserved parameters. */
const browserUrlSchema = kontoUrlSchema('authorizeUrl', false).refine(
  (v) =>
    queryNamen(v).every(
      (k) => !(OAUTH2_RESERVED_AUTHORIZE_PARAMS as readonly string[]).includes(k)
    ),
  { message: 'authorizeUrl must not carry a parameter the connect flow sets itself' }
);

/**
 * OAuth2 authorization code with PKCE (RFC 6749 section 4.1, RFC 7636 `S256`; ADR 0442): an admin
 * **connects an account** of the counterpart to the connector once (decision E10 — the connection
 * belongs to the connector, not to the Morfira user); all calls through the connector run under
 * this account. The refresh token is stored encrypted in the database (never in the configuration,
 * never in a bundle), the access token in the process.
 *
 * What ends up in the browser (authorization address, client identifier, scope, extra parameters of the
 * authorization) must **not** carry a `${secret:…}` — it would be in the address bar and in the history.
 */
export const oauth2UserAuthSchema = z.object({
  kind: z.literal('oauth2_user'),
  /** Authorization address — opened in the admin's browser, never fetched by the server. */
  authorizeUrl: browserUrlSchema,
  /** Token address — code exchange and renewal (server, via `guardedFetch`). */
  tokenUrl: kontoUrlSchema('tokenUrl', true),
  /**
   * Optional revocation address (RFC 7009). Recorded **on connecting** — “Trennen” (disconnect) revokes there,
   * a later changed one applies only after connecting again.
   */
  revocationUrl: kontoUrlSchema('revocationUrl', true).optional(),
  /**
   * Optional expected issuer (RFC 9207). If set, the callback must carry `iss` and it must
   * match, likewise an `id_token` — protection against mixing up two providers.
   */
  issuer: kontoUrlSchema('issuer', false).optional(),
  /** Client identifier — public (RFC 6749 section 2.2), appears in the address in the browser. */
  clientIdRef: z
    .string()
    .min(1)
    .refine((v) => nurAppOderSecretPlatzhalter(v, false), { message: NUR_APP_MELDUNG }),
  /** Client secret — only as a reference; missing for a public client (then PKCE alone). */
  clientSecretRef: z
    .string()
    .regex(SECRET_REF_ONLY, {
      message:
        'clientSecretRef must be a ${secret:<provider>:<key>} reference — never a plain value',
    })
    .optional(),
  /** Scopes, space-separated (e.g. `openid profile offline_access Mail.Read`). */
  scope: z
    .string()
    .refine((v) => nurAppOderSecretPlatzhalter(v, false), { message: NUR_APP_MELDUNG })
    .optional(),
  /** Non-secret extra parameters of the authorization (`access_type=offline`, `prompt=consent`). */
  authorizeParams: z
    .record(z.string())
    .refine((p) => Object.values(p).every((v) => nurAppOderSecretPlatzhalter(v, false)), {
      message: NUR_APP_MELDUNG,
    })
    .refine(
      (p) =>
        Object.keys(p).every(
          (k) => !(OAUTH2_RESERVED_AUTHORIZE_PARAMS as readonly string[]).includes(k.toLowerCase())
        ),
      { message: 'authorizeParams must not set a field the connect flow sets itself' }
    )
    .optional(),
  /** Non-secret extra fields of the token requests (as with `oauth2_client`). */
  tokenParams: z
    .record(z.string())
    .refine((p) => Object.values(p).every((v) => nurAppOderSecretPlatzhalter(v, false)), {
      message: 'tokenParams may only use ${app.…} placeholders',
    })
    .refine(
      (p) =>
        Object.keys(p).every((k) => !OAUTH2_USER_RESERVED_TOKEN_PARAMS.includes(k.toLowerCase())),
      { message: 'tokenParams must not set a field the token request sets itself' }
    )
    .optional(),
  /**
   * How the client identifies itself at the token address — only with `clientSecretRef`. Without a secret
   * it is a public client: only `client_id`, PKCE alone protects the code.
   */
  clientAuth: z.enum(['client_secret_post', 'client_secret_basic']).optional(),
});
export type OAuth2UserAuth = z.infer<typeof oauth2UserAuthSchema>;

/** Auth declaration as a discriminated union — new auth kind = new `kind` (no special case in the core). */
export const httpConnectorAuthSchema = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('none') }),
    // Authorization: Bearer <token>
    z.object({ kind: z.literal('bearer'), tokenRef: z.string().min(1) }),
    // any header (API key), e.g. `X-Api-Key: <value>`
    z.object({ kind: z.literal('header'), name: z.string().min(1), valueRef: z.string().min(1) }),
    // API key as a query parameter, e.g. `?api_key=<value>`
    z.object({ kind: z.literal('query'), name: z.string().min(1), valueRef: z.string().min(1) }),
    // Authorization: Basic base64(user:password)
    z.object({
      kind: z.literal('basic'),
      userRef: z.string().min(1),
      passwordRef: z.string().min(1),
    }),
    // OAuth2 client credentials — token fetch in the process (ADR 0435)
    oauth2ClientAuthSchema,
    // OAuth2 authorization code — a connected account of the counterpart (ADR 0442)
    oauth2UserAuthSchema,
  ])
  .superRefine((a, ctx) => {
    // The revocation address of a connected account lies on the origin of the token address
    // (ADR 0442, finding N1): it receives refresh token and client secret — both go anyway
    // only to the host to which the admin gives code and secret when connecting. Both origins are
    // present verbatim (finding M2), so the comparison is statically possible.
    if (a.kind !== 'oauth2_user' || a.revocationUrl === undefined) return;
    if (ursprungVon(a.revocationUrl) !== ursprungVon(a.tokenUrl)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['revocationUrl'],
        message: 'revocationUrl must have the same scheme, host and port as tokenUrl',
      });
    }
  });
export type HttpConnectorAuth = z.infer<typeof httpConnectorAuthSchema>;

/** The self-testing request of the “Verbindung testen” (test connection) button (relative path to the base URL). */
export const httpConnectorTestSchema = z.object({
  path: z.string().optional(),
  method: z.enum(['GET', 'POST']).optional(),
  /** Expected HTTP status; if missing, any 2xx counts as success. */
  expectStatus: z.number().int().min(100).max(599).optional(),
});
export type HttpConnectorTest = z.infer<typeof httpConnectorTestSchema>;

export const httpConnectorConfigSchema = z.object({
  /** Base URL (http/https); token templates allowed (`${app.KEY}`). */
  baseUrl: z.string().min(1),
  /**
   * Default headers for every request; values are token/`${secret:…}` templates. No
   * method override (`X-HTTP-Method-Override` …, ADR 0444 second round N2: it would go out with every
   * reading call) and no control/bidi characters in the value.
   */
  defaultHeaders: z
    .record(z.string())
    .superRefine((h, ctx) => {
      for (const [name, wert] of Object.entries(h)) {
        if (istMethodenKopfzeile(name))
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [name],
            message: `'${name}' overrides the method at the receiver — not allowed`,
            params: { code: 'methodOverride', name },
          });
        if (hatSteuerzeichen(wert))
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [name],
            message: 'a header value contains a control or bidi character',
            params: { code: 'controlChar', name },
          });
      }
    })
    .optional(),
  auth: httpConnectorAuthSchema.default({ kind: 'none' }),
  test: httpConnectorTestSchema.optional(),
  /**
   * F2 — SSRF allowlist per connector: hosts (hostname or literal IP) that this connector may reach even
   * if they lie in a private/reserved range — without the global
   * `HTTP_STEP_ALLOW_PRIVATE` switch, which opens all http targets. Applies only to requests **via
   * this connector** (the host comes from the admin-set `baseUrl`, not from user tokens).
   */
  allowPrivateHosts: z.array(z.string().min(1)).optional(),
  /**
   * Pass the request ID of this request on to the counterpart (`X-Request-Id`, ADR 0144, E6).
   *
   * **Default off.** A UUID reveals nothing in itself, but a default that supplies
   * foreign systems with identifiers of one's own installation needs a reason. For the **own**
   * suite (Core console, Knowledge app) the reason exists: only then can a call be traced across the
   * seam.
   */
  forwardRequestId: z.boolean().optional(),
  /**
   * Send the identity of the logged-in end user along (`X-End-User`, `X-End-User-Groups`).
   *
   * **Default off, and that is not a formality:** these headers tell a counterpart who
   * is working right now and in which groups. For the **own** suite this is the
   * prerequisite for Morfira Core to be able to apply its knowledge permissions at all (Core
   * ADR-018 is fail-closed: without an identity a caller sees only public content). They do not belong to a foreign
   * host — which is why the form warns if the base address does not point to the
   * own suite.
   *
   * Works only with an Apps→Core key with `act_as`; otherwise Core ignores the headers.
   */
  forwardEndUser: z.boolean().optional(),
  /**
   * Named operations of the counterpart (ADR 0439): one call each as data — path, method,
   * typed parameters, body template, location of the rows and of the error message. The step
   * `connector_call` calls them via the same dispatch as `http_request` (ADR 0440). If the field is missing,
   * the connector is what it was: a connection.
   */
  operations: connectorOperationsSchema.optional(),
});
export type HttpConnectorConfig = z.infer<typeof httpConnectorConfigSchema>;

export const createHttpConnectorSchema = z.object({
  name: z.string().min(1).max(100),
  config: httpConnectorConfigSchema,
  /** Optional primary secret (`env:KEY` | `db:KEY`) — consistency with the SQL connector. */
  secretRef: z.string().optional(),
});
export type CreateHttpConnectorInput = z.infer<typeof createHttpConnectorSchema>;

export const updateHttpConnectorSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  config: httpConnectorConfigSchema.optional(),
  secretRef: z.string().optional(),
  isActive: z.boolean().optional(),
});
export type UpdateHttpConnectorInput = z.infer<typeof updateHttpConnectorSchema>;

/** Scaffolder preview: derives a descriptor draft from a JSON OpenAPI spec (creates nothing). */
export const scaffoldHttpConnectorSchema = z.object({
  openapi: z.string().min(1),
});
export type ScaffoldHttpConnectorInput = z.infer<typeof scaffoldHttpConnectorSchema>;
