# REST-API aus Vorlage (`konnektor-vorlagen`)

> Eine fertige Anbindung an Jira Cloud oder Microsoft Graph (Mail, Kalender) aus einer Vorlage anlegen — oder eine eigene REST-API als Vorlagen-Datei weitergeben.

## Überblick

Eine **Vorlage** ist eine REST-API mit ihren Operationen als Datei: Adresse, Anmeldung, was jede Operation tut, und Platzhalter für das, was nur Sie wissen (Ihre Jira-Site, Ihr Microsoft-Mandant, der **Name** des Geheimnisses mit dem Schlüssel). Morfira bringt Vorlagen **ab Werk** mit; eine Vorlage aus einer **Datei** gilt als fremd. Auch ein installierter **Skill** kann Vorlagen liefern (z. B. von Ihrem Systemhaus) — sie stehen mit „aus Skill …“ in der Auswahl und gelten ebenfalls als fremd.

**Anlegen:** Verwaltung → Verbindungen → Datenquellen → REST-API → **Aus Vorlage** → Vorlage suchen und wählen → Anmeldeart wählen (falls es mehrere gibt) → Werte eintragen → die Vorschau lesen (Ziel, wohin das Geheimnis geht, jede Operation mit Methode, Pfad und Wirkung) → **Ausgeschaltet anlegen**. Danach: das Geheimnis unter Verbindungen → Geheimnisse anlegen, „Testen“, bei einem verbundenen Konto „Verbinden“, dann **Aktivieren** — die Rückfrage nennt noch einmal jede Operation.

**Ungeprüft gegen den Dienst:** Die Vorlagen ab Werk sind nach der öffentlichen Dokumentation von Atlassian und Microsoft geschrieben und gegen nachgebaute Test-Server geprüft — **nicht** gegen Jira oder Microsoft 365. Prüfen Sie jede Operation, die Sie nutzen, vor dem Einsatz mit dem Probelauf im Operations-Editor. Was beim ersten echten Einsatz zu prüfen ist, steht in der Abschnitt „Beim ersten echten Einsatz prüfen“ unten.

**Weitergeben:** In der Liste je REST-API **Als Vorlage** zeigt erst, was in die Datei geht, dann lädt sie herunter. Zugangsdaten werden entfernt; Adressen und feste Werte bitte prüfen (Regel unten). Wer die Datei weitergibt, trägt Prüfstand und Quellen ein.

**Neuere Fassung einer Vorlage:** Eine angelegte REST-API gehört Ihnen; ein Update von Morfira ändert sie nicht. Im Dialog „Aus Vorlage“ zeigt „Mit vorhandener REST-API vergleichen“, welche Operationen neu, geändert oder entfallen sind. Übernehmen heißt: unter neuem Namen anlegen, prüfen, Seiten und Abläufe umstellen, die alte löschen — oder einzelne Operationen im Operations-Editor nachziehen.

**Vorlagen aus Skills:** Verwaltung → Bausteine → Skills zeigt in den Details eines Skills seine Vorlagen mit den Rechnern, die sie ansprechen würden; die Rückfrage beim Aktivieren nennt sie auch. Der Skill legt keinen Connector an — erst Sie, über „Aus Vorlage“. In der Liste der REST-APIs steht am Connector, woraus er entstand. Ein **Update** des Skills ändert ihn nicht; die Liste zeigt dann „Skill jetzt in Version …“ und bietet den Vergleich an. **Ausschalten oder Löschen** des Skills nimmt die Vorlage aus der Auswahl — der Connector bleibt und zeigt, dass der Skill fehlt.

## Voraussetzungen & Grenzen

- Angelegt wird **immer ausgeschaltet** — auch ab Werk. Eine Vorlage trägt nie ein Geheimnis und nie eine Bestätigung; beides gibt ein Mensch auf dieser Instanz.
- Platzhalter stehen nur in Adresse und Anmeldung. Ein Wert im Rechnernamen ist genau ein Namensteil (Buchstaben, Ziffern, Bindestrich), im Pfad genau ein Abschnitt — er kann das Ziel nicht auf einen anderen Rechner lenken.
- Ein Geheimnis-Platzhalter nimmt den **Namen** eines Geheimnisses, nie seinen Wert.
- Ab Werk ist nur, was mit Morfira ausgeliefert wird. Eine Datei bleibt fremd, auch wenn sie dieselbe Kennung trägt — ihr Prüfstand ist dann nur eine Angabe der Datei.
- Eine Vorlage aus einem Skill ist fremd wie eine Datei („laut Skill“, kein Abzeichen) — auch wenn der Skill signiert ist. Eine Vorlage, die die Prüfung nicht besteht, erscheint nicht in der Auswahl, sondern mit Grund darunter und in den Details des Skills.
- Graph ersetzt hier nicht „E-Mail senden“ und nicht den Dokument-Eingang: kein Versandnachweis, Anhänge nur unter 3 MB.

## Beispiele

### Beispiel 1: Jira: meine Vorgänge

Vorlage „Jira Cloud“, Site `meinefirma`, E-Mail des Dienstkontos, Geheimnis `JIRA_API_TOKEN`. Eine Tabelle mit der Datenquelle REST-API → „Jira Cloud“ → Operation „Vorgänge suchen (JQL)“ zeigt ohne weitere Angaben die offenen Vorgänge des Kontos; Spalten `key`, `fields.summary`, `fields.status.name`. Ein Knopf mit einer Aktion „Connector-Operation → Vorgang anlegen“ (Projekt-ID und Vorgangstyp-ID aus „Projekte lesen“ und „Vorgangstypen eines Projekts“).

### Beispiel 2: Posteingang eines Betriebspostfachs

Vorlage „Microsoft Graph“, Anmeldung „Als Anwendung“, Mandant, Client-ID, Geheimnis `GRAPH_CLIENT_SECRET`, Test-Postfach `info@firma.de`. Tabelle: Operation „Mails lesen“ mit `postfach = info@firma.de`; Knopf: „Mail senden“ mit An, Betreff und Text. Den Zugriff der Anwendung begrenzt der Mandant auf dieses Postfach (Vertiefung unten).

## Tipps & Stolperfallen

- Status nach Namen wechseln (Jira) sind zwei Schritte: „Mögliche Statuswechsel“ lesen, die ID zum Namen nehmen, „Statuswechsel ausführen“.
- Der Assistent kann Vorlagen ab Werk auflisten und eine REST-API daraus anlegen (ausgeschaltet); einschalten tun Sie. Vorlagen aus Dateien und Skills bietet er nicht an.
- Dialoge schließen mit Escape; Tab bleibt im Dialog. Haben Sie etwas eingetragen, fragt Escape vorher „Änderungen verwerfen?“ — Enter verwirft dort nichts, Escape oder „Abbrechen“ bringt Sie zurück ins Formular.
- Ein Update oder der Rückgriff auf eine alte Version eines Skills mit Vorlagen fragt vorher — mit den Rechnern, die die Vorlagen ansprechen; ein neuer Rechner steht zuerst.
- „Vom Assistenten entworfen“ an einem Skill oder Connector heißt: Den Inhalt hat der Assistent vorgeschlagen, niemand hat ihn bestätigt — lesen Sie, was er mitbringt. Das Kennzeichen bleibt, solange ein Update Inhalt des Assistenten unverändert übernimmt.

## Vertiefung

<details>
<summary>Jira Cloud: einrichten und Rechte</summary>

1. Ein **eigenes Atlassian-Konto** für Morfira anlegen (nicht das eines Mitarbeiters) und ihm in Jira nur die nötigen Projektrechte geben: Projekte durchsuchen; zum Schreiben Vorgänge erstellen, bearbeiten, Kommentare hinzufügen, Vorgänge weiterleiten.
2. Mit diesem Konto unter id.atlassian.com → Sicherheit → API-Token ein Token erzeugen, Ablaufdatum notieren.
3. In Morfira unter Verbindungen → Geheimnisse ein Geheimnis anlegen (Vorschlag `JIRA_API_TOKEN`), das Token als Wert.
4. Aus Vorlage „Jira Cloud“: Site (aus `https://meinefirma.atlassian.net` wird `meinefirma`), E-Mail des Kontos, Geheimnis wählen. Testen ruft `/myself`.

| Operation | Wirkung | Jira-Recht |
|---|---|---|
| Vorgänge suchen / eines Projekts / geändert seit, Vorgang lesen, Projekte, Vorgangstypen | liest | Projekte durchsuchen |
| Vorgang anlegen | schreibt | Vorgänge erstellen |
| Vorgang ändern | schreibt | Vorgänge bearbeiten |
| Kommentar anlegen | schreibt | Kommentare hinzufügen |
| Mögliche Statuswechsel / Statuswechsel ausführen | liest / schreibt | Vorgänge weiterleiten (sonst ist die Liste leer) |

Die Suche läuft über `GET /rest/api/3/search/jql` — die alte Suche wird laut Atlassian entfernt. **Abruf im Takt:** Operation „Vorgänge geändert seit“; der Auslöser übernimmt ihre Empfehlung (Zeitstempel-Marke, Feld `fields.updated`, Parameter `seit_ms`, Kennung `key`, Überlappung 600 s). JQL liest eine Zahl ohne Anführungszeichen als Millisekunden seit 1970 — unabhängig von der Zeitzone des Kontos. Neue Änderungen erscheinen in der Suche laut Atlassian verzögert; die Überlappung fängt das ab, doppelt Zugestelltes muss der Ablauf vertragen.

</details>

<details>
<summary>Microsoft Graph: einrichten, Postfächer begrenzen, Rechte</summary>

1. **Microsoft Entra Admin Center → App-Registrierungen → Neue Registrierung.** Anwendungs-(Client-)ID und Verzeichnis-(Mandanten-)ID notieren.
2. **Zertifikate & Geheimnisse → Neuer geheimer Clientschlüssel.** Den Wert in Morfira als Geheimnis ablegen (Vorschlag `GRAPH_CLIENT_SECRET`), Ablaufdatum notieren.
3. **Als Anwendung: Zugriff auf Postfächer begrenzen** (dringend). Eine Anwendungsberechtigung aus Entra gilt für **jedes** Postfach des Mandanten. Begrenzen mit *RBAC for Applications* in Exchange Online: `New-ServicePrincipal`, `New-ManagementScope` (nur die erlaubten Postfächer), `New-ManagementRoleAssignment -App <Client-ID> -Role "Application Mail.Read" -CustomResourceScope <Scope>` (ebenso „Application Mail.Send“, „Application Calendars.ReadWrite“), prüfen mit `Test-ServicePrincipalAuthorization`. Diese Berechtigungen dann **nicht** zusätzlich in Entra erteilen — sonst gilt der unbegrenzte Zugriff. Änderungen wirken nach 30 Minuten bis 2 Stunden.
4. Nur wenn bewusst alle Postfächer gemeint sind: API-Berechtigungen → Microsoft Graph → Anwendungsberechtigungen und Administratorzustimmung.
5. **Mit verbundenem Konto:** unter Authentifizierung die Rückruf-Adresse eintragen, die Morfira am Connector anzeigt; delegiert `offline_access`, `Mail.Read`, `Mail.Send`, `Calendars.ReadWrite`; danach am Connector „Verbinden“.

| Operation | Wirkung | Anwendungsberechtigung (kleinste) |
|---|---|---|
| Mails lesen, eines Absenders, Mail lesen, Anhänge, Delta Mails | liest | `Mail.Read` (die Vorgabe-Felder enthalten `bodyPreview`; `Mail.ReadBasic.All` deckt das nicht ab) |
| Mail senden (auch mit Anhang) | schreibt | `Mail.Send` |
| Termine eines Zeitraums, Delta Termine | liest | `Calendars.Read` (`Calendars.ReadBasic` ohne Text) |
| Termin anlegen, ändern, löschen | schreibt / löscht | `Calendars.ReadWrite` |

**Nicht enthalten:** kein Ersatz für „E-Mail senden“ und den Dokument-Eingang; kein Versandnachweis (`202` heißt angenommen, nicht zugestellt); Anhänge nur einer und unter 3 MB; Delta für Mails je Ordner, gelöschte kommen mit `@removed`; läuft eine Delta-Marke ab, bleibt der Abruf im Fehler, bis der Stand zurückgesetzt wird.

</details>

<details>
<summary>Beim ersten echten Einsatz prüfen</summary>

Nichts davon ist gegen Jira oder Microsoft 365 gelaufen. Mit dem Probelauf (REST-API → Bearbeiten → Operationen) prüfen, was die eigene Nutzung berührt:

- **Graph:** Token mit Mandant und Scope `https://graph.microsoft.com/.default`; das Postfach im Pfad prozentkodiert (`info%40firma.de`, im Test-Pfad unkodiert); `$filter` mit Leerzeichen (Morfira kodiert `+`); `$select`, `$top` und ein Delta-Token, die Morfira als `%24select` usw. kodiert; `sendMail` mit `message` klein geschrieben, Antwort `202`; ein Anhang knapp unter 3 MB; trägt die Anhang-Liste `contentBytes`; Zeitzone „W. Europe Standard Time“ im Sommer und Winter; ob der Delta-Pfad den Ordnernamen `inbox` annimmt; was Graph bei einer abgelaufenen Delta-Marke antwortet; Verbinden mit verbundenem Konto.
- **Jira:** Basic mit E-Mail und API-Token (Test `/myself`); die Vorgabe-Suche mit Blättern über `nextPageToken`; `updated >= <Millisekunden>` in der erweiterten Suche; Maskierung eines Projekt-Schlüssels mit `"`; Anlegen mit Projekt- und Vorgangstyp-ID; Ändern nur mit den gesetzten Feldern (ohne Feld sendet die Operation nichts); **Lesen nach Schreiben:** ein eben angelegter Vorgang erscheint in der Suche womöglich erst verzögert; „Projekte lesen“ mit einer Suche ohne Treffer antwortet laut Beschreibung mit `404` statt einer leeren Liste; Drosselung `429` mit `Retry-After`.
- **Anmeldung im Takt:** Ein falsches Token in einem Abruf im Takt kann nach wiederholten Fehlanmeldungen eine CAPTCHA-Sperre des Kontos auslösen. Der Abruf weicht bei einer abgelehnten Anmeldung zurück und meldet sofort eine Störung im Betriebs-Check — dann das Token prüfen, bevor der nächste Takt kommt.

</details>

<details>
<summary>Was „Als Vorlage“ in die Datei schreibt</summary>

**Als Vorlage** zeigt vor dem Herunterladen, was in der Datei steht. Die Regel:

- **Ersetzt durch Platzhalter:** jedes Geheimnis der Anmeldung, Benutzer und Client-Kennung, jedes Zusatzfeld der Anmeldung, der **Rechner** jeder Adresse. Stammt die REST-API aus einer Werksvorlage, kehren deren Platzhalter zurück (Site, Mandant, Test-Postfach) samt Quellen, Einrichtung und Grenzen.
- **Gestrichen:** Query und Fragment der Adressen, die Freigabe fürs Hausnetz, jede Standard-Kopfzeile außer `Accept`, `Accept-Language`, `Accept-Encoding`, `Content-Type`, `Prefer`, `Cache-Control`, ein eigener Test-Pfad, die Bestätigungen „liest per POST“.
- **Bleibt, bitte prüfen:** jeder andere Wert, den Sie eingetragen haben — Pfade, Bezeichnungen, Beschreibungen, Vorbelegungen und Konstanten der Operationen, Werte behaltener Kopfzeilen. Die Liste nennt jede solche Stelle (aus der fertigen Datei erzeugt); bei einer Werksvorlage nur, was von ihr abweicht. Der Scope der Anmeldung wird Platzhalter, außer er ist der der Werksvorlage. Lesen Sie die Datei, bevor Sie sie weitergeben.

Beim Empfänger gilt die Datei als **fremd**: ihr Prüfstand ist eine Angabe der Datei.

</details>

## Verwandte Elemente

- anleitung/abfrage-trigger – neue Mails oder geänderte Vorgänge im Takt abrufen
- connector_call – eine Operation in Aktion oder Workflow aufrufen
