# Benachrichtigen (`notify`)

> Persistiert eine Benachrichtigung unter einer Ziel-App und pusht sie per SSE.

## Überblick

Da Workflows cross-app sind, ist die `targetAppId` (unter der die Notification erscheint) explizit. `recipient` adressiert einen Nutzer, sonst Standard.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `targetAppId` | `targetAppId` | number | ja | – | App, unter der die Notification erscheint. |
| `recipient` | `recipient` | string | – | – | Empfänger (token-aufgelöst). |
| `level` | `level` | Auswahl | – | `info` | `info` · `success` · `warning` · `error`. |
| `title` | `title` | string | ja | – | Titel. |
| `body` | `body` | string | – | – | Optionaler Text. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Team informieren

```json
{ "type": "notify", "targetAppId": 3, "level": "success", "title": "Workflow fertig" }
```

## Verwandte Elemente

- send_email – E-Mail
- emit_event – Folge-Logik
