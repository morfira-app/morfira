import type { HttpConnectorAuth, HttpConnectorConfig } from '@morfira/zod-schemas';

/**
 * The notes of the scaffolder (Mehrsprachigkeit AP9). One note, two readers: the build agent reads
 * the English sentence (`warnings`), the admin who approves the draft reads it in their language —
 * the interface translates `notes` (`httpConnectors.scaffoldNotes.<key>` in `de.json`/`en.json`,
 * ADR 0591). The English templates below are the model's wording and the interface's fallback.
 */
const NOTIZEN = {
  oauth2FlowsUnsupported:
    'OAuth2 flow {{flows}} not supported yet — only Client Credentials (clientCredentials). Auth set to "none".',
  oauth2NoFlows: 'OAuth2 scheme without flows — auth set to "none".',
  oauth2ClientCredentialsTaken:
    'OAuth2: Client Credentials taken over; other flows ignored: {{flows}}.',
  oauth2NoTokenUrl: 'OAuth2: no usable `tokenUrl` found — please add the token address.',
  oauth2AuthorizationCodeTaken:
    'OAuth2: Authorization Code taken over — create the client ID as app variable "{{key}}" (or enter it); after saving, an admin connects the account.',
  oauth2OtherFlowsIgnored: 'OAuth2: other flows ignored: {{flows}}.',
  oauth2UrlMissing: 'OAuth2: authorization or token address missing in the spec — please add it.',
  noSecuritySchemes:
    'The description names no sign-in (no securitySchemes) — auth set to "none". Most interfaces require one; please check the documentation of the service and add it.',
  severalSchemes:
    'Several security schemes — {{chosen}} taken over (static sign-in before OAuth2); alternatives: {{others}}.',
  noUsableScheme: 'None of the security schemes is usable ({{schemes}}) — auth set to "none".',
  httpSchemeUnsupported: 'HTTP scheme "{{scheme}}" not supported — auth set to "none".',
  apiKeyLocationUnsupported:
    'apiKey location "{{location}}" not supported (header/query only) — auth "none".',
  securityTypeUnsupported:
    'Security type "{{type}}" (e.g. OpenID Connect) not supported yet — auth "none".',
  testPathSuggestion:
    'Test path "{{path}}" is a suggestion — please check that it answers without special permissions.',
  baseUrlPlaceholder: 'Base URL "{{url}}" contains placeholders — please enter the real address.',
  baseUrlLooksPlaceholder:
    'Base URL "{{url}}" looks like a placeholder — please enter the real address.',
  invalidSpec: 'Not a valid OpenAPI JSON.',
  noServerUrl: 'No `servers[0].url` found — please add the base URL.',
} as const;

export type ScaffoldNoteKey = keyof typeof NOTIZEN;

/** A note for the interface: key and values (ADR 0591). */
export interface ScaffoldNote {
  messageKey: `httpConnectors.scaffoldNotes.${ScaffoldNoteKey}`;
  params: Record<string, string>;
}

/** Result of the scaffolder: the derived descriptor + notes for the human who approves it. */
export interface ScaffoldResult {
  config: HttpConnectorConfig;
  /** The notes in English — for the build agent, and the interface's fallback. */
  warnings: string[];
  /** The same notes as keys and values — the interface shows them in the admin's language. */
  notes: ScaffoldNote[];
}

/** Collects the notes of one scaffolding run in both forms. */
class Notizen {
  readonly warnings: string[] = [];
  readonly notes: ScaffoldNote[] = [];

  add(key: ScaffoldNoteKey, params: Record<string, string> = {}): void {
    this.warnings.push(
      NOTIZEN[key].replace(/\{\{(\w+)\}\}/g, (ganz, name: string) => params[name] ?? ganz)
    );
    this.notes.push({ messageKey: `httpConnectors.scaffoldNotes.${key}`, params });
  }

  addAll(andere: Notizen): void {
    this.warnings.push(...andere.warnings);
    this.notes.push(...andere.notes);
  }
}

function asObject(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
function asString(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

/** Secret placeholder ref from a name — the admin creates the secret later under this key. */
function secretRef(name: string, suffix: string): string {
  const key =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'api';
  return `\${secret:db:${key}_${suffix}}`;
}

/** The OAuth2 flows that OpenAPI 3 knows — for the warning that names the flow. */
const OAUTH2_FLOW_NAMES: Readonly<Record<string, string>> = {
  clientCredentials: 'Client Credentials',
  authorizationCode: 'Authorization Code',
  implicit: 'Implicit',
  password: 'Resource Owner Password',
};

/**
 * `oauth2` scheme → `oauth2_client` if the spec offers the `clientCredentials` flow (ADR 0435).
 * Token URL and scopes come from the spec, identifier and secret as placeholders. A relative token URL
 * is resolved against `servers[0].url`. Other flows are reported **by name** — they need a human who
 * signs in (Authorization Code comes as its own auth kind).
 */
function oauth2FromScheme(
  schemeName: string,
  scheme: Record<string, unknown>,
  baseUrl: string,
  warnings: Notizen
): HttpConnectorAuth {
  const flows = asObject(scheme['flows']) ?? {};
  const names = Object.keys(flows);
  const cc = asObject(flows['clientCredentials']);
  const andere = names.filter((n) => n !== 'clientCredentials');
  const benannt = (n: string) => `${OAUTH2_FLOW_NAMES[n] ?? n} (${n})`;
  const ac = asObject(flows['authorizationCode']);
  if (!cc && ac) return oauth2UserFromFlow(schemeName, ac, baseUrl, warnings, names);
  if (!cc) {
    if (names.length > 0) {
      warnings.add('oauth2FlowsUnsupported', { flows: andere.map(benannt).join(', ') });
    } else {
      warnings.add('oauth2NoFlows');
    }
    return { kind: 'none' };
  }
  if (andere.length > 0) {
    warnings.add('oauth2ClientCredentialsTaken', { flows: andere.map(benannt).join(', ') });
  }
  let tokenUrl = asString(cc['tokenUrl']) ?? '';
  if (tokenUrl && !/^https?:\/\//i.test(tokenUrl)) {
    try {
      tokenUrl = new URL(tokenUrl, baseUrl).toString();
    } catch {
      tokenUrl = '';
    }
  }
  if (!tokenUrl) {
    warnings.add('oauth2NoTokenUrl');
  }
  const scopes = Object.keys(asObject(cc['scopes']) ?? {});
  return {
    kind: 'oauth2_client',
    tokenUrl,
    clientIdRef: secretRef(schemeName, 'client_id'),
    clientSecretRef: secretRef(schemeName, 'client_secret'),
    ...(scopes.length > 0 ? { scope: scopes.join(' ') } : {}),
  };
}

/** An address of the spec, resolved relative to `servers[0].url` — `''` if that is not possible. */
function absolut(raw: string | undefined, baseUrl: string): string {
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  try {
    return new URL(raw, baseUrl).toString();
  } catch {
    return '';
  }
}

/**
 * `authorizationCode` (without Client Credentials) → `oauth2_user` (ADR 0442): authorization and token
 * URL from the spec, the secret as a placeholder. The client identifier lives in the browser and so
 * must not be a `${secret:…}` — the draft names an app variable that nobody has set yet; as long as it
 * is missing, the sign-in sends nothing (empty reference). Connecting happens only through a human.
 */
function oauth2UserFromFlow(
  schemeName: string,
  flow: Record<string, unknown>,
  baseUrl: string,
  warnings: Notizen,
  names: string[]
): HttpConnectorAuth {
  const authorizeUrl = absolut(asString(flow['authorizationUrl']), baseUrl);
  const tokenUrl = absolut(asString(flow['tokenUrl']), baseUrl);
  const scopes = Object.keys(asObject(flow['scopes']) ?? {});
  const key = secretRef(schemeName, 'client_id').replace(/^\$\{secret:db:|\}$/g, '');
  const andere = names.filter((n) => n !== 'authorizationCode');
  warnings.add('oauth2AuthorizationCodeTaken', { key });
  if (andere.length > 0) {
    warnings.add('oauth2OtherFlowsIgnored', {
      flows: andere.map((n) => `${OAUTH2_FLOW_NAMES[n] ?? n} (${n})`).join(', '),
    });
  }
  if (!authorizeUrl || !tokenUrl) warnings.add('oauth2UrlMissing');
  return {
    kind: 'oauth2_user',
    authorizeUrl,
    tokenUrl,
    clientIdRef: `\${app.${key}}`,
    clientSecretRef: secretRef(schemeName, 'client_secret'),
    ...(scopes.length > 0 ? { scope: scopes.join(' ') } : {}),
  };
}

/**
 * The auth from the `securitySchemes` (ADR 0444, finding of spike V5 § 2.3): until now the scaffolder
 * took the **first** scheme — for Jira `OAuth2` with Authorization Code, not supported, hence “none”
 * while `basicAuth` was right next to it. Now the first **usable** one is taken; schemes that the
 * description requires globally (`security`) come first. The others are named in a warning.
 */
function authFromSchemes(
  schemes: Record<string, unknown>,
  warnings: Notizen,
  baseUrl: string,
  security?: unknown
): HttpConnectorAuth {
  const entries = Object.entries(schemes);
  if (entries.length === 0) {
    // Graph carries no scheme at all — “no authentication” would be wrong there, and silently so.
    warnings.add('noSecuritySchemes');
    return { kind: 'none' };
  }
  const verlangt = new Set(
    (Array.isArray(security) ? security : []).flatMap((s) => Object.keys(asObject(s) ?? {}))
  );
  const reihenfolge = [
    ...entries.filter(([n]) => verlangt.has(n)),
    ...entries.filter(([n]) => !verlangt.has(n)),
  ];
  // Derive each scheme on its own (with its own notes) — the first usable one is taken.
  const versuche = reihenfolge.map(([name, roh]) => {
    const eigene = new Notizen();
    const scheme = asObject(roh);
    const auth: HttpConnectorAuth = scheme
      ? authFromScheme(name, scheme, eigene, baseUrl)
      : { kind: 'none' };
    return { name, auth, eigene };
  });
  // Static auth (basic, bearer, header, query) before OAuth2 (ADR 0444, correction): it needs no app
  // entry at the provider and no connected account — for Jira Basic instead of OAuth2 (Authorization
  // Code), both usable since ADR 0442. OAuth2 only if there is nothing else; Client Credentials before
  // Authorization Code. The warning names all alternatives.
  const rang = (kind: string) =>
    kind === 'basic' || kind === 'bearer' || kind === 'header' || kind === 'query'
      ? 0
      : kind === 'oauth2_client'
        ? 1
        : kind === 'none'
          ? 9
          : 2;
  const sortiert = [...versuche].sort((a, b) => rang(a.auth.kind) - rang(b.auth.kind));
  const nutzbar = sortiert.find((v) => v.auth.kind !== 'none');
  const gewaehlt = nutzbar ?? versuche[0]!;
  warnings.addAll(gewaehlt.eigene);
  const art = (v: { name: string; auth: HttpConnectorAuth }) => `"${v.name}" (${v.auth.kind})`;
  const andere = versuche.filter((v) => v !== gewaehlt).map(art);
  if (andere.length > 0) {
    if (nutzbar) {
      warnings.add('severalSchemes', { chosen: art(gewaehlt), others: andere.join(', ') });
    } else {
      warnings.add('noUsableScheme', { schemes: [art(gewaehlt), ...andere].join(', ') });
    }
  }
  return gewaehlt.auth;
}

/** A single security scheme as an auth declaration (secrets as placeholders). */
function authFromScheme(
  schemeName: string,
  scheme: Record<string, unknown>,
  warnings: Notizen,
  baseUrl: string
): HttpConnectorAuth {
  const type = asString(scheme['type']);
  if (type === 'http') {
    const httpScheme = (asString(scheme['scheme']) ?? '').toLowerCase();
    if (httpScheme === 'bearer')
      return { kind: 'bearer', tokenRef: secretRef(schemeName, 'token') };
    if (httpScheme === 'basic') {
      return {
        kind: 'basic',
        userRef: secretRef(schemeName, 'user'),
        passwordRef: secretRef(schemeName, 'password'),
      };
    }
    warnings.add('httpSchemeUnsupported', { scheme: httpScheme });
    return { kind: 'none' };
  }
  if (type === 'apiKey') {
    const name = asString(scheme['name']) ?? 'X-Api-Key';
    const location = asString(scheme['in']);
    if (location === 'query')
      return { kind: 'query', name, valueRef: secretRef(schemeName, 'key') };
    if (location === 'header')
      return { kind: 'header', name, valueRef: secretRef(schemeName, 'key') };
    warnings.add('apiKeyLocationUnsupported', { location: String(location) });
    return { kind: 'none' };
  }
  if (type === 'oauth2') return oauth2FromScheme(schemeName, scheme, baseUrl, warnings);
  warnings.add('securityTypeUnsupported', { type: String(type) });
  return { kind: 'none' };
}

/** Sections that sound like administration — a test path there fails without an admin account. */
const VERWALTUNG_RE =
  /^(admin|administration|banner|announcementbanner|settings?|config(uration)?|audit(ing)?|licen[cs]es?|permissions?|roles?|webhooks?|security|policies|directory(roles)?)$/i;
/** Sections where a self-test is common: “who am I”, health, version. */
const SELBST_RE = /^(myself|me|whoami|user|profile|status|health|ping|version|info)$/i;

/**
 * Chooses a GET path as the self-testing request (ADR 0444, finding of spike V5 § 2.3: for Jira and
 * Graph it was an administration endpoint that fails without an admin account). Preferred: not
 * deprecated, without placeholders and without required parameters, not an administration section;
 * among those a “who am I” path (`/myself`, `/me`), otherwise the shortest.
 */
function testPathFromPaths(
  paths: Record<string, unknown>,
  warnings: Notizen,
  root: Record<string, unknown> = {}
): string | undefined {
  const kandidaten = Object.entries(paths)
    .map(([p, item]) => ({ p, item: asObject(item), get: asObject(asObject(item)?.['get']) }))
    .filter(
      (k): k is { p: string; item: Record<string, unknown>; get: Record<string, unknown> } =>
        k.get !== null && k.item !== null
    );
  if (kandidaten.length === 0) return undefined;
  // `$ref` to `#/parameters/…` (Swagger 2) or `#/components/parameters/…`, resolve one level.
  const aufloesen = (x: unknown): Record<string, unknown> | null => {
    const o = asObject(x);
    const ref = asString(o?.['$ref']);
    if (!ref?.startsWith('#/')) return o;
    let cur: unknown = root;
    for (const teil of ref.slice(2).split('/'))
      cur = asObject(cur)?.[teil.replace(/~1/g, '/').replace(/~0/g, '~')];
    return asObject(cur);
  };
  // Required parameter on the path **or** on the operation (acceptance: Swagger test path with a required value).
  const pflicht = (k: { item: Record<string, unknown>; get: Record<string, unknown> }) =>
    [k.item['parameters'], k.get['parameters']]
      .flatMap((x) => (Array.isArray(x) ? x : []))
      .some((x) => aufloesen(x)?.['required'] === true);
  const segmente = (p: string) => p.split('/').filter(Boolean);
  const bewertet = kandidaten
    .filter((k) => !k.p.includes('{') && !pflicht(k) && k.get['deprecated'] !== true)
    .filter((k) => !segmente(k.p).some((s) => VERWALTUNG_RE.test(s)))
    .map((k) => {
      const letzter = segmente(k.p).at(-1) ?? '';
      return { p: k.p, rang: (SELBST_RE.test(letzter) ? 0 : 1000) + segmente(k.p).length };
    })
    .sort((a, b) => a.rang - b.rang || a.p.localeCompare(b.p));
  const gewaehlt = bewertet[0]?.p ?? kandidaten.find((k) => !k.p.includes('{'))?.p;
  if (gewaehlt && !SELBST_RE.test(segmente(gewaehlt).at(-1) ?? '')) {
    warnings.add('testPathSuggestion', { path: gewaehlt });
  }
  return gewaehlt ?? kandidaten[0]?.p;
}

/**
 * The base URL from `servers[0]` — variables (`{subdomain}`) substituted with their default. A
 * placeholder like `your-domain.atlassian.net` (Jira) is taken over but reported loudly: it looks like
 * an address and is not one.
 */
function baseUrlFromServers(root: Record<string, unknown>, warnings: Notizen): string {
  const servers = Array.isArray(root['servers']) ? root['servers'] : [];
  const server = asObject(servers[0]);
  let url = asString(server?.['url']) ?? '';
  const variablen = asObject(server?.['variables']) ?? {};
  url = url.replace(/\{([^}]+)\}/g, (ganz, name: string) => {
    const vorgabe = asString(asObject(variablen[name])?.['default']);
    return vorgabe ?? ganz;
  });
  if (url && /\{[^}]+\}/.test(url)) {
    warnings.add('baseUrlPlaceholder', { url });
  } else if (url && /(^|[/.-])(your|example)[-.]/i.test(url.replace(/^https?:\/\//, ''))) {
    warnings.add('baseUrlLooksPlaceholder', { url });
  }
  return url;
}

/**
 * Derives an HTTP connector descriptor from an OpenAPI 3 spec — **pure**, no IO. Takes
 * `servers[0].url` as the base URL (variables substituted), the first **usable** `securityScheme` as
 * auth (secrets as `${secret:db:…}` placeholders — never a real value; `oauth2` with
 * `clientCredentials` becomes `oauth2_client`) and a GET path without required parameters and without
 * an administration section as the test request. Parts that cannot be derived end up as `warnings` for
 * the human approval. The already parsed value is read — JSON via the scaffold route (1 MB), large and
 * YAML descriptions via the index in the worker (`openapi-katalog.ts`, ADR 0444), which supplies a
 * small excerpt for that.
 */
/**
 * Bring Swagger 2.0 into the shape of OpenAPI 3, as far as the scaffolder reads it (acceptance: `host`,
 * `basePath` and `securityDefinitions` were skipped — base URL empty, `basic` “not supported”):
 * `schemes`+`host`+`basePath` → `servers[0].url`, `securityDefinitions` →
 * `components.securitySchemes` (`basic` → `http`/`basic`, `oauth2` with `flow` → `flows`). Existing
 * OpenAPI 3 parts (the index excerpt builds `servers` itself) stay untouched.
 */
function ausSwagger2(root: Record<string, unknown>): Record<string, unknown> {
  const istSwagger2 = asString(root['swagger'])?.startsWith('2') === true;
  if (!istSwagger2 && root['securityDefinitions'] === undefined) return root;
  const out: Record<string, unknown> = { ...root };
  const host = asString(root['host']);
  if (!Array.isArray(root['servers']) && host) {
    const schemes = Array.isArray(root['schemes']) ? root['schemes'] : [];
    const schema = schemes.includes('https') || schemes.length === 0 ? 'https' : 'http';
    out['servers'] = [{ url: `${schema}://${host}${asString(root['basePath']) ?? ''}` }];
  }
  const defs = asObject(root['securityDefinitions']);
  if (defs && !asObject(asObject(root['components'])?.['securitySchemes'])) {
    const schemes: Record<string, unknown> = {};
    for (const [name, roh] of Object.entries(defs)) {
      const d = asObject(roh);
      if (!d) continue;
      const typ = asString(d['type']);
      if (typ === 'basic') schemes[name] = { type: 'http', scheme: 'basic' };
      else if (typ === 'oauth2') {
        const flow =
          { application: 'clientCredentials', accessCode: 'authorizationCode' }[
            asString(d['flow']) ?? ''
          ] ??
          asString(d['flow']) ??
          'implicit';
        const f: Record<string, unknown> = { scopes: asObject(d['scopes']) ?? {} };
        if (asString(d['tokenUrl'])) f['tokenUrl'] = d['tokenUrl'];
        if (asString(d['authorizationUrl'])) f['authorizationUrl'] = d['authorizationUrl'];
        schemes[name] = { type: 'oauth2', flows: { [flow]: f } };
      } else schemes[name] = d; // apiKey has the same shape in both versions
    }
    out['components'] = { ...(asObject(root['components']) ?? {}), securitySchemes: schemes };
  }
  return out;
}

export function descriptorFromOpenApi(spec: unknown): ScaffoldResult {
  const warnings = new Notizen();
  const roh = asObject(spec);
  const root = roh ? ausSwagger2(roh) : null;
  if (!root) {
    warnings.add('invalidSpec');
    return {
      config: { baseUrl: '', auth: { kind: 'none' } },
      warnings: warnings.warnings,
      notes: warnings.notes,
    };
  }

  const baseUrl = baseUrlFromServers(root, warnings);
  if (!baseUrl) warnings.add('noServerUrl');

  const schemes = asObject(asObject(root['components'])?.['securitySchemes']) ?? {};
  const auth = authFromSchemes(schemes, warnings, baseUrl, root['security']);

  const config: HttpConnectorConfig = { baseUrl, auth };
  const paths = asObject(root['paths']);
  const testPath = paths ? testPathFromPaths(paths, warnings, root) : undefined;
  if (testPath) config.test = { path: testPath, method: 'GET' };

  return { config, warnings: warnings.warnings, notes: warnings.notes };
}
