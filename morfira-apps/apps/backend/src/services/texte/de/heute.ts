/** Server texts, group `heute` (ADR 0592) — German. Keys start with `heute.`. */
export const HEUTE = {
  // Daily summary (push, mail, bell)
  'heute.zusammenfassungTitel': 'Heute: {{kopf}}',
  'heute.kopfFaellig': '{{n}} fällig',
  'heute.kopfWartetEins': '{{n}} wartet',
  'heute.kopfWartetViele': '{{n}} warten',
  'heute.kopfNeuesEins': 'Neues in {{n}} Tabelle',
  'heute.kopfNeuesViele': 'Neues in {{n}} Tabellen',
  'heute.abschnittFaellig': 'Fällig:',
  'heute.abschnittWartet': 'Wartet auf dich:',
  'heute.abschnittNeu': 'Neu:',
  'heute.markeUeberfaellig': 'überfällig',
  'heute.markeHeuteFaellig': 'heute fällig',
  'heute.markeBis': 'bis {{tag}}',
  'heute.restEintragEins': '– und {{n}} weiterer',
  'heute.restEintragViele': '– und {{n}} weitere',
  'heute.restTabelleEins': '– und {{n}} weitere Tabelle',
  'heute.restTabelleViele': '– und {{n}} weitere Tabellen',
  'heute.zahlNeu': '{{n}} neu',
  'heute.zahlGeaendert': '{{n}} geändert',
  'heute.zahlGeloescht': '{{n}} gelöscht',
  'heute.dasSystem': 'das System',
  'heute.masseEins':
    '– {{app}}: {{von}} hat {{datensaetze}} Datensätze in {{tabellen}} Tabelle geändert (Massenänderung)',
  'heute.masseViele':
    '– {{app}}: {{von}} hat {{datensaetze}} Datensätze in {{tabellen}} Tabellen geändert (Massenänderung)',

  // Urgent items
  'heute.dringendSammelTitel': '{{n}} Angelegenheiten sind überfällig',
  'heute.dringendRest': '– und {{n}} weitere',
  'heute.dringendEinzelTitel': 'Überfällig: {{titel}}',

  // Reminders
  'heute.erinnerungTitel': 'Erinnerung: {{text}}',
  'heute.erinnerungBedingungUnpruefbar':
    'Die Bedingung ließ sich nicht prüfen — darum erinnere ich trotzdem.',
  'heute.entfallLeer': '(leer)',
  'heute.entfallGleich': '{{feld}} ist jetzt „{{ist}}“ — gewartet wurde auf „{{soll}}“',
  'heute.entfallUngleich': '{{feld}} ist jetzt „{{ist}}“ — gewartet wurde auf nicht „{{soll}}“',

  // Handover
  'heute.uebergabeTitel': 'Übergabe von {{name}} — {{datum}}',
  'heute.uebergabeHinweis':
    '_Von Morfira zusammengestellt aus „Heute“. Bitte ergänzen: Was ist der Stand, wer ist Ansprechpartner, was ist dringend?_',
  'heute.uebergabeFaellig': 'Fällig',
  'heute.uebergabeWartet': 'Wartet auf eine Entscheidung',
  'heute.uebergabeZurueckgestellt': 'Zurückgestellt',
  'heute.uebergabeKommtWieder': '(kommt wieder ab {{tag}})',
  'heute.uebergabeErinnerungen': 'Erinnerungen',
  'heute.uebergabeRoutinen': 'Routinen',
  'heute.uebergabePausiert': '(pausiert)',
  'heute.uebergabeWorkflows': 'Ich stehe ein für (Workflows)',
  'heute.uebergabeWorkflowAus': ', aus',
  'heute.uebergabeZugaenge': 'Ich stehe ein für (Zugänge fremder Agenten)',
  'heute.uebergabeNichtsOffen': 'Nichts offen.',
  'heute.taktTaeglich': 'täglich',
  'heute.taktWerktags': 'werktags',
  'heute.taktWoechentlich': 'wöchentlich',
  'heute.taktMonatlich': 'monatlich',

  // Web push
  'heute.geraetAuf': 'auf {{system}}',
  'heute.pushErloschen': 'erloschen ({{status}})',
  'heute.pushTestTitel': 'Testmeldung von Morfira',
  'heute.pushTestText': 'Abgeschickt um {{zeit}}.',
  'heute.pushTestTextVerzoegert': 'Abgeschickt um {{zeit}}, {{sekunden}} s nach dem Klick.',
} as const;
