// ── Permissions overview, set page permission, hints (ADR 0333) ───────────────────────────────
// The page permission lives in the page meta (`meta.roles`, ADR 0330)
// and until now could only be set in the page editor — thus only by the instance admin. The app manager
// (E8b) assigns the roles of their app and also needs the page permission for that: an overview
// pages × roles and a write path for it. The same overview is read by the admin assistant and
// `check_app`; the hints (E5: “a page without a specification is seen by every member”) are calculated by a pure
// function, so that UI, tool and check say the same sentences.
//
// Phase 8 (ADR 0335): next to “who sees” (`meta.roles`) stands “who writes” (`meta.writeRoles`),
// with the same inheritance rule and the same write path.

import type { AppRole } from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { listeFachrollen, type Fachrolle } from '../fachrollen.js';
import { localizedText } from '../localized-text.js';
import { kindKennungen } from './element-recht.js';
import { gesperrtFuer, seitenRollen, wirksameRollen, type SeiteMitRecht } from './sichtbar.js';
import { zeilenHinweiseDerApp, zeilenRechte, type ZeilenRecht } from './zeilen-hinweise.js';

/** A page in the permissions overview. */
export interface SeitenRecht {
  id: number;
  slug: string;
  title: string;
  parentId: number | null;
  sortOrder: number;
  isActive: boolean;
  showInMenu: boolean;
  /** The own specification (`meta.roles`) — empty if the page itself says nothing. */
  roles: string[];
  /** What applies: own or inherited roles; `null` = every app member. */
  wirksam: string[] | null;
  /** From which page inherited (short name), if the page itself says nothing. */
  geerbtVon: string | null;
  /** The own write specification (`meta.writeRoles`, ADR 0335) — empty if the page says nothing. */
  writeRoles: string[];
  /** Who writes: own or inherited roles; `null` = everyone who sees the page. */
  schreibWirksam: string[] | null;
  /** From which page the write specification is inherited (short name). */
  schreibGeerbtVon: string | null;
}

interface SeitenZeile {
  id: number;
  slug: string;
  parent_id: number | null;
  sort_order: number;
  is_active: boolean;
  meta: Record<string, unknown> | null;
}

async function ladeSeiten(appId: number): Promise<SeitenZeile[]> {
  const r = await pool.query<SeitenZeile>(
    `SELECT id, slug, parent_id, sort_order, is_active, meta FROM app.application_page
      WHERE app_id = $1 ORDER BY sort_order, id`,
    [appId]
  );
  return r.rows;
}

/** The pages of an app with own and effective page permission — pure from the rows. */
export function seitenRechte(zeilen: readonly SeitenZeile[], locale?: string): SeitenRecht[] {
  const recht: SeiteMitRecht[] = zeilen.map((z) => ({
    id: z.id,
    parentId: z.parent_id,
    roles: seitenRollen(z.meta),
    writeRoles: seitenRollen(z.meta, 'writeRoles'),
  }));
  const wirksam = wirksameRollen(recht);
  const schreibWirksam = wirksameRollen(recht, (s) => s.writeRoles);
  const nachId = new Map(zeilen.map((z) => [z.id, z]));
  const herkunft = (z: SeitenZeile, feld: 'roles' | 'writeRoles'): string | null => {
    if (seitenRollen(z.meta, feld)) return null;
    const gesehen = new Set<number>();
    let eltern = z.parent_id !== null ? nachId.get(z.parent_id) : undefined;
    while (eltern && !gesehen.has(eltern.id)) {
      gesehen.add(eltern.id);
      if (seitenRollen(eltern.meta, feld)) return eltern.slug;
      eltern = eltern.parent_id !== null ? nachId.get(eltern.parent_id) : undefined;
    }
    return null;
  };
  return zeilen.map((z) => {
    const title = localizedText(z.meta?.['title'], locale) || z.slug;
    return {
      id: z.id,
      slug: z.slug,
      title,
      parentId: z.parent_id,
      sortOrder: z.sort_order,
      isActive: z.is_active,
      showInMenu: z.meta?.['showInMenu'] !== false,
      roles: seitenRollen(z.meta) ?? [],
      wirksam: wirksam.get(z.id) ?? null,
      geerbtVon: herkunft(z, 'roles'),
      writeRoles: seitenRollen(z.meta, 'writeRoles') ?? [],
      schreibWirksam: schreibWirksam.get(z.id) ?? null,
      schreibGeerbtVon: herkunft(z, 'writeRoles'),
    };
  });
}

export async function seitenMitRecht(appId: number, locale?: string): Promise<SeitenRecht[]> {
  return seitenRechte(await ladeSeiten(appId), locale);
}

/**
 * Set the page permission of a page — the complete list; empty removes the own specification
 * (then the parent page applies again). Only roles of this app: a typo would otherwise lock silently.
 * `feld` selects seeing (`roles`) or writing (`writeRoles`, ADR 0335).
 */
export async function setzeSeitenRecht(
  appId: number,
  pageId: number,
  roles: readonly string[],
  feld: 'roles' | 'writeRoles' = 'roles'
): Promise<{ slug: string; vorher: string[]; nachher: string[] }> {
  const namen = [...new Set(roles.map((r) => r.trim()).filter(Boolean))];
  const [seite, rollen] = await Promise.all([
    pool.query<{ slug: string; meta: Record<string, unknown> | null }>(
      'SELECT slug, meta FROM app.application_page WHERE id = $1 AND app_id = $2',
      [pageId, appId]
    ),
    listeFachrollen(appId),
  ]);
  const zeile = seite.rows[0];
  if (!zeile)
    throw new AppError(404, 'PAGE_NOT_FOUND', 'Page not found').withMessageKey(
      'serverErrors.rechte.pageNotFound'
    );
  const fehlt = namen.filter((n) => !rollen.some((r) => r.name === n));
  if (fehlt.length) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `Unknown professional role: ${fehlt.join(', ')}`
    ).withMessageKey('serverErrors.rechte.unknownRole', { roles: fehlt.join(', ') });
  }
  // `feld` is one of two fixed literals — never from the request, hence harmless in the text.
  await pool.query(
    namen.length
      ? `UPDATE app.application_page
            SET meta = jsonb_set(COALESCE(meta, '{}'::jsonb), '{${feld}}', $3::jsonb), updated_at = NOW()
          WHERE id = $1 AND app_id = $2`
      : `UPDATE app.application_page
            SET meta = COALESCE(meta, '{}'::jsonb) - '${feld}', updated_at = NOW()
          WHERE id = $1 AND app_id = $2`,
    namen.length ? [pageId, appId, JSON.stringify(namen)] : [pageId, appId]
  );
  return { slug: zeile.slug, vorher: seitenRollen(zeile.meta, feld) ?? [], nachher: namen };
}

/** A hint on the page permission — key and parameters, the sentence is formed by the UI. */
export interface RechteHinweis {
  code:
    | 'seite-ohne-recht'
    | 'unbekannte-rolle'
    | 'verwalter-rolle'
    | 'niemand-mit-rolle'
    | 'startseite-fehlt'
    | 'startseite-unsichtbar'
    | 'schreibrolle-sieht-nicht'
    | 'schreibrolle-nur-lesen'
    | 'element-rolle-ohne-seite'
    // Row access (ADR 0625, `zeilen-hinweise.ts`).
    | 'filter-ohne-zeilenregel'
    | 'personen-tabelle-schreibbar'
    // Phase 2 (ADR 0627).
    | 'aktion-systemsicht'
    | 'oeffentlich-geschuetzt'
    // Phase 4 (ADR 0629).
    | 'ablauf-liest-geschuetzt'
    | 'zeilenregel-ohne-personen';
  severity: 'warning' | 'info';
  page?: string;
  /** Ref name (otherwise type) of the element, if the hint concerns an element (ADR 0336). */
  element?: string;
  role?: string;
  roles?: string[];
  /** The table, if the hint concerns its rows (ADR 0625). */
  collection?: string;
  /** The action, if the hint concerns one (ADR 0627). */
  action?: string;
  /** The workflow, if the hint concerns one (ADR 0629). */
  workflow?: string;
}

/**
 * Hints on the page permission of an app (pure):
 * - An active page without an effective permission is seen by every member — worth mentioning as soon as the app
 *   has roles of its own (E5). Only the topmost such page per branch, otherwise it would repeat itself.
 * - A name in `meta.roles` that does not exist as a role locks silently.
 * - A role of level `admin` next to other roles is superfluous — managers see everything.
 *   If it stands **alone** at the page, it is not: then it means “nur Verwalter” (managers only), and without
 *   it the page would be open (or inherit from the parent page).
 * - A page whose roles nobody has is seen only by managers.
 * - The start page of a role is missing or locked for the role itself.
 * - Write permission (ADR 0335): a role in `writeRoles` that does not see the page never writes there;
 *   one with level `viewer` does not either (writing requires `editor`). Unknown names and
 *   superfluous manager roles are reported by the same rule as for seeing.
 */
export function rechteHinweise(
  rollen: readonly Pick<Fachrolle, 'name' | 'level' | 'builtin' | 'startPage' | 'members'>[],
  seiten: readonly SeitenRecht[]
): RechteHinweis[] {
  const out: RechteHinweis[] = [];
  const nachName = new Map(rollen.map((r) => [r.name, r]));
  const eigene = rollen.some((r) => !r.builtin);
  const aktiv = seiten.filter((s) => s.isActive);
  const nachId = new Map(seiten.map((s) => [s.id, s]));
  for (const s of aktiv) {
    const elternOffen = s.parentId !== null && nachId.get(s.parentId)?.wirksam === null;
    if (eigene && s.wirksam === null && !elternOffen) {
      out.push({ code: 'seite-ohne-recht', severity: 'info', page: s.slug });
    }
    for (const liste of [s.roles, s.writeRoles ?? []]) {
      const unbekannt = liste.filter((n) => !nachName.has(n));
      if (unbekannt.length) {
        out.push({ code: 'unbekannte-rolle', severity: 'warning', page: s.slug, roles: unbekannt });
      }
      const verwalter = liste.filter((n) => nachName.get(n)?.level === 'admin');
      const andere = liste.some((n) => nachName.has(n) && nachName.get(n)?.level !== 'admin');
      if (verwalter.length && andere) {
        out.push({ code: 'verwalter-rolle', severity: 'info', page: s.slug, roles: verwalter });
      }
    }
    const schreibend = (s.writeRoles ?? []).filter(
      (n) => nachName.has(n) && nachName.get(n)?.level !== 'admin'
    );
    const ohneSicht = schreibend.filter((n) => s.wirksam !== null && !s.wirksam.includes(n));
    if (ohneSicht.length) {
      out.push({
        code: 'schreibrolle-sieht-nicht',
        severity: 'warning',
        page: s.slug,
        roles: ohneSicht,
      });
    }
    const nurLesestufe = schreibend.filter((n) => nachName.get(n)?.level === 'viewer');
    if (nurLesestufe.length) {
      out.push({
        code: 'schreibrolle-nur-lesen',
        severity: 'warning',
        page: s.slug,
        roles: nurLesestufe,
      });
    }
    if (s.roles.length && s.roles.every((n) => !(nachName.get(n)?.members.length ?? 0))) {
      out.push({ code: 'niemand-mit-rolle', severity: 'info', page: s.slug, roles: s.roles });
    }
  }
  const seiteNachSlug = new Map(aktiv.map((s) => [s.slug, s]));
  const recht: SeiteMitRecht[] = seiten.map((s) => ({
    id: s.id,
    parentId: s.parentId,
    roles: s.roles.length ? s.roles : null,
  }));
  for (const r of rollen) {
    if (!r.startPage) continue;
    const ziel = seiteNachSlug.get(r.startPage);
    if (!ziel) {
      out.push({ code: 'startseite-fehlt', severity: 'warning', role: r.name, page: r.startPage });
    } else if (r.level !== ('admin' as AppRole) && gesperrtFuer(recht, [r.name]).has(ziel.id)) {
      out.push({
        code: 'startseite-unsichtbar',
        severity: 'warning',
        role: r.name,
        page: r.startPage,
      });
    }
  }
  return out;
}

// ── Rechte je Element (ADR 0336) ────────────────────────────────────────────────────────────────

/** An element in the permissions overview — every active element of a page, with or without permission. */
export interface ElementRecht {
  id: number;
  pageId: number;
  refName: string | null;
  elementType: string;
  /** What the UI shows: title, label or ref name. */
  title: string;
  /** The container the element sits in (dialog, tabs …), otherwise `null`. */
  parentId: number | null;
  /** Own specifications (`config.roles`/`config.writeRoles`) — empty if the element says nothing. */
  roles: string[];
  writeRoles: string[];
  /** Own specification or one inherited from the container; `null` = like the page. */
  wirksam: string[] | null;
  schreibWirksam: string[] | null;
  /** Ref name (otherwise type) of the container it is inherited from. */
  geerbtVon: string | null;
  schreibGeerbtVon: string | null;
}

interface ElementZeile {
  id: number;
  page_id: number;
  ref_name: string | null;
  element_type: string;
  config: Record<string, unknown> | null;
  sort_order: number;
}

const elementTitel = (z: ElementZeile): string => {
  for (const k of ['title', 'label', 'buttonLabel']) {
    const v = z.config?.[k];
    if (typeof v === 'string' && v.trim() !== '') return v.trim();
  }
  return z.ref_name ?? z.element_type;
};

/** The elements with own and inherited permission — pure from the rows (inheritance via containers). */
export function elementRechte(zeilen: readonly ElementZeile[]): ElementRecht[] {
  const eltern = new Map<number, number>();
  for (const z of zeilen) {
    for (const kind of kindKennungen(z.config)) if (kind !== z.id) eltern.set(kind, z.id);
  }
  const nachId = new Map(zeilen.map((z) => [z.id, z]));
  const erbe = (z: ElementZeile, feld: 'roles' | 'writeRoles') => {
    const gesehen = new Set<number>();
    let aktuell: ElementZeile | undefined = z;
    while (aktuell && !gesehen.has(aktuell.id)) {
      gesehen.add(aktuell.id);
      const eigene = seitenRollen(aktuell.config, feld);
      if (eigene) {
        const von = aktuell === z ? null : (aktuell.ref_name ?? aktuell.element_type);
        return { wirksam: eigene, von };
      }
      const oben = eltern.get(aktuell.id);
      aktuell = oben !== undefined ? nachId.get(oben) : undefined;
    }
    return { wirksam: null, von: null };
  };
  return [...zeilen]
    .sort((a, b) => a.page_id - b.page_id || a.sort_order - b.sort_order || a.id - b.id)
    .map((z) => {
      const sehen = erbe(z, 'roles');
      const schreiben = erbe(z, 'writeRoles');
      return {
        id: z.id,
        pageId: z.page_id,
        refName: z.ref_name,
        elementType: z.element_type,
        title: elementTitel(z),
        parentId: eltern.get(z.id) ?? null,
        roles: seitenRollen(z.config, 'roles') ?? [],
        writeRoles: seitenRollen(z.config, 'writeRoles') ?? [],
        wirksam: sehen.wirksam,
        schreibWirksam: schreiben.wirksam,
        geerbtVon: sehen.von,
        schreibGeerbtVon: schreiben.von,
      };
    });
}

export async function elementeMitRecht(appId: number): Promise<ElementRecht[]> {
  const r = await pool.query<ElementZeile>(
    `SELECT e.id, e.page_id, e.ref_name, e.element_type, e.config, e.sort_order
       FROM app.application_page_element e
       JOIN app.application_page p ON p.id = e.page_id
      WHERE p.app_id = $1 AND e.is_active = true`,
    [appId]
  );
  return elementRechte(r.rows);
}

/**
 * Set the permission of an element (`roles` = who sees, `writeRoles` = who writes) — the complete
 * list, empty removes the own specification. Only roles of this app. The page gets a new
 * `updated_at`: an open editor with the old state would otherwise save over it (ADR 0027).
 */
export async function setzeElementRecht(
  appId: number,
  elementId: number,
  roles: readonly string[],
  feld: 'roles' | 'writeRoles'
): Promise<{ pageId: number; element: string; vorher: string[]; nachher: string[] }> {
  const namen = [...new Set(roles.map((r) => r.trim()).filter(Boolean))];
  const [zeile, rollen] = await Promise.all([
    pool.query<{ page_id: number; ref_name: string | null; element_type: string; config: unknown }>(
      `SELECT e.page_id, e.ref_name, e.element_type, e.config
         FROM app.application_page_element e
         JOIN app.application_page p ON p.id = e.page_id
        WHERE e.id = $1 AND p.app_id = $2`,
      [elementId, appId]
    ),
    listeFachrollen(appId),
  ]);
  const z = zeile.rows[0];
  if (!z)
    throw new AppError(404, 'NOT_FOUND', 'Element not found').withMessageKey(
      'serverErrors.rechte.elementNotFound'
    );
  const fehlt = namen.filter((n) => !rollen.some((r) => r.name === n));
  if (fehlt.length) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `Unknown professional role: ${fehlt.join(', ')}`
    ).withMessageKey('serverErrors.rechte.unknownRole', { roles: fehlt.join(', ') });
  }
  // `feld` is one of two fixed literals — never from the request, hence harmless in the text.
  await pool.query(
    namen.length
      ? `UPDATE app.application_page_element
            SET config = jsonb_set(COALESCE(config, '{}'::jsonb), '{${feld}}', $2::jsonb)
          WHERE id = $1`
      : `UPDATE app.application_page_element SET config = COALESCE(config, '{}'::jsonb) - '${feld}'
          WHERE id = $1`,
    namen.length ? [elementId, JSON.stringify(namen)] : [elementId]
  );
  await pool.query('UPDATE app.application_page SET updated_at = NOW() WHERE id = $1', [z.page_id]);
  return {
    pageId: z.page_id,
    element: z.ref_name ?? z.element_type,
    vorher: seitenRollen(z.config, feld) ?? [],
    nachher: namen,
  };
}

/**
 * Hints on the element permissions (pure): an unknown name locks silently; a role that does not see the
 * page is ineffective on the element — an element permission only narrows (ADR 0336).
 */
export function elementHinweise(
  rollen: readonly Pick<Fachrolle, 'name' | 'level'>[],
  seiten: readonly SeitenRecht[],
  elemente: readonly ElementRecht[]
): RechteHinweis[] {
  const out: RechteHinweis[] = [];
  const nachName = new Map(rollen.map((r) => [r.name, r]));
  const seiteNachId = new Map(seiten.map((s) => [s.id, s]));
  for (const e of elemente) {
    const seite = seiteNachId.get(e.pageId);
    if (!seite?.isActive) continue;
    const element = e.refName ?? e.elementType;
    const genannt = [...new Set([...e.roles, ...e.writeRoles])];
    const unbekannt = genannt.filter((n) => !nachName.has(n));
    if (unbekannt.length) {
      out.push({
        code: 'unbekannte-rolle',
        severity: 'warning',
        page: seite.slug,
        element,
        roles: unbekannt,
      });
    }
    const ohneSeite = genannt.filter(
      (n) =>
        nachName.has(n) &&
        nachName.get(n)?.level !== 'admin' &&
        seite.wirksam !== null &&
        !seite.wirksam.includes(n)
    );
    if (ohneSeite.length) {
      out.push({
        code: 'element-rolle-ohne-seite',
        severity: 'warning',
        page: seite.slug,
        element,
        roles: ohneSeite,
      });
    }
  }
  return out;
}

/** Overview and hints of an app in one go — for route, tool and `check_app`. */
export async function rechteUebersicht(appId: number): Promise<{
  rollen: Fachrolle[];
  seiten: SeitenRecht[];
  elemente: ElementRecht[];
  zeilen: ZeilenRecht[];
  hinweise: RechteHinweis[];
}> {
  const [rollen, seiten, elemente, zeilenHinweise, zeilen] = await Promise.all([
    listeFachrollen(appId),
    seitenMitRecht(appId),
    elementeMitRecht(appId),
    zeilenHinweiseDerApp(appId),
    zeilenRechte(appId),
  ]);
  return {
    rollen,
    seiten,
    elemente,
    zeilen,
    hinweise: [
      ...rechteHinweise(rollen, seiten),
      ...elementHinweise(rollen, seiten, elemente),
      ...zeilenHinweise,
    ],
  };
}
