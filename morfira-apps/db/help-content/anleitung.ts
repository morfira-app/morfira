import type { HelpSpec } from './render.js';

/**
 * Guides (category `anleitung`, ADR 0426): step-by-step paths for people who connect Morfira
 * to something outside — unlike the design and industry guides not for building,
 * but for setting up. The same pipeline and the same four channels (ADR 0060): Help center,
 * `search_help`, MCP `apps_help`, skill export.
 */
export const ANLEITUNG_SPECS: Record<string, HelpSpec> = {
  'abfrage-trigger': {
    label: 'Abruf im Takt',
    guide: true,
    summary:
      'Einen Workflow starten, sobald es bei einer anderen Anwendung (Jira, Microsoft 365, ein Shop) etwas Neues gibt — ohne öffentliche Adresse: Morfira fragt in einem Takt nach.',
    overview:
      'Ein Webhook braucht eine Adresse, die die Gegenstelle aus dem Internet erreicht. Steht Morfira ' +
      'im Büronetz, geht es andersherum: Der Auslöser **Abruf im Takt** ruft in einem Takt eine **lesende** ' +
      'Operation eines Connectors (Verbindungen → REST-API → Operationen), merkt sich, wie weit er ' +
      'gelesen hat, und startet je neuem Element einen Lauf (oder einen Lauf je Abruf mit allen neuen).\n\n' +
      '**Einrichten:** Workflow-Editor → Auslöser „Abruf im Takt“ → App des Connectors, Connector, Operation ' +
      'und ihre Werte → wie sich der Trigger merkt, was neu ist → Takt, Läufe, erster Abruf. Im Lauf ' +
      'steht das Element unter `${vars.item}` (je Stapel `${vars.items}`), dazu `${vars.poll}` mit ' +
      'Connector, Operation und Zeitpunkt.\n\n' +
      '**Drei Arten, sich zu merken, was neu ist:**\n' +
      '- **Zeitstempel-Marke** — der höchste gesehene Wert eines Felds (etwa `fields.updated`) geht ' +
      'beim nächsten Abruf als Parameter zurück, um die Überlappung früher. Die Operation muss nach ' +
      'diesem Feld **aufsteigend** sortieren (Jira: `ORDER BY updated ASC`). Ein Element, das sich ' +
      'wieder ändert, kommt wieder. Ein Zeitstempel ohne Zeitzone gilt in der eingestellten Zone ' +
      '(Vorgabe Europe/Berlin), ein reines Datum als ganzer Tag; ein Element aus der Zukunft wird ' +
      'zugestellt und gemerkt, die Marke folgt ihm nicht.\n' +
      '- **Folgeadresse / Delta-Marke** — die letzte Seite nennt, wo es weitergeht (Microsoft Graph: ' +
      '`@odata.deltaLink`). Gespeichert und gefolgt wird nur einer Adresse auf Host **und Pfad** der ' +
      'Operation, ohne Anmeldung.\n' +
      '- **Kennungen** — für eine schlichte Liste: neu ist, wessen Kennung noch nicht gemerkt ist.\n\n' +
      '**Zustellung mindestens einmal:** Ein Element kann zweimal einen Lauf bekommen — in der ' +
      'Überlappung, nach „Stand zurücksetzen“, wenn die Gegenstelle es noch einmal liefert — und wenn ' +
      'ein Lauf durch einen Neustart abbricht: Er wird einmal neu gestartet, und was er schon getan hatte, ' +
      'geschieht zweimal. Der Ablauf muss das vertragen (etwa: erst nachsehen, ob es den Datensatz schon ' +
      'gibt, dann anlegen). Bricht auch der zweite Versuch ab, wartet das Element im Zustand: „Erneut ' +
      'zustellen“ oder „Element verwerfen“.\n\n' +
      '**Zustand:** Unter dem Auslöser stehen letzter und nächster Abruf, der Stand, der letzte Fehler, ' +
      'angelegte Läufe und die jüngsten Abrufe; „Jetzt abrufen“, „Stand zurücksetzen“ und „Angelegte ' +
      'Läufe verwerfen“ (mit Rückfrage). Scheitert der Abruf, wartet der Trigger jedes Mal länger (bis ' +
      'sechs Stunden) und nie kürzer, als die Gegenstelle mit Retry-After verlangt — auch „Jetzt ' +
      'abrufen“ fragt dann ausdrücklich nach, und weder das noch „Stand zurücksetzen“ hebt die Pause ' +
      'auf; nach fünf ' +
      'Fehlschlägen, bei abgelehnter Anmeldung oder ausgeschaltetem Connector meldet der Betriebs-Check ' +
      'eine Störung.\n\n' +
      '**Ändern:** Takt, Überlappung, Zeitzone, Grenzen und Zustellung lassen sich jederzeit ändern. ' +
      'Wer Connector, Operation, Werte oder die Felder des Stands ändert, wird gefragt: Der Stand ' +
      'beginnt dann „ab jetzt“.',
    constraints: [
      'Takt mindestens 60 Sekunden. Je Abruf höchstens die eingestellten Elemente (Vorgabe 100, bis 500) und Seiten (Vorgabe 10, bis 50); ein Abruf dauert höchstens 60 Sekunden; höchstens vier Abrufe laufen gleichzeitig. Was darüber hinausgeht, kommt beim nächsten Takt — nichts geht verloren.',
      'Ist der Workflow ausgeschaltet, warten angelegte Läufe höchstens sieben Tage, dann verfallen sie. Eingeschaltet verfällt nichts: Wartet ein angelegter Lauf länger als sieben Tage, meldet der Betriebs-Check eine Störung. Löschen verwirft angelegte Läufe und den Stand sofort.',
      '**Erster Abruf „ab jetzt“** (Vorgabe) setzt nur den Stand und stellt nichts zu. „Alles Vorhandene“ stellt den Bestand zu — begrenzt je Takt, nie tausende Läufe auf einmal.',
      'Nur Operationen, die lesen. Wird eine Operation später auf „schreibt“ gestellt, hält der Trigger an.',
      'Ein neuer Workflow mit Abruf im Takt ist ausgeschaltet — auch der, den der Assistent anlegt, und jeder, der ohne ausdrückliches Einschalten über die Schnittstelle entsteht (dasselbe gilt für Ereignis und Zeitplan). Einschalten tut ein Mensch — im Editor oder mit dem Bestätigungscode, den der Server dem Assistenten anhängt; ein fremder Agent über MCP kann es nicht. Die Läufe verantwortet, wer den Workflow zuletzt gespeichert hat.',
      'Gegen Jira und Microsoft Graph ist das Verhalten nicht geprüft — nur gegen nachgebaute Test-Server.',
    ],
    examples: [
      {
        title: 'Jira: geänderte Vorgänge',
        body:
          'Mit der Vorlage „Jira Cloud“ (Verbindungen → REST-API → Aus Vorlage): Operation ' +
          '„Vorgänge geändert seit“. Auslöser: Zeitstempel-Marke, Feld `fields.updated`, Parameter ' +
          '`seit_ms`, Kennung `key`, Überlappung 600 s. Der Parameter ist eine Zahl — der Trigger setzt ' +
          'Millisekunden seit 1970 ein, und JQL liest eine Zahl ohne Anführungszeichen genau so, ' +
          'unabhängig von der Zeitzone des Kontos (ein Datum in Anführungszeichen kennt höchstens Minuten ' +
          'und gilt in der Zeitzone des Kontos). Gegen Jira ungeprüft.',
      },
      {
        title: 'Microsoft Graph: neue Mails',
        body:
          'Mit der Vorlage „Microsoft Graph“: Operation „Neue und geänderte Mails eines Ordners (Delta)“ ' +
          '(`GET /users/{postfach}/mailFolders/{ordner}/messages/delta`, Ergebnis-Pfad `value`, Blättern ' +
          '„nächste Adresse“ über `@odata.nextLink`). Auslöser: Folgeadresse, Pfad `@odata.deltaLink`. ' +
          'Gelöschte oder verschobene Mails kommen mit `@removed` — eine Bedingung im Ablauf lässt sie aus.',
      },
    ],
    tips: [
      'Doppelte vertragen: Mit „Datensatz anlegen oder ändern“ (Schlüssel = Kennung des Elements) wird aus einem doppelten Lauf ein zweites Speichern desselben Datensatzes.',
      'Viel auf einmal? „Je Stapel“ startet einen Lauf mit allen neuen Elementen statt vieler einzelner.',
      '„Übersprungen“ im Protokoll heißt: Die Läufe des letzten Abrufs sind noch nicht abgearbeitet — es wird erst wieder abgefragt, wenn sie durch sind.',
    ],
  },
  'konnektor-vorlagen': {
    label: 'REST-API aus Vorlage',
    guide: true,
    summary:
      'Eine fertige Anbindung an Jira Cloud oder Microsoft Graph (Mail, Kalender) aus einer Vorlage anlegen — oder eine eigene REST-API als Vorlagen-Datei weitergeben.',
    overview:
      'Eine **Vorlage** ist eine REST-API mit ihren Operationen als Datei: Adresse, Anmeldung, was ' +
      'jede Operation tut, und Platzhalter für das, was nur Sie wissen (Ihre Jira-Site, Ihr ' +
      'Microsoft-Mandant, der **Name** des Geheimnisses mit dem Schlüssel). Morfira bringt Vorlagen ' +
      '**ab Werk** mit; eine Vorlage aus einer **Datei** gilt als fremd. Auch ein installierter **Skill** ' +
      'kann Vorlagen liefern (z. B. von Ihrem Systemhaus) — sie stehen mit „aus Skill …“ in der Auswahl und ' +
      'gelten ebenfalls als fremd.\n\n' +
      '**Anlegen:** Verwaltung → Verbindungen → Datenquellen → REST-API → **Aus Vorlage** → Vorlage ' +
      'suchen und wählen → Anmeldeart wählen (falls es mehrere gibt) → Werte eintragen → die Vorschau ' +
      'lesen (Ziel, wohin das Geheimnis geht, jede Operation mit Methode, Pfad und Wirkung) → ' +
      '**Ausgeschaltet anlegen**. Danach: das Geheimnis unter Verbindungen → Geheimnisse anlegen, ' +
      '„Testen“, bei einem verbundenen Konto „Verbinden“, dann **Aktivieren** — die Rückfrage nennt ' +
      'noch einmal jede Operation.\n\n' +
      '**Ungeprüft gegen den Dienst:** Die Vorlagen ab Werk sind nach der öffentlichen Dokumentation ' +
      'von Atlassian und Microsoft geschrieben und gegen nachgebaute Test-Server geprüft — **nicht** ' +
      'gegen Jira oder Microsoft 365. Prüfen Sie jede Operation, die Sie nutzen, vor dem Einsatz mit ' +
      'dem Probelauf im Operations-Editor. Was beim ersten echten Einsatz zu prüfen ist, steht in der ' +
      'Abschnitt „Beim ersten echten Einsatz prüfen“ unten.\n\n' +
      '**Weitergeben:** In der Liste je REST-API **Als Vorlage** zeigt erst, was in die Datei geht, ' +
      'dann lädt sie herunter. Zugangsdaten werden entfernt; Adressen und feste Werte bitte prüfen ' +
      '(Regel unten). Wer die Datei weitergibt, trägt Prüfstand und Quellen ein.\n\n' +
      '**Neuere Fassung einer Vorlage:** Eine angelegte REST-API gehört Ihnen; ein Update von Morfira ' +
      'ändert sie nicht. Im Dialog „Aus Vorlage“ zeigt „Mit vorhandener REST-API vergleichen“, welche ' +
      'Operationen neu, geändert oder entfallen sind. Übernehmen heißt: unter neuem Namen anlegen, ' +
      'prüfen, Seiten und Abläufe umstellen, die alte löschen — oder einzelne Operationen im ' +
      'Operations-Editor nachziehen.\n\n' +
      '**Vorlagen aus Skills:** Verwaltung → Bausteine → Skills zeigt in den Details eines Skills seine ' +
      'Vorlagen mit den Rechnern, die sie ansprechen würden; die Rückfrage beim Aktivieren nennt sie auch. ' +
      'Der Skill legt keinen Connector an — erst Sie, über „Aus Vorlage“. In der Liste der REST-APIs steht ' +
      'am Connector, woraus er entstand. Ein **Update** des Skills ändert ihn nicht; die Liste zeigt dann ' +
      '„Skill jetzt in Version …“ und bietet den Vergleich an. **Ausschalten oder Löschen** des Skills nimmt ' +
      'die Vorlage aus der Auswahl — der Connector bleibt und zeigt, dass der Skill fehlt.',
    constraints: [
      'Angelegt wird **immer ausgeschaltet** — auch ab Werk. Eine Vorlage trägt nie ein Geheimnis und nie eine Bestätigung; beides gibt ein Mensch auf dieser Instanz.',
      'Platzhalter stehen nur in Adresse und Anmeldung. Ein Wert im Rechnernamen ist genau ein Namensteil (Buchstaben, Ziffern, Bindestrich), im Pfad genau ein Abschnitt — er kann das Ziel nicht auf einen anderen Rechner lenken.',
      'Ein Geheimnis-Platzhalter nimmt den **Namen** eines Geheimnisses, nie seinen Wert.',
      'Ab Werk ist nur, was mit Morfira ausgeliefert wird. Eine Datei bleibt fremd, auch wenn sie dieselbe Kennung trägt — ihr Prüfstand ist dann nur eine Angabe der Datei.',
      'Eine Vorlage aus einem Skill ist fremd wie eine Datei („laut Skill“, kein Abzeichen) — auch wenn der Skill signiert ist. Eine Vorlage, die die Prüfung nicht besteht, erscheint nicht in der Auswahl, sondern mit Grund darunter und in den Details des Skills.',
      'Graph ersetzt hier nicht „E-Mail senden“ und nicht den Dokument-Eingang: kein Versandnachweis, Anhänge nur unter 3 MB.',
    ],
    examples: [
      {
        title: 'Jira: meine Vorgänge',
        body:
          'Vorlage „Jira Cloud“, Site `meinefirma`, E-Mail des Dienstkontos, Geheimnis `JIRA_API_TOKEN`. ' +
          'Eine Tabelle mit der Datenquelle REST-API → „Jira Cloud“ → Operation „Vorgänge suchen (JQL)“ ' +
          'zeigt ohne weitere Angaben die offenen Vorgänge des Kontos; Spalten `key`, `fields.summary`, ' +
          '`fields.status.name`. Ein Knopf mit einer Aktion „Connector-Operation → Vorgang anlegen“ ' +
          '(Projekt-ID und Vorgangstyp-ID aus „Projekte lesen“ und „Vorgangstypen eines Projekts“).',
      },
      {
        title: 'Posteingang eines Betriebspostfachs',
        body:
          'Vorlage „Microsoft Graph“, Anmeldung „Als Anwendung“, Mandant, Client-ID, Geheimnis ' +
          '`GRAPH_CLIENT_SECRET`, Test-Postfach `info@firma.de`. Tabelle: Operation „Mails lesen“ mit ' +
          '`postfach = info@firma.de`; Knopf: „Mail senden“ mit An, Betreff und Text. Den Zugriff der ' +
          'Anwendung begrenzt der Mandant auf dieses Postfach (Vertiefung unten).',
      },
    ],
    tips: [
      'Status nach Namen wechseln (Jira) sind zwei Schritte: „Mögliche Statuswechsel“ lesen, die ID zum Namen nehmen, „Statuswechsel ausführen“.',
      'Der Assistent kann Vorlagen ab Werk auflisten und eine REST-API daraus anlegen (ausgeschaltet); einschalten tun Sie. Vorlagen aus Dateien und Skills bietet er nicht an.',
      'Dialoge schließen mit Escape; Tab bleibt im Dialog. Haben Sie etwas eingetragen, fragt Escape vorher „Änderungen verwerfen?“ — Enter verwirft dort nichts, Escape oder „Abbrechen“ bringt Sie zurück ins Formular.',
      'Ein Update oder der Rückgriff auf eine alte Version eines Skills mit Vorlagen fragt vorher — mit den Rechnern, die die Vorlagen ansprechen; ein neuer Rechner steht zuerst.',
      '„Vom Assistenten entworfen“ an einem Skill oder Connector heißt: Den Inhalt hat der Assistent vorgeschlagen, niemand hat ihn bestätigt — lesen Sie, was er mitbringt. Das Kennzeichen bleibt, solange ein Update Inhalt des Assistenten unverändert übernimmt.',
    ],
    details: [
      {
        title: 'Jira Cloud: einrichten und Rechte',
        body: '1. Ein **eigenes Atlassian-Konto** für Morfira anlegen (nicht das eines Mitarbeiters) und ihm in Jira nur die nötigen Projektrechte geben: Projekte durchsuchen; zum Schreiben Vorgänge erstellen, bearbeiten, Kommentare hinzufügen, Vorgänge weiterleiten.\n2. Mit diesem Konto unter id.atlassian.com → Sicherheit → API-Token ein Token erzeugen, Ablaufdatum notieren.\n3. In Morfira unter Verbindungen → Geheimnisse ein Geheimnis anlegen (Vorschlag `JIRA_API_TOKEN`), das Token als Wert.\n4. Aus Vorlage „Jira Cloud“: Site (aus `https://meinefirma.atlassian.net` wird `meinefirma`), E-Mail des Kontos, Geheimnis wählen. Testen ruft `/myself`.\n\n| Operation | Wirkung | Jira-Recht |\n|---|---|---|\n| Vorgänge suchen / eines Projekts / geändert seit, Vorgang lesen, Projekte, Vorgangstypen | liest | Projekte durchsuchen |\n| Vorgang anlegen | schreibt | Vorgänge erstellen |\n| Vorgang ändern | schreibt | Vorgänge bearbeiten |\n| Kommentar anlegen | schreibt | Kommentare hinzufügen |\n| Mögliche Statuswechsel / Statuswechsel ausführen | liest / schreibt | Vorgänge weiterleiten (sonst ist die Liste leer) |\n\nDie Suche läuft über `GET /rest/api/3/search/jql` — die alte Suche wird laut Atlassian entfernt. **Abruf im Takt:** Operation „Vorgänge geändert seit“; der Auslöser übernimmt ihre Empfehlung (Zeitstempel-Marke, Feld `fields.updated`, Parameter `seit_ms`, Kennung `key`, Überlappung 600 s). JQL liest eine Zahl ohne Anführungszeichen als Millisekunden seit 1970 — unabhängig von der Zeitzone des Kontos. Neue Änderungen erscheinen in der Suche laut Atlassian verzögert; die Überlappung fängt das ab, doppelt Zugestelltes muss der Ablauf vertragen.',
      },
      {
        title: 'Microsoft Graph: einrichten, Postfächer begrenzen, Rechte',
        body: '1. **Microsoft Entra Admin Center → App-Registrierungen → Neue Registrierung.** Anwendungs-(Client-)ID und Verzeichnis-(Mandanten-)ID notieren.\n2. **Zertifikate & Geheimnisse → Neuer geheimer Clientschlüssel.** Den Wert in Morfira als Geheimnis ablegen (Vorschlag `GRAPH_CLIENT_SECRET`), Ablaufdatum notieren.\n3. **Als Anwendung: Zugriff auf Postfächer begrenzen** (dringend). Eine Anwendungsberechtigung aus Entra gilt für **jedes** Postfach des Mandanten. Begrenzen mit *RBAC for Applications* in Exchange Online: `New-ServicePrincipal`, `New-ManagementScope` (nur die erlaubten Postfächer), `New-ManagementRoleAssignment -App <Client-ID> -Role "Application Mail.Read" -CustomResourceScope <Scope>` (ebenso „Application Mail.Send“, „Application Calendars.ReadWrite“), prüfen mit `Test-ServicePrincipalAuthorization`. Diese Berechtigungen dann **nicht** zusätzlich in Entra erteilen — sonst gilt der unbegrenzte Zugriff. Änderungen wirken nach 30 Minuten bis 2 Stunden.\n4. Nur wenn bewusst alle Postfächer gemeint sind: API-Berechtigungen → Microsoft Graph → Anwendungsberechtigungen und Administratorzustimmung.\n5. **Mit verbundenem Konto:** unter Authentifizierung die Rückruf-Adresse eintragen, die Morfira am Connector anzeigt; delegiert `offline_access`, `Mail.Read`, `Mail.Send`, `Calendars.ReadWrite`; danach am Connector „Verbinden“.\n\n| Operation | Wirkung | Anwendungsberechtigung (kleinste) |\n|---|---|---|\n| Mails lesen, eines Absenders, Mail lesen, Anhänge, Delta Mails | liest | `Mail.Read` (die Vorgabe-Felder enthalten `bodyPreview`; `Mail.ReadBasic.All` deckt das nicht ab) |\n| Mail senden (auch mit Anhang) | schreibt | `Mail.Send` |\n| Termine eines Zeitraums, Delta Termine | liest | `Calendars.Read` (`Calendars.ReadBasic` ohne Text) |\n| Termin anlegen, ändern, löschen | schreibt / löscht | `Calendars.ReadWrite` |\n\n**Nicht enthalten:** kein Ersatz für „E-Mail senden“ und den Dokument-Eingang; kein Versandnachweis (`202` heißt angenommen, nicht zugestellt); Anhänge nur einer und unter 3 MB; Delta für Mails je Ordner, gelöschte kommen mit `@removed`; läuft eine Delta-Marke ab, bleibt der Abruf im Fehler, bis der Stand zurückgesetzt wird.',
      },
      {
        title: 'Beim ersten echten Einsatz prüfen',
        body: 'Nichts davon ist gegen Jira oder Microsoft 365 gelaufen. Mit dem Probelauf (REST-API → Bearbeiten → Operationen) prüfen, was die eigene Nutzung berührt:\n\n- **Graph:** Token mit Mandant und Scope `https://graph.microsoft.com/.default`; das Postfach im Pfad prozentkodiert (`info%40firma.de`, im Test-Pfad unkodiert); `$filter` mit Leerzeichen (Morfira kodiert `+`); `$select`, `$top` und ein Delta-Token, die Morfira als `%24select` usw. kodiert; `sendMail` mit `message` klein geschrieben, Antwort `202`; ein Anhang knapp unter 3 MB; trägt die Anhang-Liste `contentBytes`; Zeitzone „W. Europe Standard Time“ im Sommer und Winter; ob der Delta-Pfad den Ordnernamen `inbox` annimmt; was Graph bei einer abgelaufenen Delta-Marke antwortet; Verbinden mit verbundenem Konto.\n- **Jira:** Basic mit E-Mail und API-Token (Test `/myself`); die Vorgabe-Suche mit Blättern über `nextPageToken`; `updated >= <Millisekunden>` in der erweiterten Suche; Maskierung eines Projekt-Schlüssels mit `"`; Anlegen mit Projekt- und Vorgangstyp-ID; Ändern nur mit den gesetzten Feldern (ohne Feld sendet die Operation nichts); **Lesen nach Schreiben:** ein eben angelegter Vorgang erscheint in der Suche womöglich erst verzögert; „Projekte lesen“ mit einer Suche ohne Treffer antwortet laut Beschreibung mit `404` statt einer leeren Liste; Drosselung `429` mit `Retry-After`.\n- **Anmeldung im Takt:** Ein falsches Token in einem Abruf im Takt kann nach wiederholten Fehlanmeldungen eine CAPTCHA-Sperre des Kontos auslösen. Der Abruf weicht bei einer abgelehnten Anmeldung zurück und meldet sofort eine Störung im Betriebs-Check — dann das Token prüfen, bevor der nächste Takt kommt.',
      },
      {
        title: 'Was „Als Vorlage“ in die Datei schreibt',
        body: '**Als Vorlage** zeigt vor dem Herunterladen, was in der Datei steht. Die Regel:\n\n- **Ersetzt durch Platzhalter:** jedes Geheimnis der Anmeldung, Benutzer und Client-Kennung, jedes Zusatzfeld der Anmeldung, der **Rechner** jeder Adresse. Stammt die REST-API aus einer Werksvorlage, kehren deren Platzhalter zurück (Site, Mandant, Test-Postfach) samt Quellen, Einrichtung und Grenzen.\n- **Gestrichen:** Query und Fragment der Adressen, die Freigabe fürs Hausnetz, jede Standard-Kopfzeile außer `Accept`, `Accept-Language`, `Accept-Encoding`, `Content-Type`, `Prefer`, `Cache-Control`, ein eigener Test-Pfad, die Bestätigungen „liest per POST“.\n- **Bleibt, bitte prüfen:** jeder andere Wert, den Sie eingetragen haben — Pfade, Bezeichnungen, Beschreibungen, Vorbelegungen und Konstanten der Operationen, Werte behaltener Kopfzeilen. Die Liste nennt jede solche Stelle (aus der fertigen Datei erzeugt); bei einer Werksvorlage nur, was von ihr abweicht. Der Scope der Anmeldung wird Platzhalter, außer er ist der der Werksvorlage. Lesen Sie die Datei, bevor Sie sie weitergeben.\n\nBeim Empfänger gilt die Datei als **fremd**: ihr Prüfstand ist eine Angabe der Datei.',
      },
    ],
    related: [
      'anleitung/abfrage-trigger – neue Mails oder geänderte Vorgänge im Takt abrufen',
      'connector_call – eine Operation in Aktion oder Workflow aufrufen',
    ],
  },
  'agenten-anbinden': {
    label: 'Agenten anbinden',
    guide: true,
    summary:
      'Einen KI-Agenten (Claude, Claude Code, ChatGPT, Copilot Studio) mit Morfira verbinden — per Anmeldung (OAuth) oder Token, mit den Rechten der eigenen Person.',
    overview:
      'Ein Agent arbeitet in Morfira **im Namen einer Person**: Er darf, was sie darf, nie mehr — ' +
      'ihre Seiten, ihre Rolle, nie als Admin. Was er tut, steht mit ihrem Namen im Protokoll und in ' +
      'der **Aufsicht** (Schild-Symbol in der Kopfzeile); was eine Zustimmung braucht, legt er ihr vor.\n\n' +
      '**Voraussetzung:** Ein Admin hat persönliche Zugänge erlaubt (Verwaltung → Verbindungen → ' +
      'MCP-Zugänge, „Personen dürfen Zugänge für ihre eigenen Agenten anlegen“), und die App gibt ' +
      'Werkzeuge für Agenten frei (App-Variable `AGENT_TOOLS_ENABLED=true`).\n\n' +
      '**Zwei Wege zum selben Zugang:**\n' +
      '- **Anmelden (OAuth):** Im Agenten nur die Adresse `https://<instanz>/mcp` eintragen. Er öffnet ' +
      'den Browser, du meldest dich an, siehst, wer fragt, wählst die Laufzeit und stimmst zu.\n' +
      '- **Token:** In „Mein Konto → Agenten“ einen Zugang anlegen und das Token, das genau einmal ' +
      'erscheint, in die Konfiguration des Agenten kopieren. Dort steht für jeden Client der fertige ' +
      'Baustein.\n\n' +
      'Beide Wege enden nach der gewählten Laufzeit (höchstens 90 Tage), mit einem gesperrten Konto ' +
      'und wenn du den Zugang in „Mein Konto → Agenten“ entziehst. Nach einem Entzug fragen manche ' +
      'Agenten (etwa claude.ai) von selbst neu an; die Zustimmungsseite nennt dann den Entzug, und ' +
      'erlauben kannst du erst nach einem ausdrücklichen Haken.\n\n' +
      '**Bauen lassen (nur Admins):** Hat der Admin „Agenten von Admins dürfen bauen“ eingeschaltet, ' +
      'bietet „Mein Konto“ bzw. die Zustimmung einem Instanz-Admin das Häkchen „darf bauen“ an — ' +
      'höchstens 7 Tage. Dann legt der Agent Tabellen, Seiten, Aktionen und Workflows an und ändert ' +
      'sie, mit den Werkzeugen des Bau-Assistenten. Jeder Bau läuft mit einem Checkpoint; in der ' +
      '**Aufsicht** steht, was er geändert hat, und „Zum Stand vorher“ setzt die App zurück. Daten, ' +
      'Rechte, Connectoren und Löschen bleiben beim Menschen.\n\n' +
      '**Was ohne Klick eines Menschen läuft, schaltet der Agent nicht scharf:** Ein Workflow mit ' +
      'Ereignis, Zeitplan oder Abruf im Takt und eine Aktion mit Webhook entstehen **ausgeschaltet**, ' +
      'sobald sie nach außen wirken (senden, löschen, eine schreibende Operation, KI, Aufgaben für ' +
      'Menschen — dieselbe Regel wie bei der Stufe einer Aktion; dazu zählt, ein fremdes System zu lesen, und was ' +
      'der Automatismus auslöst). Den Token eines Webhooks bekommt der Agent nie — den erzeugst du im ' +
      'Aktions-Editor. Neue Schritte mit Außenwirkung an einem eingeschalteten ' +
      'Automatismus, auch an einer Aktion, die ein solcher Workflow aufruft, nimmt der Agent nicht an. ' +
      'Einschalten tust du im Editor. Ein Workflow, den der Agent baut, liegt ganz in seiner App und nutzt ' +
      'nur Connectoren, die die App sehen darf. Ruft ' +
      'ein Automatismus, den ein Agent gebaut oder geändert hat, einen Connector, steht in der ' +
      '**Aufsicht**, welcher Agent ihn wann baute und wer ihn einschaltete.',
    constraints: [
      '**Eigenes Zertifikat:** Läuft die Instanz ohne Domain (IP oder interner Name), nutzt sie eine eigene Zertifizierungsstelle. Dein Rechner muss ihr vertrauen — sonst scheitert die Verbindung, und Claude Code meldet in `/mcp` „unable to get local issuer certificate“ (bei der Anmeldung „SDK auth failed: unable to get local issuer certificate“). Abhilfe für beide Wege: die Datei von `https://<instanz>/morfira-root.crt` laden und Claude Code mit `NODE_EXTRA_CA_CERTS=/pfad/zu/morfira-root.crt` starten.',
      '**Agenten aus der Cloud** (claude.ai, ChatGPT, Copilot Studio) rufen aus dem Netz ihres Anbieters an. Sie erreichen nur eine Instanz, die mit einer Domain und öffentlichem Zertifikat aus dem Internet erreichbar ist.',
      'Was ein Agent liest, geht an seinen Anbieter. Ob das im Betrieb gewollt ist, entscheidet der Admin mit dem Schalter.',
    ],
    examples: [
      {
        title: 'Claude Code — mit Anmeldung',
        body:
          '```bash\n# nur ohne Domain (eigene Zertifizierungsstelle):\nexport NODE_EXTRA_CA_CERTS=/pfad/zu/morfira-root.crt\n' +
          'claude mcp add --transport http morfira https://<instanz>/mcp\nclaude\n```\n\n' +
          'Dann in Claude Code `/mcp` → `morfira` → Anmelden; der Browser öffnet die Zustimmung.',
      },
      {
        title: 'Claude Code — mit Token und eigenem Zertifikat',
        body:
          '```bash\nexport NODE_EXTRA_CA_CERTS=/pfad/zu/morfira-root.crt\n' +
          'claude mcp add --transport http morfira https://<instanz>/mcp --header "Authorization: Bearer <DEIN-TOKEN>"\n```',
      },
      {
        title: 'Andere Clients (mcp.json: Cursor, VS Code, MCP Inspector)',
        body: '```json\n{\n  "mcpServers": {\n    "morfira": { "type": "http", "url": "https://<instanz>/mcp" }\n  }\n}\n```',
      },
    ],
    tips: [
      '**claude.ai / Claude Desktop:** Einstellungen → Connectors → eigenen Connector hinzufügen, Adresse `https://<instanz>/mcp`. Die Anmeldung läuft im Browser.',
      '**ChatGPT:** Developer Mode einschalten, Connector mit der Adresse anlegen, Anmeldung per OAuth.',
      '**Copilot Studio:** Werkzeug „MCP-Server“, Authentifizierung „API-Schlüssel“ im Header `Authorization` mit `Bearer <Token>` — oder OAuth.',
      '„unable to get local issuer certificate“? Dem Rechner fehlt das Zertifikat der Instanz — siehe oben. Ein 401 heißt: Token falsch, abgelaufen oder entzogen — oder der Admin hat persönliche Zugänge abgeschaltet.',
      '**Server aus einer `.mcp.json` im Projekt:** Claude Code fragt beim ersten Start in diesem Ordner, ob es ihn nutzen darf. Wer „ohne“ wählt, sieht `morfira` danach nicht mehr verbunden; `claude mcp reset-project-choices` im Projektordner stellt die Frage neu. Die Datei gilt nur, wenn Claude Code in diesem Ordner startet.',
    ],
  },
};
