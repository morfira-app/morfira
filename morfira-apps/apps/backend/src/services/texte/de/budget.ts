/** Server texts, group `budget` (ADR 0592) — German. Keys start with `budget.`. */
export const BUDGET = {
  'budget.bereichInstanz': 'die ganze Instanz',
  'budget.bereichApp': 'App #{{ref}}',
  'budget.bereichNutzer': 'Kostenträger „{{ref}}"',
  'budget.bereichFunktion': 'Funktion „{{ref}}"',
  'budget.bereichFunktionJeTraeger': 'Funktion „{{ref}}" je Kostenträger',
  'budget.bereichFunktionJeTraegerMit':
    'Funktion „{{ref}}" je Kostenträger (Kostenträger „{{bearer}}")',
  'budget.standTokens': '{{used}} von {{limit}} Tokens',
  'budget.standKosten': '{{tokens}}, {{used}} von {{limit}} {{currency}}{{ohneKurs}}',
  'budget.standOhneKurs': ' (ohne Kosten in {{waehrungen}} — kein Umrechnungskurs gepflegt)',
  'budget.alarm':
    'KI-Kontingent für {{bereich}}: {{prozent}} % des heutigen Kontingents verbraucht ' +
    '({{stand}}). {{folge}} Regeln im Admin unter Betrieb → KI-Verbrauch.',
  'budget.alarmFolgeGesperrt': 'KI-Aufrufe in diesem Bereich werden bis Mitternacht abgewiesen.',
  'budget.alarmFolgeNurWarnung':
    'Die Regel sperrt nicht (nur Warnung) — die Aufrufe laufen weiter.',
  'budget.alarmFolgeSchwelleSperrt': 'Bei 100 % werden KI-Aufrufe in diesem Bereich abgewiesen.',
  'budget.alarmFolgeSchwelleWarnung': 'Bei 100 % wird nur gewarnt.',
  'budget.sperrBis':
    'Weitere KI-Aufrufe sind erst morgen wieder möglich — oder wenn ein Administrator die Grenze anhebt.',
  'budget.sperrAssistent':
    'Ihr heutiges Kontingent für den Assistenten ist erschöpft ({{stand}}). {{bis}}',
  'budget.sperrFunktion':
    'Ihr heutiges Kontingent für die Funktion „{{ref}}" ist erschöpft ({{stand}}). {{bis}}',
  'budget.sperrBereich':
    'Das heutige KI-Kontingent für {{bereich}} ist erschöpft ({{stand}}). {{bis}}',
  'budget.vorgabeInstallation':
    'Tagesgrenze aus der Installation ({{tokens}} Tokens): sperrt bei Erreichen. Gilt, bis jemand diese Regel hier ändert.',
  'budget.vorgabeInstallationNurMessen':
    'Aus der Installation: misst und warnt, sperrt nicht. Gilt, bis jemand diese Regel hier ändert.',
} as const;
