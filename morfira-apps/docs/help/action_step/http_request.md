# HTTP-Request (`http_request`)

> Ausgehender HTTP-Call (token-aufgelöst, SSRF-geschützt); Antwort als Hülle `{ status, ok, headers, body }` → `${vars.resultKey}` — das JSON der Gegenstelle liegt unter `.body`.

## Überblick

Ruft eine externe API. URL/Header/Body sind token-aufgelöst. Optional `multipart` für Datei-Uploads (eine Datei + Felder). Mit `expectOk` scheitert der Step bei 4xx/5xx, statt den Fehler zu verschlucken.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `method` | `method` | Auswahl | – | `GET` | `GET` `POST` `PUT` `PATCH` `DELETE`. |
| `url` | `url` | string | ja | – | Ziel-URL (token-aufgelöst, SSRF-geprüft). |
| `headers` | `headers` | Objekt<string> | – | – | HTTP-Header. |
| `body` | `body` | string | – | – | Request-Body als **String** (Token textuell ersetzt). Für JSON mit freien Textwerten `bodyJson` bevorzugen. |
| `bodyJson` | `bodyJson` | Objekt | – | – | **Strukturierter JSON-Body**: String-Blätter (auch Schlüssel) werden token-aufgelöst und dann sicher `JSON.stringify`-t — Anführungszeichen/Zeilenumbrüche im Wert brechen den Body nicht (anders als `body`). Zahlen/Booleans bleiben literal. Setzt `body` außer Kraft; Content-Type json. Zwei Sonderformen als Wert: `{"$fromJson": "${params.x}"}` setzt den Text als JSON-Struktur ein, `{"$ifSet": "${params.x}"}` als Text — beide lassen den Schlüssel **weg**, wenn der Wert leer ist oder fehlt. |
| `multipart` | `multipart` | Objekt | – | – | Datei-Upload `{ fileField, filename, fileContent, fields? }` statt `body`. |
| `responseAs` | `responseAs` | string | – | `auto` | Gestalt der Antwort: `auto` · `text` · `json` · `base64` (Datei-Hülle). |
| `httpConnectorId` | `httpConnectorId` | number | – | – | HTTP-Connector; `url` ist dann der **Pfad** an dessen Basis-Adresse. |
| `expectOk` | `expectOk` | boolean | – | `false` | Eine 4xx/5xx-Antwort als Fehler werten. |
| `paginate` | `paginate` | object | – | – | Blättern: `{ mode, itemsPath?, nextPath?, cursorParam?, pageParam?, offsetParam?, limitParam?, limit?, startPage?, maxPages }`. `mode`: `page` · `offset` · `cursor` · `link` (Link-Kopfzeile) · `nextUrl` (vollständige nächste Adresse im Body unter `nextPath`, z. B. `@odata.nextLink`). |
| `resultKey` | `resultKey` | string | – | – | Antwort hier ablegen — als Hülle: `${vars.<key>.status}`, `.ok`, `.headers` und das JSON der Gegenstelle unter `.body` (z. B. `${vars.<key>.body.items.0.title}`). Ein Pfad ohne `.body` findet nie etwas. |
| `expectOk` | `expectOk` | boolean | – | `false` | Bei 4xx/5xx scheitern (Fehler sichtbar machen). |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Ein verlinktes PDF holen und lesen

```json
{ "type": "http_request", "method": "GET", "url": "${vars.belegUrl}", "responseAs": "base64", "resultKey": "antwort" }
```

### Beispiel 2: Webhook posten

```json
{ "type": "http_request", "method": "POST", "url": "https://api.example/hook", "headers": { "Content-Type": "application/json" }, "body": "{\"id\": ${vars.id}}", "expectOk": true }
```

## Tipps & Stolperfallen

- Mit `paginate` holt der Schritt **alle** Seiten und legt die Elemente als ein Zeilen-Array ab. Wird `maxPages` erreicht, **scheitert** er — ein Lauf, der stillschweigend nur die ersten 2.000 von 5.000 Datensätzen übergibt, ist schlimmer als einer, der abbricht.
- Microsoft Graph und OData nennen die nächste Seite als Adresse im Body: `paginate: { "mode": "nextUrl", "itemsPath": "value", "nextPath": "@odata.nextLink", "maxPages": 50 }`. Ein Schlüssel mit Punkt wird wörtlich gefunden. Bei `link` und `nextUrl` diktiert die Gegenstelle die Adresse — sie muss auf dem **Ursprung der ersten Anfrage** bleiben, sonst bricht der Schritt ab, damit die Anmeldung nicht an einen fremden Host reist. Meldet sich der Connector mit einem Schlüssel als Query-Parameter an (`auth.kind: query`), hängt der Schritt ihn an jede Folgeseite wieder an; nennt die Gegenstelle ihn schon selbst, wird er nicht verdoppelt. Im Probelauf und in jeder Meldung steht der Schlüssel als `***`.
- Antwortet die Gegenstelle mit **429** (oder **503** bei GET) und nennt `Retry-After`, wartet der Schritt und wiederholt — höchstens dreimal und insgesamt höchstens 10 Sekunden (eine Aktion hält eine Datenbank-Transaktion offen). Verlangt sie mehr, kommt die Antwort sofort zurück (mit `expectOk` scheitert der Schritt und nennt die verlangte Wartezeit). Ohne `Retry-After` wird nicht wiederholt.
- Ein Connector mit **OAuth2 (Client Credentials)** holt seinen Zugriffstoken selbst, hält ihn im Server und erneuert ihn vor Ablauf; vor jeder Seite gilt der aktuelle Token. Lehnt die Schnittstelle einen Token aus dem Speicher mit 401 ab, wird er verworfen und die Anfrage einmal mit frischem wiederholt; lehnt sie auch einen frisch geholten ab, liegt es an Rolle oder Scope — dann wird nicht wiederholt. Im Schritt ist dafür nichts einzustellen. Dasselbe gilt für einen Connector mit **OAuth2 mit verbundenem Konto** (Authorization Code): Er erneuert über das Konto, das ein Admin in der Verwaltung verbunden hat. Ist keins verbunden oder hat der Anbieter die Verbindung beendet, scheitert der Schritt vor jedem Abruf mit `no account is connected` bzw. `must be connected again` — verbinden kann nur ein Mensch im Browser, nie der Schritt.
- Über einen **HTTP-Connector** liegen Basis-Adresse, Standard-Kopfzeilen und Anmeldung an **einer** Stelle statt in jedem Schritt — und seine Host-Freigabe (`allowPrivateHosts`) ist der einzige feingranulare Weg zu einer Intranet-Adresse, ohne den globalen Schalter zu ziehen.
- Ohne `expectOk` gilt auch eine `500`-Antwort als Erfolg und der Lauf geht weiter.
- **Eigener Fehlerzweig für „nicht erreichbar":** `onError: "skip"` setzen und danach `${vars.<resultKey>.ok}` prüfen. Antwortet die Gegenstelle mit Fehlerstatus, ist `ok` `false`; kommt gar keine Antwort (Zeitüberschreitung, DNS, Verbindung abgelehnt), legt der übersprungene Schritt `{ ok: false, error }` ab — `${vars.<resultKey>.error}` nennt Ziel und Grund, z. B. „musicbrainz.org nicht erreichbar: Zeitüberschreitung beim Verbindungsaufbau (ETIMEDOUT)". Mit `onError: "abort"` (Vorgabe) bricht der Lauf bei einem Netzfehler ab und der Fehlerzweig wird nie erreicht.
- Mit `responseAs: "base64"` kommt die Antwort als `{ base64, mimeType, filename }` unter `${vars.<resultKey>}.body` — dieselbe Gestalt wie bei `load_resource`. Ein nachgeschaltetes `parse_file`/`ocr_extract`/`ai_vision_extract` liest sie direkt über den Pfad `<resultKey>.body`.
- Geheimnisse nicht im Klartext — über `${app.KEY}`/Secrets referenzieren.

## Verwandte Elemente

- send_email – E-Mail
- save_resource – Antwort als Datei sichern
