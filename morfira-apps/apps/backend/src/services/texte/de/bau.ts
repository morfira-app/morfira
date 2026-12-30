/**
 * Server texts, group `bau` (ADR 0592, Mehrsprachigkeit AP9) — German. Keys start with `bau.`. The
 * server's own sentences under an answer of the build assistant: the person reads them in the chat,
 * the model never wrote them.
 */
export const BAU = {
  'bau.serverHinweis': '— Hinweis des Servers —',
  'bau.aenderungenGespeichertEine':
    'Dieser Lauf hat 1 Änderung gespeichert ({{liste}}). Sie lässt sich am Checkpoint zurücknehmen.',
  'bau.aenderungenGespeichertMehrere':
    'Dieser Lauf hat {{n}} Änderungen gespeichert ({{liste}}). Sie lassen sich am Checkpoint zurücknehmen.',
  // ── Confirmation requests, effects of automations, acceptance check ──
  'bau.bestaetigungKopf': '— Bestätigung nötig (vom Server, nicht vom Assistenten) —',
  'bau.bestaetigungZeile': '• {{beschreibung}} → antworte mit: {{wort}} {{code}}',
  'bau.bestaetigungOhneLoeschen': 'Ohne diese Antwort wird nichts gelöscht.',
  'bau.bestaetigungOhne': 'Ohne diese Antwort geschieht nichts.',
  'bau.wortLoeschen': 'LÖSCHEN',
  'bau.wortAusfuehren': 'AUSFÜHREN',
  'bau.wortAktivieren': 'AKTIVIEREN',
  'bau.wortAendern': 'ÄNDERN',
  'bau.wortVerschieben': 'VERSCHIEBEN',
  'bau.wortSenden': 'SENDEN',
  'bau.keineBestaetigung':
    'In diesem Lauf wurde keine Bestätigung angefordert — es gibt keinen Code, und es wartet nichts auf deine Zustimmung. Bitte den Assistenten, den Schritt jetzt auszuführen.',
  'bau.loeschenDatensatz': 'Datensatz aus „{{collection}}“ löschen: {{keys}}',
  'bau.loeschenDatensaetze': '{{n}} Datensätze aus „{{collection}}“ löschen: {{keys}}',
  'bau.anlegenDatensaetze': 'In „{{collection}}“ anlegen: {{n}} Datensatz/Datensätze',
  'bau.aendernDatensaetze': 'In „{{collection}}“ ändern: {{n}} Datensatz/Datensätze',
  'bau.datumVerschieben': 'Alle Datumswerte der App um {{tage}} Tage verschieben',
  'bau.demoLoeschen': '{{n}} Demo-Datensätze der App löschen ({{liste}})',
  'bau.aktionAusfuehren': 'Aktion „{{name}}“ ausführen — {{gruende}}',
  'bau.aktionAusfuehrenMit': 'Aktion „{{name}}“ ausführen mit {{params}} — {{gruende}}',
  'bau.grundLoescht': 'löscht Datensätze',
  'bau.grundAussen': 'wirkt nach außen ({{step}})',
  'bau.grundSql': 'schreibt verfasstes SQL',
  'bau.grundAdmin': 'vom Admin als bestätigungspflichtig markiert',
  'bau.grundTeilAktion': 'ruft eine Teil-Aktion auf, die nicht prüfbar ist',
  'bau.grundWorkflow': 'startet beim Abschluss einen Workflow',
  'bau.grundApp': 'in dieser App fragt der Assistent vor jeder Aktion nach',
  'bau.grundUnbekannt': 'enthält einen nicht eingestuften Schritt ({{step}})',
  'bau.opBenannt': '„{{op}}“',
  'bau.opUnbenannt': 'eine Connector-Operation',
  'bau.grundOpSchreibt': 'schreibt über die Operation {{op}}',
  'bau.grundOpLoescht': 'löscht über die Operation {{op}}',
  'bau.grundOpPost':
    'ruft {{op}} nicht per GET auf, und kein Mensch hat bestätigt, dass dieser POST nur liest — zählt als Außenwirkung',
  'bau.grundOpMethode':
    '{{op}} oder ihr Connector überschreibt die Methode — zählt als Außenwirkung',
  'bau.grundOpAus': 'ruft {{op}} an einem ausgeschalteten Connector auf',
  'bau.grundOpUngueltig':
    'ruft {{op}} an einem Connector auf, dessen Deskriptor ungültig ist (Feld: {{feld}}) — ein Lauf lädt ihn so nicht',
  'bau.grundOpUnklar': 'ruft {{op}} auf, deren Wirkung sich nicht bestimmen lässt',
  'bau.quelleSendet':
    'Datenquelle, die bei JEDEM Seitenaufruf sendet — ohne dass jemand klickt und ohne dass ein Mensch bestätigt hat, dass der Aufruf nur liest: {{quellen}}. Besser: als Operation des Connectors führen und dort „liest nur“ bestätigen.',
  'bau.seiteNeuErzeugenEins':
    'Seite „{{titel}}“ (/{{slug}}) neu erzeugen: ihr Element wird durch die erzeugte Seite für „{{collection}}“ ersetzt',
  'bau.seiteNeuErzeugenMehrere':
    'Seite „{{titel}}“ (/{{slug}}) neu erzeugen: ihre {{n}} Elemente werden durch die erzeugte Seite für „{{collection}}“ ersetzt',
  'bau.kontoEndet':
    'Achtung: Diese Änderung beendet das verbundene Konto des Connectors — der Erneuerungstoken wird gelöscht und, wo beim Verbinden eine Widerrufs-Adresse festgehalten wurde, beim Anbieter widerrufen. Neu verbinden kann danach nur ein Mensch im Browser.',
  'bau.aktionDeaktivieren': 'Aktion „{{name}}“ (#{{id}}) deaktivieren',
  'bau.elementLoeschen': 'Element {{typ}} #{{id}} von Seite #{{seite}} löschen',
  'bau.elementLoeschenRef': 'Element {{typ}} #{{id}} („{{ref}}“) von Seite #{{seite}} löschen',
  'bau.seiteLoeschen': 'Seite „{{titel}}“ (/{{slug}}) endgültig löschen',
  'bau.seiteLoeschenUnterseiten':
    'Seite „{{titel}}“ (/{{slug}}) samt {{n}} Unterseite(n) endgültig löschen',
  'bau.elementeLoeschen': '{{n}} Elemente löschen: {{liste}}',
  'bau.elementEintrag': '{{typ}} #{{id}} auf Seite #{{seite}}',
  'bau.elementEintragRef': '{{typ}} #{{id}} („{{ref}}“) auf Seite #{{seite}}',
  'bau.seitenLoeschen': '{{n}} Seiten endgültig löschen: {{liste}}',
  'bau.seiteEintrag': '„{{titel}}“ (/{{slug}})',
  'bau.seiteEintragUnterseiten': '„{{titel}}“ (/{{slug}}) samt {{n}} Unterseite(n)',
  'bau.variableEntfernen': 'App-Variable {{key}} entfernen',
  'bau.aktionEinschalten':
    'Aktion „{{name}}“ (#{{id}}) einschalten — sie läuft ohne Klick eines Menschen ({{von}}) und {{wirkung}}. Die Läufe verantwortest du.',
  'bau.aktionEingeschaltetLassen':
    'Aktion „{{name}}“ (#{{id}}) mit neuen Schritten eingeschaltet lassen — sie läuft ohne Klick eines Menschen ({{von}}) und {{wirkung}}. Die Läufe verantwortest du.',
  'bau.workflowEinschalten':
    'Workflow „{{name}}“ (#{{id}}) einschalten — er läuft ohne Klick eines Menschen ({{wann}}) und wirkt nach außen: {{wirkung}}. Die Läufe verantwortest du.',
  'bau.workflowEingeschaltetLassen':
    'Workflow „{{name}}“ (#{{id}}) mit neuen Schritten eingeschaltet lassen — er läuft ohne Klick eines Menschen ({{wann}}) und wirkt nach außen: {{wirkung}}. Die Läufe verantwortest du.',
  'bau.workflowPollEinschalten':
    'Workflow „{{name}}“ (#{{id}}) mit Abfrage-Trigger einschalten — fragt alle {{sekunden}} s die Operation „{{operation}}“ von Connector #{{connector}} ab, {{zustellung}}, höchstens {{max}} je Abruf; erster Abruf: {{erster}}. {{aussen}}Zustellung mindestens einmal; die Läufe verantwortest du.',
  'bau.pollJeStapel': 'ein Lauf je Stapel',
  'bau.pollJeElement': 'ein Lauf je Element',
  'bau.pollErsterAlles': 'alles Vorhandene',
  'bau.pollErsterAbJetzt': 'ab jetzt',
  'bau.pollAussen': 'Seine Schritte wirken nach außen: {{wirkung}}. ',
  'bau.vonWebhook': 'über ihren Webhook',
  'bau.vonWorkflow': 'aufgerufen von Workflow #{{id}}',
  'bau.vonAktion': 'aufgerufen von Aktion #{{id}}',
  'bau.wannZeitplan': 'nach Zeitplan',
  'bau.wannAbruf': 'im Takt eines Abrufs',
  'bau.wannEreignis': 'bei einem Ereignis',
  'bau.opEine': 'eine Operation',
  'bau.liestFremdesSystem': 'liest ohne Menschen ein fremdes System über {{op}}',
  'bau.liestFremdeDb': 'liest ohne Menschen eine fremde Datenbank (Verbindung #{{id}})',
  'bau.nichtLesbarerSchritt': 'enthält einen nicht lesbaren Schritt',
  'bau.folgeWorkflowAussen':
    'Folge-Workflow „{{name}}“ (#{{id}}), der selbst nach außen wirkt: {{wirkung}}',
  'bau.folgeWorkflowDaten': 'Folge-Workflow „{{name}}“ (#{{id}}), der nur Datensätze schreibt',
  'bau.loestAus': 'löst aus: {{folge}}',
  'bau.wirktNachAussen': 'wirkt nach außen: {{gruende}}',
  'bau.loestFolgeAus':
    'löst {{folge}} aus — ein Mensch kann die Schritte im Editor ändern oder den Folge-Workflow im Workflow-Editor auf bestimmte Aktionen filtern (Abo-Filter actionId)',
  'bau.undVerbinder': '; und ',
  'bau.operationenAendern':
    'Operationen der REST-API „{{name}}“ (#{{id}}) ändern: {{teile}}{{bestaetigung}}',
  'bau.opNeu': 'neu {{op}}',
  'bau.opGeaendert': 'geändert {{op}}{{weg}}{{wirkung}}',
  'bau.opVorher': ' (vorher {{methode}} {{pfad}})',
  'bau.opWirkungGeaendert': ' — WIRKUNG GEÄNDERT: {{vorher}} → {{nachher}}',
  'bau.opEntfernt': 'entfernt {{op}}',
  'bau.opLeseBestaetigung':
    ' — BESTÄTIGT, DASS DIESE POST-AUFRUFE NUR LESEN (eine Seite sendet sie bei jedem Aufruf): {{keys}}',
  'bau.abnahmeKopf': '— Abnahme der Plattform (Desktop und Tablet) —',
  'bau.abnahmeNichtAngesehen': '- {{ziel}}: nicht angesehen ({{fehler}})',
  'bau.abnahmeOhneBefund': '- {{ziel}}: angesehen, ohne Befund',
  'bau.abnahmeNeu': 'neu nach der Nachbesserung: {{befunde}}',
  'bau.abnahmeAusgelassen': '- nicht angesehen (mehr als {{max}} Seiten geändert): {{seiten}}',
  'bau.befundLeerflaeche': 'Leerfläche',
  'bau.befundDoppeltesScrollen': 'doppeltes Scrollen',
  'bau.befundInnenVerdeckt': 'Inhalt hinter innerer Scrollkante',
  'bau.befundKleinesZiel': 'zu kleine Knöpfe am Tablet',
  'bau.befundKleinesFeld': 'kleine Eingabefelder am Tablet (Plattform-Maß)',
  'bau.befundWortumbruch': 'Wortumbruch mitten im Wort',
  'bau.befundAngeschnitten': 'angeschnittene Knöpfe',
  'bau.befundSpaltenVerborgen': 'tragende Spalten nur in der Detailzeile',
  'bau.befundSpaltenEingeklappt': 'Spalten in der Detailzeile',
  'bau.befundQuelleGescheitert': 'Datenquelle gescheitert',
  'bau.befundKonsolenfehler': 'Fehler in der Browser-Konsole',
  'bau.befundApiFehler': 'fehlgeschlagener API-Aufruf',
  'bau.befundNichtFertig': 'Seite meldete nicht „fertig“ (Messung evtl. unvollständig)',
  'bau.befundSeiteNichtGeladen': 'Seite nicht geladen (Messung zeigt einen Fehlerzustand)',
} as const;
