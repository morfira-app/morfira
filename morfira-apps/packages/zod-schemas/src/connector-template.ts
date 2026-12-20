import { z } from 'zod';

import { connectorOperationSchema } from './connector-operation.js';
import { httpConnectorConfigSchema, type HttpConnectorConfig } from './http-connector.js';
import { hatSteuerzeichen, ohneSteuerzeichen } from './methoden-ueberschreiber.js';

/**
 * **Connector template** (ADR 0447): **one** HTTP connector as a
 * file — descriptor with operations, without secrets, with placeholders for what the operator
 * enters (references to secrets, tenant, parts of the base address), plus information for humans:
 * what it is, what has to be set up at the provider, where it comes from and whether it was checked against the service.
 *
 * The same file is the export of an existing connector, the import in the Administration, the
 * factory template (`apps/backend/src/services/http-connectors/vorlagen/werk/*.json`) and — later —
 * the content of the `http-connector` skill seam (phase 7b). A template always creates **inactive**
 * and without confirmations; the rules are those of the file import (ADR 0174, ADR 0444 § 10).
 *
 * **Placeholders** are called `{{key}}` — deliberately not `${…}` (that is a runtime token) and not
 * `{…}` (that is a path parameter of an operation). They are replaced **on creation**, never at
 * runtime: the origin of every address then stands literally in the connector.
 */

export const CONNECTOR_TEMPLATE_FORMAT = 'morfira-connector-template';
export const CONNECTOR_TEMPLATE_VERSION = 1;

/** Identifier of a template: lowercase, with hyphen (`jira-cloud`). */
const TEMPLATE_KEY_RE = /^[a-z][a-z0-9-]{1,63}$/;
/** Key of a placeholder (`{{site}}`, `{{client_secret}}`). */
const PLACEHOLDER_KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;
/** A placeholder in a text of the template. */
const PLACEHOLDER_RE = /\{\{([^{}]*)\}\}/g;
/** A secret name (like `createSecretSchema`). */
const SECRET_KEY_RE = /^[A-Za-z0-9_.-]{1,100}$/;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/**
 * Forms of a text placeholder — a fixed list instead of a free regular expression: a
 * template from a foreign source would otherwise bring a pattern that the server would run against every input
 * (catastrophic backtracking).
 */
export const CONNECTOR_TEMPLATE_TEXT_FORMATS = [
  /** A DNS label: `meinefirma` in `https://meinefirma.atlassian.net`. */
  'dns-label',
  /** A GUID (client identifier at Microsoft). */
  'guid',
  /** A Microsoft tenant: GUID or domain (`contoso.onmicrosoft.com`). */
  'tenant',
  /** An email address. */
  'email',
  /** A path segment: letters, digits, `._~@+-`. */
  'segment',
  /** A whole host name (`api.example.com`) — only if the placeholder is the **whole** host. */
  'hostname',
  /** The scope of a login (space-separated). */
  'scope',
  /** Free text without space and control characters. */
  'text',
] as const;
export type ConnectorTemplateTextFormat = (typeof CONNECTOR_TEMPLATE_TEXT_FORMATS)[number];

const FORMAT_RE: Record<ConnectorTemplateTextFormat, RegExp> = {
  'dns-label': /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i,
  guid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  tenant:
    /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+)$/i,
  email: /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/,
  segment: /^[A-Za-z0-9._~@+-]{1,200}$/,
  // No IP literal (N4): the last segment carries a letter — `127.0.0.1`, `169.254.169.254`
  // fall through; a host name has at least two segments (`localhost` as well).
  hostname:
    /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+(?=[a-z0-9-]*[a-z])[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i,
  // Scope of a login: space-separated values (`offline_access api://x/.default`).
  scope: /^[A-Za-z0-9 ._:/~-]{1,500}$/,
  // Control and bidi characters never belong in a value that lands literally in an address.
  // eslint-disable-next-line no-control-regex
  text: /^[^\s\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]{1,200}$/,
};

export const connectorTemplatePlaceholderSchema = z
  .object({
    key: z.string().regex(PLACEHOLDER_KEY_RE, 'placeholder key: lower-case, digits, underscore'),
    label: z.string().min(1).max(120),
    description: z.string().max(1000).optional(),
    /**
     * `secret`: the **name** of a secret (Connections › Secrets) — inserted as
     * `${secret:db:<name>}`; the value never stands in the template or connector. `text`: a value that goes
     * literally into the connector (tenant, site, client identifier).
     */
    kind: z.enum(['text', 'secret']),
    /** `text` only: the permitted form. */
    format: z.enum(CONNECTOR_TEMPLATE_TEXT_FORMATS).optional(),
    /** Example — for `secret` the suggested name of the secret. */
    example: z.string().min(1).max(200),
  })
  .strict()
  .superRefine((p, ctx) => {
    if (p.kind === 'text' && !p.format)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['format'],
        message: 'a text placeholder needs a format',
        params: { code: 'placeholderFormat' },
      });
    if (p.kind === 'secret' && p.format)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['format'],
        message: 'a secret placeholder has no format — its value is the name of a secret',
        params: { code: 'placeholderFormat' },
      });
  });
export type ConnectorTemplatePlaceholder = z.infer<typeof connectorTemplatePlaceholderSchema>;

/**
 * Test bench: **unchecked against the service** (written from public documentation) or
 * **checked on …** against a named service. A file from a foreign source merely claims this — the
 * UI names the origin next to it.
 */
export const connectorTemplateVerificationSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('unverified'), note: z.string().max(1000).optional() }).strict(),
  z
    .object({
      status: z.literal('verified'),
      on: z.string().regex(DATE_RE, 'date YYYY-MM-DD'),
      against: z.string().min(1).max(300),
      note: z.string().max(1000).optional(),
    })
    .strict(),
]);
export type ConnectorTemplateVerification = z.infer<typeof connectorTemplateVerificationSchema>;

const httpsUrl = z
  .string()
  .max(1000)
  .refine((v) => /^https:\/\/[^\s]+$/.test(v), 'an https address');

export const connectorTemplateSourceSchema = z
  .object({
    title: z.string().min(1).max(300),
    url: httpsUrl,
    /** State of the source, if it names one. */
    note: z.string().max(500).optional(),
  })
  .strict();

/** A login type to choose from — a template with variants carries no `connector.config.auth`. */
export const connectorTemplateAuthVariantSchema = z
  .object({
    key: z.string().regex(PLACEHOLDER_KEY_RE),
    label: z.string().min(1).max(120),
    description: z.string().max(1000).optional(),
    auth: z.record(z.unknown()),
  })
  .strict();

/** Origin of an operation in the template: source and, where needed, a note (contradictions, limits). */
export const connectorTemplateOperationNoteSchema = z
  .object({
    source: httpsUrl,
    note: z.string().max(2000).optional(),
  })
  .strict();

export const connectorTemplateSchema = z
  .object({
    format: z.literal(CONNECTOR_TEMPLATE_FORMAT),
    formatVersion: z.literal(CONNECTOR_TEMPLATE_VERSION),
    key: z.string().regex(TEMPLATE_KEY_RE, 'template key: lower-case letters, digits, hyphen'),
    title: z.string().min(1).max(160),
    /** One line for the selection. */
    summary: z.string().min(1).max(400),
    description: z.string().max(4000).optional(),
    provider: z.string().max(120).optional(),
    tags: z.array(z.string().min(1).max(40)).max(20).optional(),
    /** State of the template (tag). */
    stand: z.string().regex(DATE_RE, 'date YYYY-MM-DD'),
    verification: connectorTemplateVerificationSchema,
    sources: z.array(connectorTemplateSourceSchema).max(40).default([]),
    /** What has to be set up at the provider — steps in sentences. */
    setup: z.array(z.string().min(1).max(1500)).max(30).default([]),
    /** What the template explicitly cannot do. */
    limits: z.array(z.string().min(1).max(1500)).max(30).default([]),
    /** Reference to the operator documentation (help path or file in the repo). */
    docs: z.string().max(300).optional(),
    /** Language of the texts (title, setup, limits …) — the UI says so if it speaks a different one. */
    language: z.enum(['de', 'en']).default('de'),
    placeholders: z.array(connectorTemplatePlaceholderSchema).max(20).default([]),
    authVariants: z.array(connectorTemplateAuthVariantSchema).min(1).max(5).optional(),
    connector: z
      .object({
        name: z.string().min(1).max(100),
        config: z.record(z.unknown()),
      })
      .strict(),
    operationNotes: z.record(connectorTemplateOperationNoteSchema).optional(),
  })
  .strict()
  .superRefine((t, ctx) => {
    for (const b of templateBefunde(t))
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: b.path,
        message: b.message,
        params: { code: b.code, ...(b.placeholder ? { placeholder: b.placeholder } : {}) },
      });
  });
export type ConnectorTemplate = z.infer<typeof connectorTemplateSchema>;
export type ConnectorTemplateInput = z.input<typeof connectorTemplateSchema>;

// ── Where placeholders may stand ──────────────────────────────────────────────────────────────

/** How a field reads a placeholder: as part of an address, as a value or as a secret reference. */
type FeldArt = 'url' | 'path' | 'value' | 'secret';

/**
 * The fields in which a placeholder may stand — and nowhere else. Operations never carry one:
 * what comes in at runtime comes via parameters with type and encoding (ADR 0439).
 */
const CONFIG_FELDER: Record<string, FeldArt> = {
  baseUrl: 'url',
  'test.path': 'path',
};
const AUTH_FELDER: Record<string, FeldArt> = {
  tokenUrl: 'url',
  authorizeUrl: 'url',
  revocationUrl: 'url',
  issuer: 'url',
  clientIdRef: 'value',
  userRef: 'value',
  scope: 'value',
  clientSecretRef: 'secret',
  passwordRef: 'secret',
  tokenRef: 'secret',
  valueRef: 'secret',
};

/** Fields that carry only a secret reference — in a template **exactly** one secret placeholder. */
const NUR_GEHEIMNIS = Object.entries(AUTH_FELDER)
  .filter(([, a]) => a === 'secret')
  .map(([k]) => k);

export interface ConnectorTemplateBefund {
  path: (string | number)[];
  code: string;
  message: string;
  placeholder?: string;
}

interface Fundstelle {
  /** Path of the field in the template (`connector.config.baseUrl`, `authVariants.0.auth.tokenUrl`). */
  path: (string | number)[];
  art: FeldArt | null;
  text: string;
}

/** Every string of a value with path. */
function alleTexte(v: unknown, path: (string | number)[], out: Fundstelle[]): void {
  if (typeof v === 'string') out.push({ path, art: null, text: v });
  else if (Array.isArray(v)) v.forEach((x, i) => alleTexte(x, [...path, i], out));
  else if (v !== null && typeof v === 'object')
    for (const [k, x] of Object.entries(v)) {
      // Keys count too: `{{x}}` as the name of a header would be a placeholder in the wrong place.
      if (k.includes('{{')) out.push({ path: [...path, k], art: null, text: k });
      alleTexte(x, [...path, k], out);
    }
}

/** The locations in a configuration together with the kind of field (or `null`: no placeholder there). */
function fundstellen(
  config: Record<string, unknown>,
  auth: unknown,
  basis: (string | number)[],
  authBasis: (string | number)[]
): Fundstelle[] {
  const out: Fundstelle[] = [];
  const { auth: _ohne, ...rest } = config;
  void _ohne;
  alleTexte(rest, basis, out);
  for (const f of out) {
    const rel = f.path.slice(basis.length).join('.');
    f.art = CONFIG_FELDER[rel] ?? null;
  }
  const authTexte: Fundstelle[] = [];
  alleTexte(auth, authBasis, authTexte);
  for (const f of authTexte) {
    const rel = f.path.slice(authBasis.length);
    f.art =
      rel.length === 1
        ? (AUTH_FELDER[String(rel[0])] ?? null)
        : rel.length === 2 && (rel[0] === 'tokenParams' || rel[0] === 'authorizeParams')
          ? 'value'
          : null;
  }
  return [...out, ...authTexte];
}

/** The placeholder keys in a text (also invalid spellings, so that they stand out). */
export function placeholderKeys(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER_RE)].map((m) => (m[1] ?? '').trim());
}

const PH = '\\{\\{[a-z][a-z0-9_]*\\}\\}';
/**
 * An address in a template, strict (correction round K1): `http(s)://`, a host made of letters,
 * digits, `-`, `.` and placeholders, optionally a port, optionally a path — no `user@`, no
 * spaces, no `scheme:` without `//`, no query, no fragment, no `${…}`. Only this makes clear which
 * part is the host, and after filling in, the expected host can be checked.
 */
const ADRESSE_RE = new RegExp(
  `^(https?)://((?:[A-Za-z0-9-]|${PH})+(?:\\.(?:[A-Za-z0-9-]|${PH})+)*)(?::(\\d{1,5}))?(/(?:[A-Za-z0-9._~!&'()*+,;=:@%/-]|${PH})*)?$`
);
/** The test path of a template: relative, without query and without `${…}`. */
const TEST_PFAD_RE = new RegExp(`^/(?:[A-Za-z0-9._~!&'()*+,;=:@%/-]|${PH})*$`);

/** Scheme, host template (with port) and length of the origin of an address template — `null` if it does not fit strictly. */
export function adressVorlage(
  text: string
): { scheme: string; host: string; ursprungLaenge: number } | null {
  const m = ADRESSE_RE.exec(text);
  if (!m) return null;
  const host = `${m[2]}${m[3] ? `:${m[3]}` : ''}`;
  return { scheme: m[1]!, host, ursprungLaenge: `${m[1]}://${host}`.length };
}

type Stelle = 'host' | 'wholehost' | 'path' | 'value';

/** Where a placeholder stands in an address: in the origin (host), as the whole host, or behind it? */
function stelleInAdresse(text: string, index: number): Stelle {
  const a = adressVorlage(text);
  // An address that does not fit strictly is rejected by templateBefunde anyway; then the stricter rule applies.
  if (!a) return 'host';
  if (index >= a.ursprungLaenge) return 'path';
  return /^\{\{[a-z][a-z0-9_]*\}\}(:\d{1,5})?$/.test(a.host) ? 'wholehost' : 'host';
}

/** The choice of login: variants or the one in the connector. */
function anmeldungen(t: {
  authVariants?: Array<{ key: string; auth: Record<string, unknown> }> | undefined;
  connector: { config: Record<string, unknown> };
}): Array<{ key: string | null; auth: unknown; path: (string | number)[] }> {
  if (t.authVariants && t.authVariants.length > 0)
    return t.authVariants.map((v, i) => ({
      key: v.key,
      auth: v.auth,
      path: ['authVariants', i, 'auth'],
    }));
  return [{ key: null, auth: t.connector.config['auth'], path: ['connector', 'config', 'auth'] }];
}

/** A host that a template would address (ADR 0449) — read from the address template, not guessed. */
export interface VorlagenRechner {
  /** `baseUrl`, `tokenUrl`, `authorizeUrl`, `revocationUrl`, `issuer`. */
  feld: string;
  /** Host including port as it stands in the template — placeholders remain (`{{site}}.atlassian.net`). */
  host: string;
  /** The whole host is a placeholder: which machine it becomes is entered only by the operator. */
  frei: boolean;
}

/**
 * The hosts of a template **not yet filled in** (base and every address of every login type) —
 * for the skill view and the follow-up question when activating a skill (ADR 0449). Read with the
 * strict address template (`adressVorlage`): what stands here is the part that the value of a
 * placeholder can no longer change (a DNS label in the host, ADR 0447 § 1) — except `frei`.
 */
export function vorlagenRechner(t: {
  authVariants?: Array<{ key: string; auth: Record<string, unknown> }> | undefined;
  connector: { config: Record<string, unknown> };
}): VorlagenRechner[] {
  const out: VorlagenRechner[] = [];
  const gesehen = new Set<string>();
  const nimm = (feld: string, text: unknown) => {
    if (typeof text !== 'string') return;
    const a = adressVorlage(text);
    if (!a || gesehen.has(`${feld}|${a.host}`)) return;
    gesehen.add(`${feld}|${a.host}`);
    out.push({ feld, host: a.host, frei: /^\{\{[a-z][a-z0-9_]*\}\}(:\d{1,5})?$/.test(a.host) });
  };
  nimm('baseUrl', t.connector.config['baseUrl']);
  for (const a of anmeldungen(t)) {
    const auth = a.auth as Record<string, unknown> | undefined;
    if (auth && typeof auth === 'object') for (const k of ADRESS_FELDER) nimm(k, auth[k]);
  }
  return out;
}

/** All rules that go beyond the form — one list, so that import and guard see everything at once. */
export function templateBefunde(t: {
  placeholders: ReadonlyArray<ConnectorTemplatePlaceholder>;
  authVariants?: Array<{ key: string; auth: Record<string, unknown> }> | undefined;
  connector: { name: string; config: Record<string, unknown> };
  operationNotes?: Record<string, unknown> | undefined;
}): ConnectorTemplateBefund[] {
  const out: ConnectorTemplateBefund[] = [];
  const b = (path: (string | number)[], code: string, message: string, placeholder?: string) =>
    out.push({ path, code, message, ...(placeholder ? { placeholder } : {}) });
  const config = t.connector.config;
  const deklariert = new Map(t.placeholders.map((p) => [p.key, p]));
  const seen = new Set<string>();
  for (const [i, p] of t.placeholders.entries()) {
    if (seen.has(p.key))
      b(['placeholders', i, 'key'], 'placeholderDuplicate', 'duplicate placeholder key', p.key);
    seen.add(p.key);
    if (p.kind === 'text' && p.format && !FORMAT_RE[p.format].test(p.example))
      b(
        ['placeholders', i, 'example'],
        'placeholderExample',
        'the example does not fit the format',
        p.key
      );
    if (p.kind === 'secret' && !SECRET_KEY_RE.test(p.example))
      b(
        ['placeholders', i, 'example'],
        'placeholderExample',
        'the example is not a secret name',
        p.key
      );
  }

  if (t.authVariants && config['auth'] !== undefined)
    b(
      ['connector', 'config', 'auth'],
      'authWithVariants',
      'with authVariants the connector carries no auth'
    );
  const variantKeys = new Set<string>();
  for (const [i, v] of (t.authVariants ?? []).entries()) {
    if (variantKeys.has(v.key))
      b(['authVariants', i, 'key'], 'variantDuplicate', 'duplicate variant key');
    variantKeys.add(v.key);
  }

  // No runtime tokens outside the operations (correction round B3): `${app.…}`, `${user.…}` etc. in
  // addresses, login or default headers would let an instance variable determine the host or the content
  // — and a client secret would go to a token address chosen by an app variable. In the
  // operations their own rule applies (only `${param.…}`, ADR 0439).
  const ohneOps: Record<string, unknown> = { ...config };
  delete ohneOps['operations'];
  const tokenTexte: Fundstelle[] = [];
  alleTexte(ohneOps, ['connector', 'config'], tokenTexte);
  for (const [i, v] of (t.authVariants ?? []).entries())
    alleTexte(v.auth, ['authVariants', i, 'auth'], tokenTexte);
  for (const f of tokenTexte)
    if (/\$\{/.test(f.text) && !/\$\{\s*secret:/i.test(f.text))
      b(f.path, 'runtimeToken', 'a template carries no ${…} outside its operations');

  // No control or bidi character in any text of the template (correction round K3): a
  // U+202E in the title reverses what a human reads in the selection.
  const alle: Fundstelle[] = [];
  alleTexte(t as unknown as Record<string, unknown>, [], alle);
  for (const f of alle)
    if (hatSteuerzeichen(f.text.replace(/[\n\t]/g, '')))
      b(f.path, 'controlChar', 'a text contains a control or bidi character');

  // No secret reference of the source instance and no read confirmation (it never travels, ADR 0444 § 10).
  const roh = JSON.stringify({ c: config, v: t.authVariants ?? [] });
  if (/\$\{\s*secret:/i.test(roh))
    b(
      ['connector', 'config'],
      'secretLiteral',
      'a template carries no ${secret:…} — use a secret placeholder'
    );
  const ops = Array.isArray(config['operations']) ? (config['operations'] as unknown[]) : [];
  ops.forEach((o, i) => {
    if (o && typeof o === 'object' && 'readConfirmed' in o)
      b(
        ['connector', 'config', 'operations', i, 'readConfirmed'],
        'readConfirmed',
        'a template carries no read confirmation — a human confirms on the instance'
      );
    if (o && typeof o === 'object' && 'pollHintLautDatei' in o)
      b(
        ['connector', 'config', 'operations', i, 'pollHintLautDatei'],
        'readConfirmed',
        'the origin of a recommendation is set by the instance, not by the file'
      );
    // No runtime token in labels, descriptions and presets (final round, like B3):
    // `${…}` belongs in an operation only in query/body templates and `itemTemplate`.
    if (o && typeof o === 'object') {
      const op = o as Record<string, unknown>;
      const texte: Array<[(string | number)[], unknown]> = [
        [['label'], op['label']],
        [['description'], op['description']],
        ...(
          (Array.isArray(op['params']) ? op['params'] : []) as Array<Record<string, unknown>>
        ).flatMap((p, j) =>
          ['label', 'description', 'default'].map(
            (f) => [['params', j, f], p?.[f]] as [(string | number)[], unknown]
          )
        ),
      ];
      for (const [pfad, wert] of texte) {
        const liste = Array.isArray(wert) ? wert : [wert];
        if (liste.some((x) => typeof x === 'string' && x.includes('${')))
          b(
            ['connector', 'config', 'operations', i, ...pfad],
            'runtimeToken',
            'a template carries no ${…} in labels, descriptions or defaults'
          );
      }
    }
  });
  const opKeys = new Set(
    ops
      .map((o) => (o && typeof o === 'object' ? (o as { key?: unknown }).key : undefined))
      .filter((k): k is string => typeof k === 'string')
  );
  for (const k of Object.keys(t.operationNotes ?? {}))
    if (!opKeys.has(k))
      b(
        ['operationNotes', k],
        'noteUnknownOperation',
        'note for an operation the template does not have'
      );

  // Placeholders: only at permitted fields, only declared ones, secret fields exactly one secret placeholder.
  const benutzt = new Set<string>();
  for (const a of anmeldungen(t)) {
    for (const f of fundstellen(config, a.auth, ['connector', 'config'], a.path)) {
      const keys = placeholderKeys(f.text);
      const feld = f.path[f.path.length - 1];
      if (f.art === 'url' && !adressVorlage(f.text))
        b(
          f.path,
          'urlTemplate',
          'an address in a template is http(s)://host[:port][/path] — no user@, query, spaces or ${…}'
        );
      if (f.art === 'path' && !TEST_PFAD_RE.test(f.text))
        b(f.path, 'urlTemplate', 'the test path is relative, without query or ${…}');
      if (f.art === 'secret' && typeof feld === 'string' && NUR_GEHEIMNIS.includes(feld)) {
        const m = /^\{\{([a-z][a-z0-9_]*)\}\}$/.exec(f.text);
        if (!m || deklariert.get(m[1] ?? '')?.kind !== 'secret')
          b(
            f.path,
            'secretFieldNeedsPlaceholder',
            'a credential field is exactly one secret placeholder',
            m?.[1]
          );
      }
      if (keys.length === 0) continue;
      if (f.art === null) {
        b(
          f.path,
          'placeholderPlace',
          'placeholders are only allowed in addresses and credentials',
          keys[0]
        );
        continue;
      }
      for (const k of keys) {
        benutzt.add(k);
        const p = deklariert.get(k);
        if (!p) {
          b(f.path, 'placeholderUndeclared', `placeholder {{${k}}} is not declared`, k);
          continue;
        }
        if (p.kind === 'secret' && f.art !== 'secret' && f.art !== 'value')
          b(
            f.path,
            'secretPlaceholderPlace',
            'a secret placeholder belongs into a credential field',
            k
          );
        if (p.kind === 'secret' && f.text !== `{{${k}}}`)
          b(
            f.path,
            'secretPlaceholderPlace',
            'a secret placeholder is the whole value of its field',
            k
          );
        if (p.kind === 'text' && f.art === 'secret')
          b(
            f.path,
            'secretFieldNeedsPlaceholder',
            'a credential field takes a secret placeholder',
            k
          );
      }
    }
  }
  for (const [i, p] of t.placeholders.entries())
    if (!benutzt.has(p.key))
      b(
        ['placeholders', i],
        'placeholderUnused',
        `placeholder {{${p.key}}} is used nowhere`,
        p.key
      );

  // Filled in with the examples, every variant passes the connector schema — operations included.
  if (out.length === 0) {
    const beispiele = Object.fromEntries(t.placeholders.map((p) => [p.key, p.example]));
    for (const a of anmeldungen(t)) {
      const r = fillConnectorTemplate(t, {
        ...(a.key ? { variant: a.key } : {}),
        values: beispiele,
      });
      for (const x of r.befunde)
        b(x.path, x.code === 'invalidConfig' ? 'exampleInvalid' : x.code, x.message, x.placeholder);
    }
  }
  return out;
}

// ── Filling in ────────────────────────────────────────────────────────────────────────────────

export interface FillConnectorTemplateInput {
  variant?: string;
  values?: Record<string, string>;
  name?: string;
}

export interface FillConnectorTemplateResult {
  ok: boolean;
  name: string;
  /** The configuration as it would be created — only with `ok`. */
  config?: HttpConnectorConfig;
  /** Placeholders that this variant needs (in order of declaration). */
  needed: string[];
  /** Placeholders without a value. */
  missing: string[];
  befunde: ConnectorTemplateBefund[];
}

/** A secret placeholder becomes `${secret:db:<name>}`; `${secret:env:…}`/`${secret:db:…}` remain. */
export function secretRefFromInput(v: string): string | null {
  // Only the `db` provider (correction round K4): `${secret:env:…}` would read the environment of the instance — a
  // template has no business there.
  const s = v.trim();
  const m = /^\$\{secret:db:([^}]+)\}$/.exec(s);
  if (m) return SECRET_KEY_RE.test(m[1] ?? '') ? `\${secret:db:${m[1]}}` : null;
  return SECRET_KEY_RE.test(s) ? `\${secret:db:${s}}` : null;
}

/** The name of a secret from a `${secret:db:<name>}` reference. */
export function secretNameOf(ref: string): string | null {
  return /^\$\{secret:db:([^}]+)\}$/.exec(ref)?.[1] ?? null;
}

/** Does a text value fit form and place? Returns the finding code or `null`. */
function textWertPruefen(
  p: ConnectorTemplatePlaceholder,
  wert: string,
  stellen: Stelle[]
): string | null {
  if (wert.includes('{{') || wert.includes('}}') || wert.includes('${')) return 'valuePlaceholder';
  if (!FORMAT_RE[p.format ?? 'text'].test(wert)) return 'valueFormat';
  // A whole host takes a host name — and nothing else (no `/`, `@`, `:`).
  if (stellen.includes('wholehost') && !FORMAT_RE.hostname.test(wert)) return 'valueHost';
  // The place counts in addition to the form: in the origin only a DNS label (no `.`, `/`, `@`, `:` —
  // the value cannot change the host), in the path only a segment without `/`, `?`, `#`, `%`.
  if (stellen.includes('host') && !FORMAT_RE['dns-label'].test(wert)) return 'valueHost';
  if (stellen.includes('path') && (!FORMAT_RE.segment.test(wert) || wert === '.' || wert === '..'))
    return 'valuePath';
  return null;
}

/**
 * Fills in a template: choose a variant, check and insert placeholders, check the result against
 * `httpConnectorConfigSchema`. Pure — preview, creation, assistant and guard compute the same.
 */
export function fillConnectorTemplate(
  t: {
    placeholders: ReadonlyArray<ConnectorTemplatePlaceholder>;
    authVariants?: Array<{ key: string; auth: Record<string, unknown> }> | undefined;
    connector: { name: string; config: Record<string, unknown> };
  },
  input: FillConnectorTemplateInput
): FillConnectorTemplateResult {
  const befunde: ConnectorTemplateBefund[] = [];
  const name = (input.name ?? '').trim() || t.connector.name;
  const leer = { ok: false, name, needed: [] as string[], missing: [] as string[], befunde };
  if (name.length > 100)
    befunde.push({
      path: ['name'],
      code: 'nameTooLong',
      message: 'name is longer than 100 characters',
    });

  let auth: unknown = t.connector.config['auth'];
  let authPfad: (string | number)[] = ['connector', 'config', 'auth'];
  if (t.authVariants && t.authVariants.length > 0) {
    const i = t.authVariants.findIndex((v) => v.key === input.variant);
    if (i < 0) {
      befunde.push({
        path: ['variant'],
        code: 'variantUnknown',
        message: 'choose one of the auth variants',
      });
      return leer;
    }
    auth = t.authVariants[i]!.auth;
    authPfad = ['authVariants', i, 'auth'];
  }
  const config = { ...t.connector.config, ...(auth !== undefined ? { auth } : {}) };

  // Which placeholders this variant needs, and at which places.
  const stellen = new Map<string, Stelle[]>();
  for (const f of fundstellen(config, auth, ['connector', 'config'], authPfad)) {
    if (f.art === null) continue;
    for (const m of f.text.matchAll(PLACEHOLDER_RE)) {
      const k = (m[1] ?? '').trim();
      const s: Stelle =
        f.art === 'url'
          ? stelleInAdresse(f.text, m.index ?? 0)
          : f.art === 'path'
            ? 'path'
            : 'value';
      stellen.set(k, [...(stellen.get(k) ?? []), s]);
    }
  }
  const needed = t.placeholders.filter((p) => stellen.has(p.key)).map((p) => p.key);
  const werte = new Map<string, string>();
  const missing: string[] = [];
  for (const p of t.placeholders) {
    if (!stellen.has(p.key)) continue;
    const roh = (input.values?.[p.key] ?? '').trim();
    if (!roh) {
      missing.push(p.key);
      continue;
    }
    if (p.kind === 'secret') {
      const ref = secretRefFromInput(roh);
      if (!ref)
        befunde.push({
          path: ['values', p.key],
          code: 'valueSecret',
          message: 'not a secret name',
          placeholder: p.key,
        });
      else werte.set(p.key, ref);
      continue;
    }
    const code = textWertPruefen(p, roh, stellen.get(p.key) ?? []);
    if (code)
      befunde.push({
        path: ['values', p.key],
        code,
        message: `value for {{${p.key}}} does not fit`,
        placeholder: p.key,
      });
    else werte.set(p.key, roh);
  }
  if (missing.length > 0 || befunde.length > 0) return { ...leer, needed, missing };

  // Insert — only at the permitted fields (the template's findings ensure that there are no others).
  const setze = (text: string) =>
    text.replace(PLACEHOLDER_RE, (_m, k: string) => werte.get(k.trim()) ?? '');
  const neu: Record<string, unknown> = JSON.parse(JSON.stringify(config)) as Record<
    string,
    unknown
  >;
  if (typeof neu['baseUrl'] === 'string') neu['baseUrl'] = setze(neu['baseUrl']);
  const test = neu['test'] as { path?: unknown } | undefined;
  if (test && typeof test.path === 'string') test.path = setze(test.path);
  const a = neu['auth'] as Record<string, unknown> | undefined;
  if (a && typeof a === 'object') {
    for (const k of Object.keys(AUTH_FELDER)) if (typeof a[k] === 'string') a[k] = setze(a[k]);
    for (const k of ['tokenParams', 'authorizeParams']) {
      const m = a[k] as Record<string, unknown> | undefined;
      if (m && typeof m === 'object')
        for (const [n, v] of Object.entries(m)) if (typeof v === 'string') m[n] = setze(v);
    }
  }

  // After filling in: every address is a real address, and its host is exactly the one that the template
  // lets one expect with the inserted values (K1) — no value and no spelling shifts it.
  const adressen: Array<[(string | number)[], string, string]> = [];
  const basisVorlage = t.connector.config['baseUrl'];
  if (typeof basisVorlage === 'string')
    adressen.push([['baseUrl'], basisVorlage, String(neu['baseUrl'])]);
  const authVorlage = (auth ?? {}) as Record<string, unknown>;
  for (const k of ['tokenUrl', 'authorizeUrl', 'revocationUrl', 'issuer'])
    if (typeof authVorlage[k] === 'string' && a)
      adressen.push([['auth', k], authVorlage[k] as string, String(a[k])]);
  for (const [pfad, vorlage, fertig] of adressen) {
    const erwartet = adressVorlage(vorlage);
    let host: string | null = null;
    try {
      const u = new URL(fertig);
      host = u.username || u.password ? null : u.host.toLowerCase();
    } catch {
      host = null;
    }
    const soll = erwartet ? setze(erwartet.host).toLowerCase() : null;
    if (!erwartet || host === null || host !== soll)
      befunde.push({
        path: ['connector', 'config', ...pfad],
        code: 'hostMismatch',
        message: 'the filled address does not have the host the template promises',
      });
  }
  if (befunde.length > 0) return { ...leer, needed, missing };

  const geprueft = httpConnectorConfigSchema.safeParse(neu);
  if (!geprueft.success) {
    for (const issue of geprueft.error.issues.slice(0, 10))
      befunde.push({
        path: ['connector', 'config', ...issue.path],
        code: 'invalidConfig',
        message: issue.message,
      });
    return { ...leer, needed, missing };
  }
  return { ok: true, name, config: geprueft.data, needed, missing, befunde };
}

// ── Comparison with an existing connector ─────────────────────────────────────────────────────

export interface OperationsVergleich {
  neu: string[];
  geaendert: string[];
  entfallen: string[];
  gleich: string[];
}

/** Canonical form for the comparison: keys sorted, without read confirmation. */
function kanonisch(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(kanonisch);
  if (v !== null && typeof v === 'object')
    return Object.fromEntries(
      Object.keys(v)
        .filter((k) => k !== 'readConfirmed')
        .sort()
        .map((k) => [k, kanonisch((v as Record<string, unknown>)[k])])
    );
  return v;
}

/**
 * Which operations a (newer) template newly brings, changes or no longer has compared with an existing
 * connector — the basis for deliberately taking over a new version (ADR 0447 § 6).
 */
export function vergleicheOperationen(
  vorhanden: ReadonlyArray<{ key: string }>,
  vorlage: ReadonlyArray<{ key: string }>
): OperationsVergleich {
  // Both sides in the stored form (schema defaults inserted), otherwise `params: []`
  // would differ from a missing field.
  const form = (o: { key: string }) => {
    const r = connectorOperationSchema.safeParse(o);
    return JSON.stringify(kanonisch(r.success ? r.data : o));
  };
  const alt = new Map(vorhanden.map((o) => [o.key, form(o)]));
  const out: OperationsVergleich = { neu: [], geaendert: [], entfallen: [], gleich: [] };
  for (const o of vorlage) {
    const a = alt.get(o.key);
    if (a === undefined) out.neu.push(o.key);
    else if (a === form(o)) out.gleich.push(o.key);
    else out.geaendert.push(o.key);
  }
  const neuKeys = new Set(vorlage.map((o) => o.key));
  for (const o of vorhanden) if (!neuKeys.has(o.key)) out.entfallen.push(o.key);
  return out;
}

// ── Comparison of the connection (ADR 0449, correction round M2) ──────────────────────────────

/**
 * A change to the **connection** — not to an operation: base address, login type and its
 * addresses, scope, default headers, release for the internal network, passing on user and request.
 * `wichtig` (important): where it is sent or where credentials go (addresses, internal network, login type) — the
 * UI presents that at the top and prominently.
 */
export interface VerbindungsAenderung {
  feld: string;
  vorher: string;
  nachher: string;
  wichtig: boolean;
}

/**
 * Does a value fit a template? Equal, or the template carries placeholders and the value fills them:
 * in an address strictly (`adressMuster` — one segment in the host, one segment in the path), otherwise a
 * placeholder for a non-empty text. A template against another template fits only with
 * the same text (`{{` fits no pattern).
 */
export function passtAufVorlage(vorlage: string, wert: string): boolean {
  if (vorlage === wert) return true;
  if (!vorlage.includes('{{')) return false;
  const adresse = adressMuster(vorlage);
  if (adresse) return adresse.test(wert);
  let quelle = '';
  let i = 0;
  for (const m of vorlage.matchAll(PLACEHOLDER_RE)) {
    quelle += vorlage.slice(i, m.index).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    quelle += '[^{}]+';
    i = (m.index ?? 0) + m[0].length;
  }
  quelle += vorlage.slice(i).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${quelle}$`).test(wert);
}

const anzeige = (v: unknown): string =>
  v === undefined || v === null ? '—' : typeof v === 'string' ? v : JSON.stringify(v);

/**
 * What changes at the **connection** between `vorher` (an existing connector or an older template)
 * and `nachher` (a template). Values of the instance in `vorher` that fit a placeholder of
 * `nachher` count as equal (site, tenant). Credential references (user, secrets,
 * client identifier) are not compared by this — they belong to the instance.
 */
export function vergleicheVerbindung(
  vorher: Record<string, unknown>,
  nachher: Record<string, unknown>
): VerbindungsAenderung[] {
  const out: VerbindungsAenderung[] = [];
  const text = (feld: string, a: unknown, b: unknown, wichtig: boolean) => {
    if (a === undefined && b === undefined) return;
    const gleich =
      typeof a === 'string' && typeof b === 'string'
        ? passtAufVorlage(b, a)
        : JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    if (!gleich) out.push({ feld, vorher: anzeige(a), nachher: anzeige(b), wichtig });
  };
  text('baseUrl', vorher['baseUrl'], nachher['baseUrl'], true);
  const authA = (vorher['auth'] ?? {}) as Record<string, unknown>;
  const authB = (nachher['auth'] ?? {}) as Record<string, unknown>;
  text('auth.kind', authA['kind'] ?? 'none', authB['kind'] ?? 'none', true);
  for (const k of ADRESS_FELDER) text(`auth.${k}`, authA[k], authB[k], true);
  text('auth.scope', authA['scope'], authB['scope'], false);
  const hosts = (v: unknown) =>
    Array.isArray(v) ? [...(v as unknown[]).map(String)].sort().join(', ') : undefined;
  text(
    'allowPrivateHosts',
    hosts(vorher['allowPrivateHosts']),
    hosts(nachher['allowPrivateHosts']),
    true
  );
  const kopfA = (vorher['defaultHeaders'] ?? {}) as Record<string, unknown>;
  const kopfB = (nachher['defaultHeaders'] ?? {}) as Record<string, unknown>;
  for (const k of [...new Set([...Object.keys(kopfA), ...Object.keys(kopfB)])].sort())
    text(`defaultHeaders.${k}`, kopfA[k], kopfB[k], false);
  for (const k of ['forwardEndUser', 'forwardRequestId'])
    text(k, vorher[k] === true, nachher[k] === true, k === 'forwardEndUser');
  // Important first — a changed address stands at the top.
  return [...out.filter((x) => x.wichtig), ...out.filter((x) => !x.wichtig)];
}

/** Reading, writing, deleting — the effect of a template's operations, counted. */
export interface VorlagenWirkung {
  read: number;
  write: number;
  delete: number;
}

/** What changes in a connector template of a skill between two versions (M2). */
export interface SkillVorlagenAenderung {
  key: string;
  titel: string;
  art: 'neu' | 'entfallen' | 'geaendert' | 'gleich';
  /** The new version does not pass the format (then it counts as not selectable). */
  ungueltig: boolean;
  rechnerVorher: string[];
  rechnerNachher: string[];
  /** Hosts that newly appear — the most important finding. */
  rechnerNeu: string[];
  rechnerEntfallen: string[];
  wirkungVorher: VorlagenWirkung | null;
  wirkungNachher: VorlagenWirkung | null;
  verbindung: VerbindungsAenderung[];
  operationen: OperationsVergleich | null;
}

function wirkungVon(t: ConnectorTemplate): VorlagenWirkung {
  const ops = (
    Array.isArray(t.connector.config['operations']) ? t.connector.config['operations'] : []
  ) as Array<{ effect?: unknown }>;
  const n = (e: string) => ops.filter((o) => o.effect === e).length;
  return { read: n('read'), write: n('write'), delete: n('delete') };
}

/** The hosts of a template as text (`{{site}}.atlassian.net`), without duplicates. */
function rechnerTexte(t: ConnectorTemplate): string[] {
  return [...new Set(vorlagenRechner(t).map((r) => r.host))];
}

/** The logins of a template by identifier of the variant (`''` without variants). */
function anmeldungenNachKennung(t: ConnectorTemplate): Map<string, Record<string, unknown>> {
  return new Map(
    anmeldungen(t).map((a) => [a.key ?? '', (a.auth ?? {}) as Record<string, unknown>])
  );
}

/**
 * Comparison of the connector templates of two versions of a skill (`provides[].content` of the
 * `http-connector` seam, in order) — for the follow-up question before update and rollback (M2): new and
 * dropped templates, hosts before/after (new hosts highlighted), effect, changes to the
 * connection per login type, operations. Pure; an invalid version is named, not thrown.
 */
export function vergleicheSkillVorlagen(
  alt: readonly unknown[],
  neu: readonly unknown[]
): SkillVorlagenAenderung[] {
  const lese = (roh: unknown) => {
    const r = connectorTemplateSchema.safeParse(roh);
    const key = (roh as { key?: unknown } | null)?.key;
    const titel = (roh as { title?: unknown } | null)?.title;
    return {
      key: typeof key === 'string' ? key : '?',
      titel: typeof titel === 'string' ? ohneSteuerzeichen(titel) : '?',
      t: r.success ? r.data : null,
    };
  };
  const vorher = new Map(alt.map(lese).map((x) => [x.key, x]));
  const nachher = neu.map(lese);
  // A host is new only if **no** template of the skill addressed it before — otherwise a
  // mere change of the template identifier would appear as a “new” and a “dropped” host at once (N4).
  const alleVorher = new Set([...vorher.values()].flatMap((x) => (x.t ? rechnerTexte(x.t) : [])));
  const alleNachher = new Set(nachher.flatMap((x) => (x.t ? rechnerTexte(x.t) : [])));
  const out: SkillVorlagenAenderung[] = [];
  for (const n of nachher) {
    const a = vorher.get(n.key);
    const rv = a?.t ? rechnerTexte(a.t) : [];
    const rn = n.t ? rechnerTexte(n.t) : [];
    const verbindung: VerbindungsAenderung[] = [];
    if (a?.t && n.t) {
      const ohneAuth = (t: ConnectorTemplate) => {
        const c = { ...t.connector.config };
        delete c['auth'];
        return c;
      };
      verbindung.push(...vergleicheVerbindung(ohneAuth(a.t), ohneAuth(n.t)));
      const anmA = anmeldungenNachKennung(a.t);
      const anmN = anmeldungenNachKennung(n.t);
      for (const k of [...new Set([...anmA.keys(), ...anmN.keys()])]) {
        const praefix = k ? `authVariants.${k}.` : '';
        for (const x of vergleicheVerbindung(
          { auth: anmA.get(k) ?? { kind: '—' } },
          { auth: anmN.get(k) ?? { kind: '—' } }
        ))
          verbindung.push({ ...x, feld: x.feld.replace(/^auth\./, `${praefix}auth.`) });
      }
    }
    const ops = (t: ConnectorTemplate | null) =>
      (t && Array.isArray(t.connector.config['operations'])
        ? t.connector.config['operations']
        : []) as Array<{ key: string }>;
    const operationen = a?.t && n.t ? vergleicheOperationen(ops(a.t), ops(n.t)) : null;
    const geaendert =
      !a ||
      !a.t ||
      !n.t ||
      verbindung.length > 0 ||
      rv.join('|') !== rn.join('|') ||
      (operationen !== null &&
        (operationen.neu.length > 0 ||
          operationen.geaendert.length > 0 ||
          operationen.entfallen.length > 0));
    out.push({
      key: n.key,
      titel: n.titel,
      art: !a ? 'neu' : geaendert ? 'geaendert' : 'gleich',
      ungueltig: n.t === null,
      rechnerVorher: rv,
      rechnerNachher: rn,
      rechnerNeu: rn.filter((h) => !alleVorher.has(h)),
      rechnerEntfallen: rv.filter((h) => !alleNachher.has(h)),
      wirkungVorher: a?.t ? wirkungVon(a.t) : null,
      wirkungNachher: n.t ? wirkungVon(n.t) : null,
      verbindung: [...verbindung.filter((x) => x.wichtig), ...verbindung.filter((x) => !x.wichtig)],
      operationen,
    });
  }
  const neuKeys = new Set(nachher.map((n) => n.key));
  for (const [k, a] of vorher)
    if (!neuKeys.has(k))
      out.push({
        key: k,
        titel: a.titel,
        art: 'entfallen',
        ungueltig: false,
        rechnerVorher: a.t ? rechnerTexte(a.t) : [],
        rechnerNachher: [],
        rechnerNeu: [],
        rechnerEntfallen: a.t ? rechnerTexte(a.t).filter((h) => !alleNachher.has(h)) : [],
        wirkungVorher: a.t ? wirkungVon(a.t) : null,
        wirkungNachher: null,
        verbindung: [],
        operationen: null,
      });
  return out;
}

/** The hosts of all templates of a skill (`<template>: <host>`) — for the before/after audit. */
export function skillVorlagenRechner(inhalte: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const roh of inhalte) {
    const r = connectorTemplateSchema.safeParse(roh);
    if (r.success) for (const h of rechnerTexte(r.data)) out.push(`${r.data.key}: ${h}`);
  }
  return out;
}

// ── Export of an existing connector ───────────────────────────────────────────────────────────

/**
 * What the export replaces or strikes (`ersetzt`/`gestrichen`) and what stays in the file but
 * should be checked (`pruefen`) — the preview before downloading shows all three (B2).
 */
export interface ExportHinweis {
  art: 'ersetzt' | 'gestrichen' | 'pruefen';
  /** Field in the configuration, e.g. `auth.passwordRef`, `defaultHeaders.X-Api-Key`. */
  feld: string;
  /**
   * What happened or why check: `secret`, `user`, `clientId`, `authParam`, `host`, `werk`,
   * `query`, `privateHosts`, `header`, `testPath`, `opFixed`, `opHeader`, `opQuery`, `forwardEndUser`,
   * `path`.
   */
  grund: string;
  /**
   * Only with `pruefen`: the value that stays in the file (shortened). With `technisch`/`technischAbweichung`
   * **all** values of the summarized statements, one line per field (`fields: a, b`) — unshortened (K3).
   */
  wert?: string;
  /** Only with `technisch`/`technischAbweichung`: how many values the entry summarizes. */
  anzahl?: number;
}

/**
 * Default headers that the export keeps — they describe the format, carry nothing about the instance.
 * Every other is struck (`X-Api-Key`, `X-Tenant`, …): its value is too often a key or an
 * identifier of the operator.
 */
export const EXPORT_HARMLOSE_KOPFZEILEN = [
  'accept',
  'accept-language',
  'accept-encoding',
  'content-type',
  'prefer',
  'cache-control',
] as const;

/** A key for the file from the name of the connector (`Jira Cloud` → `jira-cloud`). */
export function templateKeyFromName(name: string): string {
  const s = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return /^[a-z]/.test(s) && s.length >= 2 ? s : `connector-${s || 'export'}`.slice(0, 60);
}

const ADRESS_FELDER = ['tokenUrl', 'authorizeUrl', 'revocationUrl', 'issuer'] as const;

function kurz(v: string, max = 80): string {
  return v.length > max ? `${v.slice(0, max - 1)}…` : v;
}

/** A regular expression from an address template: placeholder one segment in the host, one segment in the path. */
function adressMuster(vorlage: string): RegExp | null {
  const a = adressVorlage(vorlage);
  if (!a) return null;
  let quelle = '';
  let i = 0;
  for (const m of vorlage.matchAll(PLACEHOLDER_RE)) {
    const idx = m.index ?? 0;
    quelle += vorlage.slice(i, idx).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    quelle += idx < a.ursprungLaenge ? '([A-Za-z0-9-]+)' : '([^/?#]+)';
    i = idx + m[0].length;
  }
  quelle += vorlage.slice(i).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${quelle}$`, 'i');
}

/**
 * Does a connector fit a factory template? Same login type and **every** address (base and those
 * of the login) fits the address template of the factory template — then it (very probably) stems
 * from it, and the export can re-insert its placeholders, sources and notes.
 */
export function werksvorlageZu(
  config: Record<string, unknown>,
  werk: ReadonlyArray<ConnectorTemplate>
): { template: ConnectorTemplate; auth: Record<string, unknown> | undefined } | null {
  const auth = (config['auth'] ?? { kind: 'none' }) as Record<string, unknown>;
  for (const t of werk) {
    const varianten = t.authVariants?.map((v) => v.auth) ?? [
      t.connector.config['auth'] as Record<string, unknown> | undefined,
    ];
    for (const va of varianten) {
      if ((va?.['kind'] ?? 'none') !== (auth['kind'] ?? 'none')) continue;
      const basis = t.connector.config['baseUrl'];
      const passt = (vorlage: unknown, wert: unknown) =>
        typeof vorlage === 'string' &&
        typeof wert === 'string' &&
        !!adressMuster(vorlage)?.test(wert);
      if (!passt(basis, config['baseUrl'])) continue;
      if (
        ADRESS_FELDER.every(
          (k) => (va?.[k] === undefined && auth[k] === undefined) || passt(va?.[k], auth[k])
        )
      )
        return { template: t, auth: va };
    }
  }
  return null;
}

/** Fields whose values are enumerations of the format — no operator writes customer data there. */
const AUFZAEHLUNG = new Set([
  'effect',
  'method',
  'in',
  'type',
  'encode',
  'format',
  'kind',
  'mode',
  'clientAuth',
  'resultHeader',
  'resultHeaderPart',
]);

/** Only template references (`${param.x}`, `${item}`) and whitespace — no input of the operator. */
function nurVerweise(text: string): boolean {
  return text.replace(/\$\{(param\.[a-z][a-z0-9_]*|item)\}/g, '').trim() === '';
}

/**
 * The configuration of a factory template with the matching login — for the comparison on export.
 * The operations in the **stored** form (schema defaults inserted, K4): a connector from
 * the template carries e.g. `pollHint.timeZone: "Europe/Berlin"`, the file does not — that is no deviation.
 */
function werkKonfig(
  t: ConnectorTemplate,
  auth: Record<string, unknown> | undefined
): Record<string, unknown> {
  const ops = Array.isArray(t.connector.config['operations'])
    ? (t.connector.config['operations'] as unknown[]).map((o) => {
        const r = connectorOperationSchema.safeParse(o);
        return r.success ? r.data : o;
      })
    : undefined;
  return {
    ...t.connector.config,
    ...(ops ? { operations: ops } : {}),
    ...(auth ? { auth } : {}),
  };
}

/** The login of a factory template that fits the connector's login type (otherwise none). */
function werkAuthFuer(
  t: ConnectorTemplate,
  config: Record<string, unknown>
): Record<string, unknown> | undefined {
  const art = ((config['auth'] ?? {}) as Record<string, unknown>)['kind'] ?? 'none';
  const varianten = t.authVariants?.map((v) => v.auth) ?? [
    t.connector.config['auth'] as Record<string, unknown> | undefined,
  ];
  return varianten.find((a) => (a?.['kind'] ?? 'none') === art);
}

/**
 * Do the **operations** of a connector stem from a factory template, even if address or login
 * deviate (K3: a factory connector redirected to a test server)? The factory template with the most
 * operations of the same name, if at least half of its operations are there — otherwise none.
 */
export function werksvorlageNachOperationen(
  config: Record<string, unknown>,
  werk: ReadonlyArray<ConnectorTemplate>
): ConnectorTemplate | null {
  const keys = (Array.isArray(config['operations']) ? config['operations'] : [])
    .map((o) => eintragsSchluessel(o))
    .filter((k): k is string => k !== undefined);
  if (keys.length === 0) return null;
  let best: ConnectorTemplate | null = null;
  let bestN = 0;
  for (const t of werk) {
    const wk = new Set(
      ((t.connector.config['operations'] ?? []) as unknown[]).map((o) => eintragsSchluessel(o))
    );
    const n = keys.filter((k) => wk.has(k)).length;
    if (n > bestN && n * 2 >= wk.size) {
      best = t;
      bestN = n;
    }
  }
  return best;
}

/** Key of a list entry (`operations[suche]`), if it has one. */
function eintragsSchluessel(x: unknown): string | undefined {
  const k = (x as { key?: unknown } | null)?.key;
  return x !== null && typeof x === 'object' && typeof k === 'string' ? k : undefined;
}

/**
 * Free text of an operation (K3): here an operator enters customer data — path, label,
 * description, query/body template, headers and, on parameters, preset, label,
 * description, choice values and the template of a list element (`itemTemplate` — body content). Each such place stands individually in “bitte prüfen” (please check); everything else of an operation (fields,
 * error paths, paging, names and types of the parameters …) is technical and is summarized per operation.
 */
const OP_FREITEXT = new Set(['path', 'label', 'description', 'query', 'body', 'headers']);
const PARAM_FREITEXT = new Set(['default', 'label', 'description', 'options', 'itemTemplate']);

/**
 * Every place of the finished configuration where a value of the operator stays in the file (N2):
 * strings and numbers that are no placeholder, no pure template reference and no enumeration value.
 * With `werk` only what deviates from the factory template (same place, different value). The technical
 * statements of an operation stand as **one** entry per operation (`grund: technisch`, K3), the
 * free-text places individually — otherwise the list of a Jira connector would name 248 places.
 */
export function pruefStellen(
  config: Record<string, unknown>,
  werk?: Record<string, unknown>
): ExportHinweis[] {
  const out: ExportHinweis[] = [];
  const technik = new Map<string, Map<string, string[]>>();
  const gehe = (v: unknown, w: unknown, pfad: string, feld: string, teile: string[]): void => {
    if (Array.isArray(v)) {
      const wl = Array.isArray(w) ? w : [];
      v.forEach((x, i) => {
        const k = eintragsSchluessel(x);
        const gegen = k !== undefined ? wl.find((y) => eintragsSchluessel(y) === k) : wl[i];
        gehe(x, gegen, `${pfad}[${k ?? i}]`, feld, [...teile, k ?? String(i)]);
      });
      return;
    }
    if (v !== null && typeof v === 'object') {
      const wo =
        w !== null && typeof w === 'object' && !Array.isArray(w)
          ? (w as Record<string, unknown>)
          : {};
      for (const [k, x] of Object.entries(v))
        gehe(x, wo[k], pfad ? `${pfad}.${k}` : k, k, [...teile, k]);
      return;
    }
    if (typeof v !== 'string' && typeof v !== 'number') return;
    if (AUFZAEHLUNG.has(feld)) return;
    if (typeof v === 'string' && (/^\{\{[a-z][a-z0-9_]*\}\}$/.test(v) || nurVerweise(v))) return;
    if (werk !== undefined && w === v) return;
    // teile: ['operations', <key>, <field>, …] — free text individually, technical collected per operation.
    if (teile[0] === 'operations' && teile.length >= 3) {
      const opFeld = teile[2]!;
      const freitext =
        OP_FREITEXT.has(opFeld) || (opFeld === 'params' && PARAM_FREITEXT.has(teile[4] ?? ''));
      if (!freitext) {
        const opKey = teile[1]!;
        const gruppen = technik.get(opKey) ?? new Map<string, string[]>();
        // Group without list places: `fields`, `errorPaths`, `paginate.nextPath`, `params.name`.
        const gruppe =
          opFeld === 'params'
            ? `params.${teile[4] ?? ''}`
            : teile
                .slice(2)
                .filter((x) => !/^\d+$/.test(x))
                .join('.');
        gruppen.set(gruppe, [...(gruppen.get(gruppe) ?? []), String(v)]);
        technik.set(opKey, gruppen);
        return;
      }
    }
    out.push({
      art: 'pruefen',
      feld: pfad,
      grund: werk ? 'abweichung' : 'wert',
      wert: kurz(String(v), 300),
    });
  };
  gehe(config, werk, '', '', []);
  // One entry per operation — but with **every** value (K3 of the correction round): what is in the file
  // appears here literally, never only as a number.
  for (const [opKey, gruppen] of technik)
    out.push({
      art: 'pruefen',
      feld: `operations[${opKey}]`,
      grund: werk ? 'technischAbweichung' : 'technisch',
      wert: [...gruppen].map(([g, werte]) => `${g}: ${werte.join(', ')}`).join('\n'),
      anzahl: [...gruppen.values()].reduce((n, w) => n + w.length, 0),
    });
  return out;
}

/**
 * A connector as a template (ADR 0447 § 3, correction round B2) — the rule verbatim is in the ADR:
 * credentials become placeholders; addresses become placeholders (from the factory template if the connector
 * matches one, otherwise the whole host); query and fragment of the addresses, `allowPrivateHosts`, non-
 * harmless default headers and an own test path are struck; what remains and can carry values of the
 * instance (paths, fixed values of the operations) stands in “bitte prüfen” (please check).
 */
export function vorlageAusConnector(
  c: { name: string; config: Record<string, unknown> },
  opts: {
    stand: string;
    werk?: ReadonlyArray<ConnectorTemplate>;
    /**
     * Identifier of the factory template from which the connector arose according to its origin (ADR 0449,
     * column `herkunft`). Only for “bitte prüfen” (K3): if address or login deviate, the
     * export replaces them as with a foreign connector — comparison is still made against the factory template.
     */
    herkunftVorlage?: string;
  }
): { template: ConnectorTemplateInput; hinweise: ExportHinweis[] } {
  const hinweise: ExportHinweis[] = [];
  const config = JSON.parse(JSON.stringify(c.config)) as Record<string, unknown>;
  const placeholders: ConnectorTemplatePlaceholder[] = [];
  const neuerPlatzhalter = (ph: ConnectorTemplatePlaceholder) => {
    if (!placeholders.some((p) => p.key === ph.key)) placeholders.push(ph);
    return `{{${ph.key}}}`;
  };
  const werk = werksvorlageZu(c.config, opts.werk ?? []);
  const werkPh = new Map((werk?.template.placeholders ?? []).map((p) => [p.key, p]));
  const ausWerk = (vorlage: unknown): string | null => {
    if (typeof vorlage !== 'string') return null;
    for (const k of placeholderKeys(vorlage)) {
      const p = werkPh.get(k);
      if (p) neuerPlatzhalter(p);
    }
    return vorlage;
  };

  // 1. Addresses.
  const hostPlatzhalter = new Map<string, string>();
  const adresse = (feld: string, wert: string, werkVorlage: unknown): string => {
    const w = werk ? ausWerk(werkVorlage) : null;
    if (w !== null) {
      hinweise.push({ art: 'ersetzt', feld, grund: 'werk' });
      return w;
    }
    let u: URL;
    try {
      u = new URL(wert);
    } catch {
      return wert; // invalid — the export reports it via the schema
    }
    if (u.search || u.hash) hinweise.push({ art: 'gestrichen', feld, grund: 'query' });
    const host = u.hostname.toLowerCase();
    let key = hostPlatzhalter.get(host);
    if (!key) {
      key = hostPlatzhalter.size === 0 ? 'rechner' : `rechner_${hostPlatzhalter.size + 1}`;
      hostPlatzhalter.set(host, key);
      neuerPlatzhalter({
        key,
        label:
          hostPlatzhalter.size === 1
            ? 'Rechner der Schnittstelle'
            : `Rechner ${hostPlatzhalter.size}`,
        description: 'Der Rechnername ohne https:// und Pfad.',
        kind: 'text',
        format: 'hostname',
        example: 'api.example.com',
      });
    }
    hinweise.push({ art: 'ersetzt', feld, grund: 'host' });
    const pfad = u.pathname === '/' && !/\/$/.test(wert.split(/[?#]/)[0] ?? '') ? '' : u.pathname;
    return `${u.protocol}//{{${key}}}${u.port ? `:${u.port}` : ''}${pfad}`;
  };
  if (typeof config['baseUrl'] === 'string')
    config['baseUrl'] = adresse(
      'baseUrl',
      config['baseUrl'],
      werk?.template.connector.config['baseUrl']
    );
  const auth = config['auth'] as Record<string, unknown> | undefined;
  if (auth && typeof auth === 'object')
    for (const k of ADRESS_FELDER)
      if (typeof auth[k] === 'string')
        auth[k] = adresse(`auth.${k}`, auth[k] as string, werk?.auth?.[k]);

  // 2. Test path: only that of the factory template travels; an own one often carries a mailbox or an identifier.
  if (config['test'] && typeof config['test'] === 'object') {
    const t = config['test'] as Record<string, unknown>;
    const werkTest = (werk?.template.connector.config['test'] as { path?: unknown } | undefined)
      ?.path;
    if (typeof werkTest === 'string' && werk) {
      t['path'] = ausWerk(werkTest);
      hinweise.push({ art: 'ersetzt', feld: 'test.path', grund: 'werk' });
    } else if (typeof t['path'] === 'string') {
      delete t['path'];
      hinweise.push({ art: 'gestrichen', feld: 'test.path', grund: 'testPath' });
    }
  }

  // 3. Login: credentials and identifiers become placeholders.
  if (auth && typeof auth === 'object') {
    for (const [feld, art] of Object.entries(AUTH_FELDER)) {
      if (art === 'url') continue;
      const v = auth[feld];
      if (typeof v !== 'string') continue;
      const werkFeld = werk?.auth?.[feld];
      if (typeof werkFeld === 'string' && /^\{\{[a-z][a-z0-9_]*\}\}$/.test(werkFeld)) {
        auth[feld] = ausWerk(werkFeld);
        hinweise.push({
          art: 'ersetzt',
          feld: `auth.${feld}`,
          grund: art === 'secret' ? 'secret' : 'werk',
        });
        continue;
      }
      if (feld === 'scope') {
        // The scope often names an own application (`api://acme-intern/.default`, N2): it travels only
        // if it is exactly that of the factory template.
        if (typeof werkFeld === 'string' && werkFeld === v) continue;
        auth[feld] = neuerPlatzhalter({
          key: 'scope',
          label: 'Scope der Anmeldung',
          kind: 'text',
          format: 'scope',
          example: 'https://api.example.com/.default',
        });
        hinweise.push({ art: 'ersetzt', feld: 'auth.scope', grund: 'scope' });
        continue;
      }
      const ref = /^\$\{secret:(?:db|env):[^}]+\}$/.test(v.trim());
      if (art === 'secret' || ref) {
        const key = `secret_${feld.replace(/Ref$/, '').replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}`;
        auth[feld] = neuerPlatzhalter({
          key,
          label: `Geheimnis für „${feld}“`,
          kind: 'secret',
          // The name of the secret also belongs to the source instance — the example is neutral.
          example: key.toUpperCase(),
        });
        hinweise.push({ art: 'ersetzt', feld: `auth.${feld}`, grund: 'secret' });
      } else if ((feld === 'userRef' || feld === 'clientIdRef') && !v.includes('${')) {
        const guid = FORMAT_RE.guid.test(v);
        const email = FORMAT_RE.email.test(v);
        const key = feld === 'userRef' ? 'benutzer' : 'client_id';
        auth[feld] = neuerPlatzhalter({
          key,
          label: feld === 'userRef' ? 'Benutzer' : 'Client-Kennung',
          kind: 'text',
          format: email ? 'email' : guid ? 'guid' : 'text',
          example: email ? 'name@firma.de' : guid ? '00000000-0000-0000-0000-000000000000' : 'wert',
        });
        hinweise.push({
          art: 'ersetzt',
          feld: `auth.${feld}`,
          grund: feld === 'userRef' ? 'user' : 'clientId',
        });
      }
    }
    for (const k of ['tokenParams', 'authorizeParams']) {
      const m = auth[k] as Record<string, unknown> | undefined;
      if (!m || typeof m !== 'object') continue;
      for (const [n, v] of Object.entries(m)) {
        if (typeof v !== 'string') continue;
        const key =
          `${k === 'tokenParams' ? 'token' : 'autorisierung'}_${n.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`.slice(
            0,
            40
          );
        m[n] = neuerPlatzhalter({
          key,
          label: `${k}: ${n}`,
          kind: 'text',
          format: 'text',
          example: 'wert',
        });
        hinweise.push({ art: 'ersetzt', feld: `auth.${k}.${n}`, grund: 'authParam' });
      }
    }
  }

  // 4. What belongs only to the instance.
  if (config['allowPrivateHosts'] !== undefined) {
    delete config['allowPrivateHosts'];
    hinweise.push({ art: 'gestrichen', feld: 'allowPrivateHosts', grund: 'privateHosts' });
  }
  const kopf = config['defaultHeaders'] as Record<string, unknown> | undefined;
  if (kopf && typeof kopf === 'object') {
    for (const k of Object.keys(kopf))
      if (!(EXPORT_HARMLOSE_KOPFZEILEN as readonly string[]).includes(k.toLowerCase())) {
        delete kopf[k];
        hinweise.push({ art: 'gestrichen', feld: `defaultHeaders.${k}`, grund: 'header' });
      }
    if (Object.keys(kopf).length === 0) delete config['defaultHeaders'];
  }
  if (config['forwardEndUser'] === true)
    hinweise.push({
      art: 'pruefen',
      feld: 'forwardEndUser',
      grund: 'forwardEndUser',
      wert: 'true',
    });

  // 5. Operations: without confirmation and without the origin of a recommendation (it belongs to the instance).
  if (Array.isArray(config['operations']))
    config['operations'] = (config['operations'] as unknown[]).map((o) => {
      if (!o || typeof o !== 'object') return o;
      const rest = { ...(o as Record<string, unknown>) };
      delete rest['readConfirmed'];
      delete rest['pollHintLautDatei'];
      return rest;
    });

  // 6. “Bitte prüfen” (please check) from a pass over the finished configuration (N2): **every** value that is no
  // placeholder and no enumeration value of the format — not from a hand-written list, so that a new
  // field does not slip through. If the connector stems from a factory template, only the deviations from it.
  // If the connector does not fit entirely (address or login redirected, K3), but stems from a factory template
  // according to its origin or its operations, it is still compared against it.
  const vergleich =
    werk?.template ??
    (opts.werk ?? []).find((t) => t.key === opts.herkunftVorlage) ??
    werksvorlageNachOperationen(c.config, opts.werk ?? []);
  for (const h of pruefStellen(
    config,
    werk
      ? werkKonfig(werk.template, werk.auth)
      : vergleich
        ? werkKonfig(vergleich, werkAuthFuer(vergleich, c.config))
        : undefined
  ))
    hinweise.push(h);

  const w = werk?.template;
  const opsJetzt = (Array.isArray(config['operations']) ? config['operations'] : []) as Array<{
    key: string;
  }>;
  const notes = w
    ? Object.fromEntries(
        Object.entries(w.operationNotes ?? {}).filter(([k]) => opsJetzt.some((o) => o.key === k))
      )
    : undefined;
  const abweichend = w
    ? (() => {
        const v = vergleicheOperationen(
          w.connector.config['operations'] as Array<{ key: string }>,
          opsJetzt
        );
        return [...v.neu, ...v.geaendert];
      })()
    : [];

  return {
    template: {
      format: CONNECTOR_TEMPLATE_FORMAT,
      formatVersion: CONNECTOR_TEMPLATE_VERSION,
      key: templateKeyFromName(c.name),
      title: c.name.slice(0, 160),
      summary: w
        ? `Export der REST-API „${c.name.slice(0, 80)}“, abgeleitet von der Werksvorlage „${w.title.slice(0, 80)}“`
        : `Export der REST-API „${c.name.slice(0, 100)}“`,
      ...(w
        ? {
            description: `Abgeleitet von der Werksvorlage „${w.key}“ (Stand ${w.stand}).${
              abweichend.length > 0
                ? ` Gegenüber der Werksvorlage neu oder geändert: ${abweichend.join(', ').slice(0, 1500)}.`
                : ''
            }`,
            provider: w.provider,
            tags: w.tags,
            setup: w.setup,
            limits: w.limits,
            sources: w.sources,
            ...(w.docs ? { docs: w.docs } : {}),
            language: w.language,
          }
        : { setup: [], limits: [], sources: [] }),
      stand: opts.stand,
      verification: {
        status: 'unverified',
        note: w
          ? `Export aus einer Morfira-Instanz, abgeleitet von der Werksvorlage „${w.key}“ (dort: ungeprüft gegen den Dienst, sofern nicht anders angegeben). Prüfstand trägt ein, wer die Datei weitergibt.`
          : 'Export aus einer Morfira-Instanz. Prüfstand und Quellen trägt ein, wer die Datei weitergibt.',
      },
      placeholders,
      connector: { name: c.name.slice(0, 100), config },
      ...(notes && Object.keys(notes).length > 0 ? { operationNotes: notes } : {}),
    },
    hinweise,
  };
}
