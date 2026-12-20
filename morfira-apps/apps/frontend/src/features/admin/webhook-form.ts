import type { WebhookHandshake, WebhookSignature } from '@morfira/zod-schemas';

/**
 * Form state of an action's webhook declaration (ADR 0441) — flat texts as the input fields hold
 * them, and the conversion into `config.webhook` and back. Pure and tested; the presentation
 * lives in `WebhookPanel.tsx`. The declaration is validated with the same schema as when
 * saving (`actionWebhookSchema`), not here.
 */

export type SigMethod = '' | WebhookSignature['method'];
export type TsMode = '' | 'header' | 'field';
export type HsSource = '' | WebhookHandshake['source'];

export interface WebhookForm {
  sigMethod: SigMethod;
  header: string;
  secretRef: string;
  encoding: 'hex' | 'base64';
  prefix: string;
  signedPayload: string;
  /** Field of the signature in a list `t=…,v1=…` — empty: the header line is the signature. */
  sigField: string;
  tsMode: TsMode;
  tsName: string;
  tolerance: string;
  hsSource: HsSource;
  hsWhenField: string;
  hsWhenEquals: string;
  /** Challenge field (body) or query parameter. */
  hsField: string;
  hsRespond: 'text' | 'json';
  /** Comma-separated. */
  forwardHeaders: string;
}

export const LEERES_FORMULAR: WebhookForm = {
  sigMethod: '',
  header: '',
  secretRef: '',
  encoding: 'hex',
  prefix: '',
  signedPayload: '',
  sigField: '',
  tsMode: '',
  tsName: '',
  tolerance: '',
  hsSource: '',
  hsWhenField: '',
  hsWhenEquals: '',
  hsField: '',
  hsRespond: 'text',
  forwardHeaders: '',
};

/** A field as text — saved declarations can be invalid (ADR 0441, addendum M1). */
function text(v: unknown): string {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
}

function objekt(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;
}

/**
 * The form from a saved declaration. It can be **invalid** (older bundle, by
 * hand) — then the readable fields are adopted, so that the admin sees what is there and
 * can correct it; what cannot be read stays empty.
 */
export function formAusWebhook(w: unknown): WebhookForm {
  const f: WebhookForm = { ...LEERES_FORMULAR };
  const webhook = objekt(w);
  const s = objekt(webhook?.['signature']);
  if (s) {
    const method = s['method'];
    f.sigMethod = method === 'hmac_sha256' || method === 'token' ? method : 'hmac_sha256';
    f.header = text(s['header']);
    f.secretRef = text(s['secretRef']);
    f.encoding = s['encoding'] === 'base64' ? 'base64' : 'hex';
    f.prefix = text(s['prefix']);
    f.signedPayload = text(s['signedPayload']);
    const fields = objekt(s['fields']);
    f.sigField = text(fields?.['signature']);
    if (s['timestampHeader'] !== undefined) {
      f.tsMode = 'header';
      f.tsName = text(s['timestampHeader']);
    } else if (fields?.['timestamp'] !== undefined) {
      f.tsMode = 'field';
      f.tsName = text(fields['timestamp']);
    }
    f.tolerance = text(s['toleranceSeconds']);
  }
  const h = objekt(webhook?.['handshake']);
  if (h) {
    f.hsSource = h['source'] === 'query' ? 'query' : 'body';
    f.hsRespond = h['respond'] === 'json' ? 'json' : 'text';
    if (f.hsSource === 'body') {
      f.hsWhenField = text(h['whenField']);
      f.hsWhenEquals = text(h['whenEquals']);
      f.hsField = text(h['challengeField']);
    } else {
      f.hsField = text(h['param']);
    }
  }
  const fw = webhook?.['forwardHeaders'];
  f.forwardHeaders = Array.isArray(fw) ? fw.map(text).filter(Boolean).join(', ') : '';
  return f;
}

/**
 * Does a saved declaration have parts that the form **cannot read** (ADR 0441,
 * final round)? Then it would show them as “empty” — `signature: "sha256-hmac-github"` would appear as
 * “Keine Prüfung” (no check), and the next change to a header line would write a declaration **without**
 * a signature. As long as that is the case, the section only accepts changes after an explicit
 * decision (choose a method or template, or remove).
 */
export function hatUnlesbareTeile(w: unknown): boolean {
  if (w === undefined || w === null) return false;
  const webhook = objekt(w);
  if (!webhook) return true;
  const kein = (k: string) => webhook[k] === undefined || webhook[k] === null;
  if (!kein('signature') && !objekt(webhook['signature'])) return true;
  if (!kein('handshake') && !objekt(webhook['handshake'])) return true;
  if (!kein('forwardHeaders') && !Array.isArray(webhook['forwardHeaders'])) return true;
  return false;
}

/**
 * A template replaces the **whole** declaration — signature, handshake and header lines (ADR 0441,
 * addendum K2); only the secret reference already entered stays. Before, it only overwrote its
 * own fields: Slack → GitHub → Stripe left a Stripe signature with a Slack handshake.
 */
export function formAusVorlage(vorlage: Partial<WebhookForm>, bisher: WebhookForm): WebhookForm {
  return { ...LEERES_FORMULAR, secretRef: bisher.secretRef, ...vorlage };
}

/**
 * The declaration from the form — `undefined` if nothing is set (then
 * `config.webhook` drops out entirely). Empty optional fields are omitted; whether the result is valid is
 * decided by the schema.
 */
export function webhookAusForm(f: WebhookForm): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  const tx = (v: string) => v.trim();

  if (f.sigMethod) {
    const s: Record<string, unknown> = {
      method: f.sigMethod,
      header: tx(f.header),
      secretRef: tx(f.secretRef),
    };
    if (tx(f.prefix)) s['prefix'] = tx(f.prefix);
    if (f.sigMethod === 'hmac_sha256') {
      if (f.encoding !== 'hex') s['encoding'] = f.encoding;
      if (tx(f.signedPayload)) s['signedPayload'] = tx(f.signedPayload);
      const fields: Record<string, string> = {};
      if (tx(f.sigField)) fields['signature'] = tx(f.sigField);
      if (f.tsMode === 'header' && tx(f.tsName)) s['timestampHeader'] = tx(f.tsName);
      if (f.tsMode === 'field' && tx(f.tsName)) fields['timestamp'] = tx(f.tsName);
      if (Object.keys(fields).length > 0) s['fields'] = fields;
      if (f.tsMode && tx(f.tolerance)) s['toleranceSeconds'] = Number(tx(f.tolerance));
    }
    out['signature'] = s;
  }

  if (f.hsSource === 'body') {
    out['handshake'] = {
      source: 'body',
      whenField: tx(f.hsWhenField),
      whenEquals: tx(f.hsWhenEquals),
      challengeField: tx(f.hsField),
      respond: f.hsRespond,
    };
  } else if (f.hsSource === 'query') {
    out['handshake'] = { source: 'query', param: tx(f.hsField), respond: f.hsRespond };
  }

  const headers = f.forwardHeaders
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean);
  if (headers.length > 0) out['forwardHeaders'] = headers;

  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Templates for common senders — pure form data (the shape of their signature after the
 * public documentation, ADR 0441), no code per provider. The admin enters the secret.
 */
export const WEBHOOK_VORLAGEN: Record<string, Partial<WebhookForm>> = {
  github: {
    sigMethod: 'hmac_sha256',
    header: 'X-Hub-Signature-256',
    prefix: 'sha256=',
    encoding: 'hex',
    signedPayload: '',
    sigField: '',
    tsMode: '',
    tsName: '',
    tolerance: '',
    forwardHeaders: 'X-GitHub-Event, X-GitHub-Delivery',
  },
  jira: {
    sigMethod: 'hmac_sha256',
    header: 'X-Hub-Signature',
    prefix: 'sha256=',
    encoding: 'hex',
    signedPayload: '',
    sigField: '',
    tsMode: '',
    tsName: '',
    tolerance: '',
    forwardHeaders: 'X-Atlassian-Webhook-Identifier',
  },
  slack: {
    sigMethod: 'hmac_sha256',
    header: 'X-Slack-Signature',
    prefix: 'v0=',
    encoding: 'hex',
    signedPayload: 'v0:{timestamp}:{body}',
    sigField: '',
    tsMode: 'header',
    tsName: 'X-Slack-Request-Timestamp',
    tolerance: '300',
    hsSource: 'body',
    hsWhenField: 'type',
    hsWhenEquals: 'url_verification',
    hsField: 'challenge',
    hsRespond: 'text',
  },
  stripe: {
    sigMethod: 'hmac_sha256',
    header: 'Stripe-Signature',
    prefix: '',
    encoding: 'hex',
    signedPayload: '{timestamp}.{body}',
    sigField: 'v1',
    tsMode: 'field',
    tsName: 't',
    tolerance: '300',
  },
  gitlab: {
    sigMethod: 'token',
    header: 'X-Gitlab-Token',
    prefix: '',
    forwardHeaders: 'X-Gitlab-Event',
  },
};

/** The form field for a path of the schema — as the i18n key of its label. */
const FELD_ZU_LABEL: Record<string, string> = {
  'signature.method': 'method',
  'signature.header': 'header',
  'signature.secretRef': 'secretRef',
  'signature.prefix': 'prefix',
  'signature.encoding': 'encoding',
  'signature.signedPayload': 'signedPayload',
  'signature.timestampHeader': 'tsName',
  'signature.fields.signature': 'sigField',
  'signature.fields.timestamp': 'tsName',
  'signature.fields': 'sigField',
  'signature.toleranceSeconds': 'tolerance',
  'handshake.whenField': 'hsWhenField',
  'handshake.whenEquals': 'hsWhenEquals',
  'handshake.challengeField': 'hsField',
  'handshake.param': 'hsParam',
  'handshake.respond': 'hsRespond',
  forwardHeaders: 'forwardHeaders',
};

export function feldSchluessel(path: ReadonlyArray<string | number>): string {
  const namen = path.filter((p): p is string => typeof p === 'string');
  for (let n = namen.length; n > 0; n--) {
    const key = FELD_ZU_LABEL[namen.slice(0, n).join('.')];
    if (key) return `actions.webhook.${key}`;
  }
  return namen[0] === 'handshake'
    ? 'actions.webhook.handshakeTitle'
    : 'actions.webhook.signatureTitle';
}
