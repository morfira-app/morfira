import type { TFunction } from 'i18next';

import { ApiClientError } from './api-client.js';

/**
 * Turn an error into a **statement**: what went wrong, what can be done about it, and — if
 * nobody can do anything about it — how to recognize the incident.
 *
 * The occasion was a UI that literally showed “Internal server error” on a server error.
 * That is the translation of the HTTP status, not information: the user learns neither whether they did something
 * wrong nor what to try next. An error without a recommended action
 * is a dead end — and the most common reason why someone triggers the same action three
 * times.
 *
 * **Pure** (no React, no i18n instance dependency): the translator function comes in as a
 * parameter so that the mapping code → text stays unit-testable. Texts live under
 * `errors.*` in `de.json`/`en.json` (rule 14).
 */

export interface ErrorDescription {
  /** One sentence: what happened. Always set. */
  message: string;
  /** What the user can do now — missing only if there is nothing to recommend. */
  advice?: string;
  /** The server's raw message, if it knows more than the catalog (English, technical). */
  detail?: string;
  /** Correlation id: only for errors that the user cannot fix themselves (ADR 0061). */
  requestId?: string;
  /** Field-related objections (schema check, Zod) — one finished sentence per entry. */
  issues?: string[];
}

/**
 * Codes for which there is a text of its own **with a recommendation**. Everything else falls back to the
 * generic text — deliberately: a catalog that maintains every server code a second time
 * drifts. Here are those that a person really meets in the UI.
 */
const KNOWN_CODES = new Set([
  'BAD_REQUEST',
  'VALIDATION_ERROR',
  'VALIDATION_FAILED',
  'CONFLICT',
  'FORBIDDEN',
  'NOT_FOUND',
  'TOO_LARGE',
  'RATE_LIMITED',
  'AI_BUDGET_EXHAUSTED',
  'AI_CORE_BUDGET_EXHAUSTED',
  'AI_PII_BLOCKED',
  'AI_PII_UNRESOLVED',
  'AI_FILES_BLOCKED',
  'LLM_NOT_GRANTED',
  'FEATURE_DISABLED',
  'IMPORT_FAILED',
  'OPERATION_NOT_READ',
  'PARSE_FAILED',
  'RECORD_INVALID',
  'RECORD_PROTECTED',
  'QUERY_ERROR',
  'DDL_REJECTED',
  'RECORD_NOT_FOUND',
  'CONNECTOR_ERROR',
  'INTERNAL_ERROR',
  'HTTP_ERROR',
  'VORSCHAU_NUR_LESEN',
  'ELEMENT_FORBIDDEN',
  'CONNECTOR_TEMPLATE_GONE',
  'SYSTEM_APP_PROTECTED',
]);

/**
 * Codes whose English raw message says nothing that the translated sentence does not say (ADR 0449, K4;
 * ADR 0450 — the raw message of a built-in part is addressed to agents).
 */
const OHNE_ROHTEXT = new Set(['CONNECTOR_TEMPLATE_GONE', 'SYSTEM_APP_PROTECTED']);

/** Errors where the user can change nothing — there the correlation id is the information. */
const SERVER_FAULT = new Set(['INTERNAL_ERROR', 'HTTP_ERROR']);

/**
 * The server-side raw message is English and technical. It is shown if it says something
 * that the catalog text does not — but never for the generic placeholders that merely repeat the
 * status (exactly the message that triggered this rework).
 */
const EMPTY_MESSAGES = new Set([
  'internal server error',
  'invalid request body',
  'bad request',
  'not found',
  'forbidden',
  '',
]);

/** A field finding of the record store, as it travels in `details.record.issues`. */
export interface RecordIssue {
  field?: string;
  code?: string;
  message?: string;
  /** The allowed values of a selection list (ADR 0266). */
  allowed?: string[];
  /** The violated value limit (ADR 0300) — the sentence names it. */
  bound?: string;
}

/**
 * The translated sentence for a finding — without a code, the English API text. A rule on the record
 * (code `rule`, ADR 0405) shows its message: it is the admin's text, like a field description,
 * and stands there as they wrote it. The key `rule` is only the fallback without a message.
 * Likewise a rule across several rows (`group_rule`, ADR 0412), when the server found it
 * (`bound` = its name): before, it said “Eine Regel über mehrere Zeilen ist verletzt” (a rule across
 * several rows is violated), and the owner of the GaLaBau demo had to find out herself that the crew was already booked (GL7).
 */
export function recordIssueText(issue: RecordIssue, t: TFunction): string {
  if (issue.code === 'rule' && issue.message) return issue.message;
  if (issue.code === 'group_rule' && issue.bound && issue.message) return issue.message;
  const key = `errors.recordIssue.${issue.code ?? ''}`;
  const translated = issue.code ? t(key, { bound: issue.bound ?? '' }) : '';
  return translated && translated !== key ? translated : (issue.message ?? '');
}

/**
 * The field findings of a failed write, **structured** — for UIs that do more
 * than show a sentence (the table cell offers the allowed values to click on).
 */
export function recordIssuesOf(err: unknown): RecordIssue[] {
  if (!(err instanceof ApiClientError)) return [];
  const details = err.details;
  if (!details || typeof details !== 'object') return [];
  const record = (details as { record?: unknown }).record;
  if (!record || typeof record !== 'object') return [];
  const issues = (record as { issues?: unknown }).issues;
  if (!Array.isArray(issues)) return [];
  return issues.filter((i): i is RecordIssue => !!i && typeof i === 'object');
}

/** Pull objections out of `details` — file read errors, schema issues and Zod `flatten()`. */
function extractIssues(details: unknown, t: TFunction): string[] {
  if (!details || typeof details !== 'object') return [];
  const out: string[] = [];

  // Read error of an import file (`FileParseError`): `{ parse: { code, row?, expected?, … } }`.
  // The location is the actual information here — “row 87 has 9 fields, the header 7”
  // tells a person immediately what to look for; “csv: bad row” tells nothing.
  const parse = (details as { parse?: unknown }).parse;
  if (parse && typeof parse === 'object') {
    const { code, ...rest } = parse as { code?: string } & Record<string, unknown>;
    const key = `errors.parse.${code ?? ''}`;
    const text = code ? t(key, rest) : '';
    if (text && text !== key) out.push(text);
    const context = (parse as { context?: unknown }).context;
    if (typeof context === 'string' && context.length > 0 && context.length <= 200) {
      out.push(context);
    }
  }

  // A record that does not fit the data model: `{ record: { number?, issues: [...] } }`.
  // With 838 imported rows the number is the difference between information and a
  // search task — so it comes before the field findings, not after them.
  const record = (details as { record?: unknown }).record;
  if (record && typeof record === 'object') {
    const { number, issues: recordIssues } = record as {
      number?: number;
      issues?: RecordIssue[];
    };
    const prefix = typeof number === 'number' ? t('errors.recordNumber', { number }) : '';
    for (const issue of recordIssues ?? []) {
      const text = recordIssueText(issue, t);
      if (!text) continue;
      const field = issue.field ? `${issue.field}: ` : '';
      // What applies instead belongs to the information (ADR 0266) — “not in the selection list” alone
      // leaves one guessing what is in it.
      const allowed =
        issue.allowed && issue.allowed.length > 0
          ? ` ${t('errors.recordIssue.allowed', { values: issue.allowed.join(', ') })}`
          : '';
      out.push(prefix ? `${prefix} ${field}${text}${allowed}` : `${field}${text}${allowed}`);
    }
  }

  // Schema check of the record store: `{ issues: [{ field?, code, severity, message }] }`. The
  // `code` is the translatable form — the `message` next to it is the English API version.
  const issues = (details as { issues?: unknown }).issues;
  if (Array.isArray(issues)) {
    for (const raw of issues) {
      if (!raw || typeof raw !== 'object') continue;
      const { field, code, message } = raw as { field?: string; code?: string; message?: string };
      const key = `errors.schemaIssue.${code ?? ''}`;
      const translated = code ? t(key, { field: field ?? '' }) : '';
      const text = translated && translated !== key ? translated : (message ?? '');
      if (text) out.push(field ? `${field}: ${text}` : text);
    }
  }

  // Findings of the linter (ADR 0443 — data sources on operations, acceptance of the second round):
  // `{ problems: [{ messageKey, messageParams, wo? }] }` — the same translated sentence as in the
  // problems panel, with location (page, fragment, report), instead of the English server message.
  const problems = (details as { problems?: unknown }).problems;
  if (Array.isArray(problems)) {
    for (const raw of problems) {
      if (!raw || typeof raw !== 'object') continue;
      const { messageKey, messageParams, wo } = raw as {
        messageKey?: string;
        messageParams?: Record<string, unknown>;
        wo?: { art?: string; name?: string };
      };
      if (!messageKey) continue;
      const text = t(messageKey, messageParams ?? {});
      if (!text || text === messageKey) continue;
      const ort = wo?.art ? t(`errors.fundOrt.${wo.art}`, { name: wo.name ?? '' }) : '';
      out.push(ort ? `${ort}: ${text}` : text);
    }
  }

  // Invalid connectors of a bundle (final round K1): all of them, translated.
  const connectorFehler = (details as { connectorFehlerAlle?: unknown }).connectorFehlerAlle;
  if (Array.isArray(connectorFehler)) {
    for (const c of connectorFehler as Array<{ connector?: string; path?: unknown[] }>) {
      out.push(
        t('importPreview.connectorInvalid', {
          connector: c.connector ?? '',
          feld: Array.isArray(c.path) ? c.path.join('.') : '',
        })
      );
    }
  }

  // Zod (`validateBody` → `error.flatten()`): `{ formErrors: [], fieldErrors: { feld: [...] } }`.
  const fieldErrors = (details as { fieldErrors?: unknown }).fieldErrors;
  if (fieldErrors && typeof fieldErrors === 'object') {
    for (const [field, messages] of Object.entries(fieldErrors as Record<string, unknown>)) {
      if (!Array.isArray(messages)) continue;
      for (const m of messages) if (typeof m === 'string') out.push(`${field}: ${m}`);
    }
  }
  const formErrors = (details as { formErrors?: unknown }).formErrors;
  if (Array.isArray(formErrors)) {
    for (const m of formErrors) if (typeof m === 'string') out.push(m);
  }

  return out;
}

/**
 * Describes any error. Deliberately accepts `unknown`: at the call sites
 * (TanStack Query `onError`) the type is not guaranteed, and an error while displaying an
 * error would be the second dead end behind the first.
 */
export function describeApiError(err: unknown, t: TFunction): ErrorDescription {
  if (!(err instanceof ApiClientError)) {
    const raw = err instanceof Error ? err.message : String(err ?? '');
    return {
      message: t('errors.generic.message'),
      advice: t('errors.generic.advice'),
      ...(raw ? { detail: raw } : {}),
    };
  }

  // A rejected bundle is readable — “The file could not be read” would be wrong
  // (final round K1): if the rejection carries findings, it is called “rejected”.
  const befunde = err.details as
    | {
        problems?: unknown;
        connectorFehlerAlle?: unknown;
        kontoFehler?: unknown;
        webhookFehler?: unknown;
      }
    | undefined;
  const abgelehnt =
    err.code === 'IMPORT_FAILED' &&
    !!befunde &&
    (Array.isArray(befunde.problems) ||
      Array.isArray(befunde.connectorFehlerAlle) ||
      !!befunde.kontoFehler ||
      !!befunde.webhookFehler);
  // A 409 is not always a save conflict: the catalog text “changed by someone else”
  // applies only to `reason: 'stale'` (`assertNotStale`), “already taken” to `reason: 'taken'`
  // (`nameVergeben`). Every other 409 is not a known case and keeps its own message —
  // before, “An action named … already exists” was preceded by the sentence about someone else saving.
  const konflikt = konfliktArt(err);
  const code = abgelehnt
    ? 'IMPORT_REJECTED'
    : konflikt === 'anderer'
      ? 'generic'
      : KNOWN_CODES.has(err.code)
        ? err.code
        : 'generic';
  const key =
    konflikt === 'vergeben'
      ? 'errors.nameTaken'
      : code === 'generic'
        ? 'errors.generic'
        : `errors.code.${code}`;
  const advice = t(`${key}.advice`);
  // Both known conflicts say nothing with their English raw message that the translated sentence
  // does not say — it showed up in the German UI regardless.
  const raw =
    konflikt === 'stale' || konflikt === 'vergeben' || OHNE_ROHTEXT.has(err.code)
      ? ''
      : err.message.trim();
  const issues = extractIssues(err.details, t);
  const name = (err.details as { name?: unknown } | undefined)?.name;

  return {
    message: t(`${key}.message`, { name: typeof name === 'string' ? name : '' }),
    ...(advice && advice !== `${key}.advice` ? { advice } : {}),
    // With field findings the raw message (“Invalid request body”) is just noise in front of the list.
    ...(raw && issues.length === 0 && !EMPTY_MESSAGES.has(raw.toLowerCase())
      ? { detail: raw }
      : {}),
    ...(issues.length > 0 ? { issues } : {}),
    ...(err.requestId && (SERVER_FAULT.has(err.code) || err.status >= 500)
      ? { requestId: err.requestId }
      : {}),
  };
}

/** Which 409: save conflict, already taken name, otherwise another one — `null` without a 409. */
function konfliktArt(err: ApiClientError): 'stale' | 'vergeben' | 'anderer' | null {
  if (err.code !== 'CONFLICT') return null;
  const grund = (err.details as { reason?: unknown } | undefined)?.reason;
  if (grund === 'stale') return 'stale';
  if (grund === 'taken' && typeof (err.details as { name?: unknown }).name === 'string') {
    return 'vergeben';
  }
  return 'anderer';
}

/**
 * The server named a key that the language files know (ADR 0591): `message` is then already the precise
 * sentence in the person's language — a catalog headline in front of it would only repeat it coarser.
 */
function uebersetzteMeldung(err: unknown): string | null {
  return err instanceof ApiClientError && err.messageKey && err.message !== err.serverMessage
    ? err.message
    : null;
}

/** One-liner for places without room for a recommendation (status lines, toasts). */
export function apiErrorLine(err: unknown, t: TFunction): string {
  const genau = uebersetzteMeldung(err);
  const d = describeApiError(err, t);
  if (genau) return [genau, d.issues?.join(' · ')].filter(Boolean).join(' ');
  return [d.message, d.issues?.join(' · ') ?? d.detail].filter(Boolean).join(' ');
}

/**
 * The message of a save or import: if the rejection carries findings of the linter
 * (`details.problems`, ADR 0443), the translated sentence with location — otherwise, as before, the
 * server's message (acceptance of the second round: “OPERATION_NOT_READ” and the import error were English).
 */
export function befundOderMeldung(err: unknown, t: TFunction): string {
  const details = err instanceof ApiClientError ? err.details : undefined;
  const d = details as { problems?: unknown; connectorFehlerAlle?: unknown } | undefined;
  if (
    (Array.isArray(d?.problems) && d.problems.length > 0) ||
    (Array.isArray(d?.connectorFehlerAlle) && d.connectorFehlerAlle.length > 0)
  )
    return apiErrorLine(err, t);
  // Save conflict and taken name (existing-data finding B2): the translated sentence with recommendation —
  // “reload” or “choose another name”. Every other rejection stays the server's message.
  const art = err instanceof ApiClientError ? konfliktArt(err) : null;
  if (art === 'stale' || art === 'vergeben') {
    const beschrieben = describeApiError(err, t);
    return [beschrieben.message, beschrieben.advice].filter(Boolean).join(' ');
  }
  return err instanceof Error ? err.message : String(err);
}
