# E-Mail senden (`send_email`)

> Versendet eine E-Mail über den (env-gegateten) SMTP-Transport — auf Wunsch mit Anhängen.

## Überblick

Alle Felder sind token-aufgelöst. `html: true` interpretiert den Body als HTML, sonst als Plaintext; im HTML-Modus werden eingesetzte Token-Werte maskiert — sie erscheinen als Text, nie als Markup. Erfordert eine konfigurierte SMTP-Verbindung; der Server meldet sich mit Passwort oder per OAuth2 (`XOAUTH2`, etwa für Microsoft 365) an — das stellt der Betreiber ein, nicht der Schritt. Mit OAuth2 geht der Token nur über TLS hinaus, und ohne Anmeldung wird nicht gesendet. Scheitert schon der Token-Abruf, beginnt die Meldung mit `send_email: SMTP OAuth2 —`; lehnt der Mail-Server die Anmeldung ab, mit `SMTP login rejected`; kommt sie gar nicht zustande (kein TLS, kein `AUTH XOAUTH2` am Server), mit `SMTP sign-in not possible`; kommt schon die Verbindung nicht zustande (Zertifikat nicht vertraut, Server nicht erreichbar — bei jeder Anmeldeart), mit `SMTP connection to … failed`.

**Anhänge** (`attachments`, höchstens 10, zusammen bis 20 MB) kommen aus drei Quellen: `artifact` ist ein Export **dieses Laufs** (`render_report`, `pdf_export`, `excel_export`; ohne `artifactIndex` der zuletzt erzeugte), `resource` eine gespeicherte Datei der App (`resourceId`, token-aufgelöst — etwa aus `save_resource` oder dem Eingang), `var` eine Datei-Hülle `{ base64, mimeType, filename }` aus den Variablen (`load_resource`, `http_request` mit `responseAs: base64`). `filename` je Anhang überschreibt den Namen der Quelle. Fehlt eine Quelle, scheitert der Schritt mit Meldung — es geht keine Mail ohne den Anhang hinaus. Der Probelauf liest die Anhänge, versendet aber nicht.

**Versandnachweis:** `resultKey` erhält `{ messageId, to, sentAt, attachments }` — zum Ablegen am Datensatz (etwa bei einer Rechnung: wann ging sie an wen). Auch der Probelauf liefert ihn, mit der Nachrichten-ID `<probelauf@morfira.invalid>` — so lässt sich das Ablegen am Datensatz mitprüfen.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `to` | `to` | string | ja | – | Empfänger (token-aufgelöst). |
| `subject` | `subject` | string | ja | – | Betreff. |
| `body` | `body` | string | ja | – | Inhalt (Text oder HTML). |
| `html` | `html` | boolean | – | `false` | Body als HTML interpretieren. |
| `attachments` | `attachments` | object | – | – | Liste von `{ source: "artifact" \| "resource" \| "var", artifactIndex?, resourceId?, sourceKey?, filename? }`. |
| `resultKey` | `resultKey` | string | – | – | Erhält den Versandnachweis `{ messageId, to, sentAt, attachments }`. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Bestätigung

```json
{ "type": "send_email", "to": "${vars.email}", "subject": "Eingang bestätigt", "body": "Danke, ${vars.name}!" }
```

### Beispiel 2: Rechnung als PDF versenden

Nach einem `render_report`-Schritt; der Nachweis landet in `${vars.versand}`:

```json
{ "type": "send_email", "to": "${vars.kunde.email}", "subject": "Rechnung ${vars.nr}", "body": "Guten Tag, anbei Ihre Rechnung.", "attachments": [{ "source": "artifact", "filename": "Rechnung-${vars.nr}.pdf" }], "resultKey": "versand" }
```

## Verwandte Elemente

- notify – In-App-Benachrichtigung
- render_report – PDF als Anhang erzeugen
- save_resource – Datei dauerhaft ablegen
