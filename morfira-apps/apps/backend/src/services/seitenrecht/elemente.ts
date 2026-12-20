// ── What the pages offer that this person may see (ADR 0331) ─────────────────────────────────
// “Die Seite ist die Berechtigung” (the page is the permission) (E3b): an action, a workflow, a report, a search mask,
// an image connector is allowed if an element of a **visible** page offers it. All these
// derivations read the elements of the whole app until now, each in its own way — the actions with
// fragments, the workflows without, the masks with all fragments of the app, even unused ones.
//
// Here is the one path: the active elements of the active pages that the view allows, with the
// fragments expanded that sit on exactly these pages (bound as on page load). A
// fragment on a locked page offers nothing through it (spike V6).
//
// Each element also carries whether it is **read-only** for this person — because its page is
// (ADR 0335) or it itself or its container (ADR 0336): the writing derivations
// (write mask, actions, workflow start) skip it, the reading ones (masks, reports, images)
// do not. An element that the person may not see (`config.roles`, ADR 0336) is missing entirely.

import { pool } from '../../db/pool.js';
import {
  expandFragments,
  qualifiedFragmentActionName,
  type FragmentDef,
  type PageElement as FragmentPageElement,
} from '../fragments.js';
import { localizedText } from '../localized-text.js';
import { elementSicht, type ElementSicht } from './element-recht.js';
import { istSichtbar, type Seitensicht } from './sichtbar.js';

/** An element as the viewer gets it rendered — with the page it sits on. */
export interface SeitenElement {
  id: number;
  pageId: number;
  pageSlug: string;
  pageTitle: string;
  elementType: string;
  refName: string | null;
  config: Record<string, unknown>;
  dataSource: Record<string, unknown> | null;
  /** The page is read-only for this person (ADR 0335) — the element offers no writing. */
  nurLesen?: boolean;
}

interface Zeile {
  id: number;
  page_id: number;
  element_type: string;
  ref_name: string | null;
  config: Record<string, unknown> | null;
  data_source: Record<string, unknown> | null;
  sort_order: number | null;
  slug: string;
  meta: { title?: unknown } | null;
}

/** Page title in the instance default language (`$i18n`, ADR 0026) — this list has no reader at hand. */
function titel(meta: Zeile['meta'], slug: string): string {
  return localizedText(meta?.title).trim() || slug;
}

/**
 * The elements of the pages that the view allows — fragments expanded. `typen` narrows to
 * element types; a fragment is loaded anyway, because it may carry elements of these types.
 */
export async function elementeDerSeiten(
  appId: number,
  sicht: Seitensicht,
  typen?: readonly string[]
): Promise<SeitenElement[]> {
  const eingegrenzt = typen && typen.length > 0;
  // Narrow in the database only where no element permissions apply (`'alle'`): otherwise the
  // containers from which an element inherits its permission would be missing (ADR 0336).
  const inDb = eingegrenzt && sicht === 'alle';
  const { rows } = await pool.query<Zeile>(
    `SELECT e.id, e.page_id, e.element_type, e.ref_name, e.config, e.data_source, e.sort_order,
            p.slug, p.meta
       FROM app.application_page_element e
       JOIN app.application_page p ON p.id = e.page_id
      WHERE p.app_id = $1 AND p.is_active = true AND e.is_active = true
        ${inDb ? `AND e.element_type = ANY(array_append($2::text[], 'fragment'))` : ''}`,
    inDb ? [appId, typen] : [appId]
  );
  const sichtbar = rows.filter((r) => istSichtbar(sicht, r.page_id));

  const alsElement = (
    r: Zeile,
    el: FragmentPageElement | Zeile,
    recht: ElementSicht
  ): SeitenElement => ({
    id: el.id,
    pageId: r.page_id,
    pageSlug: r.slug,
    pageTitle: titel(r.meta, r.slug),
    elementType: el.element_type,
    refName: el.ref_name,
    config: (el.config ?? {}) as Record<string, unknown>,
    dataSource: (el.data_source ?? null) as Record<string, unknown> | null,
    nurLesen: recht.nurLesen.has(el.id),
  });

  // Element permissions apply per page and inherit via containers — calculated over all elements of the
  // page, even if `typen` narrows (a dialog passes on to its form).
  const proSeite = new Map<number, Zeile[]>();
  for (const r of sichtbar) proSeite.set(r.page_id, [...(proSeite.get(r.page_id) ?? []), r]);
  const rechtJeSeite = (liste: readonly { id: number; config: unknown }[], pageId: number) =>
    elementSicht(
      liste.map((e) => ({
        id: e.id,
        config: (e.config ?? null) as Record<string, unknown> | null,
      })),
      sicht,
      pageId
    );

  if (!sichtbar.some((r) => r.element_type === 'fragment')) {
    const out: SeitenElement[] = [];
    for (const [pageId, liste] of proSeite) {
      const recht = rechtJeSeite(liste, pageId);
      for (const r of liste) {
        if (recht.versteckt.has(r.id)) continue;
        if (eingegrenzt && !typen.includes(r.element_type)) continue;
        out.push(alsElement(r, r, recht));
      }
    }
    return out;
  }

  const [fragRows, actRows] = await Promise.all([
    pool.query<{ name: string; config: FragmentDef }>(
      'SELECT name, config FROM app.application_fragment WHERE app_id = $1',
      [appId]
    ),
    pool.query<{ id: number; name: string }>(
      'SELECT id, name FROM app.application_action WHERE app_id = $1 AND is_active = true',
      [appId]
    ),
  ]);
  const fragMap = new Map(fragRows.rows.map((f) => [f.name, f.config]));
  const actByName = new Map(actRows.rows.map((r) => [r.name, r.id]));
  const actionIdFor = (frag: string, local: string) =>
    actByName.get(qualifiedFragmentActionName(frag, local));

  const out: SeitenElement[] = [];
  for (const [pageId, liste] of proSeite) {
    const seite = liste[0]!;
    const { elements } = expandFragments(
      liste.map((r) => ({ ...r, config: r.config ?? {} })) as unknown as FragmentPageElement[],
      [],
      fragMap,
      actionIdFor
    );
    // The fragment elements themselves are no longer in the list after the expansion — as carriers
    // of their children they still count.
    const recht = rechtJeSeite([...liste, ...elements], pageId);
    for (const el of elements) {
      if (recht.versteckt.has(el.id)) continue;
      if (eingegrenzt && !typen.includes(el.element_type)) continue;
      out.push(alsElement(seite, el, recht));
    }
  }
  return out;
}
