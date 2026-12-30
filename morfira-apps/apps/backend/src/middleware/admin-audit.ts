import type { Request, Response, NextFunction } from 'express';
import { pool } from '../db/pool.js';
import { audit } from '../services/audit-service.js';
import { currentRequestContext } from '../services/request-context.js';

/**
 * **Admin audit trail** (ADR 0174): every mutating request under `/api/admin` leaves an
 * audit entry — without every route having to think of it.
 *
 * Until here every route logged for itself, and many did not: saving a page,
 * UI rules, creating/duplicating/restoring pages, element templates, changes to SQL and
 * HTTP connectors, workflows and subscriptions, element types. Who had changed something on an instance
 * could not be determined for exactly the objects that are asked about first
 * in an emergency. The model is Core's `AuditTrailMiddleware`.
 *
 * **No duplication:** if the route itself writes a targeted entry (with before/after),
 * the request context remembers it (`auditWritten`), and the trail stays silent. It only adds where
 * nothing was logged.
 *
 * **No secrets:** what is logged is method, path pattern (IDs replaced by `:id`),
 * status, user and the IDs from the path — **never** the request body (it holds
 * connector passwords, secret values, tokens) and never the query.
 *
 * **Successes only:** a rejected request (≥ 400) changed nothing.
 */

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Mutating methods that change **nothing** in the configuration — each with a reason. The guard
 * (`admin-audit-trail.test.ts`) checks that every entry hits an existing route and is never a
 * PUT/PATCH; an orphaned exception would otherwise never be noticed.
 */
export const ADMIN_AUDIT_EXEMPT: ReadonlyArray<{ method: string; path: string; reason: string }> = [
  { method: 'POST', path: '/test-query', reason: 'Probelauf einer Abfrage, speichert nichts' },
  {
    method: 'POST',
    path: '/skills/:id/connector-templates/vergleich',
    reason: 'Vergleich der Konnektor-Vorlagen vor Update/Rückgriff — speichert nichts (ADR 0449)',
  },
  { method: 'POST', path: '/test-data-source', reason: 'Probelauf einer Datenquelle' },
  {
    method: 'POST',
    path: '/apps/:appId/actions/check-sql',
    reason: 'The database reads the SQL of a draft and executes nothing (ADR 0641)',
  },
  { method: 'POST', path: '/connectors/:id/test', reason: 'Verbindungstest' },
  { method: 'POST', path: '/http-connectors/:id/test', reason: 'Verbindungstest' },
  {
    method: 'POST',
    path: '/http-connectors/:id/operation-test',
    reason:
      'Probelauf einer Operation — sendet nur GET lesend, speichert nichts; ein bestätigtes lesendes POST protokolliert die Route selbst (ADR 0440)',
  },
  { method: 'POST', path: '/intakes/:id/test', reason: 'Verbindungstest' },
  {
    method: 'POST',
    path: '/openapi-index/:id/search',
    reason: 'Suche im Index einer API-Beschreibung — liest nur den Speicher (ADR 0444)',
  },
  {
    method: 'POST',
    path: '/openapi-index/:id/proposal',
    reason: 'Vorschlag für eine Operation — speichert nichts (ADR 0444)',
  },
  { method: 'POST', path: '/llm-connections/:slug/test', reason: 'Verbindungstest' },
  { method: 'POST', path: '/apps/:appId/records/import/preview', reason: 'Vorschau eines Imports' },
  {
    method: 'POST',
    path: '/apps/:appId/records/infer-schema',
    reason: 'Schema-Vorschlag, speichert nichts',
  },
  {
    method: 'POST',
    path: '/apps/:appId/records/schemas/:collection/impact',
    reason: 'Auswirkungs-Analyse vor einer Schema-Änderung',
  },
  {
    method: 'POST',
    path: '/apps/:appId/records/schemas/:collection/meaning-suggestions',
    reason: 'KI-Vorschlag für den Editor — schreibt nichts, gezählt wird in ai_usage (ADR 0246)',
  },
  { method: 'POST', path: '/stylesheets/preview', reason: 'Kompiliert ohne zu speichern' },
  { method: 'POST', path: '/apps/import/preview', reason: 'Vorschau eines App-Imports' },
  {
    method: 'POST',
    path: '/apps/:appId/http-connectors/from-template/preview',
    reason: 'Vorschau einer Konnektor-Vorlage — legt nichts an (ADR 0447)',
  },
  {
    method: 'POST',
    path: '/global/http-connectors/from-template/preview',
    reason: 'Vorschau einer Konnektor-Vorlage — legt nichts an (ADR 0447)',
  },
  {
    method: 'POST',
    path: '/presence/:type/:id',
    reason: 'Anwesenheits-Signal im Editor, flüchtig',
  },
  {
    method: 'DELETE',
    path: '/presence/:type/:id',
    reason: 'Anwesenheits-Signal im Editor, flüchtig',
  },
  {
    method: 'POST',
    path: '/pruefstand/blick',
    reason: 'Blick auf eine Seite zum Anwärmen des Dienstes — liest nur (ADR 0500)',
  },
  {
    method: 'POST',
    path: '/ai-agent/chat',
    reason: 'Gespräch; jedes Werkzeug des Assistenten protokolliert selbst mit runId (ADR 0120)',
  },
  {
    method: 'POST',
    path: '/ai-agent/chat/stream',
    reason: 'Gespräch; jedes Werkzeug des Assistenten protokolliert selbst mit runId (ADR 0120)',
  },
];

function patternToRegExp(pattern: string): RegExp {
  const body = pattern
    .split('/')
    .map((seg) => (seg.startsWith(':') ? '[^/]+' : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('/');
  return new RegExp(`^${body}/?$`);
}

const EXEMPT = ADMIN_AUDIT_EXEMPT.map((e) => ({ method: e.method, re: patternToRegExp(e.path) }));

export function isAdminAuditExempt(method: string, path: string): boolean {
  return EXEMPT.some((e) => e.method === method && e.re.test(path));
}

/** A path segment that is an ID (number or UUID) — in the pattern it becomes `:id`. */
const ID_SEGMENT = /^(?:\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export interface AdminAuditTarget {
  route: string;
  objectType: string;
  objectId: string | null;
  appId: number | null;
}

/**
 * Read the log target from the path (relative to `/api/admin`). Pure. A leading
 * `/apps/<id>` is the app (and drops out of the object type), `/global` the instance level.
 */
export function adminAuditTarget(path: string): AdminAuditTarget {
  const segments = path.split('/').filter(Boolean).map(decodeSegment);
  let appId: number | null = null;
  let rest = segments;
  if (rest[0] === 'apps' && rest[1] !== undefined && /^\d+$/.test(rest[1])) {
    appId = Number(rest[1]);
    rest = rest.slice(2);
  } else if (rest[0] === 'global') {
    rest = rest.slice(1);
  }
  const objectType = rest.find((s) => !ID_SEGMENT.test(s)) ?? (appId !== null ? 'apps' : 'admin');
  const typeIndex = rest.indexOf(objectType);
  const nextSegment = typeIndex >= 0 ? rest[typeIndex + 1] : undefined;
  const objectId =
    nextSegment !== undefined && ID_SEGMENT.test(nextSegment)
      ? nextSegment
      : appId !== null && rest.length === 0
        ? String(appId)
        : null;
  const route = '/' + segments.map((s) => (ID_SEGMENT.test(s) ? ':id' : s)).join('/');
  return { route, objectType, objectId, appId };
}

function decodeSegment(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * Objects whose row knows its app: without an app ID in the path (e.g. `PUT /pages/42`) the
 * entry would otherwise not appear in the audit log **of the app**, where an admin looks for it. It is looked up
 * **after** the route (the request does not wait for it); after a DELETE the row no longer
 * exists — then the entry stays instance-wide, with object type and ID.
 */
const APP_OWNER_TABLE: Readonly<Record<string, string>> = {
  pages: 'app.application_page',
  actions: 'app.application_action',
  reports: 'app.application_report',
  connectors: 'app.application_connector',
  'http-connectors': 'app.application_http_connector',
  intakes: 'app.application_intake',
};

async function lookupOwnerApp(target: AdminAuditTarget): Promise<number | null> {
  const table = APP_OWNER_TABLE[target.objectType];
  if (!table || target.objectId === null || !/^\d+$/.test(target.objectId)) return null;
  try {
    const res = await pool.query<{ app_id: number | null }>(
      `SELECT app_id FROM ${table} WHERE id = $1`,
      [Number(target.objectId)]
    );
    return res.rows[0]?.app_id ?? null;
  } catch {
    // The assignment is a convenience; without it the entry is in the log anyway.
    return null;
  }
}

/** The entry itself — separate, so that the callback need not know anything about Express. */
async function writeTrailEntry(
  target: AdminAuditTarget,
  username: string,
  method: string,
  status: number
): Promise<void> {
  const appId = target.appId ?? (method === 'DELETE' ? null : await lookupOwnerApp(target));
  await audit({
    appId,
    username,
    action: `admin:${method.toLowerCase()}`,
    objectType: target.objectType,
    objectId: target.objectId,
    after: { method, route: target.route, status },
  });
}

export function adminAuditTrail(req: Request, res: Response, next: NextFunction): void {
  if (!MUTATING.has(req.method) || isAdminAuditExempt(req.method, req.path)) {
    next();
    return;
  }
  const target = adminAuditTarget(req.path);
  // Grab the context **now**: the `finish` callback does not necessarily run in the request's
  // context, but the object is the same one into which `logAudit` writes its `auditWritten`.
  const ctx = currentRequestContext();
  const username = req.auth?.username ?? 'unknown';
  const method = req.method;

  res.on('finish', () => {
    if (res.statusCode >= 400 || ctx?.auditWritten) return;
    // `audit` swallows write errors itself (and counts them, rule 21e).
    void writeTrailEntry(target, username, method, res.statusCode);
  });
  next();
}
