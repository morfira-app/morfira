/** Server texts, group `betrieb` (ADR 0592) — German. Keys start with `betrieb.`. */
export const BETRIEB = {
  // --- First account without a UI (`cli/konto-anlegen.ts`) — to the operator at the terminal ---
  'betrieb.kontoAufruf':
    'Aufruf: konto-anlegen.js <login> [--admin] [--superadmin] [--name "Anzeigename"]',
  'betrieb.kontoAngelegt': 'Konto „{{login}}“ angelegt — Passwortwechsel bei der ersten Anmeldung.',
  'betrieb.kontoAngelegtAdmin':
    'Konto „{{login}}“ angelegt (Admin) — Passwortwechsel bei der ersten Anmeldung.',
  // --- Operations alerts (`ops/alerts.ts`) — to the operators ---
  'betrieb.alarmBetreff': 'Morfira Betriebs-Alarm: {{key}}',
  // Versions the reconciliation of the built-in parts writes at start (`werk-abgleich.ts`) — stored,
  // read later in the version history; in the instance language like everything to the operation
  'betrieb.werkTitel': 'Auslieferung {{version}}',
  'betrieb.werkStandVor': 'Stand vor {{titel}}',
  'betrieb.werkAngelegt':
    'Auslieferung mit der Version — angelegt vom Abgleich beim Start (ADR 0451).',
  'betrieb.werkAngewandt':
    'Auslieferung mit der Version — angewandt vom Abgleich beim Start (ADR 0451). Davor: Fassung {{version}}.',
  // The test mail of an alert recipient (`routes/admin/operations.ts`)
  'betrieb.testAlarmBetreff': 'Morfira: Test der Alarm-Benachrichtigung',
  'betrieb.testAlarmText':
    'Diese Nachricht bestätigt, dass Betriebsalarme Ihrer Morfira-Instanz bei Ihnen ankommen.\nSie müssen nichts weiter tun.',
  'betrieb.unbekannt': 'unbekannt',
  'betrieb.festplatteVoll':
    'Festplatte {{prozent}} % voll ({{pfad}}) — Speicher freigeben oder erweitern, sonst fallen Backups/Uploads aus.',
  'betrieb.backupNieErfolgreich': 'noch nie erfolgreich',
  'betrieb.backupSeitStunden': 'seit {{stunden}} h',
  'betrieb.backupAlter':
    'Backup {{alter}} nicht gelungen — Protokoll im Admin unter Monitoring → Backups prüfen (letzter Fehler: {{fehler}}).',
  'betrieb.backupExtern':
    'Sicherung außer Haus gestört: {{grund}} — Host-Job (scripts/backup-db-synology.sh) und Ziel prüfen.',
  'betrieb.loeschkonzept':
    'Löschkonzept: Policy {{policy}} ({{ziel}}) ist im letzten Lauf gescheitert — Fälligkeiten werden nicht gelöscht (Fehler: {{fehler}}). Protokoll im Admin unter Löschkonzept prüfen.',
  'betrieb.dokumenteneingang':
    'Dokumenteneingang „{{name}}“ (App {{app}}) ist gestört: {{fehler}}.',
  'betrieb.keinErfolgreicherAbruf': 'kein erfolgreicher Abruf',
  'betrieb.abrufAbgebrochen':
    'Abruf im Takt des Workflows „{{name}}“: {{laeufe}} zweimal durch einen Neustart abgebrochen — das Element wartet. Im Workflow-Editor unter „Auslöser“ erneut zustellen oder verwerfen.',
  'betrieb.abrufRueckstau':
    'Abruf im Takt des Workflows „{{name}}“: {{laeufe}} seit mehr als {{tage}} Tagen angelegt und nicht gestartet — Workflow-Läufe prüfen.',
  'betrieb.abrufGestoert':
    'Abruf im Takt des Workflows „{{name}}“ ist gestört ({{art}}{{folge}}) — Zustand im Workflow-Editor unter „Auslöser“ prüfen.',
  'betrieb.abrufFolge': ', {{anzahl}}× in Folge',
  'betrieb.lauf1': '1 Lauf',
  'betrieb.laeufe': '{{anzahl}} Läufe',
  'betrieb.coreUnerreichbar':
    'Morfira Core ist nicht erreichbar ({{verbindung}} · {{grund}}) — Wissen, Core-Agenten und KI-Aufrufe über den Core fallen aus. Container „core-backend“ und den Betriebs-Check prüfen.',
  'betrieb.coreAusfall':
    'Morfira Core meldet einen Ausfall ({{ausfaelle}}) — Zustand unter KI & Wissen › KI-Betrieb › Zustand prüfen.',

  // --- Events of the core (`ops/core-ereignisse.ts`) ---
  'betrieb.ohneMeldung': 'ohne Meldung',
  'betrieb.unbekannterAusloeser': 'unbekannter Auslöser',
  'betrieb.einAgent': 'Ein Agent',
  'betrieb.coreLaufGescheitert':
    'Morfira Core: Lauf des Agenten „{{agent}}“ gescheitert ({{ausloeser}}): {{fehler}} — Läufe unter KI & Wissen › KI-Betrieb › Agenten-Läufe prüfen.',
  'betrieb.coreBudgetWarnung':
    'Budget im Core ({{bereich}}) zu {{anteil}} verbraucht — Ganze Instanz › Betrieb › Budgets im Core. Das ist eine Grenze des Core, nicht das KI-Kontingent von Morfira.',
  'betrieb.coreBudgetErschoepft':
    'Budget im Core ({{bereich}}) ist erschöpft — der Core lehnt weitere KI-Aufrufe in diesem Bereich bis morgen (UTC) ab. Ganze Instanz › Betrieb › Budgets im Core. Das ist eine Grenze des Core, nicht das KI-Kontingent von Morfira.',
  'betrieb.coreAbgleich':
    'Morfira Core: Abgleich der Quelle „{{quelle}}“ scheitert: {{fehler}} — KI & Wissen › Wissensbasis › Quellen.',
  'betrieb.corePlugin':
    'Morfira Core: Plugin „{{plugin}}“ ({{art}}) lädt nicht: {{fehler}} — die Fähigkeit fehlt, bis es lädt. KI & Wissen › Erweiterungen › Plugins.',
  'betrieb.coreUmzug':
    'Morfira Core: Umzug der Collection „{{collection}}“ auf einen neuen Embedder gescheitert: {{fehler}} — sie sucht weiter mit dem alten. KI & Wissen › Wissensbasis › Collections.',
  'betrieb.genehmigungTitel': 'Genehmigung angefragt: {{aktion}}',
  'betrieb.genehmigungAdmin':
    '{{agent}} möchte „{{aktion}}“ ausführen und wartet auf eine Entscheidung. Genehmigen oder ablehnen unter KI & Wissen › KI-Betrieb › Autonomie.',
  'betrieb.genehmigungPerson':
    '{{agent}} möchte „{{aktion}}“ ausführen und wartet auf Ihre Entscheidung — Sie verantworten diesen Agenten. Freigeben oder ablehnen in der Aufsicht.',
  'betrieb.rueckfrageTitel': '{{agent}} hat eine Rückfrage',
  'betrieb.rueckfrageAdmin':
    '{{agent}} kommt ohne Antwort nicht weiter und fragt seinen Verantwortlichen: „{{frage}}“. Die Antwort setzt den Lauf fort — in der Aufsicht.',
  'betrieb.rueckfragePerson':
    '{{agent}} kommt ohne Ihre Antwort nicht weiter: „{{frage}}“. Sie verantworten diesen Agenten. Antworten Sie in der Aufsicht; die Antwort setzt seine Arbeit fort.',
  'betrieb.ausfuehrungTitel': 'Genehmigte Aktion gescheitert',
  'betrieb.ausfuehrungAdmin':
    'Die genehmigte Aktion ({{id}}) endete mit „{{status}}“. Ergebnis unter KI & Wissen › KI-Betrieb › Autonomie.',
  'betrieb.ausfuehrungPerson':
    'Eine Aktion, die Sie freigegeben haben ({{id}}), endete mit „{{status}}“. Das Ergebnis steht in der Aufsicht.',

  // --- Startup warnings and defects (`startup-checks.ts`) — to the operators ---
  'betrieb.startFehlt': '{{name}} fehlt',
  'betrieb.startSitzungPlatzhalter':
    '{{name}} ist ein Platzhalter oder Dev-Default — eigenen Wert erzeugen (openssl rand -hex 32)',
  'betrieb.startSitzungZuKurz':
    '{{name}} ist zu kurz (mindestens {{laenge}} Zeichen) — mit dem Schlüssel lässt sich jede Anmeldung fälschen',
  'betrieb.startSecretsPlatzhalter':
    'SECRETS_KEY ist ein Platzhalter — eigenen Wert erzeugen (openssl rand -hex 32)',
  'betrieb.startSecretsZuKurz':
    'SECRETS_KEY ist zu kurz (mindestens {{laenge}} Zeichen) — an ihm hängt jeder in der Datenbank verschlüsselte Wert',
  'betrieb.startDevLoginGesperrt':
    "Dev-Login (AUTH_PROVIDER 'local') ist gesperrt — ALLOW_DEV_LOGIN=1 fehlt",
  'betrieb.startDevLoginPasswort':
    'Dev-Login ist gewollt, aber gesperrt — DEV_LOGIN_PASSWORD fehlt oder ist kürzer als {{laenge}} Zeichen',
  'betrieb.startDevLoginAktiv':
    "Dev-Login ist AKTIV: jeder Benutzername meldet sich mit dem gemeinsamen Passwort an, 'admin' als Superadmin — nur für Entwicklung und Übergang, nicht für den Produktivbetrieb",
  'betrieb.startCorsFehlt':
    'CORS_ORIGIN fehlt (öffentliche Frontend-Origin, z. B. https://morfira.example.com)',
  'betrieb.startS3Fehlt': "STORAGE_PROVIDER='s3' gesetzt, aber {{name}} fehlt",
  'betrieb.startLocalVerboten':
    "AUTH_PROVIDER enthält 'local' (Dev-Login) — in Produktion nicht erlaubt; produktiven Provider setzen (z. B. AUTH_PROVIDER=konten, oidc oder ldap)",
  'betrieb.startProviderLeer': 'AUTH_PROVIDER ist leer — kein Auth-Provider aktiv',
  'betrieb.startProviderUnkonfiguriert':
    'Kein aktiver Auth-Provider ist konfiguriert (geprüft: {{provider}} — Env der Provider prüfen)',

  // --- Backup manifest (`backup/service.ts`) — to the operator ---
  'betrieb.manifestErstellt': 'erstellt:   {{wann}}',
  'betrieb.manifestQuelle':
    'quelle:     software-scheduler (ADR 0046) — layout-kompatibel zu scripts/backup.sh',
  'betrieb.manifestDb': 'db:         Schemas app + core',
  'betrieb.manifestPgDump':
    'pg_dump:    custom format (-Fc), restore via pg_restore bzw. scripts/restore.sh ({{bytes}} bytes)',
  'betrieb.manifestRessourcenKeine': 'ressourcen: keine vorhanden — übersprungen',
  'betrieb.manifestRessourcen': 'ressourcen: apps_resources.tgz ({{bytes}} bytes)',
  'betrieb.manifestHinweis':
    'HINWEIS: env.backup ist NICHT enthalten (die .env liegt nicht im Container).\nDie .env einmalig separat sichern — ohne sie sind verschlüsselte Geheimnisse\nnach einem Restore nicht entschlüsselbar (docs/BACKUP-UPGRADE.de.md).',
  'betrieb.hostMeldungUnlesbar': 'Meldung unlesbar: {{fehler}}',
  'betrieb.hostMeldungGescheitert': 'gescheitert am {{am}}',
  'betrieb.hostMeldungZuAlt': 'letzte Erfolgsmeldung vor {{stunden}} h ({{am}})',
  'betrieb.mailKiVermerk': 'Diese Nachricht wurde mit Hilfe von KI erstellt.',
} as const;
