import { appRoleSchema, createFachrolleSchema } from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { audit } from '../audit-service.js';
import { aendereFachrolle, legeFachrolleAn, listeFachrollen } from '../fachrollen.js';
import { rechteUebersicht, setzeElementRecht, setzeSeitenRecht } from '../seitenrecht/rechte.js';
import { reqAppId } from './tools-helfer.js';
import type { AgentTool } from './tools.js';

/**
 * **Roles and page permissions for the admin assistant** (ADR 0333). "The journeyman should only
 * see the construction site" was up to here not a task the assistant could fulfill — it knew
 * neither app roles (ADR 0329) nor page permissions (ADR 0330).
 *
 * Deliberately **not** included: giving or taking app roles from persons. Who may do what in an app is a
 * decision about people; the app manager makes it in the "Rollen" (roles) tab, not a model.
 */

const tool = (input: Record<string, unknown>, key: string): string =>
  typeof input[key] === 'string' ? (input[key] as string).trim() : '';

export const RECHTE_TOOLS: AgentTool[] = [
  {
    definition: {
      name: 'list_access',
      description:
        "Read the app's ROLES and PAGE RIGHTS: its Fachrollen (name, label, level viewer|editor|admin, startPage, member count), every page with its own `roles` (who sees it), the effective roles (`wirksam`, null = every app member; sub-pages without own roles inherit from the parent, `geerbtVon`), its own `writeRoles` (who may write through it) and the effective `schreibWirksam` (null = everyone who sees it writes; whoever sees but is not listed only reads), the ELEMENTS that have rights of their own (`elements`: page, ref, type, own `roles`/`writeRoles` — an element right only narrows the page right; elements inside a container inherit from it) the ROW RULES of protected tables (`rows`: collection with rowAccess — who sees, who changes which rows) and hints (`hinweise`: pages visible to everyone although the app has roles, unknown role names, start pages a role cannot see …). Roles with level admin (app managers) see every page anyway. Read-only.",
      input_schema: { type: 'object', properties: { appId: { type: 'number' } } },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const { rollen, seiten, elemente, zeilen, hinweise } = await rechteUebersicht(appId);
      const slugVon = new Map(seiten.map((s) => [s.id, s.slug]));
      return JSON.stringify({
        roles: rollen.map((r) => ({
          name: r.name,
          ...(r.label ? { label: r.label } : {}),
          level: r.level,
          builtin: r.builtin,
          ...(r.startPage ? { startPage: r.startPage } : {}),
          members: r.members.length,
        })),
        pages: seiten.map((s) => ({
          slug: s.slug,
          title: s.title,
          ...(s.parentId !== null ? { parent: seiten.find((x) => x.id === s.parentId)?.slug } : {}),
          ...(s.isActive ? {} : { isActive: false }),
          roles: s.roles,
          wirksam: s.wirksam,
          ...(s.geerbtVon ? { geerbtVon: s.geerbtVon } : {}),
          ...(s.writeRoles.length ? { writeRoles: s.writeRoles } : {}),
          ...(s.schreibWirksam !== null ? { schreibWirksam: s.schreibWirksam } : {}),
          ...(s.schreibGeerbtVon ? { schreibGeerbtVon: s.schreibGeerbtVon } : {}),
        })),
        elements: elemente
          .filter((e) => e.roles.length || e.writeRoles.length)
          .map((e) => ({
            page: slugVon.get(e.pageId),
            ref: e.refName,
            type: e.elementType,
            ...(e.roles.length ? { roles: e.roles } : {}),
            ...(e.writeRoles.length ? { writeRoles: e.writeRoles } : {}),
          })),
        // Who sees and changes which rows (ADR 0625/0628/0629) — only tables with a row rule.
        ...(zeilen.length ? { rows: zeilen } : {}),
        hinweise,
      });
    },
  },
  {
    definition: {
      name: 'set_element_roles',
      description:
        "Set who sees a single ELEMENT of a page and who writes through it (e.g. a button only for the master craftsman, a table the journeyman may only read): `page` (slug), `element` (its ref name, see list_page_elements), and `roles` (FULL list of Fachrollen that see it — everyone else gets the page without this element, its data and its actions) and/or `writeRoles` (FULL list that may write through it — the others see it read-only). An element right only NARROWS the page right: a role that cannot see the page gains nothing here. Elements inside a container (dialog, tabs, wizard) inherit the container's right. An empty list removes the element's own setting (then the container/page decides). Only existing roles of this app. Enforced by the server. Audit-logged.",
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          page: { type: 'string', description: 'page slug' },
          element: { type: 'string', description: 'element ref name' },
          roles: { type: 'array', items: { type: 'string' } },
          writeRoles: { type: 'array', items: { type: 'string' } },
        },
        required: ['page', 'element'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const slug = tool(input, 'page');
      const ref = tool(input, 'element');
      const liste = (key: string) =>
        Array.isArray(input[key])
          ? (input[key] as unknown[]).filter((r): r is string => typeof r === 'string')
          : undefined;
      const listen = { roles: liste('roles'), writeRoles: liste('writeRoles') };
      if (!slug || !ref || (listen.roles === undefined && listen.writeRoles === undefined)) {
        throw new AppError(
          400,
          'BAD_REQUEST',
          'page (slug), element (ref name) and roles and/or writeRoles (array) are required'
        );
      }
      const treffer = await pool.query<{ id: number }>(
        `SELECT e.id FROM app.application_page_element e
           JOIN app.application_page p ON p.id = e.page_id
          WHERE p.app_id = $1 AND p.slug = $2 AND e.ref_name = $3`,
        [appId, slug, ref]
      );
      const elementId = treffer.rows[0]?.id;
      if (elementId === undefined) {
        throw new AppError(404, 'NOT_FOUND', `Element '${ref}' not found on page '${slug}'`);
      }
      const before: Record<string, string[]> = {};
      const after: Record<string, string[]> = {};
      for (const feld of ['roles', 'writeRoles'] as const) {
        const namen = listen[feld];
        if (namen === undefined) continue;
        const r = await setzeElementRecht(appId, elementId, namen, feld);
        before[feld] = r.vorher;
        after[feld] = r.nachher;
      }
      await audit({
        appId,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: 'update',
        objectType: 'application_page_element',
        objectId: elementId,
        before: { page: slug, element: ref, ...before },
        after: { page: slug, element: ref, ...after },
      });
      return JSON.stringify({ page: slug, element: ref, ...after, before });
    },
  },
  {
    definition: {
      name: 'set_page_roles',
      description:
        "Set who sees a page and who writes through it: `page` (slug), `roles` — the FULL list of Fachrollen that see it — and/or `writeRoles` — the FULL list of Fachrollen that may write through it (save forms, drag in the calendar, edit tables, run its actions and workflows); a role that sees the page but is not in `writeRoles` only reads it (e.g. a journeyman who may look at the schedule but not change it). Each list replaces the current one; an empty list removes the page's own setting: it then inherits from its parent page, or every app member sees it / everyone who sees it writes. Pass at least one of the two. Only existing roles of this app (see list_access; create one with save_role first). Roles with level admin see every page anyway: next to other roles they are redundant — but listed ALONE (e.g. the built-in `admin`) they mean 'only app managers see this page'; without them such a page would be open to everyone. The right is enforced by the server: hidden pages, their data, actions, reports and table writes are closed to the others. Audit-logged.",
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          page: { type: 'string', description: 'page slug' },
          roles: { type: 'array', items: { type: 'string' } },
          writeRoles: { type: 'array', items: { type: 'string' } },
        },
        required: ['page'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const slug = tool(input, 'page');
      const liste = (key: string) =>
        Array.isArray(input[key])
          ? (input[key] as unknown[]).filter((r): r is string => typeof r === 'string')
          : undefined;
      const listen = { roles: liste('roles'), writeRoles: liste('writeRoles') };
      if (!slug || (listen.roles === undefined && listen.writeRoles === undefined)) {
        throw new AppError(
          400,
          'BAD_REQUEST',
          'page (slug) and roles and/or writeRoles (array) are required'
        );
      }
      const seite = await pool.query<{ id: number }>(
        'SELECT id FROM app.application_page WHERE app_id = $1 AND slug = $2',
        [appId, slug]
      );
      const pageId = seite.rows[0]?.id;
      if (pageId === undefined)
        throw new AppError(404, 'PAGE_NOT_FOUND', `Page '${slug}' not found`);
      const before: Record<string, string[]> = {};
      const after: Record<string, string[]> = {};
      for (const feld of ['roles', 'writeRoles'] as const) {
        const namen = listen[feld];
        if (namen === undefined) continue;
        const r = await setzeSeitenRecht(appId, pageId, namen, feld);
        before[feld] = r.vorher;
        after[feld] = r.nachher;
      }
      await audit({
        appId,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: 'update',
        objectType: 'application_page',
        objectId: pageId,
        before: { slug, ...before },
        after: { slug, ...after },
      });
      return JSON.stringify({ page: slug, ...after, before });
    },
  },
  {
    definition: {
      name: 'save_role',
      description:
        'Create or change a Fachrolle of the app (e.g. "geselle", "buero"): `name` (lowercase letters, digits, _ and -; fixed once created), optional `label` ("Geselle"), `level` (viewer = read, editor = write, admin = manage the app and see every page; not changeable on the built-in roles viewer/editor/admin) and `startPage` (page slug the app opens with for this role; "" removes it). WHO has a role is not set here — people are assigned by the app manager in the Roles tab. Audit-logged.',
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          name: { type: 'string' },
          label: { type: 'string' },
          level: { type: 'string', enum: ['viewer', 'editor', 'admin'] },
          startPage: { type: 'string' },
        },
        required: ['name'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const name = tool(input, 'name');
      const level = appRoleSchema.safeParse(input['level']);
      const startPage =
        typeof input['startPage'] === 'string' ? (input['startPage'] as string).trim() : undefined;
      const label =
        typeof input['label'] === 'string' ? (input['label'] as string).trim() : undefined;
      const vorhanden = (await listeFachrollen(appId)).find((r) => r.name === name);
      if (!vorhanden) {
        // The same check as at the route: name shape, no base role, one level is mandatory.
        const neu = createFachrolleSchema.safeParse({
          name,
          ...(input['level'] !== undefined ? { level: input['level'] } : {}),
          ...(label ? { label } : {}),
          ...(startPage ? { startPage } : {}),
        });
        if (!neu.success) {
          throw new AppError(
            400,
            'BAD_REQUEST',
            `New role: ${neu.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`
          );
        }
        const rolle = await legeFachrolleAn(appId, neu.data, { username: ctx.username });
        await audit({
          appId,
          username: ctx.username,
          runId: ctx.runId ?? null,
          action: 'create',
          objectType: 'app_role',
          objectId: rolle.name,
          after: {
            name: rolle.name,
            label: rolle.label,
            level: rolle.level,
            startPage: rolle.startPage,
          },
        });
        return JSON.stringify({ created: true, role: rolle });
      }
      if (label === undefined && !level.success && startPage === undefined) {
        throw new AppError(400, 'BAD_REQUEST', 'Pass label, level and/or startPage to change');
      }
      const { vorher, nachher } = await aendereFachrolle(appId, vorhanden.id, {
        ...(label !== undefined ? { label: label || null } : {}),
        ...(level.success ? { level: level.data } : {}),
        ...(startPage !== undefined ? { startPage: startPage || null } : {}),
      });
      await audit({
        appId,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: 'update',
        objectType: 'app_role',
        objectId: nachher.name,
        before: { label: vorher.label, level: vorher.level, startPage: vorher.startPage },
        after: { label: nachher.label, level: nachher.level, startPage: nachher.startPage },
      });
      return JSON.stringify({ created: false, role: nachher });
    },
  },
];
