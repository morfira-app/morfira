// ── Permissions per element (ADR 0336) ──────────────────────────────────────────────────────────
// An element names in `config.roles` who sees it, and in `config.writeRoles` who writes through it
// — the same two lists as the page (ADR 0330/0335), but **narrowing only**: whoever does not see
// the page sees no element; whoever only reads it writes through none.
//
// Inheritance rule as with pages: an element without a specification follows its container (`children`,
// `tabs[].children`, `steps[].children`) or the fragment element that brought it in, and at the end
// the page. A hidden container hides its children; a specification of its own cannot
// open that up again.
//
// Pure: page load, element routes and `elementeDerSeiten` calculate with this — one decision, three
// places, as with the page permission.

import { kindKennungen } from '@morfira/builder-shared';
import { istNurLesen, seitenRollen, type Seitensicht } from './sichtbar.js';

/** An element, as the rule needs it. */
export interface ElementMitRecht {
  id: number;
  config: Record<string, unknown> | null;
}

/** Which elements a person does not see or only reads on a page. */
export interface ElementSicht {
  versteckt: Set<number>;
  nurLesen: Set<number>;
}

// The child IDs of a container (`children`, `tabs[].children`, `steps[].children`) are read by
// the same function that the viewer and tools calculate with — it lives in `@morfira/builder-shared`.
export { kindKennungen };

/** The carrier of a fragment child: `-(carrier·100 + i + 1)` (ADR 0062) — or `null`. */
export function fragmentTraeger(id: number): number | null {
  if (id >= 0) return null;
  const traeger = Math.floor((-id - 1) / 100);
  return traeger > 0 ? traeger : null;
}

/**
 * `versteckt` (hidden) and `nurLesen` (read-only) per element of a page — pure. `elemente` may contain the fragment elements before
 * **and** their children after the expansion; the inheritance runs via container children and
 * fragment carriers. A read-only page makes every element read-only.
 */
export function elementSicht(
  elemente: readonly ElementMitRecht[],
  sicht: Seitensicht,
  pageId: number
): ElementSicht {
  const ergebnis: ElementSicht = { versteckt: new Set(), nurLesen: new Set() };
  if (sicht === 'alle') return ergebnis;
  const rollen = sicht.rollen ?? new Set<string>();
  const seiteLesend = istNurLesen(sicht, pageId);

  const nachId = new Map(elemente.map((e) => [e.id, e]));
  const eltern = new Map<number, number>();
  for (const e of elemente) {
    for (const kind of kindKennungen(e.config)) if (kind !== e.id) eltern.set(kind, e.id);
  }
  const elternVon = (id: number): number | undefined => {
    const container = eltern.get(id);
    if (container !== undefined) return container;
    const traeger = fragmentTraeger(id);
    return traeger !== null && nachId.has(traeger) ? traeger : undefined;
  };
  const sperrt = (liste: string[] | null) => liste !== null && !liste.some((r) => rollen.has(r));

  // Recursive with a visited list: a cycle in `children` ends at the first repetition.
  const gerechnet = new Map<number, { versteckt: boolean; nurLesen: boolean }>();
  const rechne = (id: number, kette: Set<number>): { versteckt: boolean; nurLesen: boolean } => {
    const fertig = gerechnet.get(id);
    if (fertig) return fertig;
    const e = nachId.get(id);
    const oben = elternVon(id);
    const vonOben =
      oben !== undefined && !kette.has(oben)
        ? rechne(oben, new Set([...kette, id]))
        : { versteckt: false, nurLesen: false };
    const r = {
      versteckt: vonOben.versteckt || sperrt(seitenRollen(e?.config ?? null, 'roles')),
      nurLesen:
        seiteLesend || vonOben.nurLesen || sperrt(seitenRollen(e?.config ?? null, 'writeRoles')),
    };
    gerechnet.set(id, r);
    return r;
  };
  for (const e of elemente) {
    const r = rechne(e.id, new Set());
    if (r.versteckt) ergebnis.versteckt.add(e.id);
    if (r.nurLesen) ergebnis.nurLesen.add(e.id);
  }
  return ergebnis;
}

/**
 * Container children without the hidden elements (pure, copy) — otherwise a dialog would show a hole.
 * A tab whose children were all hidden goes with them (ADR 0630): an empty tab named “Budget” tells
 * the person only that there is something they may not see. A tab empty by itself stays.
 */
export function ohneVersteckteKinder(
  config: Record<string, unknown>,
  versteckt: ReadonlySet<number>
): Record<string, unknown> {
  const filtern = (v: unknown) =>
    Array.isArray(v) ? v.filter((x) => !(typeof x === 'number' && versteckt.has(x))) : v;
  const out: Record<string, unknown> = { ...config };
  if (Array.isArray(out['children'])) out['children'] = filtern(out['children']);
  for (const key of ['tabs', 'steps']) {
    const liste = out[key];
    if (!Array.isArray(liste)) continue;
    out[key] = liste.flatMap((eintrag: unknown) => {
      if (
        !eintrag ||
        typeof eintrag !== 'object' ||
        !Array.isArray((eintrag as Record<string, unknown>)['children'])
      ) {
        return [eintrag];
      }
      const vorher = (eintrag as Record<string, unknown>)['children'] as unknown[];
      const kinder = filtern(vorher) as unknown[];
      if (key === 'tabs' && vorher.length > 0 && kinder.length === 0) return [];
      return [{ ...(eintrag as Record<string, unknown>), children: kinder }];
    });
  }
  return out;
}
