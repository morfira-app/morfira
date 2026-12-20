// ── App scope: elements belong to an app, not only to a page ─────────────────────────────────
// Audit S-04/S-05 (cross-app IDOR). `requireAppAccess` checks the `:appId` from the URL — the
// subsequent element lookup, however, ran over the **global** `page_id` or element `id`, without a
// join on `app_id`. Whoever had access to *any* app could thereby pass the page ID of a
// foreign app and have its data sources executed; with local `sql` sources foreign data
// flows out this way.
//
// The public router did it right from the start ("guard against resolving another app's
// page") — the omission in the authenticated path was an oversight. Instead of repeating the join in
// three places, it lives here: **one** place where app membership is enforced.

import { pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';
import { pruefeSeite, type Seitensicht } from './seitenrecht/sichtbar.js';
import { elementSicht } from './seitenrecht/element-recht.js';
import { elementeDerSeiten } from './seitenrecht/elemente.js';
import {
  expandFragments,
  type FragmentDef,
  type PageElement as FragmentPageElement,
} from './fragments.js';

/** An element as the runtime needs it — always already checked against the app. */
export interface ScopedElement {
  id: number;
  element_type: string;
  ref_name: string | null;
  data_source: Record<string, unknown> | null;
  config: Record<string, unknown> | null;
}

const SELECT_SCOPED = `SELECT e.id, e.element_type, e.data_source, e.config, e.ref_name
     FROM app.application_page_element e
     JOIN app.application_page p ON p.id = e.page_id
     WHERE e.page_id = $1 AND p.app_id = $2 AND e.is_active = true`;

/**
 * The active elements of a page of **this** app (optionally narrowed to individual IDs).
 * If the page belongs to another app, the result is empty — no error, because a 404 versus
 * a 403 does not reveal whether the foreign page exists at all.
 *
 * **Page permission** (ADR 0330): `sicht` is mandatory. If the caller may not see the page, it ends
 * here with 403 — at this one place through which every element route goes. Without the check
 * hiding a menu entry would be worthless: the invoice list would come with its `pageId` via `/resolve`.
 *
 * **Permissions per element** (ADR 0336): an element that the person may not see is missing from the list;
 * if they ask for it expressly, it ends with 403. For that all elements of the page are read — an
 * element inherits its permission from the container it stands in.
 */
export async function scopedPageElements(
  appId: number,
  pageId: number,
  sicht: Seitensicht,
  elementIds?: number[]
): Promise<ScopedElement[]> {
  pruefeSeite(sicht, pageId);
  const narrow = elementIds && elementIds.length > 0;
  if (sicht === 'alle') {
    const result = await pool.query<ScopedElement>(
      narrow ? `${SELECT_SCOPED} AND e.id = ANY($3::int[])` : SELECT_SCOPED,
      narrow ? [pageId, appId, elementIds] : [pageId, appId]
    );
    return result.rows;
  }
  const { rows } = await pool.query<ScopedElement>(SELECT_SCOPED, [pageId, appId]);
  const { versteckt } = elementSicht(rows, sicht, pageId);
  if (!narrow) return rows.filter((r) => !versteckt.has(r.id));
  if (elementIds.some((id) => versteckt.has(id))) {
    throw new AppError(
      403,
      'ELEMENT_FORBIDDEN',
      'This element is not released to you'
    ).withMessageKey('serverErrors.appScope.elementNotReleased');
  }
  return rows.filter((r) => elementIds.includes(r.id));
}

/**
 * A single element of this app — or a 404. For the endpoints that need exactly one
 * (server paging, SSE proxy): they used to run over `id = $1 AND page_id = $2`, i.e. over two
 * global IDs without app reference.
 */
export async function scopedElement(
  appId: number,
  pageId: number,
  sicht: Seitensicht,
  elementId: number
): Promise<ScopedElement> {
  const rows = await scopedPageElements(appId, pageId, sicht, [elementId]);
  const element = rows[0];
  if (!element) throw new AppError(404, 'NOT_FOUND', 'Element not found');
  return element;
}

/**
 * Like `scopedElement`, but also for elements that a `fragment` brings in. They have **negative**
 * synthetic IDs (`-(fragmentElementId * 100 + index + 1)`, ADR 0062) and are not in
 * `application_page_element` — their configuration arises only on expansion. Instead of guessing the
 * ID, the carrying `fragment` element (checked against the app) is expanded exactly
 * as in the page load and the matching child is picked out: the same configuration that the
 * viewer was rendered.
 */
export async function scopedRuntimeElement(
  appId: number,
  pageId: number,
  sicht: Seitensicht,
  elementId: number
): Promise<ScopedElement> {
  if (elementId > 0) return scopedElement(appId, pageId, sicht, elementId);

  // A fragment child inherits the permission of the page on which its carrier stands (spike V6): the
  // named page is checked, and the carrier must stand on it.
  pruefeSeite(sicht, pageId);
  const parentId = Math.floor((-elementId - 1) / 100);
  if (parentId <= 0) throw new AppError(404, 'NOT_FOUND', 'Element not found');
  const parent = await scopedElement(appId, pageId, sicht, parentId);
  const fragmentName = (parent.config as { fragmentName?: unknown } | null)?.fragmentName;
  if (parent.element_type !== 'fragment' || typeof fragmentName !== 'string') {
    throw new AppError(404, 'NOT_FOUND', 'Element not found');
  }
  const fragRows = await pool.query<{ name: string; config: FragmentDef }>(
    'SELECT name, config FROM app.application_fragment WHERE app_id = $1 AND name = $2',
    [appId, fragmentName]
  );
  const { elements } = expandFragments(
    [{ ...parent, config: parent.config ?? {} } satisfies FragmentPageElement],
    [],
    new Map(fragRows.rows.map((f) => [f.name, f.config]))
  );
  const child = elements.find((el) => el.id === elementId);
  if (!child) throw new AppError(404, 'NOT_FOUND', 'Element not found');
  // A permission in the fragment itself (on the child or on a container in it, ADR 0336); that of the carrier
  // and its containers `scopedElement` above has already checked.
  const recht = elementSicht(
    [parent, ...elements].map((e) => ({
      id: e.id,
      config: (e.config ?? null) as Record<string, unknown> | null,
    })),
    sicht,
    pageId
  );
  if (recht.versteckt.has(elementId)) {
    throw new AppError(
      403,
      'ELEMENT_FORBIDDEN',
      'This element is not released to you'
    ).withMessageKey('serverErrors.appScope.elementNotReleased');
  }
  return {
    id: child.id,
    element_type: child.element_type,
    ref_name: child.ref_name,
    data_source: (child.data_source ?? null) as Record<string, unknown> | null,
    config: (child.config ?? null) as Record<string, unknown> | null,
  };
}

// ── Workflows: orchestrated globally, but not visible from every app ───────────────────────────
// Audit S-12. Workflows are deliberately cross-app (ADR 0019) — that is why `workflow` has no
// `app_id`, and the runtime endpoints simply had **no** scope: `/apps/:appId/workflow-runs`
// read the `:appId` and never used it, the single run went via `r.id = $1`, and the start
// endpoint accepted every `workflowId`. An editor on *any* app could thereby
// view foreign runs and start foreign workflows.
//
// The viable relationship is **embedding**: an app may see and start the workflows
// that its own pages embed (`workflow-trigger`/`workflow-status` with `config.workflowId`).
// A global administrator stays unrestricted — for them the instance is the scope.

// `task-list` (ADR 0416) embeds several workflows with `workflowIds` — the "My tasks" list
// should also show workflows that an event starts and that no button on a page triggers.
export const WORKFLOW_ELEMENTS = ['workflow-trigger', 'workflow-status', 'task-list'];

/** The workflow IDs that an element embeds (`workflowId` and/or `workflowIds`). */
export function workflowIdsOfElement(config: Record<string, unknown>): number[] {
  const roh = [
    config['workflowId'],
    ...(Array.isArray(config['workflowIds']) ? config['workflowIds'] : []),
  ];
  return roh
    .map((v) => String(v ?? ''))
    .filter((v) => /^[0-9]+$/.test(v))
    .map(Number);
}

/**
 * The workflow IDs that the pages of this app embed — since ADR 0331 only the pages that
 * `sicht` permits, only active pages and elements, and also via fragments (spike V1, L23).
 * `schreibend` (ADR 0335): only pages via which the person may write — for start, resume
 * and interaction. Run list, single run and status read also via a page only for reading.
 */
export async function appWorkflowIds(
  appId: number,
  sicht: Seitensicht,
  { schreibend = false }: { schreibend?: boolean } = {}
): Promise<number[]> {
  const ids = new Set<number>();
  for (const e of await elementeDerSeiten(appId, sicht, WORKFLOW_ELEMENTS)) {
    if (schreibend && e.nurLesen) continue;
    for (const id of workflowIdsOfElement(e.config)) ids.add(id);
  }
  return [...ids];
}

/**
 * May this app start/see this workflow? Without the check the `:appId` in the path is
 * decoration — and `requireRole('editor')` on any app suffices to trigger every workflow of the
 * instance. Since ADR 0331: via a page that the caller may see.
 */
export async function assertWorkflowInApp(
  appId: number,
  workflowId: number,
  sicht: Seitensicht,
  art: { schreibend?: boolean } = {}
): Promise<void> {
  if (!(await appWorkflowIds(appId, sicht, art)).includes(workflowId)) {
    throw new AppError(404, 'NOT_FOUND', `Workflow ${workflowId} is not used by this app`);
  }
}

/** Element types that offer free, reading SQL on a connector (ADR 0279). */
const SQL_ELEMENT_TYPES = new Set(['sql-editor', 'sql-builder']);

/**
 * Free SQL on a connector exists for non-admins only **via a SQL element** that has set exactly
 * this connector (ADR 0279). Until then `editor` sufficed: every editor could
 * query every SQL connector of the app with arbitrary read SQL via `POST /query` and `GET /schema`,
 * even if no page showed a SQL editor — the largest entry without page reference (spike V1). Now
 * the caller names page and element, and the permission follows from the
 * stored configuration (pattern ADR 0162), also for elements from fragments.
 */
export async function assertConnectorViaSqlElement(
  appId: number,
  connectorId: number,
  pageId: number | undefined,
  elementId: number | undefined,
  sicht: Seitensicht
): Promise<void> {
  if (!pageId || !elementId) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Free SQL on a connector is only possible through a SQL element of a page'
    ).withMessageKey('serverErrors.appScope.freeSqlOnlyViaElement');
  }
  const element = await scopedRuntimeElement(appId, pageId, sicht, elementId);
  const configured = Number((element.config as { connectorId?: unknown } | null)?.connectorId);
  if (!SQL_ELEMENT_TYPES.has(element.element_type) || configured !== connectorId) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Dieses Element bietet keine SQL-Abfragen an diesem Connector an'
    );
  }
}
