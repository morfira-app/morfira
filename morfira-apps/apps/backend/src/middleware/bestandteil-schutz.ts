import type { NextFunction, Request, Response } from 'express';
import {
  variablenAenderungFuerBestandteil,
  type BestandteilSchluessel,
} from '@morfira/zod-schemas';

import { pool } from '../db/pool.js';
import {
  bestandteilGeschuetzt,
  bestandteilVon,
  gibtEsBestandteile,
} from '../services/bestandteile.js';

/**
 * **Protecting the built-in parts of Morfira on the server** (ADR 0450).
 *
 * One place instead of many: this middleware sits in the admin router behind the audit trail and in
 * front of all sub-routers. For every writing request it looks up in {@link BESTANDTEIL_ROUTEN} what
 * the route does to an app, finds the app (from the path, via the row of the object, or from the
 * body) and rejects the request with `409 SYSTEM_APP_PROTECTED` if it would rebuild a built-in part.
 *
 * **Locked by default.** A route that is missing here and names an app in its path (`/apps/:id/…`)
 * counts as a rebuild. The guard `bestandteil-schutz.test.ts` reads all writing routes of the admin
 * router and fails if one is registered neither as a bundle path nor explicitly as an operator
 * path — and it fires every locked route once against a built-in part.
 */

/** Tables whose row knows its app (`app_id`). Closed list — the name is interpolated. */
type AppTabelle =
  | 'app.application_page'
  | 'app.application_action'
  | 'app.application_report'
  | 'app.application_connector'
  | 'app.application_http_connector'
  | 'app.application_intake'
  | 'app.application_page_element_template'
  | 'app.application_stylesheet'
  | 'app.llm_connection';

/** Where the app of a request comes from. */
export type AppQuelle =
  | { art: 'pfad' }
  | { art: 'zeile'; tabelle: AppTabelle; param: string }
  | { art: 'koerper' };

interface PruefKontext {
  appId: number;
  schluessel: BestandteilSchluessel;
  req: Request;
  params: Record<string, string>;
}

/** `null` = allowed on a built-in part; otherwise the reason for the rejection. */
type Pruefung = (ctx: PruefKontext) => Promise<string | null>;

export type Schutz =
  /** Belongs to the bundle: locked on a built-in part. */
  | { art: 'buendel'; app: AppQuelle }
  /** Belongs to the bundle except for one explicitly allowed case (`erlaubt` says which). */
  | { art: 'bedingt'; app: AppQuelle; erlaubt: string; pruefung: Pruefung }
  /** Belongs to the operator, even on a built-in part: roles, secrets, grants, data. */
  | { art: 'betreiber'; grund: string }
  /** Writes nothing to the app (test run, preview, export). */
  | { art: 'ohne-wirkung'; grund: string }
  /** No app reference: instance, accounts, building blocks, workflows (instance-wide) — or a new app. */
  | { art: 'instanz' };

export interface SchutzEintrag {
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Path pattern relative to `/api/admin`, as written in the route. */
  path: string;
  schutz: Schutz;
}

const PFAD: AppQuelle = { art: 'pfad' };
const KOERPER: AppQuelle = { art: 'koerper' };
const zeile = (tabelle: AppTabelle, param = 'id'): AppQuelle => ({ art: 'zeile', tabelle, param });
const SEITE = zeile('app.application_page', 'pageId');
const AKTION = zeile('app.application_action');
const BERICHT = zeile('app.application_report');
const SQL_CONNECTOR = zeile('app.application_connector');
const HTTP_CONNECTOR = zeile('app.application_http_connector');

type M = SchutzEintrag['method'];
const buendel = (method: M, path: string, app: AppQuelle = PFAD): SchutzEintrag => ({
  method,
  path,
  schutz: { art: 'buendel', app },
});
const betreiber = (method: M, path: string, grund: string): SchutzEintrag => ({
  method,
  path,
  schutz: { art: 'betreiber', grund },
});
const ohneWirkung = (method: M, path: string, grund: string): SchutzEintrag => ({
  method,
  path,
  schutz: { art: 'ohne-wirkung', grund },
});
const instanz = (method: M, path: string): SchutzEintrag => ({
  method,
  path,
  schutz: { art: 'instanz' },
});
const bedingt = (method: M, path: string, erlaubt: string, pruefung: Pruefung): SchutzEintrag => ({
  method,
  path,
  schutz: { art: 'bedingt', app: PFAD, erlaubt, pruefung },
});

// ── The allowed cases on a built-in part ─────────────────────────────────────────────────────────

/** A switched-off built-in part may be switched on again — nothing else on the app row. */
const nurWiedereinschalten: Pruefung = async ({ req }) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const felder = Object.keys(body).filter((k) => body[k] !== undefined);
  return felder.length === 1 && body['isActive'] === true
    ? null
    : 'name, appearance, switching off and public access come with the delivery';
};

/** Values yes, keys and descriptions no (rule in `@morfira/zod-schemas`). */
const nurVariablenWerte: Pruefung = async ({ appId, req }) => {
  const neu = ((req.body ?? {}) as { variables?: unknown }).variables;
  if (!Array.isArray(neu)) return null; // the route rejects the body itself
  const alt = await pool.query<{ key: string; value: string; description: string | null }>(
    'SELECT key, value, description FROM app.application_variable WHERE app_id = $1',
    [appId]
  );
  return variablenAenderungFuerBestandteil(alt.rows, neu as Array<{ key: string }>);
};

const DATEN = 'Daten, nicht Aufbau — Zeilen bestehender Tabellen und Dateien gehören dem Betreiber';
const FREIGABE = 'Freigabe des Betreibers (Opt-in), kein Aufbau';

/**
 * **Every writing route of the admin router** with its classification. Order as in the sub-routers
 * in `routes/admin.ts`. The split between “belongs to the bundle” and “belongs to the operator” is
 * justified by ADR 0450; the guiding question: does the next release replace what the route writes?
 */
export const BESTANDTEIL_ROUTEN: readonly SchutzEintrag[] = [
  // ── mcp-clients ──
  instanz('PUT', '/mcp-settings'),
  instanz('POST', '/mcp-clients'),
  instanz('PUT', '/mcp-clients/:id'),
  instanz('DELETE', '/mcp-clients/:id'),
  // ── betreuung (ADR 0514) ── whom the customer gives insight is decided by the operator, never a bundle
  instanz('POST', '/betreuer'),
  instanz('DELETE', '/betreuer/:id'),
  instanz('PUT', '/betreuer/:id/push'),
  instanz('POST', '/betreuer/:id/push/test'),
  instanz('POST', '/betreuer/:id/totp'),
  instanz('POST', '/betreuer/:id/fenster'),
  instanz('DELETE', '/betreuer/:id/fenster'),
  // ── leitstand (ADR 0517) ── whom the IT service provider looks after is decided by the operator
  instanz('POST', '/leitstand'),
  instanz('DELETE', '/leitstand/:id'),
  // ── apps ──
  instanz('POST', '/apps'),
  bedingt('PUT', '/apps/:appId', 'nur wieder einschalten', nurWiedereinschalten),
  buendel('POST', '/apps/:appId/rename'),
  buendel('DELETE', '/apps/:appId'),
  betreiber(
    'POST',
    '/apps/:appId/versions',
    'Sicherung des Ist-Stands — ändert die App nicht (zurückholen lässt sie sich nicht)'
  ),
  // Since ADR 0451 a built-in part changes its shape only through the in-process reconciliation — the
  // door of the seeds (store with `origin=factory`, apply the latest release) is closed.
  buendel('POST', '/apps/:appId/versions/from-bundle'),
  buendel('POST', '/apps/:appId/versions/:versionId/restore'),
  // ── schema-/connector-/llm-grants ──
  betreiber('POST', '/apps/:appId/schema-grants', FREIGABE),
  betreiber('DELETE', '/apps/:appId/schema-grants/:grantId', FREIGABE),
  betreiber('POST', '/apps/:appId/connector-grants', FREIGABE),
  betreiber('DELETE', '/apps/:appId/connector-grants/:grantId', FREIGABE),
  betreiber('POST', '/apps/:appId/llm-grants', FREIGABE),
  betreiber('DELETE', '/apps/:appId/llm-grants/:grantId', FREIGABE),
  // Which model applies without an explicit choice (ADR 0470) — an operator setting, only from what
  // the operator has granted; not a build step of the app.
  betreiber(
    'PUT',
    '/apps/:appId/ki-standards',
    'Modell-Standards des Betreibers aus dem Freigegebenen, kein Aufbau'
  ),
  // ── pages ──
  ohneWirkung('POST', '/test-query', 'Probelauf einer Abfrage'),
  ohneWirkung('POST', '/test-data-source', 'Probelauf einer Datenquelle'),
  buendel('PUT', '/pages/:pageId', SEITE),
  buendel('POST', '/apps/:appId/pages'),
  // The agent cockpit is a new page of the app (ADR 0594) — a built-in part gets none.
  buendel('POST', '/apps/:appId/agenten-cockpit-seite'),
  buendel('PATCH', '/apps/:appId/pages/reorder'),
  buendel('PATCH', '/pages/:pageId/meta', SEITE),
  buendel('DELETE', '/pages/:pageId', SEITE),
  buendel('POST', '/pages/:pageId/duplicate', SEITE),
  buendel('PUT', '/pages/:pageId/ui-rules', SEITE),
  buendel('POST', '/pages/:pageId/versions/:v/restore', SEITE),
  buendel('POST', '/element-templates', KOERPER),
  buendel('DELETE', '/element-templates/:id', zeile('app.application_page_element_template')),
  // ── actions ──
  buendel('POST', '/apps/:appId/actions'),
  ohneWirkung('POST', '/apps/:appId/actions/check-sql', 'checks the SQL of a draft'),
  buendel('PUT', '/actions/:id', AKTION),
  buendel('DELETE', '/actions/:id', AKTION),
  buendel('POST', '/actions/:id/webhook', AKTION),
  buendel('DELETE', '/actions/:id/webhook', AKTION),
  // ── reports ──
  buendel('POST', '/apps/:appId/reports'),
  buendel('PUT', '/reports/:id', BERICHT),
  buendel('DELETE', '/reports/:id', BERICHT),
  // ── connectors (SQL + HTTP) ──
  buendel('POST', '/apps/:appId/connectors'),
  instanz('POST', '/global/connectors'),
  buendel('PUT', '/connectors/:id', SQL_CONNECTOR),
  buendel('DELETE', '/connectors/:id', SQL_CONNECTOR),
  ohneWirkung('POST', '/connectors/:id/test', 'Verbindungstest'),
  buendel('POST', '/apps/:appId/http-connectors'),
  instanz('POST', '/global/http-connectors'),
  buendel('POST', '/apps/:appId/http-connectors/scaffold'),
  instanz('POST', '/global/http-connectors/scaffold'),
  instanz('POST', '/openapi-index'),
  instanz('POST', '/openapi-index/upload'),
  ohneWirkung('POST', '/openapi-index/:id/search', 'Suche im Index'),
  ohneWirkung('POST', '/openapi-index/:id/proposal', 'Vorschlag, speichert nichts'),
  buendel('PUT', '/http-connectors/:id', HTTP_CONNECTOR),
  buendel('DELETE', '/http-connectors/:id', HTTP_CONNECTOR),
  ohneWirkung('POST', '/http-connectors/:id/test', 'Verbindungstest'),
  ohneWirkung('POST', '/http-connectors/:id/operation-test', 'Probelauf einer Operation'),
  betreiber(
    'POST',
    '/apps/:appId/secrets',
    'Geheimnisse setzt der Betreiber (CORE_ADMIN_KEY, CORE_API_KEY …)'
  ),
  instanz('POST', '/global/secrets'),
  betreiber('DELETE', '/apps/:appId/secrets/:key', 'Geheimnisse setzt der Betreiber'),
  instanz('DELETE', '/global/secrets/:key'),
  // ── connector-vorlagen ──
  ohneWirkung(
    'POST',
    '/apps/:appId/http-connectors/from-template/preview',
    'Vorschau, legt nichts an'
  ),
  ohneWirkung('POST', '/global/http-connectors/from-template/preview', 'Vorschau'),
  buendel('POST', '/apps/:appId/http-connectors/from-template'),
  instanz('POST', '/global/http-connectors/from-template'),
  ohneWirkung('POST', '/skills/:id/connector-templates/vergleich', 'Vergleich, speichert nichts'),
  // ── connector-oauth: connecting an account is like setting a secret ──
  betreiber('POST', '/http-connectors/:id/oauth/start', 'Konto verbinden — wie ein Geheimnis'),
  betreiber('POST', '/http-connectors/oauth/complete', 'Konto verbinden — wie ein Geheimnis'),
  betreiber('DELETE', '/http-connectors/:id/oauth', 'Konto trennen — wie ein Geheimnis'),
  // ── llm ──
  buendel('POST', '/apps/:appId/llm-connections'),
  instanz('POST', '/global/llm-connections'),
  buendel('PUT', '/llm-connections/:id', zeile('app.llm_connection')),
  buendel('DELETE', '/llm-connections/:id', zeile('app.llm_connection')),
  ohneWirkung('POST', '/llm-connections/:slug/test', 'Verbindungstest'),
  buendel('PUT', '/apps/:appId/llm-default'),
  instanz('PUT', '/global/llm-default'),
  // ── intake ──
  buendel('POST', '/apps/:appId/intakes'),
  buendel('PUT', '/intakes/:id', zeile('app.application_intake')),
  buendel('DELETE', '/intakes/:id', zeile('app.application_intake')),
  ohneWirkung('POST', '/intakes/:id/test', 'Verbindungstest'),
  // ── data: variables, data model (bundle), rows and files (operator) ──
  bedingt(
    'PUT',
    '/apps/:appId/variables',
    'nur Werte bestehender Variablen und die Betreiber-Schalter',
    nurVariablenWerte
  ),
  buendel('POST', '/apps/:appId/variables/versions/:v/restore'),
  buendel('POST', '/apps/:appId/collections/:collection/crud-page'),
  betreiber('POST', '/apps/:appId/records/import', DATEN),
  ohneWirkung('POST', '/apps/:appId/records/import/preview', 'Vorschau eines Imports'),
  ohneWirkung('POST', '/apps/:appId/records/infer-schema', 'Schema-Vorschlag'),
  betreiber('POST', '/apps/:appId/records/:collection/samples', DATEN),
  betreiber('DELETE', '/apps/:appId/records/:collection/samples', DATEN),
  ohneWirkung('POST', '/apps/:appId/records/schemas/:collection/impact', 'Auswirkungs-Analyse'),
  ohneWirkung(
    'POST',
    '/apps/:appId/records/schemas/:collection/meaning-suggestions',
    'KI-Vorschlag, schreibt nichts'
  ),
  buendel('PUT', '/apps/:appId/records/schemas/:collection'),
  buendel('DELETE', '/apps/:appId/records/schemas/:collection'),
  buendel('DELETE', '/apps/:appId/records/collections/:collection'),
  betreiber('POST', '/apps/:appId/records/shift-dates', DATEN),
  betreiber('DELETE', '/apps/:appId/records/demo', DATEN),
  betreiber('POST', '/apps/:appId/records/collections/:collection/truncate', DATEN),
  buendel('POST', '/apps/:appId/records/collections/:collection/duplicate'),
  buendel('POST', '/apps/:appId/records/collections/:collection/rename'),
  buendel('POST', '/apps/:appId/snapshots/:id/restore'),
  betreiber('DELETE', '/apps/:appId/snapshots/:id', DATEN),
  buendel('PUT', '/apps/:appId/saved-queries/:name'),
  buendel('DELETE', '/apps/:appId/saved-queries/:name'),
  betreiber('POST', '/apps/:appId/resources', DATEN),
  betreiber('DELETE', '/apps/:appId/resources/:id', DATEN),
  // ── workflows: instance-wide (ADR 0434), not part of a bundle ──
  instanz('POST', '/workflows'),
  instanz('PUT', '/workflows/:id'),
  instanz('DELETE', '/workflows/:id'),
  instanz('POST', '/workflows/:id/run'),
  instanz('POST', '/workflow-runs/:runId/resume'),
  instanz('POST', '/workflow-runs/:runId/data-rollback'),
  instanz('POST', '/workflows/:id/versions/:v/restore'),
  instanz('POST', '/workflows/:id/abfrage/jetzt'),
  instanz('POST', '/workflows/:id/abfrage/zuruecksetzen'),
  instanz('POST', '/workflows/:id/abfrage/verwerfen'),
  instanz('POST', '/workflows/:id/abfrage/laeufe/:runId/erneut'),
  instanz('POST', '/workflows/:id/abfrage/laeufe/:runId/verwerfen'),
  instanz('POST', '/workflows/:id/subscriptions'),
  instanz('DELETE', '/workflow-subscriptions/:id'),
  // ── versions (Aktion, Bericht) ──
  buendel('POST', '/actions/:id/versions/:v/restore', AKTION),
  buendel('POST', '/reports/:id/versions/:v/restore', BERICHT),
  // ── building-blocks: instanzweit ──
  instanz('POST', '/element-types'),
  instanz('PUT', '/element-types/:id'),
  instanz('DELETE', '/element-types/:id'),
  instanz('POST', '/action-step-types'),
  instanz('PUT', '/action-step-types/:id'),
  instanz('DELETE', '/action-step-types/:id'),
  instanz('POST', '/skill-catalog/:key/install'),
  instanz('POST', '/skills'),
  instanz('PUT', '/skills/:id'),
  instanz('POST', '/skills/:id/activate'),
  instanz('POST', '/skills/:id/deactivate'),
  instanz('POST', '/skills/:id/approve'),
  instanz('POST', '/skills/:id/versions/:v/restore'),
  instanz('DELETE', '/skills/:id'),
  // ── js-functions, solver-models ──
  buendel('PUT', '/apps/:appId/js-functions/:name'),
  buendel('DELETE', '/apps/:appId/js-functions/:name'),
  ohneWirkung('POST', '/apps/:appId/js-functions/:name/run', 'Probelauf in der Sandbox'),
  buendel('PUT', '/apps/:appId/solver-models/:name'),
  buendel('PATCH', '/apps/:appId/solver-models/:name'),
  buendel('DELETE', '/apps/:appId/solver-models/:name'),
  // ── access, konten ──
  instanz('POST', '/users/:username/revoke-sessions'),
  betreiber(
    'POST',
    '/apps/:appId/access-requests/:id/resolve',
    'Zugriff entscheidet der Betreiber'
  ),
  instanz('POST', '/konten'),
  instanz('PATCH', '/konten/:id'),
  instanz('POST', '/konten/:id/reset-password'),
  instanz('DELETE', '/konten/:id'),
  instanz('PUT', '/konten/:id/pin'),
  instanz('DELETE', '/konten/:id/pin'),
  instanz('DELETE', '/konten/:id/totp'),
  instanz('PUT', '/konten/:id/personen'),
  instanz('PUT', '/konten/:id/pruefliste/workflows/:workflowId'),
  instanz('PUT', '/konten/:id/pruefliste/zugaenge/:zugangId'),
  instanz('POST', '/konten/:id/personen/:personId/entsperren'),
  // ── ops ──
  ohneWirkung('POST', '/app-templates', 'liest die App nur — die Vorlage ist eine eigene Kopie'),
  ohneWirkung('POST', '/app-templates/import/preview', 'reads the file, writes nothing'),
  instanz('POST', '/app-templates/import'),
  instanz('POST', '/app-templates/:id/instantiate'),
  instanz('DELETE', '/app-templates/:id'),
  ohneWirkung('POST', '/presence/:type/:id', 'Anwesenheits-Signal'),
  ohneWirkung('DELETE', '/presence/:type/:id', 'Anwesenheits-Signal'),
  // The factory state (ADR 0066) is the return path of an operator who rebuilds — nobody rebuilds a
  // built-in part, and the reconciliation holds the shipped state (ADR 0451).
  buendel('POST', '/apps/:appId/factory'),
  buendel('POST', '/apps/:appId/factory/reset'),
  ohneWirkung('POST', '/apps/import/preview', 'Vorschau eines Imports'),
  instanz('POST', '/apps/import'),
  ohneWirkung('POST', '/apps/:appId/export/package', 'Ausfuhr'),
  instanz('POST', '/apps/import/package'),
  ohneWirkung('POST', '/apps/:appId/git/export', 'Ausfuhr in ein Verzeichnis'),
  instanz('POST', '/git/import'),
  instanz('POST', '/git/push'),
  instanz('POST', '/git/pull'),
  instanz('PUT', '/instance-settings'),
  instanz('PUT', '/instance-settings/features'),
  instanz('PUT', '/ai/default-model'),
  instanz('PUT', '/ai/function-models'),
  instanz('POST', '/ai-runs/:id/data-rollback'),
  instanz('POST', '/ai-runs/:id/rating'),
  instanz('DELETE', '/ai-agent/conversations/:id'),
  // The conversation itself changes nothing; each tool checks for itself (`bestandteil-werkzeuge.ts`).
  ohneWirkung('POST', '/ai-agent/chat', 'Werkzeuge prüfen einzeln'),
  ohneWirkung('POST', '/ai-agent/chat/stream', 'Werkzeuge prüfen einzeln'),
  // ── Datenbank ──
  instanz('POST', '/db-console/query'),
  ohneWirkung('POST', '/apps/:appId/db/export', 'Ausfuhr'),
  buendel('POST', '/apps/:appId/db/ddl'),
  betreiber('POST', '/apps/:appId/db/write', DATEN),
  instanz('POST', '/db-health/cancel/:pid'),
  betreiber('POST', '/apps/:appId/db/backups/:name/load', DATEN),
  betreiber('POST', '/apps/:appId/snapshots/:id/restore-rows', DATEN),
  ohneWirkung('POST', '/apps/:appId/db/transfer/preview', 'Vorschau'),
  buendel('POST', '/apps/:appId/db/transfer'),
  buendel('POST', '/apps/:appId/db/transfer/schedule'),
  // ── help, retention, backups, operations ──
  instanz('PUT', '/help/:category/:typeKey'),
  instanz('POST', '/retention/policies'),
  instanz('PUT', '/retention/policies/:id'),
  instanz('DELETE', '/retention/policies/:id'),
  instanz('POST', '/retention/policies/:id/run'),
  instanz('POST', '/retention/archive/:id/restore'),
  instanz('POST', '/backups/run'),
  instanz('POST', '/operations/test-mail'),
  instanz('POST', '/operations/wurzelzertifikat/bestaetigen'),
  instanz('POST', '/operations/ai-budgets'),
  instanz('PUT', '/operations/ai-budgets/:id'),
  instanz('DELETE', '/operations/ai-budgets/:id'),
  instanz('PUT', '/operations/ai-usage/timezone'),
  // Fetch Core's own runs now (ADR 0463) — reads from Core, writes only `ai_usage`.
  instanz('POST', '/operations/ai-usage/core-import'),
  instanz('PUT', '/operations/ai-costs/currency'),
  instanz('PUT', '/operations/ai-costs/rates/:currency'),
  instanz('DELETE', '/operations/ai-costs/rates/:from/:to'),
  instanz('POST', '/operations/ai-costs/prices'),
  instanz('PUT', '/operations/ai-costs/prices/:id'),
  instanz('DELETE', '/operations/ai-costs/prices/:id'),
  instanz('POST', '/operations/ai-costs/backfill'),
  instanz('PUT', '/operations/alert-settings'),
  // Fetch Core's events now and deliver them (ADR 0465) — writes only `core_ereignis`.
  instanz('POST', '/operations/core-events/import'),
  // ── pruefstand (ADR 0481): an image verdict writes only the usage row ──
  ohneWirkung(
    'POST',
    '/pruefstand/sicht-urteil',
    'Bild-Urteil des Prüfstands, schreibt nichts an einer App'
  ),
  // Warm up the view (ADR 0500): looks at a page, writes nothing.
  ohneWirkung('POST', '/pruefstand/blick', 'Blick des Prüfstands zum Anwärmen, liest nur'),
  // ── stylesheets (own path `/stylesheets`, ADR 0095): the app is in the body or on the row ──
  buendel('POST', '/stylesheets', KOERPER),
  buendel('PUT', '/stylesheets/:id', zeile('app.application_stylesheet')),
  buendel('POST', '/stylesheets/:id/active', zeile('app.application_stylesheet')),
  buendel('DELETE', '/stylesheets/:id', zeile('app.application_stylesheet')),
  ohneWirkung('POST', '/stylesheets/preview', 'Kompiliert ohne zu speichern'),
];

// ── Abgleich Anfrage → Eintrag ───────────────────────────────────────────────────────────────────

interface Kompiliert {
  eintrag: SchutzEintrag;
  re: RegExp;
  params: number;
}

function musterZuRegExp(pattern: string): RegExp {
  const body = pattern
    .split('/')
    .map((seg) =>
      seg.startsWith(':') ? `(?<${seg.slice(1)}>[^/]+)` : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    )
    .join('/');
  // Express compares case-insensitively and tolerates a trailing slash.
  return new RegExp(`^${body}/?$`, 'i');
}

// Literals before placeholders: `/apps/import/preview` must never be read as `/apps/:appId/…`.
const KOMPILIERT: readonly Kompiliert[] = BESTANDTEIL_ROUTEN.map((eintrag) => ({
  eintrag,
  re: musterZuRegExp(eintrag.path),
  params: eintrag.path.split('/').filter((s) => s.startsWith(':')).length,
})).sort((a, b) => a.params - b.params);

/** The entry for a request (path relative to `/api/admin`) together with its placeholders — or none. */
export function schutzEintragFuer(
  method: string,
  path: string
): { eintrag: SchutzEintrag; params: Record<string, string> } | null {
  for (const k of KOMPILIERT) {
    if (k.eintrag.method !== method) continue;
    const m = k.re.exec(path);
    if (m) return { eintrag: k.eintrag, params: { ...(m.groups ?? {}) } };
  }
  return null;
}

/** A route that is missing here: if it names an app in its path, it is locked (default). */
const UNBEKANNT_MIT_APP = /^\/apps\/(?<appId>\d+)(?:\/|$)/i;

function zahl(roh: unknown): number | null {
  const n = typeof roh === 'number' ? roh : Number(roh);
  return Number.isInteger(n) && n > 0 ? n : null;
}

async function appAus(
  quelle: AppQuelle,
  params: Record<string, string>,
  req: Request
): Promise<number | null> {
  switch (quelle.art) {
    case 'pfad':
      return zahl(params['appId']);
    case 'koerper':
      return zahl(((req.body ?? {}) as { appId?: unknown }).appId);
    case 'zeile': {
      const id = zahl(params[quelle.param]);
      if (id === null) return null; // the route rejects the identifier itself
      const res = await pool.query<{ app_id: number | null }>(
        `SELECT app_id FROM ${quelle.tabelle} WHERE id = $1`,
        [id]
      );
      return res.rows[0]?.app_id ?? null;
    }
  }
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function bestandteilSchutz(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  if (!MUTATING.has(req.method) || !(await gibtEsBestandteile())) {
    next();
    return;
  }
  const treffer = schutzEintragFuer(req.method, req.path);
  let schutz: Schutz;
  let params: Record<string, string>;
  if (treffer) {
    schutz = treffer.eintrag.schutz;
    params = treffer.params;
  } else {
    const m = UNBEKANNT_MIT_APP.exec(req.path);
    if (!m) {
      next();
      return;
    }
    schutz = { art: 'buendel', app: PFAD };
    params = { appId: m.groups?.['appId'] ?? '' };
  }
  if (schutz.art !== 'buendel' && schutz.art !== 'bedingt') {
    next();
    return;
  }
  const appId = await appAus(schutz.app, params, req);
  const schluessel = await bestandteilVon(appId);
  if (appId === null || schluessel === null) {
    next();
    return;
  }
  if (schutz.art === 'bedingt') {
    const grund = await schutz.pruefung({ appId, schluessel, req, params });
    if (grund === null) {
      next();
      return;
    }
    throw bestandteilGeschuetzt(appId, schluessel, grund);
  }
  throw bestandteilGeschuetzt(appId, schluessel);
}
