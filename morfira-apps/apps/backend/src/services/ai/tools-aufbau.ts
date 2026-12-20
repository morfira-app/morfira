import { findIcons, isKnownIcon } from '@morfira/builder-shared';
import { createApplicationSchema } from '@morfira/zod-schemas';
import { createApplication } from '../app-create.js';
import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { audit } from '../audit-service.js';
import { localizedText } from '../localized-text.js';
import { setzePersonen } from '../app-personen.js';
import { reqAppId } from './tools-helfer.js';
import type { AgentTool } from './tools.js';

/**
 * **The build assistant sees what it has built — and arranges the menu** (roofer demo, findings
 * D14, D22, D26; ADR 0285/0286).
 *
 * Three gaps with the same consequence: the assistant worked blind and searched via `query_database`
 * in platform tables that it may not read.
 *  - **Layout** (D14): `list_page_elements` returned no grid slots; "like on kunden" could not be
 *    rebuilt. The view for this lives here (`layoutSicht`), the tool delivers it along.
 *  - **Reports** (D22): there was `create_report`/`update_report`, but no reading — before a
 *    change it rewrote the report from memory. `list_reports` and `get_report`.
 *  - **Navigation** (D26): order, menu groups, page icons, menu visibility and start page
 *    could only be set by hand. `set_navigation` sets them in one go, `list_pages` shows the tree.
 */

// ── Layout (D14) ─────────────────────────────────────────────────────────────────────────────
/** A grid slot as the assistant reads it: with ref name and type instead of a bare ID. */
export interface LayoutPlatz {
  elementId: number;
  ref: string | null;
  type: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
  fillX?: boolean;
  fillY?: boolean | number;
}

/** A zone groups slots into tabs, accordion or stack (`itemIds` = element IDs). */
export interface LayoutZoneSicht {
  label: string;
  mode: string;
  elementIds: number[];
}

export interface LayoutSicht {
  gridCols?: number;
  fit?: string;
  items: LayoutPlatz[];
  zones?: LayoutZoneSicht[];
}

/**
 * The stored layouts of a page for the assistant (finding D14, ADR 0285): per breakpoint the slots
 * in reading order (top left to bottom right), each with `ref` and `type`, so that
 * "two columns, table on the left" is recognizable without a lookup. Pure.
 */
export function layoutSicht(
  rows: Array<{ breakpoint: string; layout: unknown }>,
  elements: Array<{ id: number; element_type: string; ref_name: string | null }>
): Record<string, LayoutSicht> {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const out: Record<string, LayoutSicht> = {};
  for (const row of rows) {
    const layout = (row.layout ?? {}) as {
      items?: unknown;
      fit?: unknown;
      gridCols?: unknown;
      zones?: unknown;
    };
    const items = (Array.isArray(layout.items) ? layout.items : [])
      .filter((it): it is Record<string, unknown> => !!it && typeof it === 'object')
      .map((it) => {
        const elementId = Number(it['elementId']);
        const el = byId.get(elementId);
        const platz: LayoutPlatz = {
          elementId,
          ref: el?.ref_name ?? null,
          type: el?.element_type ?? null,
          x: Number(it['x'] ?? 0),
          y: Number(it['y'] ?? 0),
          w: Number(it['w'] ?? 0),
          h: Number(it['h'] ?? 0),
        };
        if (it['fillX'] === true) platz.fillX = true;
        if (it['fillY'] === true || typeof it['fillY'] === 'number') {
          platz.fillY = it['fillY'] as boolean | number;
        }
        return platz;
      })
      .sort((a, b) => a.y - b.y || a.x - b.x);
    const zones = (Array.isArray(layout.zones) ? layout.zones : [])
      .filter((z): z is Record<string, unknown> => !!z && typeof z === 'object')
      .map((z) => ({
        label: String(z['label'] ?? ''),
        mode: String(z['mode'] ?? ''),
        elementIds: Array.isArray(z['itemIds']) ? (z['itemIds'] as unknown[]).map(Number) : [],
      }));
    out[row.breakpoint] = {
      ...(typeof layout.gridCols === 'number' && layout.gridCols !== 12
        ? { gridCols: layout.gridCols }
        : {}),
      ...(typeof layout.fit === 'string' ? { fit: layout.fit } : {}),
      items,
      ...(zones.length > 0 ? { zones } : {}),
    };
  }
  return out;
}

// ── Navigation (D26) ─────────────────────────────────────────────────────────────────────────

/** Deepest menu level that the page manager allows (`MAX_DEPTH` in `PageManagerBar.tsx`). */
export const NAV_MAX_DEPTH = 2;
const COLLAPSE_MODES = ['none', 'collapsed', 'expanded'] as const;

export interface NavSeite {
  id: number;
  slug: string;
  parentId: number | null;
  sortOrder: number;
  isActive: boolean;
  meta: Record<string, unknown>;
}

/** A page as `list_pages` shows it: in menu order, with depth. */
export interface NavEintrag {
  id: number;
  slug: string;
  title: string | null;
  depth: number;
  parentId: number | null;
  sortOrder: number;
  icon?: string;
  showInMenu?: false;
  collapseMode?: string;
  isActive?: false;
  isStartPage?: true;
}

/**
 * The pages in the order in which the menu shows them (depth-first search, siblings by
 * `sortOrder`, then ID) — the same rule as `flattenTree` in the frontend. Pure.
 */
export function menuOrder(seiten: readonly NavSeite[], startPage?: string | null): NavEintrag[] {
  const kinder = new Map<number | null, NavSeite[]>();
  const ids = new Set(seiten.map((s) => s.id));
  for (const s of seiten) {
    // A parent that does not (or no longer) exist makes the page a root — as in the frontend.
    const parent = s.parentId != null && ids.has(s.parentId) ? s.parentId : null;
    kinder.set(parent, [...(kinder.get(parent) ?? []), s]);
  }
  for (const liste of kinder.values())
    liste.sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const out: NavEintrag[] = [];
  const besucht = new Set<number>();
  const walk = (parent: number | null, depth: number) => {
    for (const s of kinder.get(parent) ?? []) {
      if (besucht.has(s.id)) continue;
      besucht.add(s.id);
      const eintrag: NavEintrag = {
        id: s.id,
        slug: s.slug,
        title: localizedText(s.meta['title']) || null,
        depth,
        parentId: parent,
        sortOrder: s.sortOrder,
      };
      if (typeof s.meta['icon'] === 'string' && s.meta['icon']) eintrag.icon = s.meta['icon'];
      if (s.meta['showInMenu'] === false) eintrag.showInMenu = false;
      if (typeof s.meta['collapseMode'] === 'string') eintrag.collapseMode = s.meta['collapseMode'];
      if (!s.isActive) eintrag.isActive = false;
      if (startPage && s.slug === startPage) eintrag.isStartPage = true;
      out.push(eintrag);
      walk(s.id, depth + 1);
    }
  };
  walk(null, 0);
  // A cycle (data from earlier) would otherwise stay invisible: what was not reached goes to the end.
  for (const s of seiten) {
    if (!besucht.has(s.id)) {
      out.push({
        id: s.id,
        slug: s.slug,
        title: localizedText(s.meta['title']) || null,
        depth: 0,
        parentId: s.parentId,
        sortOrder: s.sortOrder,
      });
    }
  }
  return out;
}

export interface NavAenderung {
  pageId: number;
  sortOrder?: number;
  parentId?: number | null;
  icon?: string;
  showInMenu?: boolean;
  collapseMode?: string;
}

export interface NavPlan {
  seiten: NavSeite[];
  geaendert: number[];
  startPage?: string | null;
  problems: string[];
}

/**
 * Plans a navigation change without writing (pure): applies the changes to a copy and checks the
 * result — page belongs to the app, no cycle, at most `NAV_MAX_DEPTH`, icon is a known one (an
 * unknown one used to be saved without error and showed nothing, D9), start page is a page of the
 * app. All problems at once, so that one turn can fix them all.
 */
export function planNavigation(
  bestand: readonly NavSeite[],
  aenderungen: readonly NavAenderung[],
  startPage: string | null | undefined
): NavPlan {
  const problems: string[] = [];
  const seiten = bestand.map((s) => ({ ...s, meta: { ...s.meta } }));
  const byId = new Map(seiten.map((s) => [s.id, s]));
  const geaendert = new Set<number>();

  for (const a of aenderungen) {
    const seite = byId.get(a.pageId);
    if (!seite) {
      problems.push(`pageId ${a.pageId} is not a page of this app (see list_pages).`);
      continue;
    }
    geaendert.add(seite.id);
    if (a.sortOrder !== undefined) {
      if (!Number.isInteger(a.sortOrder) || a.sortOrder < 0) {
        problems.push(`page ${a.pageId}: sortOrder must be a whole number ≥ 0.`);
      } else seite.sortOrder = a.sortOrder;
    }
    if (a.parentId !== undefined) {
      if (a.parentId === a.pageId)
        problems.push(`page ${a.pageId}: a page cannot be its own parent.`);
      else if (a.parentId !== null && !byId.has(a.parentId)) {
        problems.push(`page ${a.pageId}: parentId ${a.parentId} is not a page of this app.`);
      } else seite.parentId = a.parentId;
    }
    if (a.icon !== undefined) {
      const icon = a.icon.trim();
      if (icon === '') delete seite.meta['icon'];
      else if (isKnownIcon(icon)) seite.meta['icon'] = icon;
      else {
        const vorschlag = findIcons(icon.split(':').pop() ?? icon, 8);
        problems.push(
          `page ${a.pageId}: unknown icon "${icon}" — icons are "boxicons:<name>"${
            vorschlag.length > 0 ? `, e.g. ${vorschlag.join(', ')}` : ' (e.g. boxicons:bx-home)'
          }.`
        );
      }
    }
    if (a.showInMenu !== undefined) {
      // Missing = visible (pagemetaSchema) — `true` is therefore not stored.
      if (a.showInMenu) delete seite.meta['showInMenu'];
      else seite.meta['showInMenu'] = false;
    }
    if (a.collapseMode !== undefined) {
      if (!(COLLAPSE_MODES as readonly string[]).includes(a.collapseMode)) {
        problems.push(
          `page ${a.pageId}: collapseMode must be one of ${COLLAPSE_MODES.join(', ')}.`
        );
      } else if (a.collapseMode === 'none') delete seite.meta['collapseMode'];
      else seite.meta['collapseMode'] = a.collapseMode;
    }
  }

  // Cycles and depth on the result, not per change: two pages that swap places are
  // valid only together.
  for (const s of seiten) {
    let tiefe = 0;
    let p = s.parentId;
    const pfad = new Set([s.id]);
    while (p != null) {
      if (pfad.has(p)) {
        problems.push(`page ${s.id}: parentId creates a cycle in the menu.`);
        break;
      }
      pfad.add(p);
      tiefe += 1;
      p = byId.get(p)?.parentId ?? null;
    }
    if (tiefe > NAV_MAX_DEPTH && geaendert.has(s.id)) {
      problems.push(`page ${s.id}: the menu allows at most ${NAV_MAX_DEPTH + 1} levels.`);
    }
  }

  let start: string | null | undefined;
  if (startPage !== undefined && startPage !== null) {
    const slug = startPage.trim();
    if (slug === '') start = null;
    else if (!seiten.some((s) => s.slug === slug)) {
      problems.push(`startPage "${slug}" is not a page slug of this app.`);
    } else start = slug;
  } else if (startPage === null) start = null;

  return {
    seiten,
    geaendert: [...geaendert],
    ...(start !== undefined ? { startPage: start } : {}),
    problems: [...new Set(problems)],
  };
}

async function ladeNavSeiten(
  appId: number
): Promise<{ seiten: NavSeite[]; startPage: string | null }> {
  const [pages, app] = await Promise.all([
    pool.query<{
      id: number;
      slug: string;
      parent_id: number | null;
      sort_order: number;
      is_active: boolean;
      meta: Record<string, unknown> | null;
    }>(
      'SELECT id, slug, parent_id, sort_order, is_active, meta FROM app.application_page WHERE app_id = $1',
      [appId]
    ),
    pool.query<{ meta: Record<string, unknown> | null }>(
      'SELECT meta FROM app.application WHERE id = $1',
      [appId]
    ),
  ]);
  const start = app.rows[0]?.meta?.['startPage'];
  return {
    seiten: pages.rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      parentId: r.parent_id,
      sortOrder: r.sort_order ?? 0,
      isActive: r.is_active !== false,
      meta: r.meta ?? {},
    })),
    startPage: typeof start === 'string' && start ? start : null,
  };
}

/** `list_pages`: the pages in menu order, with tree, icons and start page (ADR 0286). */
export async function listPagesSicht(appId: number): Promise<NavEintrag[]> {
  const { seiten, startPage } = await ladeNavSeiten(appId);
  return menuOrder(seiten, startPage);
}

function navAenderungen(raw: unknown): NavAenderung[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new AppError(400, 'BAD_REQUEST', 'pages must be an array');
  return raw.map((r, i) => {
    if (!r || typeof r !== 'object')
      throw new AppError(400, 'BAD_REQUEST', `pages[${i}] must be an object`);
    const o = r as Record<string, unknown>;
    if (typeof o['pageId'] !== 'number') {
      throw new AppError(400, 'BAD_REQUEST', `pages[${i}].pageId (number) is required`);
    }
    const a: NavAenderung = { pageId: o['pageId'] };
    if (typeof o['sortOrder'] === 'number') a.sortOrder = o['sortOrder'];
    if (typeof o['parentId'] === 'number' || o['parentId'] === null) a.parentId = o['parentId'];
    if (typeof o['icon'] === 'string') a.icon = o['icon'];
    if (typeof o['showInMenu'] === 'boolean') a.showInMenu = o['showInMenu'];
    if (typeof o['collapseMode'] === 'string') a.collapseMode = o['collapseMode'];
    return a;
  });
}

// ── Berichte (D22) ───────────────────────────────────────────────────────────────────────────

function blockTypen(config: unknown): string[] {
  const blocks = (config as { blocks?: unknown } | null)?.blocks;
  if (!Array.isArray(blocks)) return [];
  return blocks
    .map((b) => (b && typeof b === 'object' ? (b as { type?: unknown }).type : undefined))
    .filter((t): t is string => typeof t === 'string');
}

export const AUFBAU_TOOLS: AgentTool[] = [
  {
    definition: {
      name: 'create_app',
      description:
        'Create a NEW, EMPTY app — the first step of "build me an app for …" when no template fits (see list_app_templates / scaffold_from_template). Pass `name` (shown to people, e.g. "Dachdeckerei Lindner") and `slug` (its address /<slug>/…: lowercase letters, digits, dashes, e.g. "dach"); optional `description`, `icon` ("boxicons:<name>") and `color` (#rrggbb). It gets its own database schema and you become its owner. Returns the new appId — your tool context stays on the CURRENT app, so pass that appId explicitly to every following tool (create_page, define_collection …). Not available in a run that is locked to one app. Audit-logged.',
      input_schema: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          slug: { type: 'string' },
          description: { type: 'string' },
          icon: { type: 'string' },
          color: { type: 'string' },
        },
        required: ['name', 'slug'],
      },
    },
    handler: async (input, ctx) => {
      // A bound session (test bench, ADR 0129) works in exactly one app — a new one would be
      // outside its boundary and its rollback.
      if (ctx.lockedAppId != null) {
        throw new AppError(
          403,
          'FORBIDDEN',
          `This run is locked to app ${ctx.lockedAppId}; it cannot create another app.`
        );
      }
      const icon = typeof input['icon'] === 'string' ? input['icon'].trim() : '';
      if (icon && !isKnownIcon(icon)) {
        const vorschlag = findIcons(icon.split(':').pop() ?? icon, 8);
        throw new AppError(
          400,
          'BAD_REQUEST',
          `unknown icon "${icon}" — icons are "boxicons:<name>"${vorschlag.length > 0 ? `, e.g. ${vorschlag.join(', ')}` : ''}.`
        );
      }
      const meta: Record<string, unknown> = {};
      if (typeof input['description'] === 'string' && input['description'].trim()) {
        meta['description'] = input['description'].trim();
      }
      if (icon) meta['icon'] = icon;
      if (typeof input['color'] === 'string' && input['color'].trim()) {
        meta['color'] = input['color'].trim();
      }
      // The same gate as the administration: shortcode rule, reserved names, meta schema.
      const parsed = createApplicationSchema.safeParse({
        name: typeof input['name'] === 'string' ? input['name'].trim() : input['name'],
        slug: typeof input['slug'] === 'string' ? input['slug'].trim() : input['slug'],
        meta,
      });
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new AppError(
          400,
          'BAD_REQUEST',
          `invalid app: ${issue ? `${issue.path.join('.') || 'input'}: ${issue.message}` : 'validation failed'}`
        );
      }
      const created = await createApplication(parsed.data, {
        username: ctx.username,
        runId: ctx.runId ?? null,
      });
      return JSON.stringify({
        created: true,
        appId: created['id'],
        slug: created['slug'],
        name: created['name'],
        note:
          'New empty app created. Pass this appId explicitly to subsequent tools to build it (create_page, define_collection, generate_crud_page, set_navigation, debug_resolve_page …). This conversation stays in the CURRENT app: if you plan stages, write the plan into your reply — when the user continues inside the new app, list_ai_runs there finds THIS run (it created the app) and get_ai_run shows your plan. ' +
          // U17 (ADR 0398): the prompt demanded the guide before the data model, and demo run 908
          // created ten tables without reading it. Here it stands in the last text before the build.
          'BEFORE define_collection: if the business is a shop/bakery, a trade or an architecture/engineering office, read its guide first — ' +
          "get_config_help with scope 'branche.lebensmittel', 'branche.handwerk' or 'branche.planungsbuero'. It names the fields and rules the data model needs (e.g. § 35a labour share on invoices, allergens, HOAI phases).",
      });
    },
  },
  {
    definition: {
      name: 'set_navigation',
      description:
        'Arrange the app\'s MENU in one call: per page `sortOrder` (position among its siblings, 0 first), `parentId` (put it under another page = menu group; null = top level; at most 3 levels), `icon` ("boxicons:<name>", e.g. "boxicons:bx-home"; "" removes it — unknown names are rejected with suggestions), `showInMenu` (false = reachable only by link), `collapseMode` (none|collapsed|expanded, for a page with sub-pages); plus the app\'s `startPage` (page slug the app opens with; "" = first menu page). Read the current tree with list_pages first. Only the fields you pass change; the whole change is checked before anything is written (no cycles, pages of this app). Returns the resulting menu. Audit-logged.',
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          pages: {
            type: 'array',
            description:
              'Changes per page, e.g. [{ "pageId": 12, "sortOrder": 0, "icon": "boxicons:bx-home" }, { "pageId": 15, "parentId": 14 }]',
            items: { type: 'object' },
          },
          startPage: {
            type: 'string',
            description: 'Page slug to open the app with; "" resets to the first menu page.',
          },
        },
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const aenderungen = navAenderungen(input['pages']);
      const startRaw =
        typeof input['startPage'] === 'string' ? (input['startPage'] as string) : undefined;
      if (aenderungen.length === 0 && startRaw === undefined) {
        throw new AppError(400, 'BAD_REQUEST', 'Provide pages and/or startPage to change');
      }
      const { seiten: bestand, startPage: startVorher } = await ladeNavSeiten(appId);
      const plan = planNavigation(bestand, aenderungen, startRaw);
      if (plan.problems.length > 0) throw new AppError(400, 'BAD_REQUEST', plan.problems.join(' '));

      const vorher = new Map(bestand.map((s) => [s.id, s]));
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (const id of plan.geaendert) {
          const s = plan.seiten.find((x) => x.id === id)!;
          await client.query(
            `UPDATE app.application_page
                SET sort_order = $1, parent_id = $2, meta = $3, updated_at = NOW()
              WHERE id = $4 AND app_id = $5`,
            [s.sortOrder, s.parentId, JSON.stringify(s.meta), id, appId]
          );
        }
        if (plan.startPage !== undefined) {
          await client.query(
            plan.startPage === null
              ? "UPDATE app.application SET meta = COALESCE(meta, '{}'::jsonb) - 'startPage' WHERE id = $1"
              : "UPDATE app.application SET meta = jsonb_set(COALESCE(meta, '{}'::jsonb), '{startPage}', to_jsonb($2::text)) WHERE id = $1",
            plan.startPage === null ? [appId] : [appId, plan.startPage]
          );
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      const nav = (s: NavSeite) => ({
        parentId: s.parentId,
        sortOrder: s.sortOrder,
        icon: s.meta['icon'] ?? null,
        showInMenu: s.meta['showInMenu'] !== false,
        collapseMode: s.meta['collapseMode'] ?? null,
      });
      for (const id of plan.geaendert) {
        await audit({
          appId,
          username: ctx.username,
          runId: ctx.runId ?? null,
          action: 'update',
          objectType: 'application_page',
          objectId: id,
          before: { navigation: nav(vorher.get(id)!) },
          after: { navigation: nav(plan.seiten.find((x) => x.id === id)!) },
        });
      }
      if (plan.startPage !== undefined) {
        await audit({
          appId,
          username: ctx.username,
          runId: ctx.runId ?? null,
          action: 'update',
          objectType: 'application',
          objectId: appId,
          before: { startPage: startVorher },
          after: { startPage: plan.startPage },
        });
      }
      const startNachher = plan.startPage !== undefined ? plan.startPage : startVorher;
      return JSON.stringify({
        updated: plan.geaendert.length,
        ...(plan.startPage !== undefined ? { startPage: plan.startPage } : {}),
        menu: menuOrder(plan.seiten, startNachher),
      });
    },
  },
  {
    definition: {
      name: 'set_app_persons',
      description:
        'Tell the app which table holds its PEOPLE and which text field holds their login (username). Then `${user.RECORD}` is the record_key of the signed-in person in that table — use it for "me": a form default (`"defaultValue": "${user.RECORD}"`), a "my items" filter (`WHERE projektleiter = ${user.RECORD|}`). Never build a hidden element (kpi, input) as a value holder for "me" or "today + N days" — dates: `${sys.TODAY+14}`. (An element with a data source publishes rows: `${page.elements.x.value}` is the whole first row, a column is `.value.<column>`.) Pass `collection: null` to remove the mapping. RECORD stays empty when the person is not in the table or appears twice. Audit-logged.',
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          collection: {
            type: ['string', 'null'],
            description: 'Table of this app with one row per person, e.g. "mitarbeitende".',
          },
          loginField: {
            type: 'string',
            description: 'Text field holding the login name, e.g. "benutzer".',
          },
        },
        required: ['collection'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const collection = input['collection'];
      const loginField = input['loginField'];
      let persons: { collection: string; loginField: string } | null = null;
      if (collection !== null) {
        if (typeof collection !== 'string' || collection === '') {
          throw new AppError(400, 'BAD_REQUEST', 'collection must be a table name or null');
        }
        if (typeof loginField !== 'string' || loginField === '') {
          throw new AppError(400, 'BAD_REQUEST', 'loginField is required with a collection');
        }
        persons = { collection, loginField };
      }
      const vorher = await setzePersonen(appId, persons);
      await audit({
        appId,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: 'update',
        objectType: 'application',
        objectId: appId,
        before: { persons: vorher },
        after: { persons },
      });
      return JSON.stringify({
        persons,
        note: persons
          ? 'Use ${user.RECORD} for "me". It is empty for users that are not in the table — give fallbacks (${user.RECORD|}) in SQL.'
          : 'Mapping removed; ${user.RECORD} is no longer set.',
      });
    },
  },
  {
    definition: {
      name: 'list_reports',
      description:
        "List the app's report templates (id, name, description, active flag, the block types in order). Read one completely with get_report before changing it with update_report.",
      input_schema: { type: 'object', properties: { appId: { type: 'number' } } },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const res = await pool.query<{
        id: number;
        name: string;
        description: string | null;
        is_active: boolean;
        config: unknown;
      }>(
        'SELECT id, name, description, is_active, config FROM app.application_report WHERE app_id = $1 ORDER BY name',
        [appId]
      );
      return JSON.stringify(
        res.rows.map((r) => ({
          id: r.id,
          name: r.name,
          ...(r.description ? { description: r.description } : {}),
          isActive: r.is_active,
          blockTypes: blockTypen(r.config),
        }))
      );
    },
  },
  {
    definition: {
      name: 'get_report',
      description:
        'Read ONE report template completely: name, description, active flag and its full `config` ({ page?, blocks: [...] }) — exactly what update_report expects back. Change it by editing this config and passing the WHOLE config to update_report (it replaces), instead of rebuilding the report from memory.',
      input_schema: {
        type: 'object',
        properties: { appId: { type: 'number' }, reportId: { type: 'number' } },
        required: ['reportId'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const reportId = typeof input['reportId'] === 'number' ? (input['reportId'] as number) : NaN;
      if (!Number.isInteger(reportId)) {
        throw new AppError(400, 'BAD_REQUEST', 'reportId (number) is required');
      }
      const res = await pool.query<{
        id: number;
        name: string;
        description: string | null;
        is_active: boolean;
        config: unknown;
        updated_at: string;
      }>(
        'SELECT id, name, description, is_active, config, updated_at FROM app.application_report WHERE id = $1 AND app_id = $2',
        [reportId, appId]
      );
      const r = res.rows[0];
      if (!r) throw new AppError(404, 'NOT_FOUND', 'Report not found in this app');
      return JSON.stringify({
        id: r.id,
        name: r.name,
        description: r.description,
        isActive: r.is_active,
        updatedAt: r.updated_at,
        config: r.config,
      });
    },
  },
];
