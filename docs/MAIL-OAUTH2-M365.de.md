[English](MAIL-OAUTH2-M365.md) · **Deutsch**

# E-Mail mit OAuth2 — Microsoft 365 (Dokument-Eingang per IMAP, Versand per SMTP)

> **Nach Microsoft-Dokumentation zusammengestellt, gegen keinen echten Mandanten geprüft.**
> Grundlage ist der Spike V6 (Planungsunterlage „Spike Konnektoren“, Abschnitt 4, Quellen abgerufen
> am 2026-11-11). Geprüft ist Morfiras Seite gegen die RFC und gegen Mail-Server im Test, die
> `XOAUTH2` entgegennehmen — **nicht** gegen Exchange Online. Was hier über Microsoft steht, ist
> deren Dokumentation, nicht unsere Beobachtung. Weicht Ihr Mandant ab, gilt Ihr Mandant.

> **Kurzfassung:** Eine App-Registrierung mit `IMAP.AccessAsApp` bzw. `SMTP.SendAsApp` und
> Admin-Zustimmung, in Exchange Online ein Dienstprinzipal und Postfach-Rechte, dann in Morfira
> Token-Adresse, Client-Kennung, Client-Geheimnis und den Scope
> `https://outlook.office365.com/.default` eintragen. Morfira holt den Zugriffstoken selbst (Client
> Credentials, Apps ADR 0435/0438) und meldet sich per SASL `XOAUTH2` an.

## Warum

| Weg | Stand bei Exchange Online | Quelle |
|---|---|---|
| IMAP/POP mit Passwort | **abgeschaltet** — zum 1. Oktober 2022, nicht wieder einschaltbar („Now no one (you or Microsoft support) can re-enable Basic authentication in your tenant.“) | [Q6] |
| SMTP AUTH mit Passwort | bis Dezember 2026 unverändert; **Ende Dezember 2026** für bestehende Mandanten standardmäßig aus (ein Admin kann es wieder einschalten), neue Mandanten ohne; ein endgültiges Ende ist „in the second half of 2027“ angekündigt | [Q5] |
| SMTP AUTH, wo nie genutzt | „We also disabled SMTP AUTH in all tenants where it wasn't being used.“ | [Q6] |
| OAuth für IMAP, POP, SMTP | verfügbar, auch per **Client Credentials** (`IMAP.AccessAsApp`, `POP.AccessAsApp`, `SMTP.SendAsApp`), Scope `https://outlook.office365.com/.default`, Anmeldung per SASL `XOAUTH2` | [Q7] |

Achtung, die Quellen widersprechen sich: Die ältere Ankündigung [Q4] trägt zwar oben den Hinweis
„Update 1/27/2026: We have revised the timeline“, im Text darunter steht aber noch der alte Plan
(Ablehnungen ab 1. März 2026, vollständig am 30. April 2026). Maßgeblich ist [Q5]. Unter [Q5] fragte am
2026-11-09 ein Leser, ob der Zeitplan noch gilt; eine Antwort war beim Abruf nicht zu sehen. Das
Message Center Ihres Mandanten ist die verbindlichere Quelle.

Für Morfira heißt das: Der **Dokument-Eingang** per IMAP ist für Microsoft-365-Postfächer nur noch mit
OAuth2 nutzbar; der **Versand** (`send_email`, Betriebsalarme, Test-Mail) braucht OAuth2 spätestens,
wenn SMTP mit Passwort im Mandanten aus ist.

## Bei Microsoft einrichten (Admin mit PowerShell)

Alles nach [Q7], soweit nicht anders angegeben.

1. **App-Registrierung** in Microsoft Entra anlegen und ihr die **Anwendungsberechtigung**
   `IMAP.AccessAsApp` (Eingang) bzw. `SMTP.SendAsApp` (Versand) geben — beide, wenn eine Instanz
   beides tut.
2. **Admin-Zustimmung** für diese Berechtigungen erteilen.
3. **Client-Geheimnis:** Morfira meldet sich an der Token-Adresse mit Client-Kennung und
   Client-Geheimnis an (`client_secret_post` oder `client_secret_basic`). Wie das Geheimnis in Entra
   angelegt wird und wie lange es gilt, belegt der Spike nicht — siehe die Microsoft-Dokumentation
   zur App-Registrierung. Ein Geheimnis mit Ablaufdatum gehört in den Kalender: Läuft es ab,
   scheitert der Token-Abruf. **Was Morfira davon zeigt, ist begrenzt:** Für den Versand wird der
   Betriebs-Punkt „Alarme kommen an“ erst rot (`tokenGescheitert`), wenn seit dem letzten Start des
   Backends ein Versand daran gescheitert ist — ein Ablauf ohne Versandversuch bleibt unbemerkt, und
   nach einem Neustart ist eine frühere Störung vergessen. Für den Eingang gibt es keinen eigenen
   Punkt: Der gescheiterte Abruf steht als letzter Fehler am Kanal und erscheint, solange der Kanal
   gestaut ist, unter „Aktive Betriebsalarme“ (mit Alarm-Mail, soweit der Versand funktioniert).
4. **Dienstprinzipal in Exchange Online** registrieren: `New-ServicePrincipal` — mit der
   **Objekt-ID der Unternehmensanwendung**, nicht der der App-Registrierung.
5. **Postfach-Rechte** je Postfach: `Add-MailboxPermission … -AccessRights FullAccess`.
6. **Als anderer Absender senden:** zusätzlich `Add-RecipientPermission`.

**Auf einzelne Postfächer begrenzen** (optional, [Q12]): *RBAC for Applications in Exchange Online*
kennt die Rolle `Application SMTP.SendAsApp`; damit lässt sich auch der SMTP-Weg auf Postfächer
begrenzen (Dienstprinzipal, Bereich per `New-ManagementScope` oder Verwaltungseinheit,
`New-ManagementRoleAssignment -App … -CustomResourceScope …`, prüfen mit
`Test-ServicePrincipalAuthorization`). Drei Fallen laut [Q12]: dieselbe Berechtigung **nicht
zusätzlich** in Entra unbegrenzt erteilen (die Vereinigung hebt die Begrenzung auf); Änderungen wirken
erst nach **30 Minuten bis 2 Stunden**; „Exclusive management scopes don't restrict app access.“
Ob und wie sich der IMAP-Weg (`IMAP.AccessAsApp`) so begrenzen lässt, belegt der Spike nicht.

**Was der Spike nicht belegt** und Sie beim Einrichten aus [Q7] übernehmen: die genaue
**Token-Adresse** Ihres Mandanten und den **IMAP-Host** von Exchange Online. Für SMTP nennt der Spike
`smtp.office365.com` (Abschnitt 4.3, ohne eigene Quelle).

## In Morfira eintragen

### Versand (SMTP) — Betreiber, `.env`

```bash
APPS_SMTP_HOST=smtp.office365.com
APPS_SMTP_USER=versand@ihre-firma.de           # das Postfach, als das gesendet wird (XOAUTH2-Benutzer)
APPS_SMTP_FROM=versand@ihre-firma.de           # optional; leer = APPS_SMTP_USER
APPS_SMTP_OAUTH2_TOKEN_URL=<Token-Adresse aus Q7>
APPS_SMTP_OAUTH2_CLIENT_ID=<Anwendungs-ID (Client) der App-Registrierung>
APPS_SMTP_OAUTH2_CLIENT_SECRET=<Client-Geheimnis>
APPS_SMTP_OAUTH2_SCOPE=https://outlook.office365.com/.default
# APPS_SMTP_OAUTH2_CLIENT_AUTH=client_secret_basic   # nur, wenn die Token-Adresse es so verlangt
```

Port und Verschlüsselung (`APPS_SMTP_PORT`, `APPS_SMTP_SECURE`) wie für diesen Server dokumentiert;
`APPS_SMTP_PASS` bleibt leer — mit gesetzter Token-Adresse wird es nicht benutzt. **Mit OAuth2 ist
TLS Pflicht** (ohne Schalter zum Abstellen): entweder `APPS_SMTP_SECURE=true` (direkt verschlüsselt)
oder ein Server, der STARTTLS anbietet — sonst bricht Morfira ab, bevor ein Token den Rechner
verlässt. Danach das Bündel neu starten und unter **Verwaltung → Betrieb** eine **Test-Mail** senden.
Sie holt den Token frisch und nennt bei einem Fehler die Stufe:

- **„Token-Abruf gescheitert — der Mail-Server wurde nicht gefragt“**: Token-Adresse, Client-Kennung,
  Geheimnis (abgelaufen?) oder Scope. Der Text dahinter ist die Antwort der Token-Adresse
  (`error`, `error_description`). Fehlt eine Variable, nennt die Meldung sie.
- **„Der Mail-Server hat die Anmeldung abgelehnt“**: Der Token kam beim Mail-Server an, der Server
  nahm ihn nicht (`535` bzw. ein Code `5.7.x`). Dahinter steht die Antwortzeile des Servers; schickt
  ein Server vorher eine kodierte `XOAUTH2`-Antwort, wird sie dekodiert (`status`, `scope`).
  *Was Exchange Online dabei antwortet und woran es im Einzelfall liegt, belegt der Spike nicht.*
  Microsofts Beispiel [Q7] zeigt für SMTP nur `535 5.7.3 Authentication unsuccessful`; als mögliche
  Ursachen kommen die Schritte 1–6 oben in Frage — [Q7] nennt ausdrücklich, dass die falsche
  Objekt-ID beim Dienstprinzipal zu einem Anmeldefehler führt.
- **„Die Anmeldung am Mail-Server kam nicht zustande — am Token lag es nicht“**: kein TLS, der Server
  bietet `AUTH XOAUTH2` nicht an, oder er versteht die Befehlszeile nicht. Ein Token wird dabei nicht
  verworfen.
- **„Keine Verbindung zum Mail-Server“**: Die Verbindung kam vor jeder Anmeldung nicht zustande — dem
  Zertifikat des Mail-Servers wird nicht vertraut (dahinter der Grund der Laufzeit, z. B. `unable to
  verify the first certificate`), der Server ist nicht erreichbar, oder er antwortet nicht rechtzeitig.
  Das gilt bei jeder Anmeldeart, auch mit Passwort; der Betriebs-Check zeigt es als Störung.

Das Client-Geheimnis ist **kein** freigegebener Verweis: Keine App-Konfiguration kann es über
`${secret:env:…}` lesen, auch nicht über `SECRET_ENV_ALLOW` (Apps ADR 0438).

### Dokument-Eingang (IMAP) — App-Admin, Oberfläche

1. Das Client-Geheimnis unter **Verbindungen → Geheimnisse** anlegen (z. B. `m365_client_secret`).
2. **Dokumenteneingang → Neuer Kanal**, Typ „E-Mail-Postfach (IMAP)“, Host (aus [Q7]), SSL an.
3. **Anmeldung: OAuth2 (Client Credentials)**. Benutzername = **Adresse des Postfachs**, das abgerufen
   wird; Token-Adresse; Client-Kennung (Klartext oder `${secret:db:…}`); Client-Geheimnis als
   `${secret:db:m365_client_secret}` — Klartext lehnt das Formular ab; Scope
   `https://outlook.office365.com/.default`.
4. **Testen** am Kanal: dieselben drei Stufen wie bei der Test-Mail. Mit OAuth2 ist auch hier TLS
   Pflicht: SSL/TLS am Kanal an, oder der Server bietet STARTTLS an.

Eine Token-Adresse im Hausnetz (etwa ein eigener Identitätsanbieter) braucht am Kanal die Freigabe
„Token-Adresse im Hausnetz erlauben“; für Microsoft ist das nicht nötig.

## Mail-Server mit Zertifikat einer eigenen CA

Gilt für jeden Mail-Server und jede Anmeldeart, nicht nur für Microsoft.

- **Im Produkt gibt es dafür keine Einstellung.** Morfira prüft das Zertifikat des Mail-Servers mit der
  Prüfung der Laufzeit (Node.js, über `nodemailer` bzw. `imapflow`); sie lässt sich nicht abschalten.
  Ein Zertifikat, dem nicht vertraut wird, meldet „Dem Zertifikat des Mail-Servers wird nicht vertraut“.
- **Außerhalb des Bündels** (Backend als eigener Prozess): Node.js nimmt zusätzliche
  Wurzelzertifikate aus der Datei in der Umgebungsvariablen `NODE_EXTRA_CA_CERTS`, gelesen beim Start
  des Prozesses. So lief es in der Abnahme gegen einen Dovecot mit eigener CA.
- **Im Bündel gibt es heute keinen vorgesehenen Weg.** `apps-backend` bekommt in
  `docker-compose.morfira.yml` nur die dort aufgezählten Umgebungsvariablen — `NODE_EXTRA_CA_CERTS` ist
  nicht dabei —, und kein Volume des Dienstes ist für eine CA-Datei gedacht. Eine eigene
  Compose-Ergänzung wäre ein Eingriff außerhalb der mitgelieferten Bauformen; ob die Betriebsskripte
  (`upgrade.sh`) sie beibehalten, ist nicht geprüft.

## Was die Abnahme an anderen Servern zeigte

> **An Dovecot 2.3.21.1/2.4.1 (`passdb oauth2`) mit Keycloak 26.8.2 beobachtet — das sagt nichts
> über Microsoft.** Es zeigt, wo man suchen muss, wenn ein eigener Mailserver angebunden wird.

- **Wem gehört das Postfach?** Bei Client Credentials meldet sich eine Anwendung an, kein Mensch. Der
  Mail-Server muss das Postfach über einen Anspruch (Claim) im Token zuordnen; dort war das ein fester
  Claim im Token plus die passende Einstellung am Server.
- **Audience:** Manche Autorisierungsserver verlangen, dass der prüfende Dienst in der Audience des
  Tokens steht — sonst lehnt der Mail-Server einen gültigen Token ab.
- **„Falsches Postfach“ und „fehlende Berechtigung“** waren am Server nicht zu unterscheiden; beides
  kam als dieselbe Ablehnung an.
- **Fehlanmeldungen dauern:** Der Server verzögert sie zum Schutz um mehrere Sekunden — auch der Knopf
  „Testen“ und die Test-Mail brauchen dann entsprechend lange.
- **Zeilenlänge:** Ein Token üblicher Länge passt nicht in eine SMTP-Befehlszeile; Dovecot lehnte die
  einzeilige Form mit `500 5.5.2 Line too long` ab. Morfira sendet deshalb nach RFC 4954 zweizeilig
  (`AUTH XOAUTH2`, dann auf `334` die kodierte Anmeldung) — so zeigt es auch Microsofts Beispiel für
  SMTP [Q7].

## Was Morfira dabei tut — und was nicht

- Der Token wird im Server-Prozess gehalten und vor Ablauf erneuert, **nie gespeichert**; nach einem
  Neustart wird er neu geholt. Lehnt der Mail-Server einen Token aus dem Speicher ab, holt Morfira
  **einmal** einen neuen und versucht es erneut; einen eben geholten, abgelehnten Token tauscht es
  nicht aus (sonst holte jeder Versuch gegen eine falsch eingerichtete Berechtigung einen neuen).
- Weder Token noch Geheimnis stehen in Log, Meldung oder Audit — auch nicht, wenn ein Server sie in
  seiner Antwort wiederholt (roh oder kodiert).
- Ein Bearer-Token geht nur über eine verschlüsselte Verbindung hinaus, und mit OAuth2 geht keine Mail
  unangemeldet hinaus, auch wenn der Server keine Anmeldung verlangt.
- Bei dauerhaft abgelehntem Postfach meldet sich der Eingang je Abruf zweimal vergeblich an und holt
  einen Token (die Ruhezeit von 60 s ist kürzer als der Abruf-Takt).
- **Nicht unterstützt:** Anmeldung der App mit Zertifikat statt Geheimnis; Anmeldung im Namen eines
  Menschen (Authorization Code); Microsoft Graph als Mail-Weg (eigener Schnitt).
- **Ein Absender je Instanz** für den Versand (`APPS_SMTP_USER`), wie bisher.

## Quellen

Abgerufen am 2026-11-11 (aus dem Spike übernommen); [Q7] für die SMTP-Form erneut am 2026-11-12.

- **[Q4]** Microsoft Exchange Team: „Exchange Online to retire Basic auth for Client Submission (SMTP AUTH)“ (2024-04-15, Update-Hinweis 2026-01-27) — https://techcommunity.microsoft.com/blog/exchange/exchange-online-to-retire-basic-auth-for-client-submission-smtp-auth/4114750
- **[Q5]** Microsoft Exchange Team: „Updated Exchange Online SMTP AUTH Basic Authentication Deprecation Timeline“ (2026-01-27, aktualisiert 2026-01-29) — https://techcommunity.microsoft.com/blog/exchange/updated-exchange-online-smtp-auth-basic-authentication-deprecation-timeline/4489835
- **[Q6]** Microsoft Learn: „Deprecation of Basic authentication in Exchange Online“ (ms.date 2026-07-10, aktualisiert 2026-07-16) — https://learn.microsoft.com/en-us/exchange/clients-and-mobile-in-exchange-online/deprecation-of-basic-authentication-exchange-online
- **[Q7]** Microsoft Learn: „Authenticate an IMAP, POP or SMTP connection using OAuth“ (ms.date 2021-09-21, aktualisiert 2025-10-17) — https://learn.microsoft.com/en-us/exchange/client-developer/legacy-protocols/how-to-authenticate-an-imap-pop-smtp-application-by-using-oauth
- **[Q12]** Microsoft Learn: „Role Based Access Control for Applications in Exchange Online“ (ms.date 2025-11-25, aktualisiert 2026-10-27) — https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac
