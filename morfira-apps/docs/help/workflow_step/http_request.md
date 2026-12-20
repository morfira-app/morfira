# HTTP-Anfrage (`http_request`)

> Ausgehender HTTP-Call (token-aufgelöst, SSRF-geschützt); Antwort → `${vars.resultKey}`.

## Überblick

Ruft eine externe API. URL/Header/Body sind token-aufgelöst. **Gleiche Fähigkeiten wie der Aktions-Schritt** — beide laufen durch dieselbe Implementierung: strukturierter JSON-Body, Datei-Upload, `${secret:…}` in Kopfzeilen, `expectOk` und der HTTP-Connector.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `method` | `method` | Auswahl | – | `GET` | `GET` `POST` `PUT` `PATCH` `DELETE`. |
| `url` | `url` | string | ja | – | Ziel-URL (SSRF-geprüft). |
| `headers` | `headers` | Objekt<string> | – | – | HTTP-Header. |
| `body` | `body` | string | – | – | Request-Body. |
| `responseAs` | `responseAs` | string | – | `auto` | Gestalt der Antwort: `auto` · `text` · `json` · `base64` (Datei-Hülle). |
| `httpConnectorId` | `httpConnectorId` | number | – | – | HTTP-Connector; `url` ist dann der **Pfad** an dessen Basis-Adresse. |
| `expectOk` | `expectOk` | boolean | – | `false` | Eine 4xx/5xx-Antwort als Fehler werten. |
| `bodyJson` | `bodyJson` | object | – | – | Strukturierter JSON-Body (String-Blätter token-aufgelöst, sicher serialisiert). Sonderformen als Wert: `{"$fromJson": "…"}` (Text als JSON-Struktur) und `{"$ifSet": "…"}` (Text) — beide lassen den Schlüssel weg, wenn der Wert leer ist oder fehlt. |
| `multipart` | `multipart` | object | – | – | `multipart/form-data`: `{ fileField, filename, fileContent, fields? }`. |
| `targetAppId` | `targetAppId` | number | – | – | App für Connector und Geheimnisse; ohne Angabe nur die instanzweiten. |
| `paginate` | `paginate` | object | – | – | Blättern: `{ mode, itemsPath?, nextPath?, cursorParam?, pageParam?, offsetParam?, limitParam?, limit?, startPage?, maxPages }`. `mode`: `page` · `offset` · `cursor` · `link` (Link-Kopfzeile) · `nextUrl` (vollständige nächste Adresse im Body unter `nextPath`, z. B. `@odata.nextLink`). |
| `resultKey` | `resultKey` | string | – | – | Antwort hier ablegen. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Ein verlinktes PDF holen und lesen

```json
{ "type": "http_request", "method": "GET", "url": "${vars.belegUrl}", "responseAs": "base64", "resultKey": "antwort" }
```

### Beispiel 2: Status melden

```json
{ "type": "http_request", "method": "POST", "url": "https://api.example/status", "body": "ok" }
```

## Tipps & Stolperfallen

- Mit `paginate` holt der Schritt **alle** Seiten und legt die Elemente als ein Zeilen-Array ab. Wird `maxPages` erreicht, **scheitert** er — ein Lauf, der stillschweigend nur die ersten 2.000 von 5.000 Datensätzen übergibt, ist schlimmer als einer, der abbricht.
- Microsoft Graph und OData nennen die nächste Seite als Adresse im Body: `paginate: { "mode": "nextUrl", "itemsPath": "value", "nextPath": "@odata.nextLink", "maxPages": 50 }`. Ein Schlüssel mit Punkt wird wörtlich gefunden. Bei `link` und `nextUrl` diktiert die Gegenstelle die Adresse — sie muss auf dem **Ursprung der ersten Anfrage** bleiben, sonst bricht der Schritt ab, damit die Anmeldung nicht an einen fremden Host reist. Meldet sich der Connector mit einem Schlüssel als Query-Parameter an (`auth.kind: query`), hängt der Schritt ihn an jede Folgeseite wieder an; nennt die Gegenstelle ihn schon selbst, wird er nicht verdoppelt. Im Probelauf und in jeder Meldung steht der Schlüssel als `***`.
- Antwortet die Gegenstelle mit **429** (oder **503** bei GET) und nennt `Retry-After`, wartet der Schritt und wiederholt — höchstens dreimal und insgesamt höchstens 60 Sekunden je Schritt. Verlangt sie mehr, kommt die Antwort sofort zurück (mit `expectOk` scheitert der Schritt und nennt die verlangte Wartezeit). Ohne `Retry-After` wird nicht wiederholt.
- Ein Connector mit **OAuth2 (Client Credentials)** holt seinen Zugriffstoken selbst, hält ihn im Server und erneuert ihn vor Ablauf; vor jeder Seite gilt der aktuelle Token. Lehnt die Schnittstelle einen Token aus dem Speicher mit 401 ab, wird er verworfen und die Anfrage einmal mit frischem wiederholt; lehnt sie auch einen frisch geholten ab, liegt es an Rolle oder Scope — dann wird nicht wiederholt. Im Schritt ist dafür nichts einzustellen. Dasselbe gilt für einen Connector mit **OAuth2 mit verbundenem Konto** (Authorization Code): Er erneuert über das Konto, das ein Admin in der Verwaltung verbunden hat. Ist keins verbunden oder hat der Anbieter die Verbindung beendet, scheitert der Schritt vor jedem Abruf mit `no account is connected` bzw. `must be connected again` — verbinden kann nur ein Mensch im Browser, nie der Schritt.
- Über einen **HTTP-Connector** liegen Basis-Adresse, Standard-Kopfzeilen und Anmeldung an **einer** Stelle statt in jedem Schritt — und seine Host-Freigabe (`allowPrivateHosts`) ist der einzige feingranulare Weg zu einer Intranet-Adresse, ohne den globalen Schalter zu ziehen.
- Ohne `expectOk` gilt auch eine `500`-Antwort als Erfolg und der Lauf geht weiter.
- Mit `responseAs: "base64"` kommt die Antwort als `{ base64, mimeType, filename }` unter `${vars.<resultKey>}.body` — dieselbe Gestalt wie bei `load_resource`. Ein nachgeschaltetes `parse_file`/`ocr_extract`/`ai_vision_extract` liest sie direkt über den Pfad `<resultKey>.body`.

## Verwandte Elemente

- send_email – E-Mail
- notify – In-App
