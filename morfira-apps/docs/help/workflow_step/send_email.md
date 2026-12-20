# E-Mail senden (`send_email`)

> Versendet eine E-Mail (env-gegateter SMTP-Transport; alle Felder token-aufgelöst) — auf Wunsch mit Anhängen.

## Überblick

Wie der Action-Step. `html: true` für HTML-Body; eingesetzte Token-Werte werden dann maskiert. Die Anmeldung am Mail-Server (Passwort oder OAuth2/`XOAUTH2`) stellt der Betreiber ein; ein gescheiterter Token-Abruf meldet sich mit `send_email: SMTP OAuth2 —`, eine abgelehnte Anmeldung mit `SMTP login rejected`, eine nicht zustande gekommene (kein TLS, kein `AUTH XOAUTH2`) mit `SMTP sign-in not possible`, eine gescheiterte Verbindung (Zertifikat, Erreichbarkeit) mit `SMTP connection to … failed`.

**Anhänge** (`attachments`, höchstens 10, zusammen bis 20 MB): `var` nimmt eine Datei-Hülle `{ base64, mimeType, filename }` aus den Variablen — das PDF aus `render_report`, eine Datei aus `load_resource` oder ein `http_request` mit `responseAs: base64`; `resource` lädt eine gespeicherte Datei (`resourceId`, token-aufgelöst) aus der App `targetAppId` des Schritts. Ohne `targetAppId` ist ein `resource`-Anhang ein Fehler. Einen Export „dieses Laufs“ wie in der Aktion gibt es im Workflow nicht.

**Versandnachweis:** `resultKey` erhält `{ messageId, to, sentAt, attachments }`.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `to` | `to` | string | ja | – | Empfänger. |
| `subject` | `subject` | string | ja | – | Betreff. |
| `body` | `body` | string | ja | – | Inhalt. |
| `html` | `html` | boolean | – | `false` | Body als HTML. |
| `attachments` | `attachments` | object | – | – | Liste von `{ source: "var" \| "resource", sourceKey?, resourceId?, filename? }`. |
| `targetAppId` | `targetAppId` | number | – | – | App, aus der `resource`-Anhänge stammen. |
| `resultKey` | `resultKey` | string | – | – | Erhält den Versandnachweis `{ messageId, to, sentAt, attachments }`. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Eskalation

```json
{ "type": "send_email", "to": "lead@firma.de", "subject": "Eskalation", "body": "Bitte prüfen." }
```

### Beispiel 2: Gerenderten Bericht versenden

Nach `render_report` mit `resultKey: "pdf"`:

```json
{ "type": "send_email", "to": "${vars.email}", "subject": "Monatsbericht", "body": "Anbei.", "attachments": [{ "source": "var", "sourceKey": "pdf" }], "resultKey": "versand" }
```

## Verwandte Elemente

- notify – In-App
- render_report – PDF erzeugen
- save_resource – Datei ablegen
