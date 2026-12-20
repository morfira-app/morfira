/**
 * Pure model for the session-diagnostics panel (ADR 0061). Two variants:
 *
 * - `buildUserBundle` is **allowlist-built and redacted** — safe to copy into a support ticket
 *   by construction: it only ever reads a fixed set of fields (a new `SessionFacts` field never
 *   leaks automatically) and runs the one free-text field (error messages) through `redact`.
 *   It carries no auth token and no third-party data.
 * - `buildAdminBundle` adds runtime transparency (server uptime/SSE, context scopes, event
 *   timeline) for bug hunting — admin-only surface.
 *
 * Kept pure and DOM-free so the redaction guarantee is unit-tested. The `requestId`/`version`
 * are structural fields set directly and never passed through `redact` (a UUID must survive).
 */

/**
 * Redaction has lived in the shared package since ADR 0144: the server's error buffer takes in
 * messages from **both** worlds, and a redaction that exists twice turns into two different things
 * after the first update. Here it stays as a re-export so that callers and their tests keep
 * reading unchanged.
 */
export { redact } from '@morfira/builder-shared';
import { redact } from '@morfira/builder-shared';

/** Coarse browser + OS from a user-agent string (pure heuristic — enough for support triage). */
export function describeUserAgent(ua: string | undefined): string {
  if (!ua) return 'unknown';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser';
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /(iPhone|iPad|iOS)/.test(ua)
        ? 'iOS'
        : /Mac OS X/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'OS';
  return `${browser} · ${os}`;
}

export interface RecentError {
  at: string;
  code: string;
  message: string;
  requestId?: string | null;
}

/** Everything the React layer assembles from stores/context and hands to the pure builders. */
export interface SessionFacts {
  clientTime: string;
  version: string;
  serverTime?: string | null;
  requestId?: string | null;
  appName?: string;
  pageName?: string;
  pagePath?: string;
  username?: string;
  clearance?: string;
  locale: string;
  theme: string;
  online: boolean;
  userAgent?: string;
  viewport?: { width: number; height: number };
  recentErrors?: RecentError[];
  // admin-only extras (ignored by buildUserBundle):
  runtime?: { uptimeSec?: number; sseUsers?: number; sseConnections?: number };
  contextScopes?: string[];
  events?: Array<{ at: string; name: string; source?: string }>;
}

/** A label (i18n key) + an already-final, display-ready string value. */
export interface DiagnosticField {
  labelKey: string;
  value: string;
}
export interface DiagnosticSection {
  titleKey: string;
  fields: DiagnosticField[];
}
export interface DiagnosticBundle {
  generatedAt: string;
  sections: DiagnosticSection[];
}

function field(labelKey: string, value: string | number | undefined | null): DiagnosticField | null {
  if (value === undefined || value === null || value === '') return null;
  return { labelKey, value: String(value) };
}

function section(titleKey: string, fields: Array<DiagnosticField | null>): DiagnosticSection | null {
  const kept = fields.filter((f): f is DiagnosticField => f !== null);
  return kept.length > 0 ? { titleKey, fields: kept } : null;
}

/** Render recent errors as one field per entry (message redacted, code + requestId kept). */
function errorFields(errors: RecentError[] | undefined): DiagnosticField[] {
  return (errors ?? []).slice(-5).map((e) => ({
    labelKey: 'session.field.errorAt',
    value: `${e.at} · ${e.code} · ${redact(e.message)}${e.requestId ? ` · ${e.requestId}` : ''}`,
  }));
}

/**
 * The user (support) bundle: reference, context, environment, recent errors. Allowlisted —
 * only these named fields are ever emitted, and the one free-text field is redacted.
 */
export function buildUserBundle(facts: SessionFacts): DiagnosticBundle {
  const sections = [
    section('session.section.reference', [
      field('session.field.requestId', facts.requestId ?? undefined),
      field('session.field.version', facts.version),
      field('session.field.serverTime', facts.serverTime ?? undefined),
      field('session.field.clientTime', facts.clientTime),
    ]),
    section('session.section.context', [
      field('session.field.app', facts.appName),
      field('session.field.page', facts.pageName),
      field('session.field.path', facts.pagePath),
      field('session.field.account', facts.username),
      field('session.field.clearance', facts.clearance),
    ]),
    section('session.section.environment', [
      field('session.field.browser', describeUserAgent(facts.userAgent)),
      field('session.field.locale', facts.locale),
      field('session.field.theme', facts.theme),
      field('session.field.online', facts.online ? 'online' : 'offline'),
      field(
        'session.field.viewport',
        facts.viewport ? `${facts.viewport.width}×${facts.viewport.height}` : undefined
      ),
    ]),
    section('session.section.errors', errorFields(facts.recentErrors)),
  ].filter((s): s is DiagnosticSection => s !== null);
  return { generatedAt: facts.clientTime, sections };
}

/** The admin bundle: everything in the user bundle plus runtime transparency + event timeline. */
export function buildAdminBundle(facts: SessionFacts): DiagnosticBundle {
  const user = buildUserBundle(facts);
  const extra = [
    section('session.section.runtime', [
      field('session.field.uptime', facts.runtime?.uptimeSec),
      field('session.field.sseUsers', facts.runtime?.sseUsers),
      field('session.field.sseConnections', facts.runtime?.sseConnections),
    ]),
    section('session.section.state', [
      field('session.field.scopes', facts.contextScopes?.join(', ')),
    ]),
    section(
      'session.section.events',
      (facts.events ?? []).slice(-12).map((e) => ({
        labelKey: 'session.field.eventAt',
        value: `${e.at} · ${e.name}${e.source ? ` (${e.source})` : ''}`,
      }))
    ),
  ].filter((s): s is DiagnosticSection => s !== null);
  return { generatedAt: facts.clientTime, sections: [...user.sections, ...extra] };
}

/**
 * Render a bundle to a copyable text block. Pure: labels are resolved via the injected
 * `labelFor` (the UI passes i18n `t`; tests pass identity) so the function stays deterministic.
 */
export function formatBundle(bundle: DiagnosticBundle, labelFor: (key: string) => string): string {
  const lines: string[] = [`# ${labelFor('session.copyTitle')} — ${bundle.generatedAt}`];
  for (const s of bundle.sections) {
    lines.push('', `## ${labelFor(s.titleKey)}`);
    for (const f of s.fields) lines.push(`- ${labelFor(f.labelKey)}: ${f.value}`);
  }
  return lines.join('\n');
}
