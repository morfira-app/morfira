# Connector-Operation (`connector_call`)

> Ruft eine benannte **Operation** eines HTTP-Connectors auf (z. B. „Vorgang anlegen“ bei Jira, „Termine lesen“ bei Microsoft Graph); das Ergebnis — Zeilen oder Antwort — landet unter `${vars.resultKey}`.

## Überblick

Ein HTTP-Connector kann neben Adresse und Anmeldung **Operationen** tragen: je ein Aufruf als Daten — Pfad, Methode, typisierte Parameter, Body-Vorlage, wo die Zeilen in der Antwort liegen und wo die Gegenstelle ihre Fehlermeldung ablegt. Angelegt werden sie in der Verwaltung des Connectors (Abschnitt „Operationen“, mit Probelauf). Der Schritt nennt nur Connector, Operation und die **Werte** der Parameter; alles andere kommt aus der Operation.

Gesendet wird über denselben Weg wie `http_request`: Schutz vor internen Zielen, Größengrenze, Anmeldung (auch OAuth2), `Retry-After`, Blättern und das Tilgen von Geheimnissen gelten unverändert. **Eine Antwort außerhalb von 2xx ist immer ein Fehler.** Die Fehlermeldung nennt Connector, Operation und Status — nie den Text der Gegenstelle. Den sehen nur Admins: in der Lauf-Ansicht der Verwaltung, im Probelauf und in der Meldung an einen Admin, der den Lauf selbst auslöste (auch bei einem Workflow, den ein Anwender gestartet hat). In Variablen landet er nie.

**Ergebnis:** Hat die Operation einen Ergebnis-Pfad (oder blättert sie), liegt unter `${vars.resultKey}` direkt die Liste der Zeilen — beim Blättern alle Seiten zusammen. Mit „Ergebnis aus Kopfzeile“ (`resultHeader`, etwa `location` nach einem `201` ohne Körper) der Wert dieser Kopfzeile — oder, mit „letzter Abschnitt der Adresse“ (`resultHeaderPart: "lastSegment"`), nur die Kennung am Ende der Adresse, dekodiert (`…/users/4f2a` → `4f2a`). Sonst der Körper der Antwort (bei `204`/`202` ohne Körper ein leerer Text). Anders als bei `http_request` gibt es keine Hülle `{ status, ok, body }` — auch kein `ok`.

## Voraussetzungen & Grenzen

- Werte sind Token-Vorlagen (`${vars.id}`, `${params.titel}`). Eine Vorlage, die **genau ein** Token ist, liefert den Wert mit seinem Typ — eine Liste bleibt eine Liste, eine Zahl eine Zahl.
- Ein Wert, der leer bleibt (auch nur Leerzeichen) oder dessen Token nicht auflöst, gilt als **nicht angegeben**: Ist der Parameter optional, entfällt sein Schlüssel (in Query, Kopfzeile und Body — auch ein ganzes Teilobjekt, dessen Werte alle fehlen); ist er Pflicht, scheitert der Schritt mit dem Namen des Parameters. Ein Platzhaltertext reist nie zur Gegenstelle.
- Ein Wert, der wie ein Platzhalter aussieht (`${secret:…}` aus einem Formular), bleibt Text — er wird nicht aufgelöst.
- Speichern und Einschalten scheitern, wenn der Connector fehlt (oder für die App nicht freigegeben ist), die Operation am Connector nicht existiert, ein Pflicht-Parameter keinen Wert hat oder der Schritt einen Parameter setzt, den die Operation nicht kennt oder fest vorgibt — ein solcher Wert ginge sonst still verloren. Ein ausgeschalteter Connector ist nur ein Hinweis. Am Connector lässt sich eine Operation oder ein Parameter, den ein Schritt (auch ein ausgeschalteter) noch nennt, nicht entfernen oder umbenennen, und ein neuer Pflicht-Parameter braucht dann eine Vorbelegung.
- Das Zurückholen einer älteren Fassung, die Rücknahme eines Bau-Laufs und der Werkszustand gelingen immer — fehlt danach ein Connector oder eine Operation, zeigt das Probleme-Panel den Schritt, und der Lauf scheitert mit klarer Meldung. Nur der Import eines Bündels lehnt so etwas ab.
- In einem Makro-Schritt-Typ steht `connector_call` nicht: Ein Makro gehört der ganzen Instanz, ein Connector einer App.
- Eine **lesende** Operation (`effect: read`) kann auch **Datenquelle** eines Elements sein: REST-Quelle mit Connector, dann „Operation“ wählen und die Werte eintragen (`{ "type": "api", "httpConnectorId": 7, "operation": "termine", "params": { "raum": "${params.raum}" } }`). Schreibende Operationen bietet die Datenquelle nicht an; eine, die nachträglich auf „schreibt“ geändert wird, lehnt sie beim Speichern und bei jedem Abruf ab. Ein „lesendes“ `POST` (etwa eine Suche) sendet die Datenquelle nur, wenn ein Mensch an der Operation bestätigt hat, dass es nur liest (`readConfirmed`) — eine Seite sendet es bei jedem Aufruf, ohne dass jemand klickt.
- Operationen lassen sich **aus einer API-Beschreibung** (OpenAPI/Swagger, JSON oder YAML, bis 16 MB) übernehmen: „Aus API-Beschreibung übernehmen“ im Abschnitt „Operationen“ des Connectors — der Server liest sie, man sucht mit englischen Stichworten, wählt einen Treffer und prüft den Vorschlag. Die Wirkung ist dort aus der Methode abgeleitet und muss bestätigt werden; Pflichtfelder im Körper und Pflicht-Kopfzeilen übernimmt der Vorschlag nicht ungeprüft.
- **Beim Bauen einer Operation — Vorlagen:** Eine Query- oder Body-Vorlage mit Text daneben (`project = ABC AND text ~ ${param.q}`) braucht für Text und Listen einen Kodierer: **JQL- oder OData-Zeichenkette**. „Roh“ setzt den Wert unverändert ein — ein Wert kann so die Abfrage umschreiben (`… OR project = X`); nur für Werte, die nie von Nutzern kommen. Ein JSON-Parameter steht nie mit Text in einer Vorlage, nur allein als ganzer Wert eines Body-Felds.
- **Eine Vorlage mit genau einem optionalen Parameter entfällt ganz, wenn er leer ist — mitsamt ihrem festen Text.** Aus `project = ABC AND text ~ ${param.q}` ohne Suchbegriff wird eine Suche über alles. Der Editor und der Probelauf zeigen diese Folge an. Gehört eine feste Bedingung immer dazu, machen Sie den Parameter zur Pflicht (oder geben ihm eine Vorbelegung) oder geben Sie der Bedingung eine eigene Vorlage. Mehrere Parameter in einer Vorlage müssen ohnehin alle belegt sein.
- Ohne `targetAppId` sieht der Schritt nur instanzweite Connectoren; mit Ziel-App die der App und die für sie freigegebenen.
- **Aufsicht (ADR 0446):** Führt ein Assistent oder ein fremder Agent die Aktion aus, fragt er nur dann **nicht** nach, wenn jeder `connector_call` darin nachweislich nur liest: Operation mit Wirkung „liest“, Methode `GET` — oder `POST`, das ein Mensch an der Operation als lesend bestätigt hat —, ohne Methoden-Überschreiber (auch nicht in den Standard-Kopfzeilen des Connectors), an einem eingeschalteten Connector — entschieden am Connector, wie er im Moment des Aufrufs ist, auch durch `try`, `for_each` und `invoke_action` hindurch. Schreibt oder löscht die Operation, liest sie per unbestätigtem `POST` oder lässt sie sich nicht bestimmen, braucht die Aktion die Zustimmung eines Menschen. Wurde eine Operation nach der Bewertung auf „schreibt“ gestellt, sendet der Schritt nichts. Jeder Aufruf steht im Protokoll der Connector-Aufrufe (ohne Werte und Antworten).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `targetAppId` | `targetAppId` | number | – | – | App, deren Connectoren und Geheimnisse gelten. Ohne: nur instanzweite. |
| `httpConnectorId` | `httpConnectorId` | number | ja | – | Der HTTP-Connector. Im Bündel reist er per Name. |
| `operation` | `operation` | string | ja | – | Schlüssel der Operation am Connector (`vorgang_anlegen`). |
| `params` | `params` | Objekt<string> | – | – | Werte der Parameter: Schlüssel → Token-Vorlage. Feste Parameter der Operation lassen sich nicht überschreiben. |
| `resultKey` | `resultKey` | string | – | – | Zeilen (mit Ergebnis-Pfad) bzw. Antwort-Körper hier ablegen. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Termine eines Postfachs lesen (Graph, blättert selbst)

```json
{ "type": "connector_call", "targetAppId": 3, "httpConnectorId": 4, "operation": "termine_lesen", "params": { "postfach": "info@firma.de", "von": "${sys.TODAY}", "bis": "${sys.TODAY+7}" }, "resultKey": "termine" }
```

### Beispiel 2: Vorgang anlegen (Jira) — Labels als Liste

```json
{ "type": "connector_call", "targetAppId": 3, "httpConnectorId": 2, "operation": "vorgang_anlegen", "params": { "projekt": "10000", "typ": "10001", "titel": "${params.titel}", "labels": "${vars.labels}" }, "resultKey": "ticket" }
```

Danach steht der neue Schlüssel unter `${vars.ticket.key}`.

## Tipps & Stolperfallen

- Ob eine Operation passt, zeigt der **Probelauf** in der Verwaltung des Connectors: Lesende Operationen werden gesendet, schreibende und löschende zeigen nur die gebaute Anfrage.
- Ein Fehlerzweig im Workflow: `onError: "skip"` überspringt den Schritt, **legt aber keine Variable an** — unter `${vars.<resultKey>}` steht dann nichts (auch kein `error`). Wer weiterarbeiten will, prüft mit einer Bedingung, ob `${vars.<resultKey>}` leer ist; den Grund findet ein Admin am Lauf. Einen Umschlag mit Fehler gibt es nur im Aktions-Schritt.
- Mehrschritt-Abläufe (Jira-Status nach Namen wechseln: Übergänge lesen, dann wechseln) sind zwei Schritte — eine Operation ist genau ein Aufruf.
- Dateien als Parameter (Jira-Anhang, Graph-Anhang) kennt eine Operation noch nicht — dafür bleibt `http_request` mit `multipart` bzw. `${vars.datei.base64}`.

## Verwandte Elemente

- http_request – freier Aufruf ohne Operation
- for_each – je Zeile eine Aktion
- upsert_record – Zeilen in eine Tabelle übernehmen
