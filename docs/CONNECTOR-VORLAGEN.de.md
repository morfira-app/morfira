[English](CONNECTOR-VORLAGEN.md) · **Deutsch**

# REST-API aus Vorlage: Jira Cloud und Microsoft Graph

> ## ⚠ Ungeprüft gegen den Dienst
>
> **Beide Vorlagen sind nie gegen Jira oder Microsoft 365 gelaufen.** Sie sind nach der öffentlichen
> Dokumentation von Atlassian und Microsoft (gelesen am 2026-11-11 bis 2026-11-13) und deren
> OpenAPI-Beschreibungen geschrieben und gegen nachgebaute Test-Server geprüft. Was Microsoft oder
> Atlassian tatsächlich annimmt, zeigt erst Ihr erster echter Aufruf. **Prüfen Sie jede Operation, die
> Sie nutzen, vor dem Einsatz mit dem Probelauf** (Verwaltung → Verbindungen → REST-API → Bearbeiten →
> Operationen → Probelauf) und arbeiten Sie die Liste [Beim ersten echten Einsatz prüfen](#beim-ersten-echten-einsatz-prüfen)
> ab. Entscheidung und Technik: Apps ADR 0447.

Dieselben Inhalte stehen in der Hilfe des Produkts: Anleitung **„REST-API aus Vorlage“** (Hilfe-Center,
oder im Dialog „Aus Vorlage“ → „Anleitung öffnen“).

## Kurzfassung

1. Beim Anbieter einrichten (Abschnitte unten): Konto oder App-Registrierung, Schlüssel.
2. In Morfira unter **Verwaltung → Verbindungen → Geheimnisse** das Geheimnis anlegen (Name merken).
3. **Verbindungen → Datenquellen → REST-API → Aus Vorlage**, Vorlage wählen, Werte eintragen, die
   Vorschau lesen, **Ausgeschaltet anlegen**.
4. **Testen**, bei „mit verbundenem Konto“ **Verbinden**, dann **Aktivieren** — die Rückfrage nennt jede
   Operation mit Methode, Pfad und Wirkung.
5. Jede genutzte Operation einmal mit dem Probelauf prüfen.

Ein Connector aus einer Vorlage kommt **immer ausgeschaltet** an, ohne Geheimnis und ohne Bestätigung.
Er gehört danach Ihnen: Ein Update von Morfira ändert ihn nicht.

---

## Jira Cloud

**Basis-Adresse:** `https://<site>.atlassian.net/rest/api/3` — Sie tragen nur `<site>` ein.
**Anmeldung:** Basic mit der E-Mail-Adresse eines Atlassian-Kontos und einem API-Token
([Atlassian: Basic auth for REST APIs](https://developer.atlassian.com/cloud/jira/platform/basic-auth-for-rest-apis/)).
**Test:** `GET /myself`.

### Bei Atlassian einrichten

1. Ein Atlassian-Konto für Morfira anlegen — **empfohlen ein eigenes Dienstkonto**, nicht das Konto
   eines Mitarbeiters: Jeder Aufruf läuft mit dessen Rechten, und in Jira steht dessen Name an jedem
   angelegten Vorgang.
2. Dem Konto in Jira nur die Projekte und Rechte geben, die die Anbindung braucht (Tabelle unten).
3. Mit diesem Konto unter <https://id.atlassian.com/manage-profile/security/api-tokens> ein API-Token
   erzeugen; Ablaufdatum notieren — läuft es ab, scheitert jeder Aufruf mit 401.
4. Im Atlassian-Profil die **Zeitzone** des Kontos prüfen. JQL liest ein Datum in Anführungszeichen in
   dieser Zeitzone. Die Operation „Vorgänge geändert seit“ umgeht das (sie sendet Millisekunden).

### Rechte je Operation

| Operation (Schlüssel)                                         | Methode und Pfad                       | Wirkung  | Jira-Projektrecht                                                     |
| ------------------------------------------------------------- | -------------------------------------- | -------- | --------------------------------------------------------------------- |
| Vorgänge suchen (`vorgaenge_suchen`)                          | `GET /search/jql`                      | liest    | Projekte durchsuchen                                                  |
| Vorgänge eines Projekts (`vorgaenge_eines_projekts`)          | `GET /search/jql`                      | liest    | Projekte durchsuchen                                                  |
| Vorgänge geändert seit (`vorgaenge_geaendert_seit`)           | `GET /search/jql`                      | liest    | Projekte durchsuchen                                                  |
| Vorgang lesen (`vorgang_lesen`)                               | `GET /issue/{schluessel}`              | liest    | Projekte durchsuchen                                                  |
| Vorgang anlegen (`vorgang_anlegen`)                           | `POST /issue`                          | schreibt | Projekte durchsuchen, Vorgänge erstellen                              |
| Vorgang ändern (`vorgang_aendern`)                            | `PUT /issue/{schluessel}`              | schreibt | Projekte durchsuchen, Vorgänge bearbeiten                             |
| Kommentar anlegen (`kommentar_anlegen`)                       | `POST /issue/{schluessel}/comment`     | schreibt | Projekte durchsuchen, Kommentare hinzufügen                           |
| Mögliche Statuswechsel (`uebergaenge_lesen`)                  | `GET /issue/{schluessel}/transitions`  | liest    | Projekte durchsuchen; ohne „Vorgänge weiterleiten“ ist die Liste leer |
| Statuswechsel ausführen (`uebergang_ausfuehren`)              | `POST /issue/{schluessel}/transitions` | schreibt | Projekte durchsuchen, Vorgänge weiterleiten                           |
| Projekte lesen (`projekte_lesen`)                             | `GET /project/search`                  | liest    | Projekte durchsuchen                                                  |
| Vorgangstypen eines Projekts (`vorgangstypen_eines_projekts`) | `GET /issuetype/project`               | liest    | Projekte durchsuchen                                                  |
| Eigenes Konto (`eigener_benutzer`)                            | `GET /myself`                          | liest    | Zugang zu Jira                                                        |

Quelle der Rechte: die Abschnitte „Permissions required“ der OpenAPI-Beschreibung
(`swagger-v3.v3.json`, Stand 2026-11-11). Die Suche läuft über `search/jql`; die alte Suche
`/rest/api/3/search` ist laut Atlassian „Currently being removed“.

### Was die Vorlage nicht kann

- **Status nach Namen** in einem Aufruf — es sind zwei Schritte: „Mögliche Statuswechsel“ lesen, die ID
  zum Namen nehmen, „Statuswechsel ausführen“.
- **Anlegen mit Schlüssel und Name** — die Dokumentation zeigt Projekt-ID und Vorgangstyp-ID; die IDs
  liefern „Projekte lesen“ und „Vorgangstypen eines Projekts“.
- **Formatierter Text** — Beschreibung und Kommentar gehen als ein Absatz; gelesen kommt die Beschreibung
  als ADF-Objekt, nicht als Text.
- **Dateianhänge** (Jira verlangt `multipart`; dafür bleibt der Schritt „HTTP-Anfrage“).
- **OAuth 2.0 oder Dienstkonto mit Client Credentials** (anderer Basis-Pfad über `api.atlassian.com`).

### Abruf im Takt: geänderte Vorgänge

Operation „Vorgänge geändert seit“, Auslöser **Zeitstempel-Marke**: Feld `fields.updated`, Parameter
`seit_ms`, Kennung `key`, **Überlappung 600 s**. Die JQL lautet
`project = "<Projekt>" AND updated >= <Millisekunden> ORDER BY updated ASC, key ASC`. JQL liest eine Zahl
ohne Anführungszeichen als Millisekunden seit 1970 — unabhängig von der Zeitzone des Kontos und genauer
als die Minuten eines Datums. Die Suche zeigt neue Änderungen laut Atlassian womöglich verzögert; die
Überlappung fängt das ab, doppelte Zustellung ist möglich (der Ablauf muss sie vertragen).

---

## Microsoft Graph

**Basis-Adresse:** `https://graph.microsoft.com/v1.0`.
**Zwei Anmeldearten** (beim Anlegen wählen):

- **Als Anwendung** (Client Credentials) — für Betriebspostfächer wie `info@…`, ohne angemeldeten
  Menschen. Token-Adresse `https://login.microsoftonline.com/<Mandant>/oauth2/v2.0/token`, Scope
  `https://graph.microsoft.com/.default`
  ([Microsoft: Client credentials flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow)).
- **Mit verbundenem Konto** (Authorization Code) — ein Mensch verbindet sein Konto; alle Aufrufe laufen mit
  dessen Rechten. Verbinden wie in [CONNECTOR-OAUTH2-KONTO.de.md](CONNECTOR-OAUTH2-KONTO.de.md).

**Test:** liest den Posteingang des Test-Postfachs (`GET /users/<Postfach>/mailFolders/inbox`).

### In Microsoft Entra und Exchange Online einrichten

1. **Microsoft Entra Admin Center → App-Registrierungen → Neue Registrierung.** Notieren:
   Anwendungs-(Client-)ID und Verzeichnis-(Mandanten-)ID.
2. **Zertifikate & Geheimnisse → Neuer geheimer Clientschlüssel.** Den **Wert** in Morfira als Geheimnis
   ablegen (Vorschlag `GRAPH_CLIENT_SECRET`), Ablaufdatum notieren.
3. **Als Anwendung — Zugriff auf Postfächer begrenzen (dringend empfohlen).** Eine Anwendungsberechtigung
   wie `Mail.Send` aus Entra gilt für **jedes** Postfach des Mandanten: Morfira könnte als jeder
   Mitarbeiter senden. Begrenzen Sie mit **RBAC for Applications in Exchange Online**
   ([Microsoft Learn](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac), Stand
   2026-10-27):
   1. `New-ServicePrincipal -AppId <Client-ID> -ObjectId <Objekt-ID des Dienstprinzipals> -DisplayName Morfira`
   2. `New-ManagementScope` mit einem Filter auf die erlaubten Postfächer (oder eine Verwaltungseinheit)
   3. `New-ManagementRoleAssignment -App <Client-ID> -Role "Application Mail.Read" -CustomResourceScope <Scope>`
      — ebenso `"Application Mail.Send"` und, für den Kalender, `"Application Calendars.ReadWrite"`
   4. `Test-ServicePrincipalAuthorization -Identity <Client-ID> -Resource <Postfach>`

   **Diese Berechtigungen dann nicht zusätzlich in Entra erteilen.** Microsoft: Eine unbegrenzte
   Berechtigung aus Entra und eine begrenzte aus RBAC ergeben zusammen „no effective resource scoping“.
   Änderungen wirken nach 30 Minuten bis 2 Stunden.

4. **Nur wenn bewusst alle Postfächer gemeint sind:** API-Berechtigungen → Microsoft Graph →
   Anwendungsberechtigungen hinzufügen (Tabelle unten) und die Administratorzustimmung erteilen.
5. **Mit verbundenem Konto:** Authentifizierung → Plattform „Web“ → die Rückruf-Adresse eintragen, die
   Morfira unter dem Connector anzeigt; delegierte Berechtigungen `offline_access`, `Mail.Read`,
   `Mail.Send`, `Calendars.ReadWrite`.

### Rechte je Operation

| Operation (Schlüssel)                             | Methode und Pfad                               | Wirkung  | Anwendung (kleinste)                                                                                                                                                                      | Quelle                                                                                                       |
| ------------------------------------------------- | ---------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Mails lesen (`mails_lesen`)                       | `GET /users/{postfach}/messages`               | liest    | `Mail.Read` — die Vorgabe-Felder enthalten `bodyPreview`, das `Mail.ReadBasic.All` laut Permissions Reference nicht abdeckt (ohne `bodyPreview` in `$select` reicht `Mail.ReadBasic.All`) | [List messages](https://learn.microsoft.com/en-us/graph/api/user-list-messages?view=graph-rest-1.0)          |
| Mails eines Absenders (`mails_von_absender`)      | `GET /users/{postfach}/messages` mit `$filter` | liest    | wie oben                                                                                                                                                                                  | wie oben                                                                                                     |
| Mail lesen (`mail_lesen`)                         | `GET /users/{postfach}/messages/{nachricht}`   | liest    | `Mail.Read`                                                                                                                                                                               | [Get message](https://learn.microsoft.com/en-us/graph/api/message-get?view=graph-rest-1.0)                   |
| Mail senden (`mail_senden`)                       | `POST /users/{postfach}/sendMail`              | schreibt | `Mail.Send`                                                                                                                                                                               | [sendMail](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0)                    |
| Mail mit Anhang senden (`mail_mit_anhang_senden`) | `POST /users/{postfach}/sendMail`              | schreibt | `Mail.Send`                                                                                                                                                                               | wie oben                                                                                                     |
| Anhänge einer Mail (`anhaenge_lesen`)             | `GET …/messages/{nachricht}/attachments`       | liest    | `Mail.Read`                                                                                                                                                                               | [List attachments](https://learn.microsoft.com/en-us/graph/api/message-list-attachments?view=graph-rest-1.0) |
| Anhang lesen (`anhang_lesen`)                     | `GET …/attachments/{anhang}`                   | liest    | `Mail.Read`                                                                                                                                                                               | [Get attachment](https://learn.microsoft.com/en-us/graph/api/attachment-get?view=graph-rest-1.0)             |
| Termine eines Zeitraums (`termine_lesen`)         | `GET /users/{postfach}/calendarView`           | liest    | `Calendars.ReadBasic`                                                                                                                                                                     | [List calendarView](https://learn.microsoft.com/en-us/graph/api/user-list-calendarview?view=graph-rest-1.0)  |
| Termin anlegen (`termin_anlegen`)                 | `POST /users/{postfach}/events`                | schreibt | `Calendars.ReadWrite`                                                                                                                                                                     | [Create event](https://learn.microsoft.com/en-us/graph/api/user-post-events?view=graph-rest-1.0)             |
| Termin ändern (`termin_aendern`)                  | `PATCH /users/{postfach}/events/{termin}`      | schreibt | `Calendars.ReadWrite`                                                                                                                                                                     | [Update event](https://learn.microsoft.com/en-us/graph/api/event-update?view=graph-rest-1.0)                 |
| Termin löschen (`termin_loeschen`)                | `DELETE /users/{postfach}/events/{termin}`     | löscht   | `Calendars.ReadWrite`                                                                                                                                                                     | [Delete event](https://learn.microsoft.com/en-us/graph/api/event-delete?view=graph-rest-1.0)                 |
| Mails eines Ordners (Delta) (`mails_delta`)       | `GET …/mailFolders/{ordner}/messages/delta`    | liest    | `Mail.Read` (`bodyPreview` in den Vorgabe-Feldern)                                                                                                                                        | [message: delta](https://learn.microsoft.com/en-us/graph/api/message-delta?view=graph-rest-1.0)              |
| Termine eines Zeitraums (Delta) (`termine_delta`) | `GET /users/{postfach}/calendarView/delta`     | liest    | `Calendars.Read`                                                                                                                                                                          | [event: delta](https://learn.microsoft.com/en-us/graph/api/event-delta?view=graph-rest-1.0)                  |

Mit RBAC for Applications heißen die Rollen `Application Mail.Read`, `Application Mail.Send`,
`Application Calendars.ReadWrite` usw.

### Was die Vorlage nicht kann

- **Kein Ersatz für „E-Mail senden“** und nicht für den Dokument-Eingang (die bleiben bei SMTP und IMAP,
  auch mit OAuth2: [MAIL-OAUTH2-M365.de.md](MAIL-OAUTH2-M365.de.md)).
- **Kein Versandnachweis:** `sendMail` antwortet mit `202 Accepted` ohne Inhalt — angenommen heißt nicht
  zugestellt; Unzustellbarkeit kommt als Nachricht in das Absender-Postfach.
- **Anhänge nur unter 3 MB und nur einer je Mail**, als Base64-Text (im Schritt `${vars.datei.base64}`).
  Größere brauchen eine Upload-Sitzung auf einem anderen Host — das geht nicht über eine Operation.
  Morfira prüft die Größe nicht; Graph lehnt zu große ab.
- **Postfach-Rechte begrenzt Morfira nicht** — das tut der Mandant (oben, Schritt 3).
- **Delta** gilt für Mails je Ordner (Vorgabe Posteingang); gelöschte oder verschobene Mails kommen als
  Element mit `@removed` — ein Ablauf muss sie erkennen und auslassen. Delta für Termine gilt nur im
  Zeitraum des ersten Abrufs. Läuft eine Delta-Marke ab, bleibt der Abruf im Takt im Fehler, bis jemand
  den Stand zurücksetzt.
- **Kein lokaler Exchange-Server** — Graph gibt es nur für Microsoft 365.

### Abruf im Takt: neue Mails

Operation „Neue und geänderte Mails eines Ordners (Delta)“, Auslöser **Folgeadresse**, Pfad
`@odata.deltaLink`, erster Abruf „ab jetzt“. Je neuer Mail ein Lauf mit `${vars.item}`
(`${vars.item.subject}`, `${vars.item.from.emailAddress.address}`). Im Ablauf zuerst prüfen, ob
das Element ein Feld `@removed` trägt (gelöschte oder verschobene Mail), und es dann auslassen.

---

## Beim ersten echten Einsatz prüfen

Diese Punkte konnten wir ohne Zugang nicht klären. Prüfen Sie jeden, den Ihre Nutzung berührt, mit
dem Probelauf:

**Microsoft Graph**

- [ ] Token: Kommt mit Mandant (GUID oder Domäne) und Scope `https://graph.microsoft.com/.default` ein
      Token, und reicht es für die Operation (403 = Berechtigung oder RBAC-Bereich fehlt)?
- [ ] Postfach im Pfad: Nimmt Graph die prozentkodierte Adresse (`info%40firma.de`) in den Operationen und
      das unkodierte `@` im Test-Pfad?
- [ ] Query-Namen: Morfira kodiert `$select`, `$top`, `$filter` und eine gespeicherte Delta-Adresse mit
      `$deltatoken` als `%24select` usw. — nimmt Graph das an?
- [ ] `mail_senden` sendet `saveToSentItems` nur, wenn es gesetzt ist (die Doku: nur bei `false` angeben).
- [ ] `$filter` mit Leerzeichen: Morfira kodiert Leerzeichen als `+`. Liest Graph das als Leerzeichen?
- [ ] `sendMail`: Wird die Mail mit `message`/`saveToSentItems` (Schreibweise der Doku) angenommen —
      die OpenAPI-Beschreibung schreibt `Message`/`SaveToSentItems`? Kommt `202`?
- [ ] Anhang: Geht ein Anhang knapp unter 3 MB im `sendMail`-Körper durch (eine Grenze für den Körper nennt
      die Doku nicht)?
- [ ] Anhänge lesen: Trägt die Liste `contentBytes`, oder braucht es „Anhang lesen“ je Anhang?
- [ ] Zeitzone: Gelten Termine mit `W. Europe Standard Time` richtig (Sommer- und Winterzeit)?
- [ ] Delta: Nimmt der Delta-Pfad den bekannten Ordnernamen `inbox` (die Delta-Seite zeigt nur IDs)? Was
      antwortet Graph auf eine abgelaufene Marke (`syncStateNotFound`, `410 Gone`)?
- [ ] Mit verbundenem Konto: Funktioniert Verbinden (Rückruf-Adresse, `offline_access`, PKCE), und schickt
      Microsoft einen Aussteller im Rückruf mit?

**Jira Cloud**

- [ ] Anmeldung: Geht Basic mit E-Mail und API-Token (Test „/myself“)?
- [ ] `search/jql`: Kommen mit der Vorgabe-JQL die eigenen offenen Vorgänge, mit `fields` und Blättern über
      `nextPageToken`?
- [ ] „Vorgänge geändert seit“: Nimmt die erweiterte Suche `updated >= <Millisekunden>` an und liefert
      aufsteigend sortiert?
- [ ] JQL-Maskierung: Bleibt ein Projekt-Schlüssel mit `"` oder `\` ein Wert (die Regel ist aus einem
      Beispiel abgeleitet, nicht als Regel dokumentiert)?
- [ ] Anlegen: Gehen Projekt-ID und Vorgangstyp-ID als Text? Was meldet Jira bei einem Pflichtfeld des
      Projekts, das die Vorlage nicht kennt?
- [ ] Ändern: Nimmt Jira einen Körper nur mit den geänderten Feldern an (Antwort 204)? Ohne ein
      gesetztes Feld sendet die Operation nichts und meldet es (Jira nennt einen fehlenden Körper als 400).
- [ ] **Lesen nach Schreiben:** Ein eben angelegter Vorgang erscheint in der Suche laut Atlassian
      womöglich erst verzögert — eine Tabelle zeigt ihn dann nicht sofort; in der Abnahme des Prüfers
      kam er erst nach einem Neuladen.
- [ ] „Projekte lesen“ mit einer Suche ohne Treffer: Laut Beschreibung antwortet Jira mit 404 („no
      projects matching the search criteria“) — die Operation scheitert dann statt einer leeren Liste.
      Geblättert wird über `nextPage`; hinter der letzten Seite fragt Morfira nicht nach.
- [ ] **CAPTCHA nach Fehlanmeldungen:** Ein falsches oder abgelaufenes Token in einem Abruf im Takt
      kann nach wiederholten Fehlanmeldungen eine CAPTCHA-Sperre des Kontos auslösen. Der Abruf weicht bei
      abgelehnter Anmeldung zurück (Takt × 2ⁿ) und meldet **sofort** eine Störung im Betriebs-Check —
      dann das Token prüfen und den Abruf ausschalten, bis es erneuert ist.
- [ ] Drosselung: Kommt bei vielen Aufrufen 429 mit Retry-After, und wartet Morfira?

Wer einen Punkt geprüft hat: Ergebnis in der Vorlage festhalten (`verification` mit `on`/`against`) und
an die Entwicklung melden, damit die Werksvorlage nachgezogen wird.

## Eine neuere Fassung der Vorlage übernehmen

Ein angelegter Connector wird von Updates nicht angefasst. Im Dialog **Aus Vorlage** zeigt
„Mit vorhandener REST-API vergleichen“, welche Operationen neu, geändert oder entfallen sind. Übernehmen:
unter neuem Namen anlegen, prüfen, Seiten, Aktionen und Workflows auf den neuen Connector umstellen, den
alten löschen (das Löschen lehnt ab, solange noch etwas ihn nutzt) — oder einzelne Operationen im
Operations-Editor des vorhandenen Connectors nachziehen.

## Eine eigene Vorlage weitergeben

In der Liste der REST-APIs **Als Vorlage** zeigt erst, was in die Datei geht, dann lädt sie herunter.
Die Regel (ADR 0447, Korrekturrunde B2):

- **Ersetzt durch Platzhalter:** jedes Geheimnis der Anmeldung, Benutzer und Client-Kennung, jedes
  Zusatzfeld der Anmeldung (`tokenParams`, `authorizeParams`), der **Rechner** jeder Adresse. Passt die
  REST-API zu einer Werksvorlage, kehren deren Platzhalter zurück (Site, Mandant, Test-Postfach), und deren
  Quellen, Einrichtung und Grenzen reisen mit.
- **Gestrichen:** Query und Fragment der Adressen, die Freigabe fürs Hausnetz (`allowPrivateHosts`), jede
  Standard-Kopfzeile außer `Accept`, `Accept-Language`, `Accept-Encoding`, `Content-Type`, `Prefer`,
  `Cache-Control`, ein eigener Test-Pfad, die Bestätigungen „liest per POST“.
- **Bleibt, bitte prüfen:** jeder andere Wert, den Sie eingetragen haben — Pfade, Bezeichnungen,
  Beschreibungen, Vorbelegungen und Konstanten der Operationen, Werte behaltener Kopfzeilen, „Benutzer
  weiterreichen“. Die Liste wird aus der fertigen Datei erzeugt und nennt jede solche Stelle; bei einer
  Werksvorlage nur, was von ihr abweicht — auch wenn Adresse oder Anmeldung umgebogen sind (laut Herkunft
  des Connectors oder, bei älteren, wenn mindestens die Hälfte der Operationen der Werksvorlage gleich heißt).
  Technische Angaben einer Operation (Felder, Fehlerpfade, Blättern, Namen und Typen der Parameter, Abruf-
  Empfehlung) stehen als **ein** Eintrag je Operation da; Freitext (Pfad, Bezeichnung, Beschreibung,
  Vorbelegung, Auswahlwerte, Query, Body, Kopfzeilen) einzeln (Apps ADR 0449). Der Scope der Anmeldung wird
  Platzhalter, außer er ist der der Werksvorlage. Lesen Sie die Datei, bevor Sie sie weitergeben.

Tragen Sie vor dem Weitergeben Prüfstand und Quellen ein. Beim Empfänger gilt die Datei als **fremd**:
ihr Prüfstand erscheint als „laut Datei“, nie mit dem Abzeichen einer geprüften Werksvorlage.

## Für Systemhäuser: einen Konnektor als Skill liefern

Eine Vorlage lässt sich als Datei weitergeben (oben) — oder als **Skill**: versioniert, mit dem
Skill-Mechanismus installiert, optional signiert (Apps ADR 0449, Skill-Modell ADR 0032). Der Skill bringt
**nur die Vorlage** mit; er legt keinen Connector an und schaltet nichts ein.

**Was ein Systemhaus tut:**

1. Den Connector beim eigenen Kunden oder auf einer Test-Instanz bauen und prüfen, dann **Als Vorlage**
   exportieren (oder die Datei von Hand schreiben). Prüfstand (`verification`), Quellen, Einrichtung und
   Grenzen ausfüllen; nur Adressen und Anmeldung tragen Platzhalter, Geheimnisse nur als
   Geheimnis-Platzhalter. Ein Muster liegt im Produkt: `morfira-apps/apps/backend/src/services/skills/
   beispiele/beispiel-konnektor.skill.json` (im Skill-Katalog als „Beispiel: Konnektor als Skill“).
2. Die Datei in ein Skill-Manifest legen — **unverändert** als `content`:

   ```json
   {
     "meta": { "key": "acme-auftraege", "version": "1.0.0", "name": "Acme: Aufträge", "author": "Systemhaus Muster" },
     "provides": [{ "seam": "http-connector", "content": { "format": "morfira-connector-template", "…": "…" } }],
     "requires": ["seam:register:http-connector"]
   }
   ```

   Höchstens **10** Vorlagen je Skill, je Vorlage höchstens **256 KiB**, keine Kennung doppelt; das ganze
   Manifest höchstens 1 MB. Eine Fähigkeit `net:http:…` ist **nicht** nötig: Das Liefern einer Datei ist kein
   Netzzugriff — ins Netz geht erst der Connector, den der Betreiber anlegt und einschaltet.
3. Optional signieren (Ed25519 über die kanonische Form des Manifests); der Betreiber hinterlegt den
   öffentlichen Schlüssel in `SKILL_TRUSTED_PUBLIC_KEYS`. Die Signatur macht den Skill „verifiziert“ — an der
   Vertrauensstufe der Vorlage ändert sie nichts (siehe unten).
4. Eine neue Fassung: gleiche `meta.key`, höhere `meta.version`.

**Was der Betreiber sieht und tut:**

- **Verwaltung → Bausteine → Skills → „+ Skill (JSON)“** (oder aus dem Katalog „Installieren“): Der Skill ist
  ein Entwurf. Die Details nennen je Vorlage die **Rechner**, die sie ansprechen würde (aus den Adressen
  gelesen; „beliebig“, wo der ganze Rechner ein Platzhalter ist), und wie viele Operationen lesen bzw.
  schreiben. Eine Vorlage, die die Prüfung nicht besteht, lässt das Installieren mit Fundstelle scheitern.
- **Aktivieren:** Die Rückfrage nennt Berechtigungen und Rechner. Danach steht die Vorlage unter
  **Verbindungen → Datenquellen → REST-API → Aus Vorlage** — mit der Herkunft „aus Skill ⟨Name⟩, Version …
  — fremd“.
- **Anlegen** wie bei jeder Vorlage: Werte eintragen, Vorschau lesen, **ausgeschaltet** anlegen, testen,
  einschalten (die Rückfrage nennt jede Operation). In der Liste steht am Connector, woraus er entstand.

**Vertrauen:** Eine Vorlage aus einem Skill gilt als **fremd** — wie eine Datei: kein Abzeichen „geprüft“,
der Prüfstand heißt „laut Skill“, keine Bestätigungen, Abruf-Empfehlungen „laut Datei“. Der Grund: Der
Skill-Mechanismus prüft heute keine Herkunft, die mehr trüge (eine Signatur ist ein Merkmal, keine
Bedingung).

**Lebenszyklus:** Ein **Update** des Skills ändert angelegte Connectoren nie. Trägt die neue (oder die
installierte) Fassung Konnektor-Vorlagen, fragt Morfira **vor** dem Update und vor einem Rückgriff auf eine
alte Version — mit den Rechnern je Vorlage, „NEUER Rechner“ zuerst, Wirkung vorher → nachher und geänderten
Adressen; das Audit nennt die Rechner vorher und nachher. Die Liste zeigt danach „Skill jetzt in Version …“
und „Mit der neuen Fassung vergleichen“: Der Vergleich nennt eine geänderte **Verbindung** (Basis-,
Token-, Autorisierungs-Adresse, Anmeldeart, Kopfzeilen, Hausnetz, Weiterreichen) oben und deutlich, dann die
Operationen; übernommen wird wie bei einer neueren Werksvorlage (oben). Fehlt die Vorlage in der neuen
Fassung, steht das am Connector statt des Vergleichs. Wird ein Skill gelöscht und neu installiert, gilt er
als ein anderer — der Connector zeigt dann „Skill nicht mehr installiert“. **Ausschalten** oder **Löschen** des Skills nimmt die Vorlage aus der Auswahl;
angelegte Connectoren bleiben — sie gehören dem Betreiber — und zeigen „Skill ausgeschaltet“ bzw. „Skill
nicht mehr installiert“. Besteht eine Vorlage nach einem Update von Morfira eine strengere Regel nicht mehr,
erscheint sie nicht in der Auswahl, sondern mit Grund unter der Auswahl und in der Skill-Ansicht; der Skill
lässt sich trotzdem ausschalten und löschen.

**Der Assistent** bietet Skill-Vorlagen nicht an und legt aus ihnen nichts an — nur aus Vorlagen ab Werk.
Er kann einen Skill nur als Entwurf speichern; ein solcher Skill ist in der Skill-Liste, in den Rückfragen,
in der Auswahl „Aus Vorlage“ und am angelegten Connector als **„vom Assistenten entworfen“** gekennzeichnet.
Die Herkunft eines Skills setzt der Server, nicht das eingereichte JSON; das Kennzeichen bleibt, solange ein
Update Inhalt des Assistenten unverändert übernimmt. Mit Zwei-Personen-Freigabe (`SKILL_REQUIRE_APPROVAL`)
zeigt das Aktivieren nach einem Update, was sich gegenüber der zuletzt aktiven Fassung geändert hat.
