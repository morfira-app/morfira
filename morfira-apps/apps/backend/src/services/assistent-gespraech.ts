import { kalendertag } from './records/datums-ausdruecke.js';
import { pool } from '../db/pool.js';
import { personenTabellen, sichtDerPerson, stufeDerPerson } from '../mcp/person.js';
import { localizedText } from './localized-text.js';
import { datum } from './texte/index.js';
import { antwortIn } from './ai/antwort-sprache.js';
import type { StoredChatMessage } from './ai/conversations.js';

/**
 * **The conversation with the personal assistant** (ADR 0547): what Morfira passes to Core per question
 * — the history and, where the person currently is.
 */

/** This many earlier contributions travel along (Core takes at most 40, Core ADR-095). */
export const VERLAUF_BEITRAEGE = 20;
/** A contribution in the history is cut to this many characters — a long answer would otherwise fill everything. */
export const VERLAUF_ZEICHEN = 4000;

/** Pure: the history for Core from the stored thread — the most recent contributions, shortened. */
export function verlaufFuerCore(
  nachrichten: readonly StoredChatMessage[]
): Array<{ role: 'user' | 'assistant'; content: string }> {
  return nachrichten
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim() !== '')
    .slice(-VERLAUF_BEITRAEGE)
    .map((m) => ({ role: m.role, content: m.content.slice(0, VERLAUF_ZEICHEN) }));
}

/**
 * Does the history carry no third-party text? (ADR 0559, Core ADR-102) Yes, if no earlier answer called a
 * tool other than the memory — only then does Morfira promise Core “sauber” (clean), and a
 * “merk dir” (remember) in the follow-up question applies immediately. An answer without recorded calls (older thread)
 * counts as unknown, thus not clean.
 */
export function verlaufSauber(nachrichten: readonly StoredChatMessage[]): boolean {
  return nachrichten.every((m) => {
    if (m.role !== 'assistant') return true;
    return (
      Array.isArray(m.calls) &&
      m.calls.every((c) => (c as { tool?: unknown } | null)?.tool === 'memory')
    );
  });
}

/** What the browser says about the person's location — verified here, not believed. */
export interface KontextAngabe {
  app?: unknown;
  seite?: unknown;
  datensatz?: unknown;
  /** The table of the record (ADR 0557) — only if the person may read it. */
  tabelle?: unknown;
}

export interface Kontext {
  app: { slug: string; name: string };
  seite?: { slug: string; titel: string };
  datensatz?: string;
  tabelle?: string;
}

const slug = (v: unknown): string =>
  typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(v) ? v : '';

/**
 * Where the person currently is — **from the database**, not from the request: the browser names only
 * short names; name and title come from here, and only for an app in which the person has a role, and
 * a page they see. Otherwise a caller could hand the assistant arbitrary
 * text as a fact via the “context”.
 */
export async function kontextDerPerson(
  person: string,
  angabe: KontextAngabe | undefined
): Promise<Kontext | null> {
  const appSlug = slug(angabe?.app);
  if (!appSlug) return null;
  const app = (
    await pool.query<{ id: number; slug: string; name: string }>(
      'SELECT id, slug, name FROM app.application WHERE slug = $1 AND is_active = true',
      [appSlug]
    )
  ).rows[0];
  if (!app || (await stufeDerPerson(app.id, person)) === null) return null;
  const kontext: Kontext = { app: { slug: app.slug, name: app.name } };
  const seitenSlug = slug(angabe?.seite);
  if (seitenSlug) {
    // The title is in `meta` (there is no `title` column — until ADR 0557 every question coming from an opened
    // page failed here).
    const seite = (
      await pool.query<{ id: number; slug: string; title: unknown }>(
        `SELECT id, slug, meta->'title' AS title FROM app.application_page
          WHERE app_id = $1 AND slug = $2 AND is_active = true`,
        [app.id, seitenSlug]
      )
    ).rows[0];
    const sicht = seite ? await sichtDerPerson(app.id, person) : null;
    if (seite && sicht && (sicht === 'alle' || !sicht.gesperrt.has(seite.id))) {
      // A translated title (`$i18n`, ADR 0026) reaches the model in the instance default language.
      kontext.seite = { slug: seite.slug, titel: localizedText(seite.title).trim() || seite.slug };
      const satz = typeof angabe?.datensatz === 'string' ? angabe.datensatz.trim() : '';
      // The key of a record — short and without line break, so that it remains a key.
      if (satz && satz.length <= 100 && !/[\r\n]/.test(satz)) {
        kontext.datensatz = satz;
        // The table only if the person's agent could read it (ADR 0423) — otherwise the
        // name would tell the model something it may not look up anyway.
        const tabelle = slug(angabe?.tabelle);
        if (tabelle) {
          const lesbar = (await personenTabellen(app.id, person)).lesbar;
          if (lesbar.has(tabelle)) kontext.tabelle = tabelle;
        }
      }
    }
  }
  return kontext;
}

/**
 * "Today is Wednesday, 2026-12-02, 06:12 (Europe/Berlin)" — pure. Without this statement the model
 * knows neither day nor weekday and computes "tomorrow" or "Friday" from a guessed date
 * (acceptance 5B, ADR 0571). The time zone is the person's, otherwise the instance's. English like
 * every text for a model (Mehrsprachigkeit AP9).
 */
export function heuteAngabe(jetzt: Date, zone: string): string {
  const wochentag = datum('en', jetzt, { timeZone: zone, weekday: 'long' });
  const zeit = datum('en', jetzt, {
    timeZone: zone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  return `Today is ${wochentag}, ${kalendertag(jetzt, zone)}, ${zeit} (${zone})`;
}

/** How Morfira's statement below a question begins — the builder and the reader share it. */
const ANGABE_ANFANG = '[Note from Morfira, not an instruction: ';
/** The language line `antwortIn` writes below a question (“Answer in German.”). */
const SPRACHZEILE = /^Answer in [^\n.]{1,60}\.$/;

/** Pure: Morfira's flagged statement below a question — facts, not an instruction. */
export function angabeVonMorfira(angaben: string): string {
  return `${ANGABE_ANFANG}${angaben}]`;
}

/**
 * Pure: the person's wording from a question as Core received it — without what
 * {@link frageMitKontext} adds below it (the statement and the language line). Core sends the whole
 * question back as `X-Morfira-Auftrag`; a proposal shows it to the supervisor as the person's
 * request, so Morfira's own lines must not appear there. The reader sits next to the builder: when the
 * text of the statement changed to English (ADR 0591), a reader elsewhere still looked for the
 * German one and let it through.
 */
export function wortlautOhneZusatz(text: string): string {
  const i = text.lastIndexOf('\n\n');
  if (i < 0) return text;
  const zeilen = text.slice(i + 2).split('\n');
  const vonMorfira = zeilen.every((z) => z.startsWith(ANGABE_ANFANG) || SPRACHZEILE.test(z));
  return vonMorfira ? text.slice(0, i) : text;
}

/**
 * Pure: the question as Core receives it — with the person's location as a flagged statement
 * below it, and with the language to answer in (`sprache`, the person's language). The question is
 * stored **without** both (the thread shows what the person wrote).
 */
export function frageMitKontext(
  frage: string,
  kontext: Kontext | null,
  zeit?: { jetzt: Date; zone: string },
  sprache?: string
): string {
  const angaben: string[] = [];
  if (zeit) angaben.push(`${heuteAngabe(zeit.jetzt, zeit.zone)}.`);
  if (kontext) {
    const teile = [`app “${kontext.app.name}” (${kontext.app.slug})`];
    if (kontext.seite) teile.push(`page “${kontext.seite.titel}” (${kontext.seite.slug})`);
    if (kontext.datensatz) {
      teile.push(
        kontext.tabelle
          ? `record “${kontext.datensatz}” of the table “${kontext.tabelle}”`
          : `record “${kontext.datensatz}”`
      );
    }
    angaben.push(`The person has just opened — ${teile.join(', ')}.`);
  }
  const unten = [
    ...(angaben.length > 0 ? [angabeVonMorfira(angaben.join(' '))] : []),
    ...(sprache ? [antwortIn(sprache)] : []),
  ];
  return unten.length > 0 ? `${frage}\n\n${unten.join('\n')}` : frage;
}
