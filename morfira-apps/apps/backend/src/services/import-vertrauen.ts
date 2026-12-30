import {
  actionWebhookSchema,
  type AppBundle,
  httpConnectorConfigSchema,
} from '@morfira/zod-schemas';
import { WRITING_STEPS, findApiSources, isKnownIcon } from '@morfira/builder-shared';
import { seitenIcon } from './seiten-icon.js';
import { localizedText } from './localized-text.js';
import { parseSecretRef } from './secrets/service.js';

/**
 * **Import = inactive** for everything that works with foreign trust (ADR 0174).
 *
 * An app bundle is a file that someone downloads, receives or pulls from a
 * template library. Until here the import activated everything it brought along immediately —
 * with one exception: stylesheets already arrived disabled (ADR 0095). The same
 * rule now applies to the objects that can act outward through code or credentials:
 *
 * - **JS functions** — code from the bundle; the sandbox limits it, but whoever lets it run
 *   should have seen it.
 * - **HTTP connectors with `allowPrivateHosts`** — the permission to talk to the internal network (the
 *   exception to SSRF protection) is brought along by the file itself.
 * - **Connectors (SQL and HTTP) that name a secret outside the app** — an `env:` reference
 *   reads the environment of the instance (limited since ADR 0164, but not empty), a `db:` reference
 *   falls back to the **global** store if the app has no key of its own — and a
 *   freshly imported app has none. A connector with a foreign address and the name of a
 *   global secret would send it there on the first call.
 *
 * The objects are **created**, not discarded: a human checks and enables them; the
 * import result names each one with a reason.
 *
 * **Factory source excepted.** The shipped bundles (Core console, Knowledge) need their
 * connectors into the internal network and their function from the first call on; they come via the
 * operations scripts (`seed-*.sh` with `origin=factory`, `--update` via the version restore). That is
 * a **declaration of the caller**, not proof — and need not be: whoever calls the admin API themselves
 * can enable every object anyway. The latch is for the click on “Import” with
 * a file whose content nobody has looked at.
 */

/** Where a bundle comes from. `file` is the default — whoever says nothing gets the latch. */
export type ImportOrigin = 'file' | 'factory';

/**
 * `oauth2_user` (ADR 0442): a connector with a connected account arrives **without** a connection — the
 * renewal token never travels along. It is created inactive until an admin has connected and enabled it.
 */
export type ImportDeactivationReason =
  | 'js_code'
  | 'private_hosts'
  | 'instance_secret'
  | 'oauth2_user'
  | 'operations'
  | 'unknown_icon'
  // A row rule (ADR 0630): the installation has no separate database roles — the table arrives open.
  | 'no_role_separation'
  // The operator's opt-in for agent access over MCP (ADR 0635): it belongs to the instance, not to
  // the file — the new app arrives with it switched off.
  | 'agent_opt_in'
  // A sample row of a template that breaks a rule of its table (ADR 0635): left out, not created.
  | 'breaks_rule'
  // A sample row whose key an earlier row of the template already has (ADR 0638): the first one stays.
  | 'duplicate_key'
  // A value of the sample data that does not fit its table (ADR 0638): the row arrives without it —
  // the table has no such field, or its field rule does not accept the value.
  | 'unknown_field'
  | 'invalid_value';

/**
 * `page_icon` (ADR 0496): a page with an unknown menu icon arrives **without** an icon — a name that
 * no icon set knows shows nothing in the menu. `name` is the address of the page, `icon` the name.
 */
export interface ImportDeactivation {
  kind:
    | 'js_function'
    | 'http_connector'
    | 'sql_connector'
    | 'page_icon'
    | 'row_rule'
    | 'agent_tools'
    | 'sample_row'
    | 'sample_value';
  name: string;
  reasons: ImportDeactivationReason[];
  icon?: string;
  /** `sample_row`: what the table said (the rule's message); `sample_value`: what the field rule said. */
  detail?: string;
  /** `sample_value`: in how many rows the value was dropped, and one of them. */
  count?: number;
  example?: string;
}

const SECRET_MARKER_RE = /\$\{secret:([^}]+)\}/g;

/** All secret references of a connector: `secret_ref` and every `${secret:…}` in the config. */
export function secretRefsOf(secretRef: string | null | undefined, config: unknown): string[] {
  const refs: string[] = [];
  if (secretRef) refs.push(secretRef);
  const text = JSON.stringify(config ?? {});
  for (const m of text.matchAll(SECRET_MARKER_RE)) refs.push(m[1]!.trim());
  return refs;
}

/**
 * Does the secret lie outside the imported app? `env:` (and the bare legacy reference) always —
 * the environment belongs to the instance. `db:` exactly if there is a **global** key of this
 * name: only there does the resolution fall back for an app without a key of its own.
 */
export function isInstanceSecret(ref: string, globalSecretKeys: ReadonlySet<string>): boolean {
  const { provider, key } = parseSecretRef(ref);
  if (provider === 'env') return true;
  return globalSecretKeys.has(key);
}

function usesInstanceSecret(
  secretRef: string | null | undefined,
  config: unknown,
  globalSecretKeys: ReadonlySet<string>
): boolean {
  return secretRefsOf(secretRef, config).some((r) => isInstanceSecret(r, globalSecretKeys));
}

/**
 * The token URL of an OAuth2 auth (`oauth2_client`, ADR 0435) — the **second** target of a
 * connector to which a secret goes: the client secret does not travel to the base URL,
 * but there. The preview therefore names it next to the base URL; the rules for “inactive”
 * apply anyway, because `clientSecretRef` is a `${secret:…}` in the config.
 */
export function tokenUrlOf(config: unknown): string | undefined {
  const auth = (
    config as {
      auth?: { kind?: unknown; tokenUrl?: unknown; clientSecretRef?: unknown };
    } | null
  )?.auth;
  if (typeof auth?.tokenUrl !== 'string') return undefined;
  if (auth.kind === 'oauth2_client') return auth.tokenUrl;
  // A public client (ADR 0442) sends no secret — “secret goes to …” would be wrong (K9).
  return auth.kind === 'oauth2_user' && typeof auth.clientSecretRef === 'string'
    ? auth.tokenUrl
    : undefined;
}

/** Token URL of a public client and issuer — for the import preview (N8). */
function oauth2UserVorschau(config: unknown): { publicTokenUrl?: string; issuer?: string } {
  const auth = (
    config as {
      auth?: { kind?: unknown; tokenUrl?: unknown; clientSecretRef?: unknown; issuer?: unknown };
    } | null
  )?.auth;
  if (auth?.kind !== 'oauth2_user') return {};
  return {
    ...(typeof auth.tokenUrl === 'string' && typeof auth.clientSecretRef !== 'string'
      ? { publicTokenUrl: auth.tokenUrl }
      : {}),
    ...(typeof auth.issuer === 'string' ? { issuer: auth.issuer } : {}),
  };
}

/**
 * The revocation URL of a connected account (ADR 0442) — renewal token and client secret go there
 * on disconnecting; preview and follow-up question name it (finding H1).
 */
export function revocationUrlOf(config: unknown): string | undefined {
  const auth = (config as { auth?: { kind?: unknown; revocationUrl?: unknown } } | null)?.auth;
  return auth?.kind === 'oauth2_user' && typeof auth.revocationUrl === 'string'
    ? auth.revocationUrl
    : undefined;
}

/**
 * The authorization URL of a connected account (`oauth2_user`, ADR 0442) — where the admin's browser
 * goes when connecting. The preview names it next to base and token URL.
 */
export function authorizeUrlOf(config: unknown): string | undefined {
  const auth = (config as { auth?: { kind?: unknown; authorizeUrl?: unknown } } | null)?.auth;
  return auth?.kind === 'oauth2_user' && typeof auth.authorizeUrl === 'string'
    ? auth.authorizeUrl
    : undefined;
}

function privateHostsOf(config: unknown): string[] {
  const hosts = (config as { allowPrivateHosts?: unknown } | null)?.allowPrivateHosts;
  return Array.isArray(hosts) ? hosts.filter((h): h is string => typeof h === 'string') : [];
}

/**
 * What is deactivated when importing a bundle of this origin. Pure — the same calculation carries
 * the import **and** the preview, so that the preview never promises anything other than the import does.
 * Objects that the bundle brings along inactive anyway do not appear: there is nothing to switch off.
 */
/** Does the connector carry operations or default headers? (Reason `operations`, N1.) */
function operationenOderKopfzeilen(config: unknown): boolean {
  const c = (config ?? {}) as { operations?: unknown; defaultHeaders?: unknown };
  const ops = Array.isArray(c.operations) ? c.operations.length : 0;
  const kopf =
    c.defaultHeaders && typeof c.defaultHeaders === 'object'
      ? Object.keys(c.defaultHeaders).length
      : 0;
  return ops > 0 || kopf > 0;
}

/**
 * Why an HTTP connector from a file arrives **inactive** — one calculation for the bundle (above) and
 * the connector template (ADR 0447: a template is a special case of the import, with no way around it).
 */
export function httpConnectorDeactivationReasons(
  c: { config: unknown; secret_ref?: string | null | undefined },
  globalSecretKeys: ReadonlySet<string>
): ImportDeactivationReason[] {
  const reasons: ImportDeactivationReason[] = [];
  if (privateHostsOf(c.config).length > 0) reasons.push('private_hosts');
  if (authorizeUrlOf(c.config) !== undefined) reasons.push('oauth2_user');
  if (usesInstanceSecret(c.secret_ref, c.config, globalSecretKeys)) {
    reasons.push('instance_secret');
  }
  // Second round N1: what a connector **does** has been entered by the author of the bundle — the effect
  // of each operation (“reads”) and the headers that go out with every fetch. The rule is
  // deliberately narrow and simple: every connector with operations or default headers arrives inactive;
  // enabling shows the follow-up question with everything. Even a “GET, reads” is only a statement
  // (`GET /admin/purge` exists), and a page sends it on every call.
  if (operationenOderKopfzeilen(c.config)) reasons.push('operations');
  return reasons;
}

/** The variable with which the operator opens an app to agents over MCP (`mcp/opt-in.ts`). */
export const AGENT_TOOLS_VARIABLE = 'AGENT_TOOLS_ENABLED';

/** Does the bundle carry the agent opt-in switched on? Same reading as the opt-in check: `true`. */
export function agentenFreigabeAn(bundle: Pick<AppBundle, 'variables'>): boolean {
  return (bundle.variables ?? []).some(
    (v) => v.key === AGENT_TOOLS_VARIABLE && String(v.value) === 'true'
  );
}

export function planImportDeactivations(
  bundle: AppBundle,
  origin: ImportOrigin,
  globalSecretKeys: ReadonlySet<string>
): ImportDeactivation[] {
  if (origin === 'factory') return [];
  const out: ImportDeactivation[] = [];

  for (const fn of bundle.jsFunctions ?? []) {
    if (fn.isActive === false) continue;
    out.push({ kind: 'js_function', name: fn.name, reasons: ['js_code'] });
  }

  for (const c of bundle.httpConnectors ?? []) {
    if (c.is_active === false) continue;
    const reasons = httpConnectorDeactivationReasons(c, globalSecretKeys);
    if (reasons.length > 0) out.push({ kind: 'http_connector', name: c.name, reasons });
  }

  for (const c of bundle.connectors ?? []) {
    const ref = c.secret_ref ?? c.secret_env_key ?? null;
    if (usesInstanceSecret(ref, c.config, globalSecretKeys)) {
      out.push({ kind: 'sql_connector', name: c.name, reasons: ['instance_secret'] });
    }
  }

  // Agent access over MCP (`AGENT_TOOLS_ENABLED`, ADR 0635) is the operator's decision per app on
  // this instance. A file that carries it switched on would open the new app to every agent with
  // access — it arrives switched off and is reported.
  if (agentenFreigabeAn(bundle)) {
    out.push({ kind: 'agent_tools', name: AGENT_TOOLS_VARIABLE, reasons: ['agent_opt_in'] });
  }

  // Unknown menu icons (ADR 0496): reported and created without an icon (`ohneUnbekannteSeitenIcons`),
  // instead of silently adopting a name that shows nothing.
  for (const p of bundle.pages) {
    const icon = seitenIcon(p.meta);
    if (icon !== '' && !isKnownIcon(icon)) {
      out.push({ kind: 'page_icon', name: p.slug, reasons: ['unknown_icon'], icon });
    }
  }
  return out;
}

// ── Preview ────────────────────────────────────────────────────────────────────────────────

export interface ImportPreviewStep {
  action: string;
  type: string;
  /** Target, as far as the bundle names it: address, recipient or connector name. */
  target: string;
  usesInstanceSecret: boolean;
}

export interface ImportPreview {
  application: { slug: string; name: string };
  pages: Array<{ slug: string; title: string }>;
  actionCount: number;
  /** Steps that act outward (the same set as the approval note, S-08). */
  externalSteps: ImportPreviewStep[];
  connectors: Array<{
    kind: 'sql' | 'http';
    name: string;
    target: string;
    /** OAuth2 only: where the client secret goes (ADR 0435). */
    tokenUrl?: string;
    /** `oauth2_user` only: where the browser goes when connecting (ADR 0442). */
    authorizeUrl?: string;
    /** `oauth2_user` only: where renewal token and secret go when disconnecting (ADR 0442). */
    revocationUrl?: string;
    /** `oauth2_user` without a secret only: the token URL — no secret goes there (N8). */
    publicTokenUrl?: string;
    /** `oauth2_user` only: the expected issuer, if declared (N8). */
    issuer?: string;
    privateHosts: string[];
    usesInstanceSecret: boolean;
    /**
     * HTTP only (second round N1): every operation as it arrives — **without** read confirmation, which
     * never travels. The UI shows it in the same short form as the follow-up question on enabling.
     */
    operations?: Array<Record<string, unknown>>;
    /** HTTP only: default headers with value (a secret appears there only as a reference). */
    defaultHeaders?: Record<string, string>;
  }>;
  /**
   * Data sources that send via **POST** on every page call (N1): free `api` sources with
   * `method: POST` and sources on a POST operation (which after the import sends only once a
   * human has confirmed the operation here as reading).
   */
  postSources: Array<{ ort: string; name: string; connector?: string; operation?: string }>;
  jsFunctions: string[];
  stylesheetCount: number;
  /**
   * The first invalid webhook declaration — the import would fail on it; the preview says so
   * in advance, with the same place of use (ADR 0441, final round).
   */
  webhookFehler?: WebhookFundstelle;
  /** Invalid auth with a connected account — the import would be rejected (ADR 0442). */
  kontoFehler?: KontoFundstelle;
  /** A connector that the schema rejects — the import would be rejected (acceptance M-a). */
  connectorFehler?: ConnectorFundstelle;
  /**
   * Actions whose webhook requires a signature (ADR 0441): the bundle carries only the reference to
   * the secret, never the value, and no webhook token. Until the secret is created and a token
   * generated, the action accepts no delivery — the preview says so in advance.
   */
  webhookSignatures: Array<{
    action: string;
    method: string;
    secretRef: string;
    usesInstanceSecret: boolean;
  }>;
  /** What the import stores deactivated — the same calculation as the import itself. */
  deactivations: ImportDeactivation[];
}

/** Operations (without `readConfirmed`) and default headers of an HTTP connector for the preview. */
function operationenVorschau(config: unknown): {
  operations?: Array<Record<string, unknown>>;
  defaultHeaders?: Record<string, string>;
} {
  const c = (config ?? {}) as { operations?: unknown; defaultHeaders?: unknown };
  const out: {
    operations?: Array<Record<string, unknown>>;
    defaultHeaders?: Record<string, string>;
  } = {};
  if (Array.isArray(c.operations) && c.operations.length > 0)
    out.operations = (c.operations as unknown[])
      .filter((o): o is Record<string, unknown> => !!o && typeof o === 'object')
      .map((o) => {
        const rest = { ...o };
        delete rest['readConfirmed'];
        return rest;
      });
  if (c.defaultHeaders && typeof c.defaultHeaders === 'object') {
    const kopf = Object.fromEntries(
      Object.entries(c.defaultHeaders as Record<string, unknown>).map(([k, v]) => [k, String(v)])
    );
    if (Object.keys(kopf).length > 0) out.defaultHeaders = kopf;
  }
  return out;
}

/**
 * A recommendation for fetching on a schedule (`pollHint`) from a **foreign** source is called “according to the file” (ADR 0447
 * N3): template from a file or a skill, a bundle from a file, a foreign version — on creation
 * **and** already in the preview before it (ADR 0449, leftovers K5/K6). An own state, a factory bundle
 * and a factory template do not carry the marking.
 */
export function mitLautDatei<T>(config: T): T {
  const c = config as { operations?: unknown } | null;
  if (!c || typeof c !== 'object' || !Array.isArray(c.operations)) return config;
  return {
    ...(c as object),
    operations: (c.operations as unknown[]).map((o) =>
      o && typeof o === 'object' && (o as Record<string, unknown>)['pollHint']
        ? { ...(o as Record<string, unknown>), pollHintLautDatei: true }
        : o
    ),
  } as T;
}

/** An HTTP connector in the preview — for the bundle and the connector template (ADR 0447). */
export function httpConnectorVorschau(
  c: { name: string; config: Record<string, unknown>; secret_ref?: string | null | undefined },
  globalSecretKeys: ReadonlySet<string>
): ImportPreview['connectors'][number] {
  return {
    kind: 'http' as const,
    name: c.name,
    target: typeof c.config['baseUrl'] === 'string' ? c.config['baseUrl'] : '',
    ...(tokenUrlOf(c.config) !== undefined ? { tokenUrl: tokenUrlOf(c.config)! } : {}),
    ...(authorizeUrlOf(c.config) !== undefined ? { authorizeUrl: authorizeUrlOf(c.config)! } : {}),
    ...(revocationUrlOf(c.config) !== undefined
      ? { revocationUrl: revocationUrlOf(c.config)! }
      : {}),
    ...oauth2UserVorschau(c.config),
    privateHosts: privateHostsOf(c.config),
    usesInstanceSecret: usesInstanceSecret(c.secret_ref, c.config, globalSecretKeys),
    ...operationenVorschau(c.config),
  };
}

/** The data sources of a bundle that send via POST — pages, fragments, reports (N1). */
function postQuellen(bundle: AppBundle): ImportPreview['postSources'] {
  const methodeVon = (connector: string, operation: string): string | undefined => {
    const c = (bundle.httpConnectors ?? []).find((x) => x.name === connector);
    const ops = (c?.config as { operations?: Array<{ key?: unknown; method?: unknown }> })
      ?.operations;
    const op = Array.isArray(ops) ? ops.find((o) => o.key === operation) : undefined;
    return typeof op?.method === 'string' ? op.method : undefined;
  };
  const out: ImportPreview['postSources'] = [];
  const sieh = (ort: string, name: string, wert: unknown) => {
    for (const ds of findApiSources(wert)) {
      const connector =
        typeof ds['_httpConnectorName'] === 'string' ? ds['_httpConnectorName'] : undefined;
      if (typeof ds['operation'] === 'string') {
        if (connector && methodeVon(connector, ds['operation']) === 'POST')
          out.push({ ort, name, connector, operation: ds['operation'] });
      } else if (ds['method'] === 'POST') {
        out.push({ ort, name, ...(connector ? { connector } : {}) });
      }
    }
  };
  for (const p of bundle.pages ?? [])
    for (const e of (p.elements ?? []) as Array<Record<string, unknown>>)
      sieh(p.slug, String(e['ref_name'] ?? e['element_type'] ?? 'element'), [
        e['data_source'],
        e['config'],
      ]);
  for (const f of bundle.fragments ?? []) sieh('fragment', f.name, f.config);
  for (const r of bundle.reports ?? []) sieh('report', r.name, r.config);
  return out;
}

function stepsOf(config: Record<string, unknown>): Record<string, unknown>[] {
  const raw = Array.isArray(config['nodes'])
    ? config['nodes']
    : Array.isArray(config['steps'])
      ? config['steps']
      : [];
  return (raw as unknown[]).filter(
    (s): s is Record<string, unknown> => !!s && typeof s === 'object'
  );
}

function stepTarget(step: Record<string, unknown>): string {
  const cfg = { ...((step['config'] as Record<string, unknown> | undefined) ?? {}), ...step };
  // `connector_call` (ADR 0440): connector and operation — “jira · vorgang_anlegen”.
  if (typeof cfg['_httpConnectorName'] === 'string' && typeof cfg['operation'] === 'string') {
    return `${String(cfg['_httpConnectorName'])} · ${String(cfg['operation'])}`;
  }
  for (const key of ['url', 'to', '_httpConnectorName', 'step']) {
    if (typeof cfg[key] === 'string' && cfg[key]) return String(cfg[key]);
  }
  return '';
}

function sqlTarget(config: Record<string, unknown>): string {
  const host = typeof config['host'] === 'string' ? config['host'] : '';
  const db = typeof config['database'] === 'string' ? config['database'] : '';
  return [host, db].filter(Boolean).join(' / ');
}

/**
 * What a bundle brings along — for the confirmation **before** the import. Reads only the bundle and the
 * names of the global secrets; nothing is created.
 */
export function buildImportPreview(
  bundle: AppBundle,
  origin: ImportOrigin,
  globalSecretKeys: ReadonlySet<string>,
  locale?: string
): ImportPreview {
  const webhookFehler = ungueltigeWebhookDeklaration(bundle);
  const kontoFehler = ungueltigeKontoDeklaration(bundle);
  const connectorFehler = kontoFehler ? null : ungueltigeConnectorKonfiguration(bundle);
  const externalSteps: ImportPreviewStep[] = [];
  const actions = [
    ...(bundle.actions ?? []).map((a) => ({ name: a.name, config: a.config })),
    // Actions in fragments are materialized on import — they belong in the same list.
    ...(bundle.fragments ?? []).flatMap((f) => {
      const fa = (f.config as { actions?: Array<{ name?: string; config?: unknown }> }).actions;
      return (Array.isArray(fa) ? fa : []).map((a) => ({
        name: `${f.name}::${a.name ?? ''}`,
        config: (a.config ?? {}) as Record<string, unknown>,
      }));
    }),
  ];
  const webhookSignatures: ImportPreview['webhookSignatures'] = [];
  for (const a of actions) {
    const sig = (a.config['webhook'] as { signature?: Record<string, unknown> } | undefined)
      ?.signature;
    if (sig && typeof sig === 'object') {
      const secretRef = typeof sig['secretRef'] === 'string' ? sig['secretRef'] : '';
      webhookSignatures.push({
        action: a.name,
        method: typeof sig['method'] === 'string' ? sig['method'] : '',
        secretRef,
        // For information only: the secret checks incoming signatures and never leaves the instance
        // — unlike with a connector, an instance secret here is no reason to switch off.
        usesInstanceSecret: usesInstanceSecret(null, { secretRef }, globalSecretKeys),
      });
    }
    for (const step of stepsOf(a.config)) {
      const type = typeof step['type'] === 'string' ? step['type'] : '';
      if (!WRITING_STEPS.has(type)) continue;
      externalSteps.push({
        action: a.name,
        type,
        target: stepTarget(step),
        usesInstanceSecret: usesInstanceSecret(null, step, globalSecretKeys),
      });
    }
  }

  return {
    application: { slug: bundle.application.slug, name: bundle.application.name },
    pages: bundle.pages.map((p) => ({
      slug: p.slug,
      title: localizedText(p.meta?.['title'], locale) || p.slug,
    })),
    actionCount: actions.length,
    externalSteps,
    connectors: [
      ...(bundle.connectors ?? []).map((c) => ({
        kind: 'sql' as const,
        name: c.name,
        target: sqlTarget(c.config),
        privateHosts: [],
        usesInstanceSecret: usesInstanceSecret(
          c.secret_ref ?? c.secret_env_key ?? null,
          c.config,
          globalSecretKeys
        ),
      })),
      // From a file: fetch recommendations already here “according to the file” (ADR 0449, K5).
      ...(bundle.httpConnectors ?? []).map((c) =>
        httpConnectorVorschau(
          origin === 'factory' ? c : { ...c, config: mitLautDatei(c.config) },
          globalSecretKeys
        )
      ),
    ],
    postSources: postQuellen(bundle),
    jsFunctions: (bundle.jsFunctions ?? []).map((f) => f.name),
    stylesheetCount: (bundle.stylesheets ?? []).length,
    webhookSignatures,
    ...(webhookFehler ? { webhookFehler } : {}),
    ...(kontoFehler ? { kontoFehler } : {}),
    ...(connectorFehler ? { connectorFehler } : {}),
    deactivations: planImportDeactivations(bundle, origin, globalSecretKeys),
  };
}

/**
 * The first invalid webhook declaration of a bundle (ADR 0441, addendum M1) — as a place of use
 * “action, path, message”, otherwise `null`. The import creates nothing invalid: such an action
 * would accept no delivery, and nobody would know why. Checked as when saving in the editor.
 */
export interface WebhookFundstelle {
  /** Name of the action (in fragments `<fragment>::<aktion>`). */
  action: string;
  /** Path within `config.webhook` — the UI translates it into the field (`feldSchluessel`). */
  path: Array<string | number>;
}

/** The place of use as a German sentence for the import message — without the English schema message. */
export function fundstelleText(f: WebhookFundstelle): string {
  return `Action "${f.action}": ${['webhook', ...f.path].join('.')} is invalid`;
}

/** An invalid auth with a connected account in a bundle (ADR 0442): connector + path. */
export interface KontoFundstelle {
  connector: string;
  path: Array<string | number>;
}

/**
 * The first invalid `oauth2_user` declaration of a bundle — checked as when saving
 * (`httpConnectorConfigSchema`, e.g. the revocation URL on the origin of the token URL).
 * Otherwise a connector would arise that nobody can connect.
 */
export function ungueltigeKontoDeklaration(bundle: AppBundle): KontoFundstelle | null {
  for (const c of bundle.httpConnectors ?? []) {
    const auth = (c.config as { auth?: { kind?: unknown } } | null)?.auth;
    if (auth?.kind !== 'oauth2_user') continue;
    const geprueft = httpConnectorConfigSchema.safeParse(c.config);
    if (geprueft.success) continue;
    return { connector: c.name, path: geprueft.error.issues[0]?.path ?? [] };
  }
  return null;
}

/** A connector of a bundle that the schema rejects: name, path, English message, code. */
export interface ConnectorFundstelle {
  connector: string;
  path: Array<string | number>;
  message: string;
  code?: string;
}

/**
 * The first HTTP connector of a bundle that `httpConnectorConfigSchema` rejects (acceptance M-a of the
 * final round): a method overrider in `defaultHeaders` otherwise arrived, could be enabled
 * and then dropped out on every fetch with “invalid descriptor”.
 */
export function ungueltigeConnectorKonfigurationen(bundle: AppBundle): ConnectorFundstelle[] {
  const out: ConnectorFundstelle[] = [];
  for (const c of bundle.httpConnectors ?? []) {
    const geprueft = httpConnectorConfigSchema.safeParse(c.config);
    if (geprueft.success) continue;
    const issue = geprueft.error.issues[0];
    const code = (issue as { params?: { code?: unknown } } | undefined)?.params?.code;
    out.push({
      connector: c.name,
      path: issue?.path ?? [],
      message: issue?.message ?? 'invalid',
      ...(typeof code === 'string' ? { code } : {}),
    });
  }
  return out;
}

/** The first invalid connector of a bundle (for the preview). */
export function ungueltigeConnectorKonfiguration(bundle: AppBundle): ConnectorFundstelle | null {
  return ungueltigeConnectorKonfigurationen(bundle)[0] ?? null;
}

export function ungueltigeWebhookDeklaration(bundle: AppBundle): WebhookFundstelle | null {
  const aktionen = [
    ...(bundle.actions ?? []).map((a) => ({ name: a.name, config: a.config as unknown })),
    ...(bundle.fragments ?? []).flatMap((f) => {
      const fa = (f.config as { actions?: Array<{ name?: string; config?: unknown }> }).actions;
      return (Array.isArray(fa) ? fa : []).map((a) => ({
        name: `${f.name}::${a.name ?? ''}`,
        config: a.config,
      }));
    }),
  ];
  for (const a of aktionen) {
    const webhook =
      a.config && typeof a.config === 'object'
        ? (a.config as Record<string, unknown>)['webhook']
        : undefined;
    // `null` means “no declaration” like a missing key (ADR 0441, final round).
    if (webhook === undefined || webhook === null) continue;
    const geprueft = actionWebhookSchema.safeParse(webhook);
    if (geprueft.success) continue;
    return { action: a.name, path: geprueft.error.issues[0]?.path ?? [] };
  }
  return null;
}
