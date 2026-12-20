/**
 * The platform's acceptance check after a build run (demo finding U18, ADR 0398): if the run changed
 * pages, the platform looks at them itself — via the same path as `look_at_page` (ADR 0396).
 *
 * Until now the look depended on the model calling it; the system prompt demands it, and
 * prompts do not work reliably (assistant loop 2026-09: "tools work, prompts do not"). The
 * user got "built, please check". Now she gets "built and looked at" — with whatever
 * remained open as the server's text under the answer.
 */
import { logger } from '../../logger.js';
import type { BlickBefund } from './blick-befunde.js';
import { blickAufSeite, type BlickTeil } from './tools-blick.js';
import type { Sitzung } from './tools.js';
import { text, type TextKey } from '../texte/index.js';

/**
 * At most this many pages per acceptance check — a look takes a good second per width (spike V1), and
 * a run that creates ten pages should not wait half a minute for its answer.
 */
export const MAX_ABNAHME_SEITEN = 4;

/**
 * What the platform only reports but does not feed back: form fields have no height option
 * (ADR 0397), and "not finished" is a caveat of the measurement, not a defect of the page. A round
 * for that would only make the model rebuild without improving anything (ADR 0391).
 */
// `spalten_eingeklappt` (ADR 0501): columns in the detail row, but data stays visible — the
// note says so, a round for it would only cause rebuilding.
const NUR_HINWEIS = new Set<BlickBefund['art']>([
  'kleines_feld',
  'nicht_fertig',
  'spalten_eingeklappt',
]);

export interface AbnahmeSeite {
  slug: string;
  pfad?: string;
  teile: BlickTeil[];
  /** The look itself failed (service busy, page deleted …) — said, not concealed. */
  fehler?: string;
}

export interface Abnahme {
  seiten: AbnahmeSeite[];
  /** Changed pages that were above the upper limit and were not looked at. */
  ausgelassen: string[];
}

/** An app whose pages the acceptance check looks at — that of the run or one it newly created. */
export interface AbnahmeZiel {
  appId: number;
  slugs: readonly string[];
  /**
   * Pages that are looked at first (ADR 0500, G6): those that only the rework after the
   * first acceptance check changed — otherwise such a page would fall behind the upper limit and stay
   * unseen after its last change.
   */
  vorrang?: ReadonlySet<string>;
}

/**
 * Looks at the changed pages — across all targets together at most `MAX_ABNAHME_SEITEN`. `null`
 * if there is nothing to look at or the service or session is missing — then the answer stays as
 * it was, instead of reporting "not looked at" on every run where the service is not even connected.
 */
export async function nimmAb(
  ziele: readonly AbnahmeZiel[],
  sitzung: Sitzung | undefined,
  beimBlick?: (slug: string) => void
): Promise<Abnahme | null> {
  const alle = ziele
    .flatMap((z) =>
      z.slugs.map((slug) => ({ appId: z.appId, slug, vorn: z.vorrang?.has(slug) === true }))
    )
    // Stable: within the groups the order of the pages is kept.
    .sort((a, b) => Number(b.vorn) - Number(a.vorn));
  if (alle.length === 0) return null;
  const seiten: AbnahmeSeite[] = [];
  for (const { appId, slug } of alle.slice(0, MAX_ABNAHME_SEITEN)) {
    beimBlick?.(slug);
    try {
      const blick = await blickAufSeite(appId, slug, sitzung, ['desktop', 'tablet']);
      if (!blick) return null;
      seiten.push({ slug, pfad: blick.pfad, teile: blick.teile });
    } catch (err) {
      logger.warn({ err, appId, slug }, 'Abnahme: Blick auf die Seite gescheitert');
      seiten.push({ slug, teile: [], fehler: err instanceof Error ? err.message : String(err) });
    }
  }
  return { seiten, ausgelassen: alle.slice(MAX_ABNAHME_SEITEN).map((z) => z.slug) };
}

/** Findings for which a round is worthwhile — everything except the pure hints. */
export function behebbar(a: Abnahme): number {
  return a.seiten.reduce(
    (n, s) =>
      n + s.teile.reduce((m, t) => m + t.befunde.filter((b) => !NUR_HINWEIS.has(b.art)).length, 0),
    0
  );
}

/**
 * The task to the model when the acceptance check found something — once per run. English like the
 * tool result it mirrors; the finding lines are the same ones `look_at_page` returns.
 */
export function abnahmeAuftrag(a: Abnahme): string {
  const zeilen: string[] = [];
  for (const s of a.seiten) {
    for (const t of s.teile) {
      for (const b of t.befunde) {
        if (!NUR_HINWEIS.has(b.art)) zeilen.push(`- ${s.pfad} (${t.ansicht}): ${b.text}`);
      }
    }
  }
  return (
    '[Platform acceptance check] The platform looked at the pages you changed, as the user sees ' +
    'them, on desktop and tablet. It found:\n' +
    zeilen.join('\n') +
    '\n\nFix what you can with the tools (one layout_page per page at most), then answer the user. ' +
    'Do not call look_at_page for this — the platform looks again when you are done. What you ' +
    'cannot fix, name in your answer. Start your answer with what you built for the original request.'
  );
}

/** The kinds of finding for the server's answer note — in the person's language (catalog `bau`). */
const ART_TEXT: Record<BlickBefund['art'], TextKey> = {
  leerflaeche: 'bau.befundLeerflaeche',
  doppeltes_scrollen: 'bau.befundDoppeltesScrollen',
  innen_verdeckt: 'bau.befundInnenVerdeckt',
  kleines_ziel: 'bau.befundKleinesZiel',
  kleines_feld: 'bau.befundKleinesFeld',
  wortumbruch: 'bau.befundWortumbruch',
  angeschnitten: 'bau.befundAngeschnitten',
  spalten_verborgen: 'bau.befundSpaltenVerborgen',
  spalten_eingeklappt: 'bau.befundSpaltenEingeklappt',
  quelle_gescheitert: 'bau.befundQuelleGescheitert',
  konsolenfehler: 'bau.befundKonsolenfehler',
  api_fehler: 'bau.befundApiFehler',
  nicht_fertig: 'bau.befundNichtFertig',
};

/** A finding as a key across two acceptance checks: page, width, kind, element. */
const befundSchluessel = (slug: string, ansicht: string, b: BlickBefund): string =>
  `${slug}|${ansicht}|${b.art}|${b.ref ?? ''}`;

/** Findings per kind with their elements, in the language of the note. */
function befundListe(
  befunde: Array<{ art: BlickBefund['art']; ref?: string }>,
  sprache: string
): string {
  const offen = new Map<string, Set<string>>();
  for (const b of befunde) {
    const art = text(sprache, ART_TEXT[b.art]);
    const wo = offen.get(art) ?? new Set<string>();
    if (b.ref) wo.add(b.ref);
    offen.set(art, wo);
  }
  return [...offen]
    .map(([art, refs]) => (refs.size > 0 ? `${art} (${[...refs].join(', ')})` : art))
    .join('; ');
}

/**
 * The note under the answer — as the server's text like the confirmation request (ADR 0169): the
 * model narrates, the platform has checked. One line per page: without a finding or what is still open.
 *
 * With `vorher` (the first acceptance check, after which the model reworked — ADR 0500, G6): what appears only after the
 * rework stands separately. In M2c the rework turned `/auftraege` from a
 * work surface into a scrolling page; the list then sat in a 400 px box (7 of 12 rows),
 * and the note read like a remainder, not like a regression.
 */
export function abnahmeHinweis(
  a: Abnahme,
  vorher: Abnahme | null | undefined,
  sprache: string
): string {
  const frueher = new Set<string>();
  const frueherAngesehen = new Set<string>();
  for (const s of vorher?.seiten ?? []) {
    if (s.fehler) continue;
    frueherAngesehen.add(s.slug);
    for (const t of s.teile)
      for (const b of t.befunde) frueher.add(befundSchluessel(s.slug, t.ansicht, b));
  }
  const zeilen = a.seiten.map((s) => {
    const ziel = s.pfad ?? s.slug;
    if (s.fehler) {
      return text(sprache, 'bau.abnahmeNichtAngesehen', { ziel, fehler: s.fehler.slice(0, 120) });
    }
    const alle = s.teile.flatMap((t) => t.befunde.map((b) => ({ ...b, ansicht: t.ansicht })));
    if (alle.length === 0) return text(sprache, 'bau.abnahmeOhneBefund', { ziel });
    // New is only what the first acceptance check did not see on the same page — a page it did not
    // look at at all has no "before".
    const istNeu = (b: (typeof alle)[number]) =>
      frueherAngesehen.has(s.slug) && !frueher.has(befundSchluessel(s.slug, b.ansicht, b));
    const neu = alle.filter(istNeu);
    const rest = alle.filter((b) => !istNeu(b));
    const teile = [
      ...(rest.length > 0 ? [befundListe(rest, sprache)] : []),
      ...(neu.length > 0
        ? [text(sprache, 'bau.abnahmeNeu', { befunde: befundListe(neu, sprache) })]
        : []),
    ];
    return `- ${ziel}: ${teile.join('; ')}`;
  });
  if (a.ausgelassen.length > 0) {
    zeilen.push(
      text(sprache, 'bau.abnahmeAusgelassen', {
        max: MAX_ABNAHME_SEITEN,
        seiten: a.ausgelassen.join(', '),
      })
    );
  }
  return `\n\n${text(sprache, 'bau.abnahmeKopf')}\n${zeilen.join('\n')}`;
}
