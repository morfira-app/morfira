/**
 * The checklist with which the build assistant looks at its screenshot (ADR 0490) — a condensate
 * of the checklist of the visual channel (`pruefstand/sicht/pruefliste-v<N>.json`, ADR 0481).
 *
 * The test bench rates an image against 20 points with weights, scales and finding codes. The
 * assistant is not meant to award points but to name what it sees and fix it. It therefore gets
 * only the **heavy** points (weight ≥ 2) and of each only the rule itself — without the
 * explanation of when “no” or “partly” applies.
 *
 * **Derived from the same file, not copied:** the file is not in the backend's image, so the
 * points are here. The guard `bild-pruefliste.test.ts` re-derives them from the checklist with
 * `kurzfassung` and compares — if someone changes the list, it goes red.
 */

/** The version of the checklist the condensate comes from. */
export const BILD_PRUEFLISTE_VERSION = 3;
/** Which points the assistant gets: those with at least this weight. */
export const BILD_PRUEFLISTE_MINDESTGEWICHT = 2;

export interface BildPruefpunkt {
  id: string;
  text: string;
}

/**
 * The rule of a mandatory point without its rating hints: the sentences up to the first one that begins with
 * “nein”/“teilweise” (no/partly) or explains `n/a`; bold removed.
 */
export function kurzfassung(text: string): string {
  const saetze = text.split(/(?<=[.:)])\s+(?=[„A-ZÄÖÜ`])/);
  const aus: string[] = [];
  for (const s of saetze) {
    if (/^„(nein|teilweise)“/.test(s) || s.includes('`n/a`')) break;
    aus.push(s);
  }
  return aus.join(' ').replace(/\*\*/g, '').trim();
}

export const BILD_PRUEFPUNKTE: readonly BildPruefpunkt[] = [
  {
    id: 'K1',
    text: 'Am Anfang der Inhaltsfläche steht genau eine Überschrift, der Seitentitel, als größte Schrift der Seite.',
  },
  {
    id: 'K2',
    text: 'Die wichtigste Handlung der Seite steht als gefüllter, benannter Knopf rechts im Seitenkopf, auf Höhe des Titels.',
  },
  {
    id: 'F1',
    text: 'Ein Flächen-Kanon: Jede Datenfläche — Tabelle, Liste, Diagramm, Formular, Kachel — liegt auf derselben Art Karte: gleiche Rundung, gleicher Rand bzw. Schatten, gleicher Innenabstand.',
  },
  {
    id: 'F2',
    text: 'Jede Karte trägt ihren Titel im Kartenkopf, in derselben Größe und Stellung wie die anderen Karten; Handlungen einer Karte (Filter, Neu, Herunterladen) stehen rechts in diesem Kopf.',
  },
  {
    id: 'D1',
    text: 'Jede Kennzahl-Kachel trägt unter der Zahl eine Unterzeile, die die Zahl einordnet (Zeitraum, Vergleich, Anteil, „davon …“, nächster Termin).',
  },
  {
    id: 'D2',
    text: 'Kacheln mit Warnung oder Überfälligem tragen einen Ton als Fläche — getönter Hintergrund, getöntes Symbol oder farbige Kante —; unauffällige Kacheln bleiben neutral.',
  },
  {
    id: 'W1',
    text: 'Status- und Kategorie-Werte erscheinen als lesbare Beschriftung (Plakette oder Wort, mit Großschreibung und Umlauten), nicht als Kennung (kleingeschrieben ohne Umlaut, mit Unterstrich oder als Kürzel wie `in_arbeit`, `stoerung`, `pruefung`, `stk`).',
  },
  {
    id: 'W2',
    text: 'Werte sind formatiert: Geldbeträge mit Währungszeichen und Tausenderpunkt, Datumsangaben als Datum (z. B. 19.11.2026), Prozente mit %; Zahlenspalten stehen rechtsbündig untereinander.',
  },
  {
    id: 'A1',
    text: 'Akzent an jedem Knopf: Jeder gefüllte Knopf, jeder aktive Reiter, jeder Verweis und die erste Datenreihe jedes Diagramms tragen die Akzentfarbe der App (= Farbe des aktiven Menüeintrags links); kein Bedienelement in einem fremden Blau. Rot, Gelb und Grün für Warnungen zählen nicht als Abweichung.',
  },
  {
    id: 'L1',
    text: 'Kein Text ist abgeschnitten (Titel, Spaltenköpfe, Zellen, Kachelbeschriftungen), keine Datumsangabe ist mitten im Wert umgebrochen, und keine Tabelle verlangt waagerechtes Scrollen.',
  },
  {
    id: 'L3',
    // Version 3 (ADR 0501, GL17): the waiting state of a list is not an error — the assistant otherwise
    // reported it as a loading problem.
    text: 'Keine Fehlermeldung, kein Fehlerband und kein Ladehinweis („Laden…“, „Too many requests“, „konnten nicht geladen werden“) im Bild. Ein grauer Hinweis mit Sanduhr „Wartet auf einen Wert“ in einer Liste, deren Auswahl noch fehlt, ist ein gewollter Wartezustand und zählt hier nicht als Fehler.',
  },
];

/**
 * The points in English, for the build assistant (Mehrsprachigkeit AP9: every text to a model is
 * English). `BILD_PRUEFPUNKTE` stays German because it is derived from the test bench's checklist and
 * guarded against it; the guard also checks that every point has its English rule here — change both
 * together.
 */
export const BILD_PRUEFPUNKTE_EN: Readonly<Record<string, string>> = {
  K1: 'At the top of the content area there is exactly one heading, the page title, as the largest type on the page.',
  K2: 'The most important action of the page is a filled, labelled button on the right of the page header, level with the title.',
  F1: 'One surface canon: every data surface — table, list, chart, form, tile — sits on the same kind of card: same rounding, same border or shadow, same inner padding.',
  F2: 'Every card carries its title in the card header, in the same size and position as the other cards; actions of a card (filter, new, download) are on the right of that header.',
  D1: 'Every metric tile carries a subline below the number that puts the number in context (period, comparison, share, "of which …", next date).',
  D2: 'Tiles with a warning or something overdue carry a tone as a surface — tinted background, tinted icon or coloured edge —; unremarkable tiles stay neutral.',
  W1: 'Status and category values appear as readable labels (badge or word, with capitalisation and umlauts), not as identifiers (lower case without umlauts, with underscores or as abbreviations like `in_arbeit`, `stoerung`, `pruefung`, `stk`).',
  W2: 'Values are formatted: amounts with currency sign and thousands separator, dates as dates (e.g. 19.11.2026), percentages with %; number columns are right-aligned one below the other.',
  A1: 'Accent on every button: every filled button, every active tab, every link and the first data series of every chart carry the accent colour of the app (= colour of the active menu entry on the left); no control in a foreign blue. Red, yellow and green for warnings do not count as a deviation.',
  L1: 'No text is cut off (titles, column headers, cells, tile labels), no date is wrapped in the middle of the value, and no table requires horizontal scrolling.',
  L3: 'No error message, no error banner and no loading hint ("Laden…", "Too many requests", "konnten nicht geladen werden") in the image. A grey hint with an hourglass "Wartet auf einen Wert" (waiting for a value) in a list whose selection is still missing is an intended waiting state and does not count as an error here.',
};

/** The points as rows for the tool result — English (the model's language). */
export function bildPrueflisteText(): string {
  return BILD_PRUEFPUNKTE.map((p) => `- ${p.id}: ${BILD_PRUEFPUNKTE_EN[p.id] ?? p.text}`).join(
    '\n'
  );
}
