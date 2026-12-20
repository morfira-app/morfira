/** Server texts, group `assistent` (ADR 0592) — German. Keys start with `assistent.`. */
export const ASSISTENT = {
  // ── The worded text above "Heute": labels the model must copy verbatim ───────────────────
  'assistent.heuteStandUeberfaellig': 'überfällig',
  'assistent.heuteStandHeute': 'heute fällig',
  'assistent.heuteStandBald': 'bald fällig',
  'assistent.heuteArtAufgabe': 'Aufgabe',
  'assistent.heuteArtVorschlag': 'Vorschlag, über den du entscheidest',
  'assistent.heuteArtNotiz': 'Aufgabe aus einer Notiz',
  'assistent.heuteArtErinnerung': 'Erinnerung, die du dir selbst gestellt hast',
  'assistent.heuteVorschlag': 'Ein Agent schlägt vor: „{{titel}}“',
  'assistent.heuteNeu': '{{n}} neu',
  'assistent.heuteGeaendert': '{{n}} geändert',
  'assistent.heuteGeloescht': '{{n}} gelöscht',
  'assistent.heuteMasseEine':
    'Massenänderung: {{datensaetze}} Datensätze in {{tabellen}} Tabelle geändert',
  'assistent.heuteMasseMehrere':
    'Massenänderung: {{datensaetze}} Datensätze in {{tabellen}} Tabellen geändert',

  // ── Routines ─────────────────────────────────────────────────────────────────────────────────
  'assistent.routineEintrag': 'Eintrag',
  'assistent.routineEintraege': 'Einträge',
  'assistent.routineTeil': '{{ziel}}: {{anzahl}} {{einheit}}',
  'assistent.routineTeilMitKennzahlen': '{{ziel}}: {{anzahl}} {{einheit}} ({{kennzahlen}})',
  'assistent.routineMeldung': '{{titel}} — {{teile}}',
  'assistent.routineKeinProbelauf': 'Noch kein Probelauf.',
  'assistent.routineNichtsZuMelden': 'Heute nichts zu melden.',
  'assistent.routineNachsehenGescheitert': 'Nachsehen gescheitert: {{fehler}}',
  'assistent.routineNachsehenFehlt': 'Routine „{{titel}}“ konnte nicht nachsehen',
  'assistent.routineZugangFehlt': 'Der Zugang des Assistenten fehlt',
  'assistent.routineAntwortUnerwartet': 'Unerwartete Antwort beim Nachsehen',
  'assistent.routineProbelaufOhneDaten':
    'Der Probelauf hat keine Daten abgefragt — so kann Morfira nichts wiederholen. Formuliere die Routine genauer (welche App, welche Tabelle).',

  // ── The user assistant's own sentences under an answer ──────────────────────────────────────
  'assistent.ausgabegrenze':
    '— Die Antwort endete an der Ausgabegrenze des Modells und ist unvollständig. Bitte die Frage enger stellen. —',
  'assistent.antwortUnvollstaendig': 'Die Antwort auf diese Frage ist deshalb unvollständig.',
  'assistent.schritteAufgebraucht':
    'Ich konnte die Frage in der vorgesehenen Anzahl Schritte nicht abschließen. Bitte formulieren Sie sie enger.',
  'assistent.keineVorlageAngelegt':
    '— Hinweis von Morfira: Mit dieser Antwort wurde keine Vorlage angelegt; unter ihr steht keine Karte. Wenn Sie eine Änderung wollten, stellen Sie den Wunsch bitte noch einmal. —',
  'assistent.schritteAufgebrauchtMitVorlage':
    'Ich habe „{{aktion}}“ vorgelegt. Es wurde noch nichts geändert; Sie entscheiden auf der Karte unter dieser Antwort. Für mehr hat die vorgesehene Anzahl Schritte nicht gereicht.',
} as const;
