# Benachrichtigen (`notify`)

> Persistiert eine Benachrichtigung und pusht sie nach Commit per SSE.

## Überblick

Informiert einen Nutzer in der App (Glocke + Echtzeit-Push). Standard-Empfänger ist der auslösende Nutzer; `recipient` (token-aufgelöst) adressiert andere.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `level` | `level` | Auswahl | – | `info` | `info` · `success` · `warning` · `error`. |
| `title` | `title` | string | ja | – | Titel der Benachrichtigung. |
| `body` | `body` | string | – | – | Optionaler Text. |
| `recipient` | `recipient` | string | – | `${user.USERNAME}` | Empfänger (token-aufgelöst). |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Erfolg melden

```json
{ "type": "notify", "level": "success", "title": "Rechnung gespeichert" }
```

## Verwandte Elemente

- send_email – E-Mail statt In-App
- emit_event – Folge-Logik
