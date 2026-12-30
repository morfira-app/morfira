import type { TFunction } from 'i18next';

import { feldSchluessel } from './webhook-form.js';
import { kontoFeldLabel } from './connector-oauth.js';
import { connectorTutText } from './AdminHttpConnectors.js';

/**
 * Preview before importing an app bundle (ADR 0174) — counterpart to
 * `POST /api/admin/apps/import/preview` (`services/import-vertrauen.ts`).
 *
 * A bundle is a file whose content you did not see before the import: pages, actions with
 * external effect, connectors including their target, code. The preview shows this in the security prompt, and
 * it names what the import creates **disabled** — the same calculation as the import itself.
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
  // The agent opt-in over MCP (ADR 0635): arrives switched off, the operator decides.
  | 'agent_opt_in'
  // A sample row of a template that breaks a rule of its table (ADR 0635): left out.
  | 'breaks_rule'
  // A sample row whose key an earlier row already has (ADR 0638): the first one stays.
  | 'duplicate_key'
  // A value of the sample data that does not fit its table (ADR 0638): the row arrives without it.
  | 'unknown_field'
  | 'invalid_value';

/**
 * `page_icon` (ADR 0496): a page with an unknown menu icon arrives without an icon — it is not
 * “switched on”, which is why it appears under its own heading ({@link teileAbschaltungen}).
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
  /** `sample_row`: what the table said (the rule's message); `sample_value`: the field rule (English). */
  detail?: string;
  /** `sample_value`: in how many rows the value was dropped, and one of them. */
  count?: number;
  example?: string;
}

/** Kinds that only inform — there is nothing to switch on. */
const NUR_ZUR_KENNTNIS = new Set<ImportDeactivation['kind']>([
  'page_icon',
  'sample_row',
  'sample_value',
]);

/**
 * Disabled things (to switch on) kept apart from what is just to know: removed menu icons, left-out
 * sample rows (a broken rule, a key used twice) and dropped sample values (pure).
 */
export function teileAbschaltungen(alle: ImportDeactivation[]): {
  abgeschaltet: ImportDeactivation[];
  icons: ImportDeactivation[];
  beispiele: ImportDeactivation[];
  doppelte: ImportDeactivation[];
  werte: ImportDeactivation[];
} {
  const zeilen = alle.filter((d) => d.kind === 'sample_row');
  return {
    abgeschaltet: alle.filter((d) => !NUR_ZUR_KENNTNIS.has(d.kind)),
    icons: alle.filter((d) => d.kind === 'page_icon'),
    beispiele: zeilen.filter((d) => !d.reasons.includes('duplicate_key')),
    doppelte: zeilen.filter((d) => d.reasons.includes('duplicate_key')),
    werte: alle.filter((d) => d.kind === 'sample_value'),
  };
}

/** One dropped sample value: field, number of rows, an example and why (pure). */
function wertZeile(d: ImportDeactivation, t: TFunction): string {
  return t('importPreview.sampleValueLine', {
    feld: d.name,
    anzahl: d.count ?? 1,
    beispiel: d.example ?? '',
    grund: d.reasons.map((r) => t(`importPreview.reason.${r}`)).join(', '),
  });
}

/** One row per page whose icon the import removes (pure). */
function iconZeile(d: ImportDeactivation): string {
  return `${d.name}: „${d.icon ?? ''}“`;
}

export interface ImportPreview {
  application: { slug: string; name: string };
  slugTaken: boolean;
  pages: Array<{ slug: string; title: string }>;
  actionCount: number;
  externalSteps: Array<{
    action: string;
    type: string;
    target: string;
    usesInstanceSecret: boolean;
  }>;
  connectors: Array<{
    kind: 'sql' | 'http';
    name: string;
    target: string;
    /** OAuth2 only: where the client secret goes — the second target besides `target` (ADR 0435). */
    tokenUrl?: string;
    /** `oauth2_user` only: where the browser goes when connecting (ADR 0442). */
    authorizeUrl?: string;
    /** `oauth2_user` only: where the refresh token and secret go when disconnecting (ADR 0442). */
    revocationUrl?: string;
    /** `oauth2_user` without a secret only: the token URL (N8). */
    publicTokenUrl?: string;
    /** `oauth2_user` only: the expected issuer (N8). */
    issuer?: string;
    privateHosts: string[];
    usesInstanceSecret: boolean;
    /** HTTP only (second round N1): every operation as it arrives — without read confirmation. */
    operations?: Array<Record<string, unknown>>;
    /** HTTP only: default header lines with value. */
    defaultHeaders?: Record<string, string>;
  }>;
  /** Data sources that send via POST (N1) — older servers lack the field. */
  postSources?: Array<{ ort: string; name: string; connector?: string; operation?: string }>;
  jsFunctions: string[];
  stylesheetCount: number;
  /** The first invalid webhook declaration — the import would fail (ADR 0441). */
  webhookFehler?: { action: string; path: Array<string | number> };
  /** Invalid login with a connected account — the import is rejected (ADR 0442). */
  kontoFehler?: { connector: string; path: Array<string | number> };
  /** A connector that the schema rejects — the import is rejected (acceptance M-a). */
  connectorFehler?: { connector: string; path: Array<string | number>; message: string };
  /** Actions with a webhook signature (ADR 0441) — older servers lack the field. */
  webhookSignatures?: Array<{
    action: string;
    method: string;
    secretRef: string;
    usesInstanceSecret: boolean;
  }>;
  deactivations: ImportDeactivation[];
}

/**
 * Preview of a template file — `POST /api/admin/app-templates/import/preview` (ADR 0638): the preview
 * of the app that would arise from it, plus what the file says about its version.
 */
export interface TemplateImportPreview extends ImportPreview {
  template: { name: string; category: string };
  version: {
    /** What the file says; `null` if it says nothing (written by v0.9.0 or earlier). */
    file: string | null;
    here: string;
    relation: 'same' | 'newer' | 'older' | 'unknown';
  };
  /** Settings the file carries and this version does not know — they are left out. */
  unknownSettings: Array<{ path: string; count: number; example?: string }>;
}

/** Shorten long lists — the prompt should stay readable, the count is still right. */
const MAX_ITEMS = 8;

function liste(items: string[], t: TFunction): string[] {
  if (items.length <= MAX_ITEMS) return items.map((i) => `• ${i}`);
  return [
    ...items.slice(0, MAX_ITEMS).map((i) => `• ${i}`),
    `• ${t('importPreview.more', { count: items.length - MAX_ITEMS })}`,
  ];
}

export function deactivationLine(d: ImportDeactivation, t: TFunction): string {
  const reasons = d.reasons.map((r) => t(`importPreview.reason.${r}`)).join(', ');
  return `${t(`importPreview.kind.${d.kind}`)} „${d.name}" — ${reasons}`;
}

/** The text of the security prompt (multi-line; `ConfirmDialog` breaks at `\n`). */
export function formatImportPreview(p: ImportPreview, t: TFunction): string {
  const out: string[] = [];
  if (p.slugTaken) out.push(t('importPreview.slugTaken', { slug: p.application.slug }), '');

  out.push(t('importPreview.pages', { count: p.pages.length }));
  out.push(
    ...liste(
      p.pages.map((pg) => pg.title),
      t
    )
  );

  out.push('', t('importPreview.actions', { count: p.actionCount }));
  if (p.externalSteps.length > 0) {
    out.push(t('importPreview.externalSteps', { count: p.externalSteps.length }));
    out.push(
      ...liste(
        p.externalSteps.map(
          (s) =>
            `${s.action}: ${s.type}${s.target ? ` → ${s.target}` : ''}${
              s.usesInstanceSecret ? ` (${t('importPreview.reason.instance_secret')})` : ''
            }`
        ),
        t
      )
    );
  }

  if (p.connectors.length > 0) {
    out.push('', t('importPreview.connectors', { count: p.connectors.length }));
    out.push(
      ...liste(
        p.connectors.map((c) => {
          const flags = [
            c.authorizeUrl ? t('importPreview.authorizeUrl', { url: c.authorizeUrl }) : '',
            c.tokenUrl ? t('importPreview.tokenUrl', { url: c.tokenUrl }) : '',
            c.revocationUrl ? t('importPreview.revocationUrl', { url: c.revocationUrl }) : '',
            c.publicTokenUrl ? t('importPreview.publicTokenUrl', { url: c.publicTokenUrl }) : '',
            c.issuer ? t('importPreview.issuer', { issuer: c.issuer }) : '',
            c.privateHosts.length > 0
              ? `${t('importPreview.reason.private_hosts')}: ${c.privateHosts.join(', ')}`
              : '',
            c.usesInstanceSecret ? t('importPreview.reason.instance_secret') : '',
          ].filter(Boolean);
          return `${c.name} (${c.kind.toUpperCase()})${c.target ? ` → ${c.target}` : ''}${
            flags.length > 0 ? ` — ${flags.join('; ')}` : ''
          }`;
        }),
        t
      )
    );
  }

  // What every HTTP connector **does** (second round N1): operations in the short form of the confirmation when
  // switching on, risky ones first, and the default header lines — complete, not shortened.
  for (const c of p.connectors) {
    if (c.kind !== 'http' || (!c.operations?.length && !c.defaultHeaders)) continue;
    out.push(
      '',
      t('importPreview.connectorDoes', { name: c.name }),
      connectorTutText(
        {
          ...(c.defaultHeaders ? { defaultHeaders: c.defaultHeaders } : {}),
          ...(c.operations ? { operations: c.operations as never } : {}),
        },
        t
      )
    );
  }
  const postQuellen = p.postSources ?? [];
  if (postQuellen.length > 0) {
    out.push('', t('importPreview.postSources', { count: postQuellen.length }));
    out.push(
      ...postQuellen.map(
        (q) =>
          `• ${q.ort} · ${q.name}${q.connector ? ` → ${q.connector}${q.operation ? ` · ${q.operation}` : ''}` : ''}`
      )
    );
  }

  if (p.connectorFehler) {
    out.push(
      '',
      t('importPreview.connectorInvalid', {
        connector: p.connectorFehler.connector,
        feld: p.connectorFehler.path.join('.'),
      })
    );
  }
  if (p.kontoFehler) {
    out.push(
      '',
      t('importPreview.oauth2UserInvalid', {
        connector: p.kontoFehler.connector,
        feld: kontoFeldLabel(p.kontoFehler.path, t),
      })
    );
  }
  if (p.webhookFehler) {
    out.push(
      '',
      t('importPreview.webhookInvalid', {
        action: p.webhookFehler.action,
        feld: t(feldSchluessel(p.webhookFehler.path)),
      })
    );
  }
  const signaturen = p.webhookSignatures ?? [];
  if (signaturen.length > 0) {
    out.push('', t('importPreview.webhookSignatures', { count: signaturen.length }));
    out.push(
      ...liste(
        signaturen.map((w) => `${w.action}: ${w.method} — ${w.secretRef}`),
        t
      )
    );
    out.push(t('importPreview.webhookSignaturesHint'));
  }

  if (p.jsFunctions.length > 0) {
    out.push('', t('importPreview.jsFunctions', { count: p.jsFunctions.length }));
    out.push(...liste(p.jsFunctions, t));
  }

  const { abgeschaltet, icons, werte } = teileAbschaltungen(p.deactivations);
  if (abgeschaltet.length > 0) {
    out.push('', t('importPreview.deactivated'));
    out.push(
      ...liste(
        abgeschaltet.map((d) => deactivationLine(d, t)),
        t
      )
    );
  }
  if (icons.length > 0) {
    out.push('', t('importPreview.unknownIcons', { count: icons.length }));
    out.push(...liste(icons.map(iconZeile), t));
  }
  if (werte.length > 0) {
    out.push('', t('importPreview.sampleValues'));
    out.push(
      ...liste(
        werte.map((d) => wertZeile(d, t)),
        t
      )
    );
  }
  return out.join('\n');
}

/** The sentence about the version of a template file — always there, a warning only if it is newer (pure). */
export function versionszeile(v: TemplateImportPreview['version'], t: TFunction): string {
  if (v.file === null) return t('importPreview.version.missing');
  return t(`importPreview.version.${v.relation}`, { file: v.file, here: v.here });
}

/**
 * The text of the question before a template file goes into the library (ADR 0638). The version comes
 * first: whether the file is newer decides how the rest is to be read.
 */
export function formatTemplateImportPreview(p: TemplateImportPreview, t: TFunction): string {
  const out = [versionszeile(p.version, t)];
  if (p.unknownSettings.length > 0) {
    out.push('', t('importPreview.unknownSettings'));
    out.push(
      ...liste(
        p.unknownSettings.map((u) =>
          t(u.example ? 'importPreview.unknownSettingAt' : 'importPreview.unknownSetting', {
            pfad: u.path,
            anzahl: u.count,
            ort: u.example ?? '',
          })
        ),
        t
      )
    );
  }
  out.push('', formatImportPreview(p, t));
  return out.join('\n');
}

/** Notice after the import: what arrived disabled and where to switch it on. */
/** What the import rewrote in the SQL (EL10) — like `ImportSchemaRewrite` in the backend. */
export interface ImportSchemaRewrite {
  from: string;
  to: string;
  rewritten: number;
  blocked: string[];
}

export function formatImportResult(
  deactivated: ImportDeactivation[],
  t: TFunction,
  schemaRewrite?: ImportSchemaRewrite
): string {
  const zeilen: string[] = [];
  const { abgeschaltet, icons, beispiele, doppelte, werte } = teileAbschaltungen(deactivated);
  if (abgeschaltet.length > 0) {
    zeilen.push(
      t('importPreview.resultDeactivated', { count: abgeschaltet.length }),
      ...abgeschaltet.map((d) => `• ${deactivationLine(d, t)}`)
    );
  }
  if (icons.length > 0) {
    zeilen.push(
      t('importPreview.resultUnknownIcons', { count: icons.length }),
      ...icons.map((d) => `• ${iconZeile(d)}`)
    );
  }
  if (beispiele.length > 0) {
    zeilen.push(
      t('importPreview.resultSkippedSamples', { count: beispiele.length }),
      ...beispiele.map((d) => `• ${d.name}${d.detail ? `: ${d.detail}` : ''}`)
    );
  }
  if (doppelte.length > 0) {
    zeilen.push(
      t('importPreview.resultDuplicateSamples', { count: doppelte.length }),
      ...doppelte.map((d) => `• ${d.name}${d.detail ? `: ${d.detail}` : ''}`)
    );
  }
  if (werte.length > 0) {
    zeilen.push(t('importPreview.resultSampleValues'), ...werte.map((d) => `• ${wertZeile(d, t)}`));
  }
  // Successful rewrites need no notice; one that could not be proven still points
  // to the source app and fails on first load — the importer must know that beforehand.
  const blockiert = schemaRewrite?.blocked ?? [];
  if (blockiert.length > 0) {
    zeilen.push(
      t('importPreview.resultSqlBlocked', {
        count: blockiert.length,
        from: schemaRewrite?.from,
        to: schemaRewrite?.to,
      }),
      ...blockiert.map((pfad) => `• ${pfad}`)
    );
  }
  return zeilen.join('\n');
}
