import { createHash } from 'node:crypto';

import type { Heute, HeuteEintrag } from './sammler.js';
import { datum, text, zahl, type TextKey } from '../texte/index.js';

/**
 * **The daily summary as text** (ADR 0549; spike V2 F3–F5, spike V3 G1) — computed,
 * without a model. Every number and every title comes from the collection; the text selects nothing that the
 * collection has not already ordered, and it shortens by itself instead of leaving it to a model:
 * at most five entries, at most three tables, then "und N weitere" (and N more).
 */

export const EINTRAEGE_MAX = 5;
export const TABELLEN_MAX = 3;

const eins = (n: number) => n === 1;

/** `JJJJ-MM-TT` as a short day without year, in the language's format ("4.12."). */
function tag(iso: string, sprache: string): string {
  return datum(sprache, `${iso.slice(0, 10)}T12:00:00Z`, {
    day: 'numeric',
    month: 'numeric',
    timeZone: 'UTC',
  });
}

function zeile(e: HeuteEintrag, sprache: string): string {
  const marke =
    e.dringlichkeit === 'ueberfaellig'
      ? text(sprache, 'heute.markeUeberfaellig')
      : e.dringlichkeit === 'heute'
        ? text(sprache, 'heute.markeHeuteFaellig')
        : e.frist
          ? text(sprache, 'heute.markeBis', { tag: tag(e.frist, sprache) })
          : null;
  const ort = e.ort?.appName ?? null;
  return `– ${e.titel}${marke ? ` (${marke})` : ''}${ort ? ` · ${ort}` : ''}`;
}

function liste(eintraege: readonly HeuteEintrag[], frei: number, sprache: string): string[] {
  const gezeigt = eintraege.slice(0, frei).map((e) => zeile(e, sprache));
  const rest = eintraege.length - gezeigt.length;
  if (rest > 0) {
    gezeigt.push(
      text(sprache, eins(rest) ? 'heute.restEintragEins' : 'heute.restEintragViele', {
        n: zahl(sprache, rest),
      })
    );
  }
  return gezeigt;
}

function zahlen(a: { neu: number; geaendert: number; geloescht: number }, sprache: string): string {
  return [
    a.neu > 0 && text(sprache, 'heute.zahlNeu', { n: zahl(sprache, a.neu) }),
    a.geaendert > 0 && text(sprache, 'heute.zahlGeaendert', { n: zahl(sprache, a.geaendert) }),
    a.geloescht > 0 && text(sprache, 'heute.zahlGeloescht', { n: zahl(sprache, a.geloescht) }),
  ]
    .filter(Boolean)
    .join(', ');
}

export interface Zusammenfassung {
  titel: string;
  text: string;
}

/**
 * Title and text of the summary (pure), in the recipient's language — `null` if the collection is
 * empty: then nothing comes.
 */
export function zusammenfassung(h: Heute, sprache: string = 'de'): Zusammenfassung | null {
  if (h.leer) return null;
  const t = (key: TextKey, werte?: Record<string, string | number>) => text(sprache, key, werte);
  const tabellen = h.neu.aenderungen.length + h.neu.masse.length;
  const kopf = [
    h.faellig.length > 0 && t('heute.kopfFaellig', { n: zahl(sprache, h.faellig.length) }),
    h.wartet.length > 0 &&
      t(eins(h.wartet.length) ? 'heute.kopfWartetEins' : 'heute.kopfWartetViele', {
        n: zahl(sprache, h.wartet.length),
      }),
    tabellen > 0 &&
      t(eins(tabellen) ? 'heute.kopfNeuesEins' : 'heute.kopfNeuesViele', {
        n: zahl(sprache, tabellen),
      }),
  ].filter(Boolean);
  const zeilen: string[] = [];
  let frei = EINTRAEGE_MAX;
  if (h.faellig.length > 0) {
    zeilen.push(t('heute.abschnittFaellig'), ...liste(h.faellig, frei, sprache));
    frei = Math.max(0, frei - h.faellig.length);
  }
  if (h.wartet.length > 0) {
    zeilen.push(t('heute.abschnittWartet'), ...liste(h.wartet, frei, sprache));
  }
  if (tabellen > 0) {
    zeilen.push(t('heute.abschnittNeu'));
    for (const m of h.neu.masse) {
      zeilen.push(
        t(eins(m.tabellen) ? 'heute.masseEins' : 'heute.masseViele', {
          app: m.appName,
          von: m.von || t('heute.dasSystem'),
          datensaetze: zahl(sprache, m.datensaetze),
          tabellen: zahl(sprache, m.tabellen),
        })
      );
    }
    const gezeigt = h.neu.aenderungen.slice(0, TABELLEN_MAX);
    for (const a of gezeigt) {
      zeilen.push(`– ${a.titel} (${a.appName}): ${zahlen(a, sprache)}`);
    }
    const rest = h.neu.aenderungen.length - gezeigt.length;
    if (rest > 0) {
      zeilen.push(
        t(eins(rest) ? 'heute.restTabelleEins' : 'heute.restTabelleViele', {
          n: zahl(sprache, rest),
        })
      );
    }
  }
  return {
    titel: t('heute.zusammenfassungTitel', { kopf: kopf.join(' · ') }),
    text: zeilen.join('\n'),
  };
}

/**
 * The fingerprint of the entries (pure): it changes exactly when an entry came or went or
 * its urgency changed. "Neu" (New) does not belong in it: new changes trigger the
 * summary on their own, and that yesterday's are no longer new today is not a
 * message (I4; guiding case "Morgen des Meisters").
 */
export function abdruckDerEintraege(h: Heute): string {
  const eintraege = [...h.faellig, ...h.wartet]
    .map((e) => `${e.schluessel}|${e.dringlichkeit ?? ''}`)
    .sort();
  return createHash('sha1').update(JSON.stringify(eintraege)).digest('hex');
}

/** Are there new changes in the collection (pure)? */
export function hatNeues(h: Heute): boolean {
  return h.neu.aenderungen.length + h.neu.masse.length > 0;
}

/** The fingerprint of a single matter: urgency and deadline (pure). */
export function abdruckDesEintrags(e: HeuteEintrag): string {
  return `${e.dringlichkeit ?? ''}|${e.frist ?? ''}`;
}
