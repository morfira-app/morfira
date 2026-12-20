// ── Page rights: which pages of an app may this person see? (ADR 0330) ─────────────────────────
// A page names in `meta.roles` the app roles (ADR 0329) that may see it; subpages without their own
// entry inherit from the parent page; a page with no entry at all is visible to every app member
// (E5a). App managers and global admins see everything.
//
// **The one decision** — same shape as `roleAllows`: menu, page load, element routes, counters,
// search, help and the public router all ask here. It is computed per request from the
// database, never from the token (ADR 0171): a revoked app role takes effect on the next click.
//
// The view lists the **blocked** pages, not the allowed ones: a page the app does not have at all
// stays a matter for the app boundary (`app-scope.ts`, 404) — a 403 would reveal that it exists.
//
// Since phase 8 (ADR 0335) there are also the pages **read-only**: a page names in `meta.writeRoles`
// who may write through it; it inherits like `meta.roles`, and without an entry whoever sees it writes.

import { appRoleSchema, type AppRole } from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { ansichtFuer, type Ansicht } from './ansicht.js';

/**
 * `'alle'` or the pages of the app this person may not see — and those they may only read
 * (ADR 0335; if the set is missing, no page is restricted to reading). `rollen` are their
 * app roles in the app, for the per-element rights (ADR 0336; if the set is missing, they have none).
 */
export type Seitensicht =
  | 'alle'
  | {
      readonly gesperrt: ReadonlySet<number>;
      readonly nurLesen?: ReadonlySet<number>;
      readonly rollen?: ReadonlySet<string>;
    };

/** A page, as the rule needs it. */
export interface SeiteMitRecht {
  id: number;
  parentId: number | null;
  /** `meta.roles` — `null` if the page itself says nothing (missing, empty, broken). */
  roles: string[] | null;
  /** `meta.writeRoles` (ADR 0335) — `null`/missing if the page itself says nothing. */
  writeRoles?: string[] | null;
}

/** Read `meta.roles` (or `meta.writeRoles`): only a non-empty list of names counts as an entry. */
export function seitenRollen(
  meta: unknown,
  feld: 'roles' | 'writeRoles' = 'roles'
): string[] | null {
  const roles = (meta as Record<string, unknown> | null)?.[feld];
  if (!Array.isArray(roles)) return null;
  const namen = roles.filter((r): r is string => typeof r === 'string' && r.trim() !== '');
  return namen.length > 0 ? namen : null;
}

/**
 * The effective app roles per page: its own entry, otherwise that of the nearest parent page with
 * an entry, otherwise `null` (every app member). A chain with a cycle ends at the first repetition.
 * `angabe` selects the list — seeing (`roles`, default) or writing (`writeRoles`).
 */
export function wirksameRollen(
  seiten: readonly SeiteMitRecht[],
  angabe: (s: SeiteMitRecht) => string[] | null | undefined = (s) => s.roles
): Map<number, string[] | null> {
  const nachId = new Map(seiten.map((s) => [s.id, s]));
  const ergebnis = new Map<number, string[] | null>();
  for (const seite of seiten) {
    let aktuell: SeiteMitRecht | undefined = seite;
    const gesehen = new Set<number>();
    let rollen: string[] | null = null;
    while (aktuell && !gesehen.has(aktuell.id)) {
      gesehen.add(aktuell.id);
      const eigene = angabe(aktuell);
      if (eigene) {
        rollen = eigene;
        break;
      }
      aktuell = aktuell.parentId !== null ? nachId.get(aktuell.parentId) : undefined;
    }
    ergebnis.set(seite.id, rollen);
  }
  return ergebnis;
}

/** The pages that someone with these app roles does **not** see — pure, testable on its own. */
export function gesperrtFuer(
  seiten: readonly SeiteMitRecht[],
  rollen: readonly string[]
): Set<number> {
  const eigene = new Set(rollen);
  const gesperrt = new Set<number>();
  for (const [id, noetig] of wirksameRollen(seiten)) {
    if (noetig !== null && !noetig.some((r) => eigene.has(r))) gesperrt.add(id);
  }
  return gesperrt;
}

/**
 * The visible pages that someone with these app roles may **only read** (ADR 0335): those whose
 * effective write roles name none of their roles. Blocked pages do not count.
 */
export function nurLesenFuer(
  seiten: readonly SeiteMitRecht[],
  rollen: readonly string[],
  gesperrt: ReadonlySet<number>
): Set<number> {
  const eigene = new Set(rollen);
  const nurLesen = new Set<number>();
  for (const [id, noetig] of wirksameRollen(seiten, (s) => s.writeRoles)) {
    if (gesperrt.has(id)) continue;
    if (noetig !== null && !noetig.some((r) => eigene.has(r))) nurLesen.add(id);
  }
  return nurLesen;
}

/** View from pages and app roles — blocked and read-only in one pass (pure). */
export function sichtAus(
  seiten: readonly SeiteMitRecht[],
  rollen: readonly string[]
): { gesperrt: Set<number>; nurLesen: Set<number>; rollen: Set<string> } {
  const gesperrt = gesperrtFuer(seiten, rollen);
  return { gesperrt, nurLesen: nurLesenFuer(seiten, rollen, gesperrt), rollen: new Set(rollen) };
}

async function ladeSeiten(appId: number): Promise<SeiteMitRecht[]> {
  // Inactive pages too: a subpage inherits from its parent page even if that one is currently off.
  const r = await pool.query<{ id: number; parent_id: number | null; meta: unknown }>(
    'SELECT id, parent_id, meta FROM app.application_page WHERE app_id = $1',
    [appId]
  );
  return r.rows.map((z) => ({
    id: z.id,
    parentId: z.parent_id,
    roles: seitenRollen(z.meta),
    writeRoles: seitenRollen(z.meta, 'writeRoles'),
  }));
}

/** App roles of a person in an app, and whether one of them carries the `admin` level. */
async function rollenUndVerwalter(
  appId: number,
  username: string
): Promise<{ rollen: string[]; verwalter: boolean }> {
  const r = await pool.query<{ name: string; level: string }>(
    `SELECT r.name, r.level FROM app.app_role r
       JOIN app.app_role_member m ON m.role_id = r.id
      WHERE r.app_id = $1 AND m.kind = 'person' AND m.principal = $2`,
    [appId, username]
  );
  return {
    rollen: r.rows.map((z) => z.name),
    verwalter: r.rows.some((z) => appRoleSchema.safeParse(z.level).data === 'admin'),
  };
}

/**
 * Which pages of the app does this person see? Global admin and app manager (level `admin`):
 * `'alle'`. Otherwise all except those whose effective app roles they do not have. Whether the
 * person may enter the app at all is still checked by `requireAppAccess` — this only narrows.
 */
export async function sichtbareSeiten(
  appId: number,
  auth: { isAdmin: boolean; username: string; ansicht?: Ansicht | undefined }
): Promise<Seitensicht> {
  // "View as role" (ADR 0334): the view of the app role, as for an access bound to it.
  const ansicht = ansichtFuer(auth, appId);
  if (ansicht) return (await sichtFuerFachrolle(appId, ansicht.rolle)).sicht;
  if (auth.isAdmin) return 'alle';
  const [{ rollen, verwalter }, seiten] = await Promise.all([
    rollenUndVerwalter(appId, auth.username),
    ladeSeiten(appId),
  ]);
  if (verwalter) return 'alle';
  return sichtAus(seiten, rollen);
}

/**
 * View and level of an **app role** instead of a person — for an MCP access bound to it
 * (ADR 0331, E10b). If the role does not exist in the app, the level is `null` and only the
 * pages without page rights remain. A role of level `admin` sees everything like an app manager.
 */
export async function sichtFuerFachrolle(
  appId: number,
  rolle: string
): Promise<{ sicht: Seitensicht; stufe: AppRole | null }> {
  const [r, seiten] = await Promise.all([
    pool.query<{ level: string }>(
      'SELECT level FROM app.app_role WHERE app_id = $1 AND name = $2',
      [appId, rolle]
    ),
    ladeSeiten(appId),
  ]);
  const stufe = appRoleSchema.safeParse(r.rows[0]?.level).data ?? null;
  if (stufe === 'admin') return { sicht: 'alle', stufe };
  return { sicht: sichtAus(seiten, stufe ? [rolle] : []), stufe };
}

/**
 * The pages of a **public** app that everyone sees anonymously: only those without effective app
 * roles. A page with page rights is never public (spike V1, L22).
 */
export async function oeffentlichSichtbareSeiten(appId: number): Promise<Seitensicht> {
  return { gesperrt: gesperrtFuer(await ladeSeiten(appId), []) };
}

/** The blocked pages as a list — for SQL that has to filter before `LIMIT` (`<> ALL($n)`). */
export function gesperrteIds(sicht: Seitensicht): number[] {
  return sicht === 'alle' ? [] : [...sicht.gesperrt];
}

export function istSichtbar(sicht: Seitensicht, pageId: number): boolean {
  return sicht === 'alle' || !sicht.gesperrt.has(pageId);
}

/** May the person only read through this page (ADR 0335)? */
export function istNurLesen(sicht: Seitensicht, pageId: number): boolean {
  return sicht !== 'alle' && (sicht.nurLesen?.has(pageId) ?? false);
}

/**
 * Element routes of a page the person may not see: 403 (E5). The page load answers 404
 * instead — it does not reveal that the page exists.
 */
export function pruefeSeite(sicht: Seitensicht, pageId: number): void {
  if (!istSichtbar(sicht, pageId)) {
    throw new AppError(403, 'PAGE_FORBIDDEN', 'This page is not released to you').withMessageKey(
      'serverErrors.sichtbar.pageForbidden'
    );
  }
}

/**
 * The page the app opens with for this person (ADR 0330): the start page of their app role with
 * the highest level (at equal level by name), otherwise that of the app — in each case only if the
 * page exists and the person may see it. `null` means: the first page of their menu.
 */
export async function startseiteFuer(
  appId: number,
  auth: { username: string; ansicht?: Ansicht | undefined },
  sicht: Seitensicht
): Promise<string | null> {
  const ansicht = ansichtFuer(auth, appId);
  const [rollenRes, appRes, seitenRes] = await Promise.all([
    // In preview (ADR 0334) the start page of the viewed app role, not the person's own.
    ansicht
      ? pool.query<{ start_page: string }>(
          `SELECT start_page FROM app.app_role
            WHERE app_id = $1 AND name = $2 AND start_page IS NOT NULL`,
          [appId, ansicht.rolle]
        )
      : pool.query<{ start_page: string }>(
          `SELECT r.start_page FROM app.app_role r
             JOIN app.app_role_member m ON m.role_id = r.id
            WHERE r.app_id = $1 AND m.kind = 'person' AND m.principal = $2
              AND r.start_page IS NOT NULL
            ORDER BY CASE r.level WHEN 'admin' THEN 3 WHEN 'editor' THEN 2 ELSE 1 END DESC, r.name`,
          [appId, auth.username]
        ),
    pool.query<{ start_page: string | null }>(
      "SELECT meta->>'startPage' AS start_page FROM app.application WHERE id = $1",
      [appId]
    ),
    pool.query<{ id: number; slug: string }>(
      'SELECT id, slug FROM app.application_page WHERE app_id = $1 AND is_active = true',
      [appId]
    ),
  ]);
  const seiteNachSlug = new Map(seitenRes.rows.map((s) => [s.slug, s.id]));
  const kandidaten = [
    ...rollenRes.rows.map((r) => r.start_page),
    appRes.rows[0]?.start_page?.trim() || null,
  ];
  for (const slug of kandidaten) {
    if (!slug) continue;
    const id = seiteNachSlug.get(slug);
    if (id !== undefined && istSichtbar(sicht, id)) return slug;
  }
  return null;
}

/**
 * Cut menu entries down to the visible pages. If a parent page drops out, its subpage moves up
 * under the nearest visible ancestor in the menu (or to the top) — otherwise it would hang from
 * an identifier the user never gets.
 */
export function menueFuer<T extends { id: number; parentId: number | null }>(
  eintraege: readonly T[],
  sicht: Seitensicht
): T[] {
  if (sicht === 'alle') return [...eintraege];
  const nachId = new Map(eintraege.map((e) => [e.id, e]));
  const sichtbarerVorfahr = (parentId: number | null): number | null => {
    const gesehen = new Set<number>();
    let aktuell = parentId;
    while (aktuell !== null && !gesehen.has(aktuell)) {
      gesehen.add(aktuell);
      const eltern = nachId.get(aktuell);
      // Not in the menu (e.g. `showInMenu: false`): leave as before, the menu puts it at the top.
      if (!eltern || istSichtbar(sicht, aktuell)) return aktuell;
      aktuell = eltern.parentId;
    }
    return null;
  };
  return eintraege
    .filter((e) => istSichtbar(sicht, e.id))
    .map((e) => ({ ...e, parentId: sichtbarerVorfahr(e.parentId) }));
}
