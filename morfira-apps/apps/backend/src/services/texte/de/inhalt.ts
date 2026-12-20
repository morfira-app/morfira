/**
 * Server texts, group `inhalt` (ADR 0592) — German. Texts the server writes **into** an app as its
 * content (generated pages); they are set once in the language of the person who builds, and from then
 * on belong to the app like anything the builder typed. Keys start with `inhalt.`.
 */
export const INHALT = {
  'inhalt.crudLeer': 'Noch nichts in „{{titel}}“ erfasst.',
  'inhalt.crudDetails': 'Details',
  'inhalt.cockpitTitel': 'Agenten',
  'inhalt.cockpitBeschreibung':
    'Was die Agenten dieser App getan haben, was auf eine Entscheidung wartet und was als Nächstes von selbst geschieht.',
  'inhalt.cockpitLaeufe': 'Läufe (30 Tage)',
  'inhalt.cockpitWartet': 'Warten auf Freigabe',
  'inhalt.cockpitEingriffe': 'Eingriffe',
  'inhalt.cockpitKosten': 'Kosten',
  'inhalt.cockpitUebersicht': 'Agenten',
  'inhalt.cockpitVerlauf': 'Läufe je Tag',
  'inhalt.cockpitVerlaufLaeufe': 'Läufe',
  'inhalt.cockpitVerlaufFehler': 'Fehlgeschlagen',
  'inhalt.cockpitListe': 'Letzte Läufe',
  'inhalt.cockpitListeLeer': 'In den letzten 30 Tagen ist kein Agent gelaufen.',
  'inhalt.cockpitSpalteBeginn': 'Beginn',
  'inhalt.cockpitSpalteAgent': 'Agent',
  'inhalt.cockpitSpalteStatus': 'Ausgang',
  'inhalt.cockpitSpalteAusloeser': 'Auslöser',
  'inhalt.cockpitSpalteWerkzeuge': 'Werkzeuge',
  'inhalt.cockpitSpalteFreigaben': 'Wartende Freigaben',
  'inhalt.cockpitSpalteDauer': 'Dauer (ms)',
  'inhalt.cockpitSpalteKosten': 'Kosten',
  'inhalt.cockpitSpalteFrage': 'Auftrag',
} as const;
