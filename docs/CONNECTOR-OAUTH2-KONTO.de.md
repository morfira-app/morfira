[English](CONNECTOR-OAUTH2-KONTO.md) · **Deutsch**

# REST-API mit verbundenem Konto (OAuth2 Authorization Code)

> **Geprüft gegen Keycloak 26.8.2, gegen keinen der großen Anbieter.** Was hier über Microsoft,
> Google und Atlassian steht, ist deren öffentliche Dokumentation (gelesen am 2026-11-12), nicht
> unsere Beobachtung. Weicht Ihr Mandant ab, gilt Ihr Mandant. Entscheidung und Technik:
> Apps ADR 0442.

> **Kurzfassung:** Beim Anbieter eine Anwendung („App-Registrierung“, „OAuth-Client“) anlegen, als
> in Morfira unter **Verbindungen → Datenquellen → REST-API** einen Connector mit der Anmeldeart
> **„OAuth2 mit verbundenem Konto“** anlegen und speichern, die **Rückruf-Adresse dieses Connectors**
> aus der Liste kopieren (`<Adresse Ihrer Instanz>/oauth/connector-callback/<Schlüssel>`) und beim
> Anbieter eintragen, dann in der Liste auf **Verbinden** klicken und sich beim Anbieter mit dem Konto
> anmelden, unter dem Morfira arbeiten soll.

## Wann diese Anmeldeart

- Die Schnittstelle gibt nur einem **Benutzerkonto** Zugriff (Postfach, Kalender, Tickets mit den
  Rechten einer Person). Ein Admin verbindet **einmal** ein Konto; **alle** Aufrufe über diesen
  Connector — aus Seiten, Aktionen, Workflows, dem Assistenten — laufen unter diesem Konto.
- Arbeitet Morfira als **Anwendung** (Betriebspostfach mit Anwendungsrechten), ist „OAuth2 (Client
  Credentials)“ einfacher: keine Rückruf-Adresse, kein Verbinden (ADR 0435).
- Eine Verbindung je Morfira-Benutzer („jeder sein eigenes Postfach“) gibt es nicht.

## Was Sie beim Anbieter einrichten

1. **Anwendung anlegen**, Typ „Web-Anwendung“ (vertraulicher Client mit Geheimnis). Ein öffentlicher
   Client ohne Geheimnis geht auch — dann schützt PKCE allein; das Feld „Client-Geheimnis“ bleibt leer.
2. **Rückruf-Adresse** (Redirect-URI) genau so eintragen, wie Morfira sie in der Liste unter **dem
   Connector** anzeigt (Knopf „Kopieren“): `https://<Ihre Instanz>/oauth/connector-callback/<Schlüssel>`.
   **Jeder Connector hat seine eigene** — tragen Sie beim Anbieter nur die des Connectors ein, der zu
   diesem Anbieter gehört, **genau so, ohne Platzhalter** (`…/connector-callback/*` oder ähnliche
   Muster sind verboten: Damit nähme der Anbieter auch den Ablauf eines anderen Connectors an). Das ist ein Schutz: Ein anderer Connector (etwa aus einem importierten
   Bündel) kann dann keinen Code dieses Anbieters abfangen. Schema, Groß-/Kleinschreibung und
   Schrägstriche müssen übereinstimmen. Die Adresse kommt aus `FRONTEND_URL` (sonst `CORS_ORIGIN`) der
   Instanz, nicht aus der Adresszeile des Browsers; der Schlüssel bleibt beim Zurückholen einer
   App-Fassung erhalten, ein Import in eine andere App oder Instanz bekommt einen neuen.
3. **Berechtigungen/Scopes** der Schnittstelle freigeben, dazu die für einen **Erneuerungstoken**
   (siehe Tabelle) und `openid profile` (dann zeigt Morfira an, welches Konto verbunden ist).
4. Client-Kennung notieren, Client-Geheimnis in Morfira unter **Geheimnisse** ablegen.

### Rückruf-Adressen: was die Anbieter annehmen

Der Rückruf läuft über den Browser des Admins — die Instanz muss **nicht** aus dem Internet erreichbar
sein. Sie muss aber eine Adresse haben, die der Anbieter annimmt:

| Anbieter | Verlangt | Instanz im Büronetz | Quelle |
|---|---|---|---|
| Microsoft Entra ID | `https`, außer `localhost` (`http://localhost` erlaubt, Port beim Vergleich egal; `127.0.0.1` statt `localhost` empfohlen; `[::1]` nicht) | mit Namen und HTTPS (`https://morfira.firma.lan`, Zertifikat der Instanz) nach Dokumentation nicht ausgeschlossen; private IP-Adressen dort nicht behandelt — **ungeprüft** | learn.microsoft.com/en-us/entra/identity-platform/reply-url |
| Google | `https`, außer localhost; **keine IP-Adressen** als Host (localhost-IP ausgenommen) | `https://192.168.…` geht **nicht**; ein Name ja — **ungeprüft** | developers.google.com/identity/protocols/oauth2/web-server („Redirect URI validation rules“) |
| Atlassian (Jira Cloud, 3LO) | nichts Näheres dokumentiert („any URL that is accessible by the app“) | **ungeprüft** | developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/ |

Eine Instanz, die nur über `http://<IP>` erreichbar ist, scheidet bei Microsoft und Google aus —
vorher HTTPS einschalten (`scripts/enable-tls.sh`, `docs/HTTPS.de.md`).

### Einstellungen je Anbieter (nach Dokumentation, ungeprüft)

> Die Adressen dieser Tabelle sind die allgemein dokumentierten Endpunkte der Anbieter; für diese
> Anleitung wurden nur die Regeln zu Rückruf-Adresse und Erneuerungstoken nachgelesen (Quellen oben).
> Vor dem Eintragen beim Anbieter nachsehen.

| | Microsoft Entra ID | Google | Atlassian |
|---|---|---|---|
| Autorisierungs-Adresse | `https://login.microsoftonline.com/<Mandant>/oauth2/v2.0/authorize` | `https://accounts.google.com/o/oauth2/v2/auth` | `https://auth.atlassian.com/authorize` |
| Token-Adresse | `https://login.microsoftonline.com/<Mandant>/oauth2/v2.0/token` | `https://oauth2.googleapis.com/token` | `https://auth.atlassian.com/oauth/token` |
| Scope | `openid profile offline_access` + die der Schnittstelle (z. B. `Mail.Read`) | `openid email` + die der Schnittstelle | die der Schnittstelle + `offline_access` |
| Zusatzparameter der Autorisierung | — | `{ "access_type": "offline", "prompt": "consent" }` | `{ "audience": "api.atlassian.com", "prompt": "consent" }` |
| Erneuerungstoken | nur mit `offline_access` | nur mit `access_type=offline` (neu nur mit `prompt=consent`) | nur mit `offline_access`; rotiert, Nachfrist 10 Minuten |
| Widerrufs-Adresse | in der gelesenen Dokumentation nicht genannt — leer lassen | `https://oauth2.googleapis.com/revoke` (nicht wörtlich gelesen) | nicht genannt — leer lassen |
| Konto angezeigt | ja (`id_token`) | ja (`id_token`) | nein — „Konto unbekannt“ (kein `id_token`) |

Die Basis-Adresse des Connectors ist die der Schnittstelle (`https://graph.microsoft.com/v1.0`,
`https://api.atlassian.com/ex/jira/<cloudId>` …), nicht die des Anmeldedienstes.

## In Morfira

1. **REST-API anlegen**, Anmeldeart „OAuth2 mit verbundenem Konto“, Felder ausfüllen. In
   Autorisierungs-Adresse, Client-Kennung, Scope und Zusatzparametern sind nur `${app.…}`-Platzhalter
   erlaubt — sie landen im Browser. In **allen Adressen** stehen Schema, Host und Port wörtlich;
   Platzhalter nur im Pfad (`https://login.microsoftonline.com/${app.TENANT}/oauth2/v2.0/token`). Das
   Client-Geheimnis nur als `${secret:db:…}`. Die **Widerrufs-Adresse muss auf demselben Host liegen wie
   die Token-Adresse** (dorthin gehen beim Trennen Erneuerungstoken und Geheimnis). Morfira hält beim
   Verbinden Token-Adresse, Client-Kennung, Widerrufs-Adresse und den **Verweis** auf das Geheimnis fest;
   wer Token-Adresse, Client-Kennung oder Geheimnis-Verweis ändert, muss neu verbinden. Schickt der Anbieter beim Rückruf `iss` (RFC 9207 —
   Keycloak tut es, beobachtet; ob Microsoft, Google und Atlassian es tun, ist hier nicht geprüft),
   lohnt der **erwartete Aussteller**: Dann nimmt Morfira nur Rückrufe dieses Ausstellers an. Ohne
   Deklaration muss ein mitgeschicktes `iss` auf demselben Host liegen wie die Autorisierungs-Adresse
   (bei Google, Microsoft und Keycloak ist das so); liegt es bei Ihrem Anbieter woanders, den
   Aussteller eintragen.
2. **Speichern.** In der Liste erscheint unter dem Connector „Noch kein Konto verbunden“ und die
   Rückruf-Adresse.
3. **Verbinden** klicken. Morfira fragt vorher, zu welchem Anbieter es geht, wo der Code eingelöst und
   wohin beim Trennen widerrufen wird und welcher Aussteller erwartet ist — nur weiter, wenn alles
   stimmt. Beim Anbieter anmelden und zustimmen. Sie landen auf
   „Konto verbinden“ —
   „Verbunden als …“ oder eine Meldung, woran es lag. Abschließen kann nur, wer begonnen hat; die
   Anmeldung gilt zehn Minuten.
4. **Einschalten** (importierte Connectoren dieser Art kommen immer ausgeschaltet an) und mit **Testen**
   prüfen.

Die Liste zeigt danach: verbunden als …, seit …, durch …. Wer wann verbunden und getrennt hat, steht
im Audit-Log.

## Wenn es hakt

| Meldung | Ursache, Abhilfe |
|---|---|
| Der Anbieter zeigt einen Fehler zur Rückruf-Adresse (Microsoft `AADSTS50011`, Google `redirect_uri_mismatch`) | Die eingetragene Rückruf-Adresse weicht ab — genau die aus der Liste kopieren. Kommt sie mit falschem Host, ist `FRONTEND_URL` der Instanz falsch. |
| „Der Code konnte nicht eingelöst werden … invalid_grant“ | Rückruf-Adresse stimmt nicht genau, der Code war schon benutzt, oder die Anmeldung dauerte zu lange. Erneut verbinden. |
| „Diese Anmeldung ist abgelaufen“ / „… unbekannt“ / „… schon abgeschlossen“ | Erneut auf „Verbinden“ klicken. |
| „Der Rückruf kam über die Adresse eines anderen Connectors“ | Beim Anbieter ist die Rückruf-Adresse eines anderen Connectors eingetragen — die des richtigen eintragen. |
| „… keinen Aussteller genannt“ / „… anderen Aussteller“ | Der erwartete Aussteller passt nicht zum Anbieter — prüfen; schickt der Anbieter kein `iss`, das Feld leer lassen. |
| „… hat ein anderer Benutzer begonnen“ | Abschließen kann nur der Admin, der begonnen hat. |
| „Neu verbinden nötig: Der Anbieter hat die Verbindung beendet“ | Widerrufen, abgelaufen, Passwort geändert oder Sitzung beim Anbieter beendet. „Neu verbinden“. Morfira fragt die Token-Adresse bis dahin nicht mehr. |
| „… keinen Erneuerungstoken geliefert“ | Scope `offline_access` bzw. `access_type=offline` fehlt (Tabelle oben). Ergänzen, neu verbinden. |
| „Token-Adresse oder Client-Kennung wurden seit dem Verbinden geändert“ | Absicht? Dann neu verbinden. Der Erneuerungstoken geht nie an eine andere Adresse als die beim Verbinden. |
| Betriebs-Check „Verbundene Konten der REST-APIs“ offen | Eine aktive REST-API dieser Art ist nicht (mehr) verbunden — der Punkt führt zur Liste. |

## Trennen

„Trennen“ löscht den Erneuerungstoken in Morfira und verwirft den Zugriffstoken. War beim
**Verbinden** eine Widerrufs-Adresse eingetragen, widerruft Morfira den Token dort auch beim Anbieter;
sonst (und wenn der Widerruf scheitert) die Berechtigung beim Anbieter von Hand entziehen. Morfira
widerruft **nur an der Adresse, die beim Verbinden galt**: Eine danach geänderte Widerrufs-Adresse gilt
erst nach „Neu verbinden“ — die Liste sagt das. Ebenso widerruft Morfira den alten Token beim **Neu
verbinden**, beim **Löschen** des Connectors und beim Wechsel auf eine andere Anmeldeart. Gelingt der
Widerruf nicht (Anbieter antwortet nicht binnen 5 Sekunden, lehnt ab, oder es ist keine
Widerrufs-Adresse eingetragen), sagt Morfira es: Der Zugang ist dann beim Anbieter noch gültig — dort
entziehen.

## Sicherung und Umzug

Der Erneuerungstoken liegt verschlüsselt in der Datenbank (`SECRETS_KEY`) und ist Teil jeder
Sicherung — ohne den Schlüssel aus der `.env` ist er wertlos. In einem App-Export reist er **nie**;
nach einem Import muss ein Admin neu verbinden. Beim **Zurückholen einer App-Fassung**, beim
Zurücknehmen eines Bau-Laufs und beim Werkszustand bleibt die Verbindung bestehen, wenn der Connector
gleichen Namens danach zur beim Verbinden festgehaltenen Bindung passt (Token-Adresse, Client-Kennung,
Geheimnis-Verweis); sonst endet sie (mit Widerruf, wenn eine Widerrufs-Adresse festgehalten war). Die
Meldung nach dem Zurückholen nennt beendete und erhaltene Konten.
