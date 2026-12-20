# Event senden (`emit_event`)

> Sammelt ein Event, das nach erfolgreichem Lauf auf den Event-Bus gespielt wird.

## Überblick

Stößt Folge-Logik an (z. B. einen Workflow, der auf das Event hört, oder UI-Regeln mit Trigger „Event empfangen"). Das Event wird erst nach erfolgreichem Commit der Aktion ausgelöst. Ohne `broadcast` erreicht es nur die Seite des Auslösers (Antwort-Replay); **mit `broadcast`** wird es per SSE an die offenen Seiten **aller** Nutzer mit Zugriff auf die App zugestellt — auch an den Auslöser (statt des Replays, nie doppelt).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `eventName` | `eventName` | string | ja | – | Name des Events (z. B. `rechnung:erstellt`). |
| `payload` | `payload` | Objekt | – | – | Beliebige Nutzdaten (JSON). |
| `broadcast` | `broadcast` | boolean | – | `false` | Zustellung per SSE an alle verbundenen Nutzer mit App-Zugriff (RBAC-gescoped) statt nur an den Auslöser. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Folge-Workflow auslösen

```json
{ "type": "emit_event", "eventName": "rechnung:erstellt", "payload": { "id": "${vars.id}" } }
```

### Beispiel 2: Alle offenen Dashboards aktualisieren

Jeder berechtigte Betrachter erhält das Event; eine UI-Regel mit Trigger „Event empfangen" (`bestellung:freigegeben`) lädt dort z. B. die Tabelle neu:

```json
{ "type": "emit_event", "eventName": "bestellung:freigegeben", "payload": { "id": "${vars.id}" }, "broadcast": true }
```

## Verwandte Elemente

- notify – Benachrichtigung an Nutzer
- invoke_action – direkte Verkettung
